import { appointment } from "@ibt-his-platform/db/schema/clinical";
import { availabilitySlot } from "@ibt-his-platform/db/schema/scheduling";
import type { AnyRouter } from "@orpc/server";
import { ORPCError } from "@orpc/server";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  isNull,
  like,
  lt,
  lte,
  ne,
  notInArray,
  or,
  type SQL,
} from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../context";
import {
  cancelPendingNotificationsSafe,
  enqueueNotificationSafe,
} from "../notifications/enqueue";
import { appointmentNoteWarning } from "../scheduling/appointment-boundary";
import {
  type BookingClash,
  type BookingDecision,
  isBookingError,
  overlaps,
  validateBooking,
} from "../scheduling/extemporaneous-booking";
import { resolveSlotRelease } from "../scheduling/resolve-slot-release";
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
  visitType: z.string().nullable(),
  bookingOrigin: z.string(),
  extemporaneousReason: z.string().nullable(),
  seriesId: z.string().nullable(),
  seriesIndex: z.number().nullable(),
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
  /**
   * Motivo de registro fuera de parrilla, si lo es.
   *
   * Opcional en el esquema y exigido por la regla: quien cita sobre un cupo
   * publicado no tiene que declarar nada, y quien cita fuera recibe del dominio
   * un mensaje que explica qué falta — no un «Input validation failed».
   */
  extemporaneousReason: optionalNullableStringSchema,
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

/**
 * Deja constancia cuando una nota de cita parece llevar datos clinicos (R—01).
 *
 * No impide guardar. Sirve para que la frontera sea medible: si se cruza a
 * menudo, el problema no es quien escribe sino que la atencion no esta a mano
 * cuando hace falta, y eso solo se ve contando.
 */
function auditNoteBoundary(
  context: Parameters<typeof recordAuditEventSafe>[0],
  options: { appointmentId: string; notes: string | null; patientId: string }
): void {
  const warning = appointmentNoteWarning(options.notes ?? null);
  if (!warning) {
    return;
  }
  recordAuditEventSafe(context, {
    actionCode: "scheduling.appointment.clinical_note_detected",
    entityId: options.appointmentId,
    entityType: "appointment",
    patientId: options.patientId,
    reasonCode: warning.signals.map((signal) => signal.code).join(","),
    // La cita se guarda: el evento registra que la frontera se cruzo, no que la
    // operacion fallara.
    resultCode: "success",
  });
}

/**
 * Revisa una nota antes de guardarla.
 *
 * La UI la consulta para avisar en el sitio donde se escribe. Es una lectura:
 * no cambia el contrato de escritura de la cita ni obliga a nada.
 */
const checkNoteBoundaryProcedure = permissionProcedure(
  PERMISSIONS.PATIENTS_READ
)
  .input(z.object({ notes: z.string().nullish() }))
  .output(
    z.object({
      signals: z.array(
        z.object({
          belongsTo: z.string(),
          code: z.string(),
          match: z.string(),
        })
      ),
      warning: z.string().nullable(),
    })
  )
  .handler(({ input }) => {
    const result = appointmentNoteWarning(input.notes ?? null);
    return {
      signals: result?.signals ?? [],
      warning: result?.message ?? null,
    };
  });

/**
 * Arma el contexto de la regla y la aplica.
 *
 * La regla es pura y vive en `scheduling/extemporaneous-booking.ts`; esto es lo
 * unico que necesita base: quien esta ocupado a esa hora, y si hay un cupo
 * publicado que cubra la franja.
 */
