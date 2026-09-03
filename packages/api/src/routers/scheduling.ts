import type { AnyRouter } from "@orpc/server";
import { ORPCError } from "@orpc/server";
import {
  appointment,
  appointmentType,
  practitionerRole,
  practitionerSchedule,
  scheduleBlock,
  site,
} from "@wellfit-emr/db/schema/clinical";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import { z } from "zod";
import type { Context } from "../context";
import {
  describeSeries,
  MAX_OCCURRENCES,
  RECURRENCE_CADENCES,
  type RecurrenceCadence,
} from "../scheduling/recurrence";
import {
  DEFAULT_FIRST_TIME_WINDOW_MONTHS,
  type PriorEncounterRef,
  suggestVisitType,
  visitTypeSchema,
} from "../scheduling/visit-type";
import { recordAuditEventSafe } from "../security/audit";
import { requireSiteAccess } from "../security/authorize";
import { PERMISSIONS } from "../security/permissions";
import {
  patientScopedProcedure,
  permissionProcedure,
  siteScopedProcedure,
} from "../security/procedures";
import type { RbacDatabase } from "../security/rbac-sync";
import {
  ACTIVE_APPOINTMENT_STATUSES,
  computeAvailabilityForRange,
  loadAvailabilityFilters,
} from "../services/availability";
import {
  collectBookingIssues,
  countOverbookingsToday,
  resolveCoveringSchedule,
  resolveDayOverbookingLimit,
  resolveSeriesTargets,
  sanitizeIssueForSeriesDisplay,
} from "./appointments";

const nonEmptyStringSchema = z.string().min(1);

const weekdaySchema = z.number().int().min(0).max(6);
const minuteSchema = z.number().int().min(0).max(1440);

const modalitySchema = z
  .enum(["presencial", "telemedicina", "domiciliaria"])
  .default("presencial");

