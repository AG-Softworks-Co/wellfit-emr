import type { AnyRouter } from "@orpc/server";
import { ORPCError } from "@orpc/server";
import { appointment } from "@wellfit-emr/db/schema/clinical";
import {
  availabilitySchedule,
  availabilitySlot,
  scheduleException,
} from "@wellfit-emr/db/schema/scheduling";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  gte,
  like,
  lte,
  ne,
  or,
  type SQL,
} from "drizzle-orm";
import { z } from "zod";

import type { Context } from "../context";
import {
  DEFAULT_CANCELLATION_LEAD_MINUTES,
  decideSlotRelease,
} from "../scheduling/slot-release";
import { recordAuditEventSafe } from "../security/audit";
import {
  requirePatientAccess,
  requireSiteAccess,
  requireSiteOrPatientListScope,
} from "../security/authorize";
import { PERMISSIONS } from "../security/permissions";
import {
  patientScopedProcedure,
  permissionProcedure,
  siteScopedProcedure,
} from "../security/procedures";

const nonEmptyStringSchema = z.string().min(1);
const optionalNullableStringSchema = z.string().min(1).nullable().optional();

const appointmentStatusSchema = z.enum([
  "scheduled",
  "confirmed",
  "arrived",
  "cancelled",
  "completed",
  "no-show",
]);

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
  scheduledAt: z.coerce.date(),
  durationMinutes: z.number().int().min(5).max(480).default(30),
  reason: nonEmptyStringSchema,
  notes: optionalNullableStringSchema,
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
  /** Bloqueo optimista: sello `updatedAt` que el cliente tenía a la vista. */
  expectedUpdatedAt: z.coerce.date().optional(),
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

const checkConflictsSchema = z.object({
  practitionerId: nonEmptyStringSchema,
  scheduledAt: z.coerce.date(),
  durationMinutes: z.number().int().min(5).max(480).default(30),
  excludeAppointmentId: z.string().min(1).optional(),
  patientId: z.string().min(1).optional(),
  siteId: z.string().min(1).optional(),
});

const conflictSchema = z.object({
  appointmentId: z.string(),
  scheduledAt: z.date(),
  durationMinutes: z.number(),
  reason: z.string(),
});

const checkConflictsResponseSchema = z.object({
  hasConflict: z.boolean(),
  conflicts: z.array(conflictSchema),
});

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
    const [created] = await context.db
      .insert(appointment)
      .values({
        ...input,
        id: crypto.randomUUID(),
        status: "scheduled",
        createdBy: context.session.user.id,
      })
      .returning();

    if (!created) {
      throw new ORPCError("INTERNAL_SERVER_ERROR", {
        message: "Failed to create appointment.",
      });
    }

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

