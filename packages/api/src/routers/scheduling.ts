import type { AnyRouter } from "@orpc/server";
import { ORPCError } from "@orpc/server";
import {
  appointment,
  appointmentType,
  practitionerSchedule,
  scheduleBlock,
} from "@wellfit-emr/db/schema/clinical";
import {
  and,
  asc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  or,
  sql,
} from "drizzle-orm";
import { z } from "zod";
import { recordAuditEventSafe } from "../security/audit";
import { requireSiteAccess } from "../security/authorize";
import { PERMISSIONS } from "../security/permissions";
import {
  permissionProcedure,
  siteScopedProcedure,
} from "../security/procedures";
import {
  ACTIVE_APPOINTMENT_STATUSES,
  computeAvailabilityForRange,
  loadAvailabilityFilters,
} from "../services/availability";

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
  schedules: {
    create: typeof createScheduleProcedure;
    delete: typeof deleteScheduleProcedure;
    list: typeof listSchedulesProcedure;
    update: typeof updateScheduleProcedure;
  };
  types: {
    create: typeof createTypeProcedure;
    list: typeof listTypesProcedure;
    update: typeof updateTypeProcedure;
  };
}

export const schedulingRouter: SchedulingRouter = {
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
