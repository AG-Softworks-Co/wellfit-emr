import type { AnyRouter } from "@orpc/server";
import { ORPCError } from "@orpc/server";
import {
  appointment,
  appointmentType,
  encounter,
  practitionerSchedule,
  scheduleBlock,
} from "@wellfit-emr/db/schema/clinical";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  like,
  lt,
  lte,
  ne,
  notInArray,
  or,
} from "drizzle-orm";
import { z } from "zod";

import type { AuthenticatedContext } from "../context";
import {
  cancelPendingNotificationsSafe,
  enqueueNotificationSafe,
} from "../notifications/enqueue";
import { recordAuditEventSafe } from "../security/audit";
import {
  requirePatientAccess,
  requirePermission,
  requireSiteAccess,
  requireSiteOrPatientListScope,
} from "../security/authorize";
import { PERMISSIONS } from "../security/permissions";
import {
  patientScopedProcedure,
  permissionProcedure,
  siteScopedProcedure,
} from "../security/procedures";
import type { RbacDatabase } from "../security/rbac-sync";
import {
  type BookingIssue,
  dateToWallClock,
  formatMinute,
  generateDaySlots,
  type NamedInterval,
  overlaps,
  type ScheduleWindow,
  toDayIntervals,
  validateBookingWindow,
} from "../services/schedule-engine";

const nonEmptyStringSchema = z.string().min(1);
const optionalNullableStringSchema = z.string().min(1).nullable().optional();

const appointmentStatusSchema = z.enum([
  "scheduled",
  "confirmed",
  "checked-in",
  "in-progress",
  "cancelled",
  "completed",
  "no-show",
]);

/** Statuses that occupy a slot in the agenda. */
const ACTIVE_APPOINTMENT_STATUSES = [
  "scheduled",
  "confirmed",
  "checked-in",
  "in-progress",
] as const;