const updateAppointmentProcedure = permissionProcedure(
  PERMISSIONS.PATIENTS_WRITE
)
  .input(updateAppointmentSchema)
  .output(appointmentSchema)
  .handler(async ({ context, input }) => {
    const { id, ...data } = input;
    const hasUpdates = Object.values(data).some((v) => v !== undefined);

    if (!hasUpdates) {
      throw new ORPCError("BAD_REQUEST", {
        message: "No appointment fields were provided to update.",
      });
    }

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

    await requirePatientAccess(context, existing.patientId, "write");
    await requireSiteAccess(
      context,
      existing.siteId,
      PERMISSIONS.PATIENTS_WRITE
    );

    if (data.patientId && data.patientId !== existing.patientId) {
      await requirePatientAccess(context, data.patientId, "write");
    }
    if (data.siteId && data.siteId !== existing.siteId) {
      await requireSiteAccess(context, data.siteId, PERMISSIONS.PATIENTS_WRITE);
    }

    if (existing.status === "cancelled" || existing.status === "completed") {
      throw new ORPCError("BAD_REQUEST", {
        message: `Cannot update a ${existing.status} appointment.`,
      });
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

    return updated;
  });

/**
 * Reune lo que la politica necesita saber del cupo que ocupaba la cita: cuando
 * empieza, con cuanta antelacion exige republicar su parrilla, si esa parrilla
 * sigue activa y si una excepcion cubre la franja.
 *
 * Una cita de sobrecupo no tiene cupo asociado: no hay nada que republicar y
 * se responde con una decision neutra para que la salida sea siempre uniforme.
 */
async function resolveSlotRelease(
  context: Context,
  appointmentId: string
): Promise<{
  decision: ReturnType<typeof decideSlotRelease> & { slotId: string | null };
}> {
  const now = new Date();

  const [slot] = await context.db
    .select({
      practitionerId: availabilitySlot.practitionerId,
      slotId: availabilitySlot.id,
      scheduleStatus: availabilitySchedule.status,
      leadMinutes: availabilitySchedule.cancellationLeadMinutes,
      startAt: availabilitySlot.startAt,
    })
    .from(availabilitySlot)
    .leftJoin(
      availabilitySchedule,
      eq(availabilitySlot.scheduleId, availabilitySchedule.id)
    )
    .where(eq(availabilitySlot.appointmentId, appointmentId))
    .limit(1);

  if (!slot) {
    return {
      decision: {
        action: "retire" as const,
        message:
          "La cita se canceló. No había cupo de agenda que devolver: era un sobrecupo.",
        minutesUntilSlot: 0,
        reason: "already_started" as const,
        slotId: null,
      },
    };
  }

  const [blocking] = await context.db
    .select({ exceptionId: scheduleException.id })
    .from(scheduleException)
    .where(
      and(
        eq(scheduleException.status, "active"),
        eq(scheduleException.practitionerId, slot.practitionerId),
        lte(scheduleException.startAt, slot.startAt),
        gt(scheduleException.endAt, slot.startAt)
      )
    )
    .limit(1);

  return {
    decision: {
      ...decideSlotRelease({
        leadMinutes: slot.leadMinutes ?? DEFAULT_CANCELLATION_LEAD_MINUTES,
        now,
        practitionerAvailable: !blocking,
        scheduleActive: (slot.scheduleStatus ?? "active") === "active",
        slotStartAt: slot.startAt,
      }),
      slotId: slot.slotId,
    },
  };
}

const cancelAppointmentProcedure = permissionProcedure(
  PERMISSIONS.PATIENTS_WRITE
)
  .input(cancelAppointmentSchema)
  .output(
    appointmentSchema.extend({
      /** Que paso con el cupo: se republico o se retiro, y por que. */
      slotRelease: z.object({
        action: z.enum(["republish", "retire"]),
        message: z.string(),
        minutesUntilSlot: z.number(),
        reason: z.string(),
        /**
         * El cupo que ocupaba la cita. Es lo que permite preguntar a quien
         * espera si le sirve: un cupo retirado no se publica, pero sí se puede
         * ofrecer por teléfono a alguien de la lista.
         */
        slotId: z.string().nullable(),
      }),
    })
  )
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

    if (
      input.expectedUpdatedAt &&
      existing.updatedAt.getTime() !== input.expectedUpdatedAt.getTime()
    ) {
      throw new ORPCError("CONFLICT", {
        message:
          "Otro usuario modificó esta cita mientras la tenía abierta. Se recargaron los datos: revise el estado actual antes de repetir la acción.",
      });
    }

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

    const release = await resolveSlotRelease(context, input.id);

    const cancelled = await context.db.transaction(async (tx) => {
      const [row] = await tx
        .update(appointment)
        .set({
          status: "cancelled",
          cancelledAt: new Date(),
          cancelledReason: input.cancelledReason,
        })
        .where(eq(appointment.id, input.id))
        .returning();

      /*
       * El cupo se desliga siempre de la cita cancelada; lo que decide la
       * politica es si vuelve al publico (`available`) o queda retirado
       * (`closed`). Retirarlo evita que la agenda ofrezca una consulta que
       * nadie va a alcanzar a tomar.
       */
      await tx
        .update(availabilitySlot)
        .set({
          status:
            release.decision.action === "republish" ? "available" : "closed",
          appointmentId: null,
          patientId: null,
        })
        .where(eq(availabilitySlot.appointmentId, input.id));

      return row;
    });

    if (!cancelled) {
      throw new ORPCError("NOT_FOUND", {
        message: "Appointment not found.",
      });
    }

    recordAuditEventSafe(context, {
      actionCode: "scheduling.appointment.cancel",
      entityType: "appointment",
      entityId: input.id,
      patientId: existing.patientId,
      resultCode: "success",
    });

    return { ...cancelled, slotRelease: release.decision };
  });

const checkConflictsProcedure = permissionProcedure(PERMISSIONS.PATIENTS_READ)
  .input(checkConflictsSchema)
  .output(checkConflictsResponseSchema)
  .handler(async ({ context, input }) => {
    await requireSiteOrPatientListScope(context, input, "read");

    const requestedStart = input.scheduledAt.getTime();
    const requestedEnd = requestedStart + input.durationMinutes * 60_000;

    let scopeCondition: SQL | undefined;
    if (input.siteId) {
      scopeCondition = eq(appointment.siteId, input.siteId);
    } else if (input.patientId) {
      scopeCondition = eq(appointment.patientId, input.patientId);
    }

    const existingAppointments = await context.db
      .select()
      .from(appointment)
      .where(
        and(
          eq(appointment.practitionerId, input.practitionerId),
          eq(appointment.status, "scheduled"),
          input.excludeAppointmentId
            ? ne(appointment.id, input.excludeAppointmentId)
            : undefined,
          scopeCondition
        )
      );

    const conflicts = existingAppointments
      .filter((a) => {
        if (input.excludeAppointmentId && a.id === input.excludeAppointmentId) {
          return false;
        }

        const existingStart = a.scheduledAt.getTime();
        const existingEnd = existingStart + a.durationMinutes * 60_000;

        return requestedStart < existingEnd && requestedEnd > existingStart;
      })
      .map((a) => ({
        appointmentId: a.id,
        scheduledAt: a.scheduledAt,
        durationMinutes: a.durationMinutes,
        reason: a.reason,
      }));

    return {
      hasConflict: conflicts.length > 0,
      conflicts,
    };
  });

export interface AppointmentsRouter extends Record<string, AnyRouter> {
  cancel: typeof cancelAppointmentProcedure;
  checkConflicts: typeof checkConflictsProcedure;
  create: typeof createAppointmentProcedure;
  get: typeof getAppointmentProcedure;
  list: typeof listAppointmentsProcedure;
  update: typeof updateAppointmentProcedure;
}

export const appointmentsRouter: AppointmentsRouter = {
  cancel: cancelAppointmentProcedure,
  checkConflicts: checkConflictsProcedure,
  create: createAppointmentProcedure,
  get: getAppointmentProcedure,
  list: listAppointmentsProcedure,
  update: updateAppointmentProcedure,
};