async function decideBooking(
  db: Db,
  request: {
    durationMinutes: number;
    patientId: string;
    practitionerId: string | null;
    reason: string | null;
    scheduledAt: Date;
    siteId: string;
  }
): Promise<BookingDecision> {
  const dayStart = new Date(request.scheduledAt);
  dayStart.setHours(0, 0, 0, 0);
  const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60_000);

  /*
    Se traen las citas del dia y se cruzan en memoria en vez de pedirle el
    solape a SQL. Son decenas de filas, y la aritmetica de intervalos escrita
    en un `where` es justo donde se cuela el error de un minuto que nadie ve:
    aqui la comprueba `overlaps`, que tiene sus propias pruebas.

    Las canceladas y las no presentadas no cuentan: liberaron el rato.
  */
  const sameDay = await db
    .select({
      appointmentId: appointment.id,
      durationMinutes: appointment.durationMinutes,
      patientId: appointment.patientId,
      practitionerId: appointment.practitionerId,
      scheduledAt: appointment.scheduledAt,
    })
    .from(appointment)
    .where(
      and(
        gte(appointment.scheduledAt, dayStart),
        lt(appointment.scheduledAt, dayEnd),
        notInArray(appointment.status, ["cancelled", "no-show"])
      )
    );

  const wanted = {
    durationMinutes: request.durationMinutes,
    scheduledAt: request.scheduledAt,
  };

  const clashes: BookingClash[] = [];
  for (const row of sameDay) {
    if (!overlaps(wanted, row)) {
      continue;
    }
    if (
      request.practitionerId &&
      row.practitionerId === request.practitionerId
    ) {
      clashes.push({
        appointmentId: row.appointmentId,
        scheduledAt: row.scheduledAt,
        whose: "practitioner",
      });
    } else if (row.patientId === request.patientId) {
      clashes.push({
        appointmentId: row.appointmentId,
        scheduledAt: row.scheduledAt,
        whose: "patient",
      });
    }
  }

  /*
    Un cupo cuenta si esta publicado, disponible y empieza exactamente cuando
    empieza la cita. Aceptar «dentro de la franja» convertiria un cupo de las
    09:00 en permiso para citar a las 09:07 y la parrilla dejaria de cuadrar.
  */
  const [publishedSlot] = await db
    .select({ slotId: availabilitySlot.id })
    .from(availabilitySlot)
    .where(
      and(
        eq(availabilitySlot.siteId, request.siteId),
        eq(availabilitySlot.startAt, request.scheduledAt),
        eq(availabilitySlot.status, "available"),
        request.practitionerId
          ? eq(availabilitySlot.practitionerId, request.practitionerId)
          : isNull(availabilitySlot.practitionerId)
      )
    )
    .limit(1);

  const result = validateBooking({
    clashes,
    matchesPublishedSlot: Boolean(publishedSlot),
    reason: request.reason,
  });

  if (isBookingError(result)) {
    throw new ORPCError(
      result.code === "PRACTITIONER_CLASH" || result.code === "PATIENT_CLASH"
        ? "CONFLICT"
        : "BAD_REQUEST",
      { message: result.message }
    );
  }

  return result;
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
    /*
      Esta puerta rodeaba la agenda entera. Se ejercito con una peticion real y
      dejaba citar a dos pacientes a las 09:00 con el mismo medico, en un dia
      sin parrilla ninguna. No se cierra —registrar a posteriori una cita
      pactada por telefono es operacion diaria— pero pasa por la misma regla
      que todo lo demas.
    */
    const decision = await decideBooking(context.db, {
      durationMinutes: input.durationMinutes,
      patientId: input.patientId,
      practitionerId: input.practitionerId ?? null,
      reason: input.extemporaneousReason ?? null,
      scheduledAt: input.scheduledAt,
      siteId: input.siteId,
    });

    const [created] = await context.db
      .insert(appointment)
      .values({
        ...input,
        bookingOrigin: decision.origin,
        createdBy: context.session.user.id,
        extemporaneousReason: decision.reason,
        id: crypto.randomUUID(),
        status: "scheduled",
      })
      .returning();

    if (!created) {
      throw new ORPCError("INTERNAL_SERVER_ERROR", {
        message: "Failed to create appointment.",
      });
    }

    auditNoteBoundary(context, {
      appointmentId: created.id,
      notes: created.notes,
      patientId: created.patientId,
    });

    /*
      Un registro fuera de parrilla deja acta. Es la diferencia entre un hecho
      declarado y un atajo silencioso: quien revise por que un profesional
      atendio a doce con hueco para diez tiene la respuesta, con nombre y hora.
    */
    if (decision.origin === "extemporaneous") {
      recordAuditEventSafe(context, {
        actionCode: "scheduling.appointment.extemporaneous",
        entityId: created.id,
        entityType: "appointment",
        patientId: created.patientId,
        reasonCode: decision.reason,
        resultCode: "success",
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

    if (data.notes !== undefined) {
      auditNoteBoundary(context, {
        appointmentId: updated.id,
        notes: updated.notes,
        patientId: updated.patientId,
      });
    }

    return updated;
  });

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

    /*
     * El recordatorio pendiente deja de aplicar: mandarlo seria decirle al
     * paciente que asista a algo que ya no existe. Y en su lugar se le avisa de
     * la cancelacion, que es lo que si necesita saber.
     */
    await cancelPendingNotificationsSafe(context, input.id);
    await enqueueNotificationSafe(context, {
      appointmentId: input.id,
      kind: "appointment_cancelled",
    });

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
  checkNoteBoundary: typeof checkNoteBoundaryProcedure;
  create: typeof createAppointmentProcedure;
  get: typeof getAppointmentProcedure;
  list: typeof listAppointmentsProcedure;
  update: typeof updateAppointmentProcedure;
}

export const appointmentsRouter: AppointmentsRouter = {
  cancel: cancelAppointmentProcedure,
  checkConflicts: checkConflictsProcedure,
  checkNoteBoundary: checkNoteBoundaryProcedure,
  create: createAppointmentProcedure,
  get: getAppointmentProcedure,
  list: listAppointmentsProcedure,
  update: updateAppointmentProcedure,
};