const appointmentSchema = z.object({
  id: z.string(),
  patientId: z.string(),
  practitionerId: z.string().nullable(),
  siteId: z.string(),
  serviceUnitId: z.string().nullable(),
  scheduledAt: z.date(),
  durationMinutes: z.number(),
  status: z.string(),
  reason: z.string(),
  notes: z.string().nullable(),
  encounterId: z.string().nullable(),
  typeId: z.string().nullable(),
  checkedInAt: z.date().nullable(),
  createdBy: z.string(),
  cancelledAt: z.date().nullable(),
  cancelledReason: z.string().nullable(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

const createAppointmentSchema = z.object({
  patientId: nonEmptyStringSchema,
  practitionerId: z.string().min(1).nullable().optional(),
  siteId: nonEmptyStringSchema,
  serviceUnitId: z.string().min(1).nullable().optional(),
  typeId: nonEmptyStringSchema.nullable().optional(),
  scheduledAt: z.coerce.date(),
  durationMinutes: z.number().int().min(5).max(480).optional(),
  reason: nonEmptyStringSchema,
  notes: optionalNullableStringSchema,
  override: z.boolean().optional(),
  overrideReason: nonEmptyStringSchema.optional(),
});

const updateAppointmentSchema = z
  .object({
    durationMinutes: z.number().int().min(5).max(480).optional(),
    encounterId: z.string().min(1).nullable().optional(),
    notes: optionalNullableStringSchema,
    patientId: nonEmptyStringSchema.optional(),
    practitionerId: z.string().min(1).nullable().optional(),
    reason: nonEmptyStringSchema.optional(),
    scheduledAt: z.coerce.date().optional(),
    serviceUnitId: z.string().min(1).nullable().optional(),
    siteId: nonEmptyStringSchema.optional(),
    typeId: nonEmptyStringSchema.nullable().optional(),
    override: z.boolean().optional(),
    overrideReason: z.string().min(1).optional(),
  })
  .extend({
    id: nonEmptyStringSchema,
  });

const getAppointmentSchema = z.object({
  id: nonEmptyStringSchema,
});

const cancelAppointmentSchema = z.object({
  id: nonEmptyStringSchema,
  cancelledReason: nonEmptyStringSchema,
});

const appointmentIdSchema = z.object({ id: nonEmptyStringSchema });

const markNoShowSchema = z.object({
  id: nonEmptyStringSchema,
  reason: nonEmptyStringSchema,
});

const getAvailableSlotsSchema = z.object({
  practitionerId: nonEmptyStringSchema,
  siteId: nonEmptyStringSchema,
  fromDate: z.coerce.date(),
  toDate: z.coerce.date(),
  typeId: nonEmptyStringSchema.optional(),
  durationMinutes: z.number().int().min(5).max(480).optional(),
});

const slotSchema = z.object({
  startMinute: z.number(),
  endMinute: z.number(),
  serviceUnitId: z.string().nullable(),
  available: z.boolean(),
});

const availableSlotsResponseSchema = z.object({
  durationMinutes: z.number(),
  days: z.array(
    z.object({
      date: z.string(),
      weekday: z.number(),
      slots: z.array(slotSchema),
    })
  ),
});

const listAppointmentsSchema = z.object({
  limit: z.number().int().min(1).max(1000).default(25),
  offset: z.number().int().min(0).default(0),
  patientId: z.string().min(1).optional(),
  practitionerId: z.string().min(1).optional(),
  siteId: z.string().min(1).optional(),
  status: appointmentStatusSchema.optional(),
  fromDate: z.coerce.date().optional(),
  toDate: z.coerce.date().optional(),
  search: z.string().min(1).optional(),
  sortBy: z
    .enum(["scheduledAt", "createdAt", "updatedAt"])
    .default("scheduledAt"),
  sortDirection: z.enum(["asc", "desc"]).default("asc"),
});

const listAppointmentsResponseSchema = z.object({
  appointments: z.array(appointmentSchema),
  limit: z.number(),
  offset: z.number(),
  total: z.number(),
});

/** Milliseconds of slack: appointments may be booked up to 5 min in the past. */
const PAST_TOLERANCE_MS = 5 * 60_000;

/** Max appointment duration (480 min) — used to widen day-range queries. */
const MAX_DURATION_MINUTES = 480;

/** Max number of days per getAvailableSlots request. */
const MAX_SLOT_RANGE_DAYS = 14;

function dayBounds(day: Date): { dayStart: Date; dayEnd: Date } {
  const dayStart = new Date(day.getFullYear(), day.getMonth(), day.getDate());
  const dayEnd = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1);
  return { dayStart, dayEnd };
}

function requireOverridePermission(
  context: AuthenticatedContext,
  input: { override?: boolean; overrideReason?: string }
) {
  if (!input.override) {
    return;
  }
  if (!input.overrideReason) {
    throw new ORPCError("BAD_REQUEST", {
      message:
        "Proporciona overrideReason para omitir la validación de agenda.",
    });
  }
  return requirePermission(context, PERMISSIONS.APPOINTMENTS_OVERRIDE);
}

interface BookingValidationParams {
  durationMinutes: number;
  excludeAppointmentId?: string;
  patientId: string;
  practitionerId: string | null;
  scheduledAt: Date;
  siteId: string;
}

/**
 * Hard-block booking validation against schedules, blocks, and active
 * appointments. Pure reads — call inside a transaction so the re-check and the
 * insert are atomic. The patient-level overlap check always applies; the
 * schedule/block/practitioner checks only apply when a practitioner is set.
 */
async function collectBookingIssues(
  db: Pick<RbacDatabase, "select">,
  input: BookingValidationParams
): Promise<BookingIssue[]> {
  const { weekday, minute } = dateToWallClock(input.scheduledAt);
  const { dayStart, dayEnd } = dayBounds(input.scheduledAt);
  const issues: BookingIssue[] = [];

  // Patient-level overlap: a patient cannot hold two active appointments at once.
  const patientRows = (await db
    .select()
    .from(appointment)
    .where(
      and(
        eq(appointment.patientId, input.patientId),
        inArray(appointment.status, [...ACTIVE_APPOINTMENT_STATUSES]),
        input.excludeAppointmentId
          ? ne(appointment.id, input.excludeAppointmentId)
          : undefined,
        gte(
          appointment.scheduledAt,
          new Date(dayStart.getTime() - MAX_DURATION_MINUTES * 60_000)
        ),
        lt(appointment.scheduledAt, dayEnd)
      )
    )) as Array<{ scheduledAt: Date; durationMinutes: number }>;

  const requestedStartMs = input.scheduledAt.getTime();
  const requestedEndMs = requestedStartMs + input.durationMinutes * 60_000;
  const patientOverlap = patientRows.some((row) => {
    const startMs = new Date(row.scheduledAt).getTime();
    const endMs = startMs + row.durationMinutes * 60_000;
    return requestedStartMs < endMs && requestedEndMs > startMs;
  });
  if (patientOverlap) {
    issues.push({
      code: "patient_overlap",
      message:
        "El paciente ya tiene una cita activa que se solapa con este horario.",
    });
  }

  if (!input.practitionerId) {
    // Site-wide closures still block walk-in bookings without a practitioner.
    const siteBlockRows = (await db
      .select()
      .from(scheduleBlock)
      .where(
        and(
          eq(scheduleBlock.siteId, input.siteId),
          isNull(scheduleBlock.practitionerId),
          lt(scheduleBlock.startsAt, dayEnd),
          gt(scheduleBlock.endsAt, dayStart)
        )
      )) as Array<{ startsAt: Date; endsAt: Date; reason: string }>;

    const siteBlocks: NamedInterval[] = toDayIntervals(
      input.scheduledAt,
      siteBlockRows.map((row) => ({
        startsAt: new Date(row.startsAt),
        endsAt: new Date(row.endsAt),
      }))
    ).map((interval, index) => ({
      ...interval,
      label: siteBlockRows[index]?.reason,
    }));

    const blocked = siteBlocks.find((b) =>
      overlaps(
        { startMinute: minute, endMinute: minute + input.durationMinutes },
        b
      )
    );
    if (blocked) {
      issues.push({
        code: "blocked",
        message: `El horario está bloqueado${
          blocked.label ? `: ${blocked.label}` : ""
        } (${formatMinute(blocked.startMinute)}–${formatMinute(blocked.endMinute)}).`,
      });
    }
    return issues;
  }

  const scheduleRows = (await db
    .select()
    .from(practitionerSchedule)
    .where(
      and(
        eq(practitionerSchedule.practitionerId, input.practitionerId),
        eq(practitionerSchedule.siteId, input.siteId),
        eq(practitionerSchedule.weekday, weekday),
        lte(practitionerSchedule.effectiveFrom, input.scheduledAt),
        or(
          isNull(practitionerSchedule.effectiveTo),
          gt(practitionerSchedule.effectiveTo, input.scheduledAt)
        )
      )
    )) as Array<{
    weekday: number;
    startMinute: number;
    endMinute: number;
    slotMinutes: number;
    bufferMinutes: number;
    serviceUnitId: string | null;
  }>;

  const windows: ScheduleWindow[] = scheduleRows.map((row) => ({
    weekday: row.weekday,
    startMinute: row.startMinute,
    endMinute: row.endMinute,
    slotMinutes: row.slotMinutes,
    serviceUnitId: row.serviceUnitId,
    bufferMinutes: row.bufferMinutes,
  }));

  const blockRows = (await db
    .select()
    .from(scheduleBlock)
    .where(
      and(
        eq(scheduleBlock.siteId, input.siteId),
        or(
          isNull(scheduleBlock.practitionerId),
          eq(scheduleBlock.practitionerId, input.practitionerId)
        ),
        lt(scheduleBlock.startsAt, dayEnd),
        gt(scheduleBlock.endsAt, dayStart)
      )
    )) as Array<{ startsAt: Date; endsAt: Date; reason: string }>;

  const relevantBlocks = blockRows.filter(
    (row) => new Date(row.startsAt) < dayEnd && new Date(row.endsAt) > dayStart
  );

  const blocks: NamedInterval[] = toDayIntervals(
    input.scheduledAt,
    relevantBlocks.map((row) => ({
      startsAt: new Date(row.startsAt),
      endsAt: new Date(row.endsAt),
    }))
  ).map((interval, index) => ({
    ...interval,
    label: relevantBlocks[index]?.reason,
  }));

  const practitionerRows = (await db
    .select()
    .from(appointment)
    .where(
      and(
        eq(appointment.practitionerId, input.practitionerId),
        inArray(appointment.status, [...ACTIVE_APPOINTMENT_STATUSES]),
        input.excludeAppointmentId
          ? ne(appointment.id, input.excludeAppointmentId)
          : undefined,
        gte(
          appointment.scheduledAt,
          new Date(dayStart.getTime() - MAX_DURATION_MINUTES * 60_000)
        ),
        lt(appointment.scheduledAt, dayEnd)
      )
    )) as Array<{ scheduledAt: Date; durationMinutes: number; reason: string }>;

  const relevantPractitionerRows = practitionerRows.filter(
    (row) =>
      new Date(
        new Date(row.scheduledAt).getTime() + row.durationMinutes * 60_000
      ) > dayStart && new Date(row.scheduledAt) < dayEnd
  );

  const appointments: NamedInterval[] = toDayIntervals(
    input.scheduledAt,
    relevantPractitionerRows.map((row) => ({
      startsAt: new Date(row.scheduledAt),
      endsAt: new Date(
        new Date(row.scheduledAt).getTime() + row.durationMinutes * 60_000
      ),
    }))
  ).map((interval, index) => ({
    ...interval,
    label: relevantPractitionerRows[index]?.reason
      ? `la cita "${relevantPractitionerRows[index]?.reason}"`
      : undefined,
  }));

  issues.push(
    ...validateBookingWindow({
      weekday,
      startMinute: minute,
      durationMinutes: input.durationMinutes,
      windows,
      blocks,
      appointments,
    })
  );

  return issues;
}

function buildListWhere(input: z.infer<typeof listAppointmentsSchema>) {
  const conditions = [
    input.patientId ? eq(appointment.patientId, input.patientId) : undefined,
    input.practitionerId
      ? eq(appointment.practitionerId, input.practitionerId)
      : undefined,
    input.siteId ? eq(appointment.siteId, input.siteId) : undefined,
    input.status ? eq(appointment.status, input.status) : undefined,
    input.fromDate ? gte(appointment.scheduledAt, input.fromDate) : undefined,
    input.toDate ? lte(appointment.scheduledAt, input.toDate) : undefined,
    input.search
      ? or(
          like(appointment.reason, `%${input.search}%`),
          like(appointment.notes, `%${input.search}%`)
        )
      : undefined,
  ].filter((c) => c !== undefined);

  return conditions.length > 0 ? and(...conditions) : undefined;
}

const createAppointmentProcedure = permissionProcedure(
  PERMISSIONS.PATIENTS_WRITE
)
  .input(createAppointmentSchema)
  .use(
    patientScopedProcedure(
      PERMISSIONS.PATIENTS_WRITE,
      (input) => (input as z.infer<typeof createAppointmentSchema>).patientId
    )
  )
  .use(
    siteScopedProcedure(
      PERMISSIONS.PATIENTS_WRITE,
      (input) => (input as z.infer<typeof createAppointmentSchema>).siteId
    )
  )
  .output(appointmentSchema)
  .handler(async ({ context, input }) => {
    await requireOverridePermission(context, input);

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

    if (
      !input.override &&
      input.scheduledAt.getTime() < Date.now() - PAST_TOLERANCE_MS
    ) {
      throw new ORPCError("BAD_REQUEST", {
        message: "No se puede agendar una cita en el pasado.",
      });
    }

    const bookingParams = {
      patientId: input.patientId,
      practitionerId: input.practitionerId ?? null,
      siteId: input.siteId,
      scheduledAt: input.scheduledAt,
      durationMinutes,
    };

    const [created] = await context.db.transaction(async (tx) => {
      if (!input.override) {
        // SAFETY: collectBookingIssues only reads via db.select(); the drizzle
        // transaction handle exposes the same select shape as the full db.
        const issues = await collectBookingIssues(tx, bookingParams);
        if (issues.length > 0) {
          throw new ORPCError("CONFLICT", {
            message:
              "El horario solicitado no está disponible (hard-block de agenda).",
            data: { issues },
          });
        }
      }

      return tx
        .insert(appointment)
        .values({
          id: crypto.randomUUID(),
          patientId: input.patientId,
          practitionerId: input.practitionerId ?? null,
          siteId: input.siteId,
          serviceUnitId: input.serviceUnitId ?? null,
          typeId: input.typeId ?? null,
          scheduledAt: input.scheduledAt,
          durationMinutes,
          status: "scheduled",
          reason: input.reason,
          notes: input.notes ?? null,
          createdBy: context.session.user.id,
        })
        .returning();
    });

    if (!created) {
      throw new ORPCError("INTERNAL_SERVER_ERROR", {
        message: "Failed to create appointment.",
      });
    }

    if (input.override) {
      recordAuditEventSafe(context, {
        actionCode: "appointment.override",
        entityId: created.id,
        entityType: "appointment",
        patientId: input.patientId,
        reasonCode: input.overrideReason ?? null,
        resultCode: "success",
      });
    }

    // Recordatorio T-24h: si encolar falla, la cita igual quedó agendada
    // (el wrapper nunca lanza).
    await enqueueNotificationSafe(context, {
      appointmentId: created.id,
      kind: "appointment_reminder",
    });

    return created;
  });

const getAppointmentProcedure = permissionProcedure(PERMISSIONS.PATIENTS_READ)
  .input(getAppointmentSchema)
  .output(appointmentSchema)
  .handler(async ({ context, input }) => {
    const [found] = await context.db
      .select()
      .from(appointment)
      .where(eq(appointment.id, input.id))
      .limit(1);

    if (!found) {
      throw new ORPCError("NOT_FOUND", {
        message: "Appointment not found.",
      });
    }

    await requirePatientAccess(context, found.patientId, "read");
    await requireSiteAccess(context, found.siteId, PERMISSIONS.PATIENTS_READ);

    return found;
  });

const listAppointmentsProcedure = permissionProcedure(PERMISSIONS.PATIENTS_READ)
  .input(listAppointmentsSchema)
  .output(listAppointmentsResponseSchema)
  .handler(async ({ context, input }) => {
    await requireSiteOrPatientListScope(context, input, "read");

    const where = buildListWhere(input);
    const sortColumn = appointment[input.sortBy];
    const orderBy =
      input.sortDirection === "asc" ? asc(sortColumn) : desc(sortColumn);

    const [appointments, totalRows] = await Promise.all([
      context.db
        .select()
        .from(appointment)
        .where(where)
        .orderBy(orderBy)
        .limit(input.limit)
        .offset(input.offset),
      context.db.select({ value: count() }).from(appointment).where(where),
    ]);

    return {
      appointments,
      limit: input.limit,
      offset: input.offset,
      total: totalRows.at(0)?.value ?? 0,
    };
  });

/** Access + terminal-status guards shared by the update handler. */
async function requireAppointmentUpdatable(
  context: AuthenticatedContext,
  existing: typeof appointment.$inferSelect,
  data: Pick<z.infer<typeof updateAppointmentSchema>, "patientId" | "siteId">
) {
  await requirePatientAccess(context, existing.patientId, "write");
  await requireSiteAccess(context, existing.siteId, PERMISSIONS.PATIENTS_WRITE);

  if (data.patientId && data.patientId !== existing.patientId) {
    await requirePatientAccess(context, data.patientId, "write");
  }
  if (data.siteId && data.siteId !== existing.siteId) {
    await requireSiteAccess(context, data.siteId, PERMISSIONS.PATIENTS_WRITE);
  }

  if (["cancelled", "completed", "no-show"].includes(existing.status)) {
    throw new ORPCError("BAD_REQUEST", {
      message: `Cannot update a ${existing.status} appointment.`,
    });
  }
}

/**
 * ¿Cambió algo que el paciente conoce de su cita (hora, paciente o sede)? Un
 * update que reenvía los mismos valores no debe generar aviso de reprogramación.
 */
function scheduleActuallyChangedForNotifications(
  existing: typeof appointment.$inferSelect,
  data: { patientId?: string; scheduledAt?: Date; siteId?: string }
): boolean {
  return (
    (data.scheduledAt !== undefined &&
      data.scheduledAt.getTime() !== existing.scheduledAt.getTime()) ||
    (data.patientId !== undefined && data.patientId !== existing.patientId) ||
    (data.siteId !== undefined && data.siteId !== existing.siteId)
  );
}

function rescheduleInTransaction(
  context: AuthenticatedContext,
  params: BookingValidationParams,
  data: Record<string, unknown>,
  appointmentId: string
) {
  return context.db.transaction(async (tx) => {
    const found = await collectBookingIssues(tx, params);
    if (found.length > 0) {
      throw new ORPCError("CONFLICT", {
        message: "La nueva hora no está disponible (hard-block de agenda).",
        data: { issues: found },
      });
    }

    return tx
      .update(appointment)
      .set(data)
      .where(
        and(
          eq(appointment.id, appointmentId),
          notInArray(appointment.status, ["cancelled", "completed", "no-show"])
        )
      )
      .returning();
  });
}

/**
 * Sincroniza la bandeja de avisos tras un cambio de agenda de la cita: anula
 * todo lo pendiente y, si el cambio es real (otra hora, otro paciente o otra
 * sede), genera el aviso de reprogramación. Nunca tumba la operación que la
 * origina — los wrappers no lanzan.
 */
async function syncNotificationsAfterScheduleChange(
  context: AuthenticatedContext,
  appointmentId: string,
  changed: boolean
): Promise<void> {
  if (!changed) {
    return;
  }
  await cancelPendingNotificationsSafe(context, appointmentId);
  await enqueueNotificationSafe(context, {
    appointmentId,
    kind: "appointment_rescheduled",
  });
}

const updateAppointmentProcedure = permissionProcedure(
  PERMISSIONS.PATIENTS_WRITE
)
  .input(updateAppointmentSchema)
  .output(appointmentSchema)
  .handler(async ({ context, input }) => {
    const { id, override, overrideReason, ...data } = input;
    const hasUpdates = Object.values(data).some((v) => v !== undefined);

    if (!hasUpdates) {
      throw new ORPCError("BAD_REQUEST", {
        message: "No appointment fields were provided to update.",
      });
    }

    await requireOverridePermission(context, { override, overrideReason });

    const [existing] = await context.db
      .select()
      .from(appointment)
      .where(eq(appointment.id, id))
      .limit(1);

    if (!existing) {
      throw new ORPCError("NOT_FOUND", {
        message: "Appointment not found.",
      });
    }

    await requireAppointmentUpdatable(context, existing, data);

    const schedulingChanged = [
      data.scheduledAt,
      data.durationMinutes,
      data.patientId,
      data.practitionerId,
      data.siteId,
    ].some((v) => v !== undefined);

    /*
     * La bandeja de avisos solo se toca cuando algo que el paciente conoce
     * cambia DE VERDAD: reenviar el mismo horario generaría un aviso falso de
     * «cambio de horario». Cambiar paciente o sede invalida igualmente todo lo
     * pendiente (el aviso ya renderizado nombra al paciente anterior).
     */
    const scheduleActuallyChanged = scheduleActuallyChangedForNotifications(
      existing,
      data
    );

    if (schedulingChanged && !override) {
      if (
        data.scheduledAt &&
        data.scheduledAt.getTime() < Date.now() - PAST_TOLERANCE_MS
      ) {
        throw new ORPCError("BAD_REQUEST", {
          message: "No se puede reprogramar una cita al pasado.",
        });
      }

      const updatedRows = await rescheduleInTransaction(
        context,
        {
          patientId: data.patientId ?? existing.patientId,
          practitionerId:
            data.practitionerId === undefined
              ? existing.practitionerId
              : data.practitionerId,
          siteId: data.siteId ?? existing.siteId,
          scheduledAt: data.scheduledAt ?? existing.scheduledAt,
          durationMinutes: data.durationMinutes ?? existing.durationMinutes,
          excludeAppointmentId: id,
        },
        data,
        id
      );

      const [updated] = updatedRows;
      if (!updated) {
        throw new ORPCError("NOT_FOUND", {
          message: "Appointment not found.",
        });
      }

      /*
       * Reprogramación: el recordatorio viejo ya no aplica (otra hora) y el
       * paciente debe enterarse del cambio.
       */
      await syncNotificationsAfterScheduleChange(
        context,
        id,
        scheduleActuallyChanged
      );

      return updated;
    }

    const [updated] = await context.db
      .update(appointment)
      .set(data)
      .where(eq(appointment.id, id))
      .returning();

    if (!updated) {
      throw new ORPCError("NOT_FOUND", {
        message: "Appointment not found.",
      });
    }

    /*
     * Override: mismo tratamiento que la reprogramación común, cubriendo
     * también los cambios de paciente/sede que la rama común no ve.
     */
    await syncNotificationsAfterScheduleChange(
      context,
      id,
      scheduleActuallyChanged
    );

    if (override) {
      recordAuditEventSafe(context, {
        actionCode: "appointment.override",
        entityId: updated.id,
        entityType: "appointment",
        patientId: updated.patientId,
        reasonCode: overrideReason ?? null,
        resultCode: "success",
      });
    }

    return updated;
  });

const cancelAppointmentProcedure = permissionProcedure(
  PERMISSIONS.PATIENTS_WRITE
)
  .input(cancelAppointmentSchema)
  .output(appointmentSchema)
  .handler(async ({ context, input }) => {
    const [existing] = await context.db
      .select()
      .from(appointment)
      .where(eq(appointment.id, input.id))
      .limit(1);

    if (!existing) {
      throw new ORPCError("NOT_FOUND", {
        message: "Appointment not found.",
      });
    }

    await requirePatientAccess(context, existing.patientId, "write");
    await requireSiteAccess(
      context,
      existing.siteId,
      PERMISSIONS.PATIENTS_WRITE
    );

    if (existing.status === "cancelled") {
      throw new ORPCError("BAD_REQUEST", {
        message: "Appointment is already cancelled.",
      });
    }

    if (existing.status === "completed") {
      throw new ORPCError("BAD_REQUEST", {
        message: "Cannot cancel a completed appointment.",
      });
    }

    const [cancelled] = await context.db
      .update(appointment)
      .set({
        status: "cancelled",
        cancelledAt: new Date(),
        cancelledReason: input.cancelledReason,
      })
      .where(eq(appointment.id, input.id))
      .returning();

    if (!cancelled) {
      throw new ORPCError("NOT_FOUND", {
        message: "Appointment not found.",
      });
    }

    /*
     * El recordatorio de una cita cancelada no debe salir (decirle al paciente
     * que asista a algo que ya no existe) y el paciente debe enterarse de la
     * cancelación. Ninguna de las dos operaciones tumba la cancelación.
     */
    await cancelPendingNotificationsSafe(context, cancelled.id);
    await enqueueNotificationSafe(context, {
      appointmentId: cancelled.id,
      kind: "appointment_cancelled",
    });

    return cancelled;
  });

const checkInAppointmentProcedure = permissionProcedure(
  PERMISSIONS.PATIENTS_WRITE
)
  .input(appointmentIdSchema)
  .output(appointmentSchema)
  .handler(async ({ context, input }) => {
    const [existing] = await context.db
      .select()
      .from(appointment)
      .where(eq(appointment.id, input.id))
      .limit(1);

    if (!existing) {
      throw new ORPCError("NOT_FOUND", { message: "Appointment not found." });
    }

    await requirePatientAccess(context, existing.patientId, "write");
    await requireSiteAccess(
      context,
      existing.siteId,
      PERMISSIONS.PATIENTS_WRITE
    );

    if (existing.status !== "scheduled" && existing.status !== "confirmed") {
      throw new ORPCError("BAD_REQUEST", {
        message: `Cannot check in an appointment with status ${existing.status}.`,
      });
    }

    const [updated] = await context.db
      .update(appointment)
      .set({ status: "checked-in", checkedInAt: new Date() })
      .where(eq(appointment.id, input.id))
      .returning();

    if (!updated) {
      throw new ORPCError("NOT_FOUND", {
        message: "Appointment not found.",
      });
    }

    recordAuditEventSafe(context, {
      actionCode: "appointment.check_in",
      entityId: updated.id,
      entityType: "appointment",
      patientId: updated.patientId,
      resultCode: "success",
    });

    return updated;
  });

const markNoShowProcedure = permissionProcedure(PERMISSIONS.PATIENTS_WRITE)
  .input(markNoShowSchema)
  .output(appointmentSchema)
  .handler(async ({ context, input }) => {
    const [existing] = await context.db
      .select()
      .from(appointment)
      .where(eq(appointment.id, input.id))
      .limit(1);

    if (!existing) {
      throw new ORPCError("NOT_FOUND", { message: "Appointment not found." });
    }

    await requirePatientAccess(context, existing.patientId, "write");
    await requireSiteAccess(
      context,
      existing.siteId,
      PERMISSIONS.PATIENTS_WRITE
    );

    if (!["scheduled", "confirmed", "checked-in"].includes(existing.status)) {
      throw new ORPCError("BAD_REQUEST", {
        message: `Cannot mark an appointment with status ${existing.status} as no-show.`,
      });
    }

    const [updated] = await context.db
      .update(appointment)
      .set({ status: "no-show" })
      .where(eq(appointment.id, input.id))
      .returning();

    if (!updated) {
      throw new ORPCError("NOT_FOUND", { message: "Appointment not found." });
    }

    /*
     * La cita ya ocurrió (o no ocurrió): ningún aviso pendiente suyo sigue
     * teniendo sentido en la bandeja.
     */
    await cancelPendingNotificationsSafe(context, updated.id);

    recordAuditEventSafe(context, {
      actionCode: "appointment.no_show",
      entityId: updated.id,
      entityType: "appointment",
      patientId: updated.patientId,
      reasonCode: input.reason,
      resultCode: "success",
    });

    return updated;
  });

const completeAppointmentProcedure = permissionProcedure(
  PERMISSIONS.PATIENTS_WRITE
)
  .input(appointmentIdSchema)
  .output(appointmentSchema)
  .handler(async ({ context, input }) => {
    const [existing] = await context.db
      .select()
      .from(appointment)
      .where(eq(appointment.id, input.id))
      .limit(1);

    if (!existing) {
      throw new ORPCError("NOT_FOUND", { message: "Appointment not found." });
    }

    await requirePatientAccess(context, existing.patientId, "write");
    await requireSiteAccess(
      context,
      existing.siteId,
      PERMISSIONS.PATIENTS_WRITE
    );

    if (existing.status !== "checked-in" && existing.status !== "in-progress") {
      throw new ORPCError("BAD_REQUEST", {
        message: `Cannot complete an appointment with status ${existing.status}.`,
      });
    }

    const [updated] = await context.db
      .update(appointment)
      .set({ status: "completed" })
      .where(eq(appointment.id, input.id))
      .returning();

    if (!updated) {
      throw new ORPCError("NOT_FOUND", { message: "Appointment not found." });
    }

    // La atención terminó: ningún aviso pendiente de esta cita aplica ya.
    await cancelPendingNotificationsSafe(context, updated.id);

    recordAuditEventSafe(context, {
      actionCode: "appointment.complete",
      entityId: updated.id,
      entityType: "appointment",
      patientId: updated.patientId,
      resultCode: "success",
    });

    return updated;
  });

const confirmAppointmentProcedure = permissionProcedure(
  PERMISSIONS.PATIENTS_WRITE
)
  .input(appointmentIdSchema)
  .output(appointmentSchema)
  .handler(async ({ context, input }) => {
    const [existing] = await context.db
      .select()
      .from(appointment)
      .where(eq(appointment.id, input.id))
      .limit(1);

    if (!existing) {
      throw new ORPCError("NOT_FOUND", { message: "Appointment not found." });
    }

    await requirePatientAccess(context, existing.patientId, "write");
    await requireSiteAccess(
      context,
      existing.siteId,
      PERMISSIONS.PATIENTS_WRITE
    );

    if (existing.status !== "scheduled") {
      throw new ORPCError("BAD_REQUEST", {
        message: `Cannot confirm an appointment with status ${existing.status}.`,
      });
    }

    const [updated] = await context.db
      .update(appointment)
      .set({ status: "confirmed" })
      .where(eq(appointment.id, input.id))
      .returning();

    if (!updated) {
      throw new ORPCError("NOT_FOUND", { message: "Appointment not found." });
    }

    recordAuditEventSafe(context, {
      actionCode: "appointment.confirm",
      entityId: updated.id,
      entityType: "appointment",
      patientId: updated.patientId,
      resultCode: "success",
    });

    return updated;
  });

const startEncounterSchema = z.object({
  id: nonEmptyStringSchema,
  serviceUnitId: nonEmptyStringSchema,
  encounterClass: z.string().min(1).default("01"),
  careModality: z.string().min(1).default("01"),
});

/**
 * Abre la atención clínica desde la cita y la vincula en una sola transacción
 * (`appointment.encounter_id`), cerrando el circuito agenda → expediente.
 * Idempotente: si la cita ya tiene atención, devuelve la existente.
 */
const startEncounterAppointmentProcedure = permissionProcedure(
  PERMISSIONS.ENCOUNTERS_WRITE
)
  .input(startEncounterSchema)
  .output(
    z.object({
      encounterId: z.string(),
      appointmentId: z.string(),
    })
  )
  .handler(async ({ context, input }) => {
    const [existing] = await context.db
      .select()
      .from(appointment)
      .where(eq(appointment.id, input.id))
      .limit(1);

    if (!existing) {
      throw new ORPCError("NOT_FOUND", { message: "Appointment not found." });
    }

    await requirePatientAccess(context, existing.patientId, "write");
    await requireSiteAccess(
      context,
      existing.siteId,
      PERMISSIONS.ENCOUNTERS_WRITE
    );

    if (existing.encounterId) {
      return {
        encounterId: existing.encounterId,
        appointmentId: input.id,
      };
    }
    if (existing.status === "cancelled") {
      throw new ORPCError("BAD_REQUEST", {
        message: "La cita está cancelada.",
      });
    }

    const encounterId = crypto.randomUUID();

    await context.db.transaction(async (tx) => {
      await tx.insert(encounter).values({
        id: encounterId,
        patientId: existing.patientId,
        siteId: existing.siteId,
        serviceUnitId: input.serviceUnitId,
        encounterType: "clinical",
        encounterClass: input.encounterClass,
        careModality: input.careModality,
        reasonForVisit: existing.reason,
        startedAt: new Date(),
        status: "in-progress",
      });

      await tx
        .update(appointment)
        .set({ encounterId, status: "in-progress" })
        .where(eq(appointment.id, input.id));
    });

    recordAuditEventSafe(context, {
      actionCode: "appointment.start_encounter",
      entityType: "encounter",
      entityId: encounterId,
      patientId: existing.patientId,
      resultCode: "success",
    });

    return { encounterId, appointmentId: input.id };
  });

const getAvailableSlotsProcedure = permissionProcedure(
  PERMISSIONS.PATIENTS_READ
)
  .input(getAvailableSlotsSchema)
  .output(availableSlotsResponseSchema)
  .handler(async ({ context, input }) => {
    await requireSiteAccess(context, input.siteId, PERMISSIONS.PATIENTS_READ);

    const fromDate = input.fromDate;
    const toDate = input.toDate;
    const rangeDays = Math.floor(
      (dayBounds(toDate).dayEnd.getTime() -
        dayBounds(fromDate).dayStart.getTime()) /
        (24 * 60 * 60_000)
    );
    if (rangeDays > MAX_SLOT_RANGE_DAYS) {
      throw new ORPCError("BAD_REQUEST", {
        message: `El rango no puede exceder ${MAX_SLOT_RANGE_DAYS} días.`,
      });
    }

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

    const { dayStart: rangeStart } = dayBounds(fromDate);
    const { dayEnd: lastDayEnd } = dayBounds(toDate);

    const blockRows = (await context.db
      .select()
      .from(scheduleBlock)
      .where(
        and(
          eq(scheduleBlock.siteId, input.siteId),
          or(
            isNull(scheduleBlock.practitionerId),
            eq(scheduleBlock.practitionerId, input.practitionerId)
          ),
          lt(scheduleBlock.startsAt, lastDayEnd),
          gt(scheduleBlock.endsAt, rangeStart)
        )
      )) as Array<{
      practitionerId: string | null;
      startsAt: Date;
      endsAt: Date;
      reason: string;
    }>;

    const appointmentRows = (await context.db
      .select()
      .from(appointment)
      .where(
        and(
          eq(appointment.practitionerId, input.practitionerId),
          inArray(appointment.status, [...ACTIVE_APPOINTMENT_STATUSES]),
          gte(
            appointment.scheduledAt,
            new Date(rangeStart.getTime() - MAX_DURATION_MINUTES * 60_000)
          ),
          lt(appointment.scheduledAt, lastDayEnd)
        )
      )) as Array<{ scheduledAt: Date; durationMinutes: number }>;

    const days: Array<{
      date: string;
      weekday: number;
      slots: Array<{
        startMinute: number;
        endMinute: number;
        serviceUnitId: string | null;
        available: boolean;
      }>;
    }> = [];

    // One query for all weekdays in the range (avoids per-day round trips).
    const rangeWeekdays: number[] = [];
    for (
      let cursor = new Date(rangeStart);
      cursor < lastDayEnd;
      cursor.setDate(cursor.getDate() + 1)
    ) {
      const weekday = cursor.getDay();
      if (!rangeWeekdays.includes(weekday)) {
        rangeWeekdays.push(weekday);
      }
    }

    const allScheduleRows = await context.db
      .select()
      .from(practitionerSchedule)
      .where(
        and(
          eq(practitionerSchedule.practitionerId, input.practitionerId),
          eq(practitionerSchedule.siteId, input.siteId),
          inArray(practitionerSchedule.weekday, rangeWeekdays)
        )
      );
    const schedulesByWeekday = new Map<number, typeof allScheduleRows>();
    for (const row of allScheduleRows) {
      const list = schedulesByWeekday.get(row.weekday) ?? [];
      list.push(row);
      schedulesByWeekday.set(row.weekday, list);
    }

    for (
      let cursor = new Date(rangeStart);
      cursor < lastDayEnd;
      cursor.setDate(cursor.getDate() + 1)
    ) {
      const day = new Date(cursor);
      const weekday = day.getDay();

      const dayScheduleRows = (schedulesByWeekday.get(weekday) ?? []).filter(
        (row) =>
          row.effectiveFrom <= day &&
          (!row.effectiveTo || row.effectiveTo > day)
      );

      const slots = generateDaySlots({
        windows: dayScheduleRows.map((row) => ({
          weekday: row.weekday,
          startMinute: row.startMinute,
          endMinute: row.endMinute,
          slotMinutes: row.slotMinutes,
          serviceUnitId: row.serviceUnitId,
          bufferMinutes: row.bufferMinutes,
        })),
        blocks: toDayIntervals(
          day,
          blockRows.map((row) => ({
            startsAt: new Date(row.startsAt),
            endsAt: new Date(row.endsAt),
          }))
        ),
        appointments: toDayIntervals(
          day,
          appointmentRows.map((row) => ({
            startsAt: new Date(row.scheduledAt),
            endsAt: new Date(
              new Date(row.scheduledAt).getTime() + row.durationMinutes * 60_000
            ),
          }))
        ),
        durationMinutes,
      });

      days.push({
        date: `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`,
        weekday,
        slots,
      });
    }

    return { durationMinutes, days };
  });

export interface AppointmentsRouter extends Record<string, AnyRouter> {
  cancel: typeof cancelAppointmentProcedure;
  checkIn: typeof checkInAppointmentProcedure;
  complete: typeof completeAppointmentProcedure;
  confirm: typeof confirmAppointmentProcedure;
  create: typeof createAppointmentProcedure;
  get: typeof getAppointmentProcedure;
  getAvailableSlots: typeof getAvailableSlotsProcedure;
  list: typeof listAppointmentsProcedure;
  markNoShow: typeof markNoShowProcedure;
  startEncounter: typeof startEncounterAppointmentProcedure;
  update: typeof updateAppointmentProcedure;
}

export const appointmentsRouter: AppointmentsRouter = {
  cancel: cancelAppointmentProcedure,
  checkIn: checkInAppointmentProcedure,
  complete: completeAppointmentProcedure,
  confirm: confirmAppointmentProcedure,
  create: createAppointmentProcedure,
  get: getAppointmentProcedure,
  getAvailableSlots: getAvailableSlotsProcedure,
  list: listAppointmentsProcedure,
  markNoShow: markNoShowProcedure,
  startEncounter: startEncounterAppointmentProcedure,
  update: updateAppointmentProcedure,
};