const scheduleSchema = z.object({
  id: z.string(),
  practitionerId: z.string(),
  siteId: z.string(),
  serviceUnitId: z.string().nullable(),
  specialtyCode: z.string().nullable(),
  specialtyName: z.string().nullable(),
  modality: z.string(),
  weekday: weekdaySchema,
  startMinute: minuteSchema,
  endMinute: minuteSchema,
  slotMinutes: z.number().int().min(5).max(240),
  bufferMinutes: z.number().int().min(0).max(120),
  overbookingLimitPerDay: z.number(),
  effectiveFrom: z.date(),
  effectiveTo: z.date().nullable(),
  createdBy: z.string(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

const createScheduleSchema = z.object({
  practitionerId: nonEmptyStringSchema,
  siteId: nonEmptyStringSchema,
  serviceUnitId: nonEmptyStringSchema.nullable().optional(),
  specialtyCode: nonEmptyStringSchema.nullable().optional(),
  specialtyName: nonEmptyStringSchema.nullable().optional(),
  modality: modalitySchema,
  weekday: weekdaySchema,
  startMinute: minuteSchema,
  endMinute: minuteSchema,
  slotMinutes: z.number().int().min(5).max(240).default(30),
  bufferMinutes: z.number().int().min(0).max(120).default(0),
  overbookingLimitPerDay: z.number().int().min(0).max(20).default(2),
  effectiveFrom: z.coerce.date().default(() => new Date()),
  effectiveTo: z.coerce.date().nullable().optional(),
});

const updateScheduleSchema = z.object({
  id: nonEmptyStringSchema,
  serviceUnitId: nonEmptyStringSchema.nullable().optional(),
  specialtyCode: nonEmptyStringSchema.nullable().optional(),
  specialtyName: nonEmptyStringSchema.nullable().optional(),
  modality: modalitySchema.optional(),
  weekday: weekdaySchema.optional(),
  startMinute: minuteSchema.optional(),
  endMinute: minuteSchema.optional(),
  slotMinutes: z.number().int().min(5).max(240).optional(),
  bufferMinutes: z.number().int().min(0).max(120).optional(),
  overbookingLimitPerDay: z.number().int().min(0).max(20).optional(),
  effectiveFrom: z.coerce.date().optional(),
  effectiveTo: z.coerce.date().nullable().optional(),
});

const listSchedulesSchema = z.object({
  practitionerId: nonEmptyStringSchema,
  siteId: nonEmptyStringSchema,
});

const blockSchema = z.object({
  id: z.string(),
  siteId: z.string(),
  practitionerId: z.string().nullable(),
  startsAt: z.date(),
  endsAt: z.date(),
  reason: z.string(),
  createdBy: z.string(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

const listBlocksSchema = z.object({
  siteId: nonEmptyStringSchema,
  fromDate: z.coerce.date(),
  toDate: z.coerce.date(),
  practitionerId: nonEmptyStringSchema.optional(),
});

const createBlockSchema = z.object({
  siteId: nonEmptyStringSchema,
  practitionerId: nonEmptyStringSchema.nullable().optional(),
  startsAt: z.coerce.date(),
  endsAt: z.coerce.date(),
  reason: nonEmptyStringSchema,
});

const deleteByIdSchema = z.object({ id: nonEmptyStringSchema });

const appointmentTypeSchema = z.object({
  id: z.string(),
  name: z.string(),
  defaultDurationMinutes: z.number().int().min(5).max(480),
  color: z.string(),
  active: z.boolean(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

const createTypeSchema = z.object({
  name: nonEmptyStringSchema,
  defaultDurationMinutes: z.number().int().min(5).max(480).default(30),
  color: z.string().default("#3b82f6"),
});

const updateTypeSchema = z.object({
  id: nonEmptyStringSchema,
  name: nonEmptyStringSchema.optional(),
  defaultDurationMinutes: z.number().int().min(5).max(480).optional(),
  color: z.string().optional(),
  active: z.boolean().optional(),
});

function validateWindowBounds(startMinute: number, endMinute: number) {
  if (startMinute >= endMinute) {
    throw new ORPCError("BAD_REQUEST", {
      message: "La hora de inicio debe ser anterior a la hora de fin.",
    });
  }
}

/**
 * Un profesional solo puede tener parrilla donde tiene responsabilidad
 * asistencial vigente. Sin esto se podía armar la agenda de un médico en una
 * sede donde no ejerce, y el paciente acababa citado con alguien que nunca
 * iba a estar ahí.
 *
 * Un `practitioner_role` sin sede vale para toda la organización (pero solo
 * dentro de su `organization_id`: un rol de otra IPS no habilita). La vigencia
 * se comprueba contra `effectiveFrom` de la parrilla; no se exige que cubra el
 * rango completo porque los contratos se renuevan y bloquear por eso sería
 * ruido, no seguridad.
 */
async function assertPractitionerResponsibleAtSite(
  context: { db: Context["db"] },
  practitionerId: string,
  siteId: string,
  at: Date
): Promise<void> {
  const [siteRow] = await context.db
    .select({ organizationId: site.organizationId })
    .from(site)
    .where(eq(site.id, siteId))
    .limit(1);

  if (!siteRow) {
    throw new ORPCError("NOT_FOUND", { message: "Site not found." });
  }

  const [role] = await context.db
    .select({ id: practitionerRole.id })
    .from(practitionerRole)
    .where(
      and(
        eq(practitionerRole.practitionerId, practitionerId),
        eq(practitionerRole.organizationId, siteRow.organizationId),
        or(
          isNull(practitionerRole.siteId),
          eq(practitionerRole.siteId, siteId)
        ),
        lte(practitionerRole.startAt, at),
        or(isNull(practitionerRole.endAt), gte(practitionerRole.endAt, at))
      )
    )
    .limit(1);

  if (!role) {
    throw new ORPCError("BAD_REQUEST", {
      message:
        "El profesional no tiene un rol asistencial vigente en esta sede. Asígnelo en Instituciones › Roles de profesional antes de crear la parrilla.",
    });
  }
}

const createScheduleProcedure = permissionProcedure(
  PERMISSIONS.SCHEDULING_MANAGE
)
  .input(createScheduleSchema)
  .use(
    siteScopedProcedure(
      PERMISSIONS.SCHEDULING_MANAGE,
      (input) => (input as z.infer<typeof createScheduleSchema>).siteId
    )
  )
  .output(scheduleSchema)
  .handler(async ({ context, input }) => {
    validateWindowBounds(input.startMinute, input.endMinute);

    await assertPractitionerResponsibleAtSite(
      context,
      input.practitionerId,
      input.siteId,
      input.effectiveFrom
    );

    const [created] = await context.db
      .insert(practitionerSchedule)
      .values({
        id: crypto.randomUUID(),
        practitionerId: input.practitionerId,
        siteId: input.siteId,
        serviceUnitId: input.serviceUnitId ?? null,
        specialtyCode: input.specialtyCode ?? null,
        specialtyName: input.specialtyName ?? null,
        modality: input.modality,
        weekday: input.weekday,
        startMinute: input.startMinute,
        endMinute: input.endMinute,
        slotMinutes: input.slotMinutes,
        bufferMinutes: input.bufferMinutes,
        overbookingLimitPerDay: input.overbookingLimitPerDay,
        effectiveFrom: input.effectiveFrom,
        effectiveTo: input.effectiveTo ?? null,
        createdBy: context.session.user.id,
      })
      .returning();

    if (!created) {
      throw new ORPCError("INTERNAL_SERVER_ERROR", {
        message: "Failed to create schedule.",
      });
    }

    recordAuditEventSafe(context, {
      actionCode: "scheduling.schedule_create",
      entityId: created.id,
      entityType: "practitioner_schedule",
      resultCode: "success",
    });

    return created;
  });

const updateScheduleProcedure = permissionProcedure(
  PERMISSIONS.SCHEDULING_MANAGE
)
  .input(updateScheduleSchema)
  .output(scheduleSchema)
  .handler(async ({ context, input }) => {
    const { id, ...data } = input;
    const hasUpdates = Object.values(data).some((v) => v !== undefined);

    if (!hasUpdates) {
      throw new ORPCError("BAD_REQUEST", {
        message: "No schedule fields were provided to update.",
      });
    }

    const [existing] = await context.db
      .select()
      .from(practitionerSchedule)
      .where(eq(practitionerSchedule.id, id))
      .limit(1);

    if (!existing) {
      throw new ORPCError("NOT_FOUND", { message: "Schedule not found." });
    }

    await requireSiteAccess(
      context,
      existing.siteId,
      PERMISSIONS.SCHEDULING_MANAGE
    );

    const startMinute = data.startMinute ?? existing.startMinute;
    const endMinute = data.endMinute ?? existing.endMinute;
    validateWindowBounds(startMinute, endMinute);

    // La vigencia del rol se mueve con la parrilla: si cambia `effectiveFrom`,
    // el profesional debe tener responsabilidad asistencial vigente en la
    // nueva fecha (misma query que en create, con practitioner/site
    // existentes — esos campos no son editables).
    if (
      data.effectiveFrom !== undefined &&
      data.effectiveFrom.getTime() !== existing.effectiveFrom.getTime()
    ) {
      await assertPractitionerResponsibleAtSite(
        context,
        existing.practitionerId,
        existing.siteId,
        data.effectiveFrom
      );
    }

    const [updated] = await context.db
      .update(practitionerSchedule)
      .set(data)
      .where(eq(practitionerSchedule.id, id))
      .returning();

    if (!updated) {
      throw new ORPCError("NOT_FOUND", { message: "Schedule not found." });
    }

    recordAuditEventSafe(context, {
      actionCode: "scheduling.schedule_update",
      entityId: updated.id,
      entityType: "practitioner_schedule",
      resultCode: "success",
    });

    return updated;
  });

const deleteScheduleProcedure = permissionProcedure(
  PERMISSIONS.SCHEDULING_MANAGE
)
  .input(deleteByIdSchema)
  .output(z.object({ id: z.string() }))
  .handler(async ({ context, input }) => {
    const [existing] = await context.db
      .select()
      .from(practitionerSchedule)
      .where(eq(practitionerSchedule.id, input.id))
      .limit(1);

    if (!existing) {
      throw new ORPCError("NOT_FOUND", { message: "Schedule not found." });
    }

    await requireSiteAccess(
      context,
      existing.siteId,
      PERMISSIONS.SCHEDULING_MANAGE
    );

    const [deleted] = await context.db
      .delete(practitionerSchedule)
      .where(eq(practitionerSchedule.id, input.id))
      .returning({ id: practitionerSchedule.id });

    if (!deleted) {
      throw new ORPCError("NOT_FOUND", { message: "Schedule not found." });
    }

    recordAuditEventSafe(context, {
      actionCode: "scheduling.schedule_delete",
      entityId: deleted.id,
      entityType: "practitioner_schedule",
      resultCode: "success",
    });

    return deleted;
  });

const listSchedulesProcedure = permissionProcedure(
  PERMISSIONS.SCHEDULING_MANAGE
)
  .input(listSchedulesSchema)
  .output(z.array(scheduleSchema))
  .handler(async ({ context, input }) => {
    await requireSiteAccess(
      context,
      input.siteId,
      PERMISSIONS.SCHEDULING_MANAGE
    );

    return context.db
      .select()
      .from(practitionerSchedule)
      .where(
        and(
          eq(practitionerSchedule.practitionerId, input.practitionerId),
          eq(practitionerSchedule.siteId, input.siteId)
        )
      )
      .orderBy(
        asc(practitionerSchedule.weekday),
        asc(practitionerSchedule.startMinute)
      );
  });

const listBlocksProcedure = permissionProcedure(PERMISSIONS.SCHEDULING_READ)
  .input(listBlocksSchema)
  .output(z.array(blockSchema))
  .handler(async ({ context, input }) => {
    await requireSiteAccess(
      context,
      input.siteId,
      PERMISSIONS.SCHEDULING_MANAGE
    );

    const conditions = [
      eq(scheduleBlock.siteId, input.siteId),
      lte(scheduleBlock.startsAt, input.toDate),
      gte(scheduleBlock.endsAt, input.fromDate),
      input.practitionerId
        ? eq(scheduleBlock.practitionerId, input.practitionerId)
        : undefined,
    ].filter((c) => c !== undefined);

    return context.db
      .select()
      .from(scheduleBlock)
      .where(and(...conditions))
      .orderBy(asc(scheduleBlock.startsAt));
  });

const createBlockProcedure = permissionProcedure(PERMISSIONS.SCHEDULING_MANAGE)
  .input(createBlockSchema)
  .use(
    siteScopedProcedure(
      PERMISSIONS.SCHEDULING_MANAGE,
      (input) => (input as z.infer<typeof createBlockSchema>).siteId
    )
  )
  .output(blockSchema)
  .handler(async ({ context, input }) => {
    if (input.startsAt.getTime() >= input.endsAt.getTime()) {
      throw new ORPCError("BAD_REQUEST", {
        message: "El inicio del bloque debe ser anterior al fin.",
      });
    }

    const [created] = await context.db
      .insert(scheduleBlock)
      .values({
        id: crypto.randomUUID(),
        siteId: input.siteId,
        practitionerId: input.practitionerId ?? null,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        reason: input.reason,
        createdBy: context.session.user.id,
      })
      .returning();

    if (!created) {
      throw new ORPCError("INTERNAL_SERVER_ERROR", {
        message: "Failed to create schedule block.",
      });
    }

    recordAuditEventSafe(context, {
      actionCode: "scheduling.block_create",
      entityId: created.id,
      entityType: "schedule_block",
      resultCode: "success",
    });

    return created;
  });

const deleteBlockProcedure = permissionProcedure(PERMISSIONS.SCHEDULING_MANAGE)
  .input(deleteByIdSchema)
  .output(z.object({ id: z.string() }))
  .handler(async ({ context, input }) => {
    const [existing] = await context.db
      .select()
      .from(scheduleBlock)
      .where(eq(scheduleBlock.id, input.id))
      .limit(1);

    if (!existing) {
      throw new ORPCError("NOT_FOUND", {
        message: "Schedule block not found.",
      });
    }

    await requireSiteAccess(
      context,
      existing.siteId,
      PERMISSIONS.SCHEDULING_MANAGE
    );

    const [deleted] = await context.db
      .delete(scheduleBlock)
      .where(eq(scheduleBlock.id, input.id))
      .returning({ id: scheduleBlock.id });

    if (!deleted) {
      throw new ORPCError("NOT_FOUND", {
        message: "Schedule block not found.",
      });
    }

    recordAuditEventSafe(context, {
      actionCode: "scheduling.block_delete",
      entityId: deleted.id,
      entityType: "schedule_block",
      resultCode: "success",
    });

    return deleted;
  });

const listTypesProcedure = permissionProcedure(PERMISSIONS.SCHEDULING_READ)
  .output(z.array(appointmentTypeSchema))
  .handler(({ context }) =>
    context.db.select().from(appointmentType).orderBy(asc(appointmentType.name))
  );

const createTypeProcedure = permissionProcedure(PERMISSIONS.SCHEDULING_MANAGE)
  .input(createTypeSchema)
  .output(appointmentTypeSchema)
  .handler(async ({ context, input }) => {
    const [created] = await context.db
      .insert(appointmentType)
      .values({
        id: crypto.randomUUID(),
        name: input.name,
        defaultDurationMinutes: input.defaultDurationMinutes,
        color: input.color,
      })
      .returning();

    if (!created) {
      throw new ORPCError("INTERNAL_SERVER_ERROR", {
        message: "Failed to create appointment type.",
      });
    }

    return created;
  });

const updateTypeProcedure = permissionProcedure(PERMISSIONS.SCHEDULING_MANAGE)
  .input(updateTypeSchema)
  .output(appointmentTypeSchema)
  .handler(async ({ context, input }) => {
    const { id, ...data } = input;
    const hasUpdates = Object.values(data).some((v) => v !== undefined);

    if (!hasUpdates) {
      throw new ORPCError("BAD_REQUEST", {
        message: "No appointment type fields were provided to update.",
      });
    }

    const [updated] = await context.db
      .update(appointmentType)
      .set(data)
      .where(eq(appointmentType.id, id))
      .returning();

    if (!updated) {
      throw new ORPCError("NOT_FOUND", {
        message: "Appointment type not found.",
      });
    }

    return updated;
  });

// ─── Disponibilidad (Admisión) ──────────────────────────────────────────────

const searchAvailabilitySchema = z.object({
  siteId: nonEmptyStringSchema,
  practitionerId: nonEmptyStringSchema.optional(),
  serviceUnitId: nonEmptyStringSchema.nullable().optional(),
  specialtyCode: nonEmptyStringSchema.nullable().optional(),
  modality: modalitySchema.optional(),
  typeId: nonEmptyStringSchema.optional(),
  durationMinutes: z.number().int().min(5).max(480).optional(),
  /** Cita a excluir del cálculo (reprogramación: su cupo vuelve a ser libre). */
  excludeAppointmentId: nonEmptyStringSchema.optional(),
  fromDate: z.coerce.date(),
  toDate: z.coerce.date(),
});

const availabilitySlotSchema = z.object({
  startMinute: z.number(),
  endMinute: z.number(),
  serviceUnitId: z.string().nullable(),
  practitionerId: z.string(),
  practitionerName: z.string(),
  specialtyName: z.string().nullable(),
  modality: z.string(),
  available: z.boolean(),
});

const availabilityDaySchema = z.object({
  date: z.string(),
  weekday: z.number(),
  slots: z.array(availabilitySlotSchema),
});

const searchAvailabilityResponseSchema = z.object({
  durationMinutes: z.number(),
  days: z.array(availabilityDaySchema),
});

/**
 * Motor de la pantalla de admisión: devuelve los cupos candidatos por día y
 * profesional (disponible/ocupado) para el rango pedido. PHI-free: nunca
 * expone datos de paciente. Nunca ofrece cupos pasados.
 */
const searchAvailabilityProcedure = permissionProcedure(
  PERMISSIONS.SCHEDULING_READ
)
  .input(searchAvailabilitySchema)
  .use(
    siteScopedProcedure(
      PERMISSIONS.SCHEDULING_READ,
      (input) => (input as z.infer<typeof searchAvailabilitySchema>).siteId
    )
  )
  .output(searchAvailabilityResponseSchema)
  .handler(async ({ context, input }) => {
    let durationMinutes = input.durationMinutes;
    if (input.typeId) {
      const [type] = await context.db
        .select()
        .from(appointmentType)
        .where(eq(appointmentType.id, input.typeId))
        .limit(1);
      if (!type?.active) {
        throw new ORPCError("BAD_REQUEST", {
          message: "Tipo de cita no válido.",
        });
      }
      durationMinutes ??= type.defaultDurationMinutes;
    }
    durationMinutes ??= 30;

    return computeAvailabilityForRange(context.db, {
      siteId: input.siteId,
      practitionerId: input.practitionerId,
      serviceUnitId: input.serviceUnitId ?? null,
      specialtyCode: input.specialtyCode ?? null,
      modality: input.modality ?? null,
      durationMinutes,
      excludeAppointmentId: input.excludeAppointmentId,
      fromDate: input.fromDate,
      toDate: input.toDate,
      skipPast: true,
    });
  });

const listFiltersSchema = z.object({ siteId: nonEmptyStringSchema });

/** Especialidades y modalidades activas en las parrillas del sitio (filtros en cascada). */
const listFiltersProcedure = permissionProcedure(PERMISSIONS.SCHEDULING_READ)
  .input(listFiltersSchema)
  .use(
    siteScopedProcedure(
      PERMISSIONS.SCHEDULING_READ,
      (input) => (input as z.infer<typeof listFiltersSchema>).siteId
    )
  )
  .output(
    z.object({
      specialties: z.array(z.object({ code: z.string(), name: z.string() })),
      modalities: z.array(z.string()),
    })
  )
  .handler(({ context, input }) =>
    loadAvailabilityFilters(context.db, input.siteId)
  );

// ─── Análisis de impacto de bloqueos ────────────────────────────────────────

const previewBlockImpactSchema = z.object({
  siteId: nonEmptyStringSchema,
  practitionerId: nonEmptyStringSchema.nullable().optional(),
  startsAt: z.coerce.date(),
  endsAt: z.coerce.date(),
});

const blockImpactAppointmentSchema = z.object({
  id: z.string(),
  scheduledAt: z.date(),
  durationMinutes: z.number(),
  practitionerId: z.string().nullable(),
});

const blockImpactSchema = z.object({
  affectedAppointments: z.number(),
  affectedPractitioners: z.number(),
  appointments: z.array(blockImpactAppointmentSchema),
});

/**
 * Impacto de un bloqueo propuesto: cuenta las citas activas que lo solapan.
 * Devuelve solo ids y horarios (sin PHI) para confirmar la acción destructiva.
 */
const previewBlockImpactProcedure = permissionProcedure(
  PERMISSIONS.SCHEDULING_MANAGE
)
  .input(previewBlockImpactSchema)
  .use(
    siteScopedProcedure(
      PERMISSIONS.SCHEDULING_MANAGE,
      (input) => (input as z.infer<typeof previewBlockImpactSchema>).siteId
    )
  )
  .output(blockImpactSchema)
  .handler(async ({ context, input }) => {
    if (input.startsAt.getTime() >= input.endsAt.getTime()) {
      throw new ORPCError("BAD_REQUEST", {
        message: "El inicio del bloque debe ser anterior al fin.",
      });
    }

    const rows = await context.db
      .select({
        id: appointment.id,
        scheduledAt: appointment.scheduledAt,
        durationMinutes: appointment.durationMinutes,
        practitionerId: appointment.practitionerId,
      })
      .from(appointment)
      .where(
        and(
          eq(appointment.siteId, input.siteId),
          inArray(appointment.status, [...ACTIVE_APPOINTMENT_STATUSES]),
          lt(appointment.scheduledAt, input.endsAt),
          gt(
            sql`${appointment.scheduledAt} + ${appointment.durationMinutes} * 60000`,
            input.startsAt
          ),
          input.practitionerId
            ? or(
                isNull(appointment.practitionerId),
                eq(appointment.practitionerId, input.practitionerId)
              )
            : undefined
        )
      );

    const affectedPractitioners = new Set(
      rows
        .map((row) => row.practitionerId)
        .filter((practitionerId): practitionerId is string =>
          Boolean(practitionerId)
        )
    ).size;

    return {
      affectedAppointments: rows.length,
      affectedPractitioners,
      appointments: rows.map((row) => ({
        id: row.id,
        scheduledAt: row.scheduledAt,
        durationMinutes: row.durationMinutes,
        practitionerId: row.practitionerId,
      })),
    };
  });

// ─── Series, tipo de consulta y sobrecupo (Lote 4) ───────────────────────────

const visitTypeInputSchema = z.object({
  patientId: nonEmptyStringSchema,
  specialtyCode: nonEmptyStringSchema.nullable().optional(),
  practitionerId: nonEmptyStringSchema.nullable().optional(),
  siteId: nonEmptyStringSchema.nullable().optional(),
});

const suggestVisitTypeResponseSchema = z.object({
  lastVisitAt: z.date().nullable(),
  monthsSinceLastVisit: z.number().nullable(),
  reason: z.string(),
  specialtyCode: z.string().nullable(),
  specialtyName: z.string().nullable(),
  visitType: visitTypeSchema,
});

/**
 * Especialidad objetivo de la sugerencia. En la Agenda v2 la especialidad no
 * vive en la cita sino en la parrilla: se toma la explícita del wizard (filtro
 * de especialidad) o, si se agenda con un profesional concreto, la única
 * especialidad de sus parrillas en la sede. Con varias especialidades no se
 * adivina: se devuelve `null` y el módulo puro sugiere primera vez.
 */
async function resolveVisitTypeSpecialty(
  db: Pick<RbacDatabase, "select">,
  input: z.infer<typeof visitTypeInputSchema>
): Promise<{ specialtyCode: string | null; specialtyName: string | null }> {
  if (input.specialtyCode) {
    // Con sede a la vista se acota a ella: el mismo código puede tener otro
    // nombre en otra sede y el lookup es solo para rotular la sugerencia.
    const [row] = (await db
      .select({ specialtyName: practitionerSchedule.specialtyName })
      .from(practitionerSchedule)
      .where(
        and(
          eq(practitionerSchedule.specialtyCode, input.specialtyCode),
          input.siteId
            ? eq(practitionerSchedule.siteId, input.siteId)
            : undefined
        )
      )
      .limit(1)) as Array<{ specialtyName: string | null }>;
    return {
      specialtyCode: input.specialtyCode,
      specialtyName: row?.specialtyName ?? null,
    };
  }

  if (input.practitionerId && input.siteId) {
    const rows = (await db
      .select({
        specialtyCode: practitionerSchedule.specialtyCode,
        specialtyName: practitionerSchedule.specialtyName,
      })
      .from(practitionerSchedule)
      .where(
        and(
          eq(practitionerSchedule.practitionerId, input.practitionerId),
          eq(practitionerSchedule.siteId, input.siteId)
        )
      )
      .limit(50)) as Array<{
      specialtyCode: string | null;
      specialtyName: string | null;
    }>;
    const distinct = new Map<string, string | null>();
    for (const row of rows) {
      if (row.specialtyCode && !distinct.has(row.specialtyCode)) {
        distinct.set(row.specialtyCode, row.specialtyName ?? null);
      }
    }
    if (distinct.size === 1) {
      const [code, name] = [...distinct.entries()].at(0) as [
        string,
        string | null,
      ];
      return { specialtyCode: code, specialtyName: name };
    }
  }

  return { specialtyCode: null, specialtyName: null };
}

/**
 * Tope del N+1: la especialidad de cada cita pasada exige un lookup a la
 * parrilla que la cubría, así que el historial se acota a las 50 más recientes
 * (ordenadas) en vez de traer 200. Sin `try/catch`: si la DB falla, el error
 * sube en vez de degradarse a una sugerencia silenciosa de primera vez que
 * pondría un CUPS equivocado.
 *
 * Limitaciones conocidas (no se adivina): entran citas `scheduled` pasadas
 * aunque el paciente nunca llegara (sin `completed` no hay forma barata de
 * distinguirlas), y la especialidad es la de la parrilla vigente al consultar,
 * no necesariamente la de la fecha de la cita.
 */
const VISIT_TYPE_HISTORY_LIMIT = 50;

/**
 * Historial de 12 meses del paciente para el módulo puro: citas pasadas no
 * canceladas (ni no-show) con la especialidad resuelta desde la parrilla que
 * cubría cada una. Las atenciones sin profesional vinculado quedan con
 * especialidad `null` y el módulo puro las ignora en vez de adivinar.
 */
async function loadPriorVisitHistory(
  db: Pick<RbacDatabase, "select">,
  patientId: string,
  now: Date
): Promise<PriorEncounterRef[]> {
  const since = new Date(now);
  since.setMonth(since.getMonth() - DEFAULT_FIRST_TIME_WINDOW_MONTHS);

  const rows = (await db
    .select({
      durationMinutes: appointment.durationMinutes,
      practitionerId: appointment.practitionerId,
      scheduledAt: appointment.scheduledAt,
      siteId: appointment.siteId,
    })
    .from(appointment)
    .where(
      and(
        eq(appointment.patientId, patientId),
        gte(appointment.scheduledAt, since),
        lte(appointment.scheduledAt, now),
        notInArray(appointment.status, ["cancelled", "no-show"])
      )
    )
    .orderBy(desc(appointment.scheduledAt))
    .limit(VISIT_TYPE_HISTORY_LIMIT)) as Array<{
    durationMinutes: number;
    practitionerId: string | null;
    scheduledAt: Date;
    siteId: string;
  }>;

  const refs: PriorEncounterRef[] = [];
  for (const row of rows) {
    let specialtyCode: string | null = null;
    if (row.practitionerId) {
      const covering = await resolveCoveringSchedule(db, {
        durationMinutes: row.durationMinutes,
        practitionerId: row.practitionerId,
        scheduledAt: new Date(row.scheduledAt),
        siteId: row.siteId,
      });
      specialtyCode = covering.specialtyCode;
    }
    refs.push({ specialtyCode, startedAt: new Date(row.scheduledAt) });
  }
  return refs;
}

/**
 * Sugiere si la cita es de primera vez o de control mirando el historial de
 * 12 meses del paciente en la especialidad. Es una sugerencia con motivo: el
 * wizard la muestra y quien agenda la confirma o la corrige (una remisión por
 * motivo nuevo es primera vez aunque el paciente viniera el mes pasado).
 */
const suggestVisitTypeProcedure = permissionProcedure(PERMISSIONS.PATIENTS_READ)
  .input(visitTypeInputSchema)
  .use(
    patientScopedProcedure(
      PERMISSIONS.PATIENTS_READ,
      (input) => (input as z.infer<typeof visitTypeInputSchema>).patientId
    )
  )
  .output(suggestVisitTypeResponseSchema)
  .handler(async ({ context, input }) => {
    if (input.siteId) {
      await requireSiteAccess(context, input.siteId, PERMISSIONS.PATIENTS_READ);
    }
    const now = new Date();
    const resolved = await resolveVisitTypeSpecialty(context.db, input);
    const history = await loadPriorVisitHistory(
      context.db,
      input.patientId,
      now
    );
    const suggestion = suggestVisitType(history, {
      now,
      specialtyCode: resolved.specialtyCode,
    });
    return {
      ...suggestion,
      specialtyCode: resolved.specialtyCode,
      specialtyName: resolved.specialtyName,
    };
  });

const previewSeriesSchema = z.object({
  patientId: nonEmptyStringSchema,
  siteId: nonEmptyStringSchema,
  practitionerId: nonEmptyStringSchema,
  typeId: nonEmptyStringSchema.optional(),
  durationMinutes: z.number().int().min(5).max(480).optional(),
  startAt: z.coerce.date(),
  cadence: z.enum(
    RECURRENCE_CADENCES as unknown as [
      RecurrenceCadence,
      ...RecurrenceCadence[],
    ]
  ),
  occurrences: z.number().int().min(2).max(MAX_OCCURRENCES),
});

const previewSeriesResponseSchema = z.object({
  durationMinutes: z.number(),
  matched: z.number(),
  occurrences: z.array(
    z.object({
      available: z.boolean(),
      issues: z.array(z.object({ code: z.string(), message: z.string() })),
      scheduledAt: z.date(),
      seriesIndex: z.number(),
    })
  ),
  summary: z.string(),
  unmatched: z.number(),
});

/**
 * Muestra la serie propuesta ANTES de tocar la agenda: dry-run por ocurrencia
 * contra el motor (`collectBookingIssues`), con respuesta verde/ámbar por
 * fecha. El wizard la exige antes de confirmar; `appointments.bookSeries`
 * reserva después con el mismo núcleo de `appointments.create`. Los issues se
 * devuelven sanitizados (código + mensaje genérico): el detalle del motor
 * puede nombrar citas de otros pacientes.
 */
// TODO(lote-post): preview con `override` (P3-7 del review): hoy el dry-run no
// sabe si quien agenda forzará, así que una fecha ámbar no dice si el tope la
// dejaría pasar; el wizard lo resuelve mostrando el estado del tope aparte.
const previewSeriesProcedure = permissionProcedure(PERMISSIONS.PATIENTS_READ)
  .input(previewSeriesSchema)
  .use(
    patientScopedProcedure(
      PERMISSIONS.PATIENTS_READ,
      (input) => (input as z.infer<typeof previewSeriesSchema>).patientId
    )
  )
  .use(
    siteScopedProcedure(
      PERMISSIONS.PATIENTS_READ,
      (input) => (input as z.infer<typeof previewSeriesSchema>).siteId
    )
  )
  .output(previewSeriesResponseSchema)
  .handler(async ({ context, input }) => {
    const { durationMinutes, occurrences: targets } =
      await resolveSeriesTargets(context.db, input);

    const occurrences: z.infer<
      typeof previewSeriesResponseSchema
    >["occurrences"] = [];
    for (const { scheduledAt, seriesIndex } of targets) {
      const issues = (
        await collectBookingIssues(context.db, {
          durationMinutes,
          patientId: input.patientId,
          practitionerId: input.practitionerId,
          scheduledAt,
          siteId: input.siteId,
        })
      ).map(sanitizeIssueForSeriesDisplay);
      occurrences.push({
        available: issues.length === 0,
        issues,
        scheduledAt,
        seriesIndex,
      });
    }

    const matched = occurrences.filter((row) => row.available).length;
    return {
      durationMinutes,
      matched,
      occurrences,
      summary: describeSeries(matched, occurrences.length),
      unmatched: occurrences.length - matched,
    };
  });

const overbookingStatusResponseSchema = z.object({
  allowsOverbooking: z.boolean(),
  existingOverbookingsToday: z.number(),
  maxPerDay: z.number().nullable(),
  message: z.string(),
  remaining: z.number().nullable(),
  scheduleExists: z.boolean(),
});

/**
 * Tope y conteo del día para el diálogo de sobrecupo del drawer (solo
 * informativa: la decisión real la toma la política en `appointments.create`
 * vía `override`). Sin PHI: solo conteos.
 */
const overbookingStatusProcedure = permissionProcedure(
  PERMISSIONS.SCHEDULING_READ
)
  .input(
    z.object({
      date: z.coerce.date(),
      practitionerId: nonEmptyStringSchema,
      siteId: nonEmptyStringSchema,
    })
  )
  .use(
    siteScopedProcedure(
      PERMISSIONS.SCHEDULING_READ,
      (input) => (input as { siteId: string }).siteId
    )
  )
  .output(overbookingStatusResponseSchema)
  .handler(async ({ context, input }) => {
    // Sonda al mediodía local: lo que importa es el weekday y la vigencia,
    // no una franja concreta (la decisión por franja la toma la política).
    const probe = new Date(input.date);
    probe.setHours(12, 0, 0, 0);

    const { maxPerDay, scheduleExists } = await resolveDayOverbookingLimit(
      context.db,
      input.practitionerId,
      input.siteId,
      probe
    );
    if (!scheduleExists) {
      return {
        allowsOverbooking: false,
        existingOverbookingsToday: 0,
        maxPerDay: null,
        message:
          "El profesional no tiene jornada ese día en esta sede: no hay sobrecupo que abrir.",
        remaining: null,
        scheduleExists: false,
      };
    }

    const existing = await countOverbookingsToday(
      context.db,
      input.practitionerId,
      input.siteId,
      probe
    );
    if (maxPerDay <= 0) {
      return {
        allowsOverbooking: false,
        existingOverbookingsToday: existing,
        maxPerDay,
        message: "Esta parrilla tiene el sobrecupo cerrado (tope 0).",
        remaining: 0,
        scheduleExists: true,
      };
    }
    return {
      allowsOverbooking: true,
      existingOverbookingsToday: existing,
      maxPerDay,
      message: `Sobrecupos del día: ${existing} de ${maxPerDay}.`,
      remaining: Math.max(0, maxPerDay - existing),
      scheduleExists: true,
    };
  });

export interface SchedulingRouter extends Record<string, AnyRouter> {
  availability: {
    filters: typeof listFiltersProcedure;
    search: typeof searchAvailabilityProcedure;
  };
  blocks: {
    create: typeof createBlockProcedure;
    delete: typeof deleteBlockProcedure;
    list: typeof listBlocksProcedure;
    previewImpact: typeof previewBlockImpactProcedure;
  };
  overbookingStatus: typeof overbookingStatusProcedure;
  previewSeries: typeof previewSeriesProcedure;
  schedules: {
    create: typeof createScheduleProcedure;
    delete: typeof deleteScheduleProcedure;
    list: typeof listSchedulesProcedure;
    update: typeof updateScheduleProcedure;
  };
  suggestVisitType: typeof suggestVisitTypeProcedure;
  types: {
    create: typeof createTypeProcedure;
    list: typeof listTypesProcedure;
    update: typeof updateTypeProcedure;
  };
}

export const schedulingRouter: SchedulingRouter = {
  overbookingStatus: overbookingStatusProcedure,
  previewSeries: previewSeriesProcedure,
  suggestVisitType: suggestVisitTypeProcedure,
  availability: {
    filters: listFiltersProcedure,
    search: searchAvailabilityProcedure,
  },
  blocks: {
    create: createBlockProcedure,
    delete: deleteBlockProcedure,
    list: listBlocksProcedure,
    previewImpact: previewBlockImpactProcedure,
  },
  schedules: {
    create: createScheduleProcedure,
    delete: deleteScheduleProcedure,
    list: listSchedulesProcedure,
    update: updateScheduleProcedure,
  },
  types: {
    create: createTypeProcedure,
    list: listTypesProcedure,
    update: updateTypeProcedure,
  },
};
