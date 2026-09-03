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
import {
  DEFAULT_MAX_OVERBOOKINGS_PER_DAY,
  evaluateOverbooking,
} from "../scheduling/overbooking-policy";
import {
  MAX_OCCURRENCES,
  RECURRENCE_CADENCES,
  type RecurrenceCadence,
  recurrenceDates,
} from "../scheduling/recurrence";
import {
  DEFAULT_CANCELLATION_LEAD_MINUTES,
  decideSlotRelease,
  type SlotReleaseDecision,
} from "../scheduling/slot-release";
import { type VisitType, visitTypeSchema } from "../scheduling/visit-type";
import { candidatesForSlot, type WaitlistEntry } from "../scheduling/waitlist";
import {
  loadWaitlistEntries,
  MAX_RELEASE_CANDIDATES,
  rowToWaitlistEntry,
  toWaitlistEntryDisplay,
  type WaitlistEntryDisplay,
  waitlistEntrySchema,
} from "../scheduling/waitlist-entries";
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

/**
 * Tope compartido de texto libre en la agenda: motivo y notas aceptan lo mismo
 * en `create`, `update` y `bookSeries` (500 caracteres bastan para el
 * mostrador y evitan notas kilométricas que rompen el comprobante).
 */
const appointmentReasonSchema = z.string().min(1).max(500);
const appointmentNotesSchema = z.string().min(1).max(500).nullable().optional();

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
  visitType: z.string().nullable(),
  seriesId: z.string().nullable(),
  seriesIndex: z.number().nullable(),
  isOverbook: z.number(),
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
  reason: appointmentReasonSchema,
  notes: appointmentNotesSchema,
  visitType: visitTypeSchema.nullable().optional(),
  override: z.boolean().optional(),
  overrideReason: nonEmptyStringSchema.optional(),
});

const updateAppointmentSchema = z
  .object({
    durationMinutes: z.number().int().min(5).max(480).optional(),
    encounterId: z.string().min(1).nullable().optional(),
    /**
     * Concurrencia optimista sin columna de versión: si el cliente envía el
     * `updatedAt` que leyó y la fila cambió desde entonces, se rechaza con
     * CONFLICT en vez de pisar la escritura ajena. Solo se comprueba cuando
     * se envía; los clientes que no lo mandan conservan el comportamiento
     * actual (último en escribir gana).
     */
    expectedUpdatedAt: z.coerce.date().optional(),
    notes: appointmentNotesSchema,
    patientId: nonEmptyStringSchema.optional(),
    practitionerId: z.string().min(1).nullable().optional(),
    reason: appointmentReasonSchema.optional(),
    scheduledAt: z.coerce.date().optional(),
    serviceUnitId: z.string().min(1).nullable().optional(),
    siteId: nonEmptyStringSchema.optional(),
    typeId: nonEmptyStringSchema.nullable().optional(),
    visitType: visitTypeSchema.nullable().optional(),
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
export const PAST_TOLERANCE_MS = 5 * 60_000;

/** Max appointment duration (480 min) — used to widen day-range queries. */
const MAX_DURATION_MINUTES = 480;

/** Max number of days per getAvailableSlots request. */
const MAX_SLOT_RANGE_DAYS = 14;

function dayBounds(day: Date): { dayStart: Date; dayEnd: Date } {
  const dayStart = new Date(day.getFullYear(), day.getMonth(), day.getDate());
  const dayEnd = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1);
  return { dayStart, dayEnd };
}

export function requireOverridePermission(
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
 * Fechas objetivo de una serie + duración efectiva, compartido por
 * `previewSeries` (dry-run) y `bookSeries` (reserva): la duración se resuelve
 * igual, el gate de pasado es el mismo y las fechas salen del mismo
 * `recurrenceDates` con su `seriesIndex` (1-based). Lo que difiere —validar
 * cada fecha contra el motor o reservarla— lo hace cada endpoint.
 */
export interface SeriesTargetsInput {
  cadence: RecurrenceCadence;
  durationMinutes?: number;
  occurrences: number;
  startAt: Date;
  typeId?: string | null;
}

export async function resolveSeriesTargets(
  db: Pick<RbacDatabase, "select">,
  input: SeriesTargetsInput
): Promise<{
  durationMinutes: number;
  occurrences: Array<{ scheduledAt: Date; seriesIndex: number }>;
}> {
  const durationMinutes = await resolveAppointmentDuration(db, input);

  if (input.startAt.getTime() < Date.now() - PAST_TOLERANCE_MS) {
    throw new ORPCError("BAD_REQUEST", {
      message: "La serie no puede empezar en el pasado.",
    });
  }

  const targets = recurrenceDates(
    input.startAt,
    input.cadence,
    input.occurrences
  );
  return {
    durationMinutes,
    occurrences: targets.map((scheduledAt, index) => ({
      scheduledAt,
      seriesIndex: index + 1,
    })),
  };
}

/**
 * Mensajes genéricos por código para las superficies de serie (`previewSeries`
 * y ocurrencias `failed` de `bookSeries`): los mensajes del motor incluyen la
 * etiqueta del ocupante (`Solapa con la cita "…"`) y esa cita puede ser de OTRO
 * paciente — mostrarla filtraría PHI a quien solo tiene acceso al paciente de
 * la serie. Se sanitiza en esta frontera; `schedule-engine.ts` no se toca
 * porque sus mensajes detallados los usan superficies preexistentes
 * (`availability.search` no expone mensajes; `create`/`update` devuelven el
 * detalle a quien ya pasó el hard-block de su propio paciente).
 */
const SERIES_SAFE_ISSUE_MESSAGES: Record<BookingIssue["code"], string> = {
  blocked: "Esa franja está bloqueada.",
  buffer: "Esa franja no respeta el tiempo de preparación.",
  no_schedule: "El profesional no tiene horario ese día.",
  outside_schedule: "Esa hora está fuera del horario de atención.",
  overlap: "Esa franja ya está ocupada.",
  patient_overlap: "El paciente ya tiene otra cita en ese horario.",
};

export function sanitizeIssueForSeriesDisplay(issue: {
  code: string;
  message: string;
}): { code: string; message: string } {
  const safe =
    SERIES_SAFE_ISSUE_MESSAGES[
      issue.code as keyof typeof SERIES_SAFE_ISSUE_MESSAGES
    ];
  return {
    code: issue.code,
    message: safe ?? "Esa fecha no tiene cupo disponible.",
  };
}

/**
 * Duración efectiva de la cita: la explícita, o el default del tipo.
 */
export async function resolveAppointmentDuration(
  db: Pick<RbacDatabase, "select">,
  input: { durationMinutes?: number; typeId?: string | null }
): Promise<number> {
  if (input.typeId) {
    const [type] = (await db
      .select()
      .from(appointmentType)
      .where(eq(appointmentType.id, input.typeId))
      .limit(1)) as Array<{
      active: boolean | null;
      defaultDurationMinutes: number;
    }>;
    if (!type?.active) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Tipo de cita no válido.",
      });
    }
    return input.durationMinutes ?? type.defaultDurationMinutes;
  }
  return input.durationMinutes ?? 30;
}

/**
 * Sobrecupos activos del profesional en la sede para el día local de `day`:
 * citas activas que consumieron el tope (`isOverbook = 1`, fijado solo por el
 * servidor). Filtra por columna a propósito: la marca anterior en notas
 * (`Sobrecupo: …`) era forjable desde cualquier campo de texto libre y
 * desapareció — el motivo queda en la auditoría `appointment.override`.
 */
export async function countOverbookingsToday(
  db: Pick<RbacDatabase, "select">,
  practitionerId: string,
  siteId: string,
  day: Date,
  excludeAppointmentId?: string
): Promise<number> {
  const { dayStart, dayEnd } = dayBounds(day);
  const [row] = (await db
    .select({ value: count() })
    .from(appointment)
    .where(
      and(
        eq(appointment.practitionerId, practitionerId),
        eq(appointment.siteId, siteId),
        inArray(appointment.status, [...ACTIVE_APPOINTMENT_STATUSES]),
        gte(appointment.scheduledAt, dayStart),
        lt(appointment.scheduledAt, dayEnd),
        eq(appointment.isOverbook, 1),
        excludeAppointmentId
          ? ne(appointment.id, excludeAppointmentId)
          : undefined
      )
    )) as Array<{ value: number }>;
  return row?.value ?? 0;
}

/**
 * Tope diario de sobrecupo a nivel de DÍA (para el diálogo del drawer): si el
 * profesional tiene parrilla ese weekday en la sede, el mínimo de sus topes;
 * si no tiene, no hay jornada sobre la que abrir sobrecupos.
 */
export async function resolveDayOverbookingLimit(
  db: Pick<RbacDatabase, "select">,
  practitionerId: string,
  siteId: string,
  day: Date
): Promise<{ maxPerDay: number; scheduleExists: boolean }> {
  const rows = (await db
    .select({
      overbookingLimitPerDay: practitionerSchedule.overbookingLimitPerDay,
    })
    .from(practitionerSchedule)
    .where(
      and(
        eq(practitionerSchedule.practitionerId, practitionerId),
        eq(practitionerSchedule.siteId, siteId),
        eq(practitionerSchedule.weekday, day.getDay()),
        lte(practitionerSchedule.effectiveFrom, day),
        or(
          isNull(practitionerSchedule.effectiveTo),
          gt(practitionerSchedule.effectiveTo, day)
        )
      )
    )
    .limit(50)) as Array<{ overbookingLimitPerDay: number | null }>;
  if (rows.length === 0) {
    return {
      maxPerDay: DEFAULT_MAX_OVERBOOKINGS_PER_DAY,
      scheduleExists: false,
    };
  }
  const limits = rows
    .map((row) => row.overbookingLimitPerDay)
    .filter((limit): limit is number => typeof limit === "number");
  return {
    maxPerDay:
      limits.length > 0
        ? Math.min(...limits)
        : DEFAULT_MAX_OVERBOOKINGS_PER_DAY,
    scheduleExists: true,
  };
}

function baseOverbookingContext() {
  return {
    existingOverbookingsToday: 0,
    maxPerDay: DEFAULT_MAX_OVERBOOKINGS_PER_DAY,
    patientHasOverlap: false,
    practitionerBlocked: false,
    scheduleAllowsOverbooking: true,
    scheduleExists: true,
  };
}

/**
 * Auditoría de las denegaciones de la política de sobrecupo: cada CONFLICT
 * (cruce del paciente, bloqueo vigente o tope alcanzado) deja una fila
 * `appointment.override` en `denied` con el `reason` de la política
 * (`daily_cap_reached`, …). Wrapper safe: nunca tumba la reserva.
 */
function auditOverbookingDenied(
  context: AuthenticatedContext,
  input: { entityId?: string | null; patientId: string; reason: string }
): void {
  recordAuditEventSafe(context, {
    actionCode: "appointment.override",
    entityId: input.entityId ?? null,
    entityType: "appointment",
    patientId: input.patientId,
    reasonCode: input.reason,
    resultCode: "denied",
  });
}

export interface OverbookingUsage {
  /** La reserva consume un cupo del tope diario: el servidor fija `isOverbook`. */
  consumesCap: boolean;
  /** Tope vigente de la parrilla (`null` cuando no hay cap que vigilar). */
  maxPerDay: number | null;
}

/**
 * Política de sobrecupo en la ruta de `override` de `appointments.create` (y
 * de la reprogramación con `override`: mismo núcleo, misma política).
 *
 * El `override` con `appointments.override` sigue siendo EL mecanismo para
 * exceder la capacidad (sin permiso nuevo ni endpoint separado), pero ya no es
 * un cheque en blanco: la política pura (`evaluateOverbooking`, mensajes
 * accionables en español) decide con el conteo del día y el tope de la
 * parrilla. Orden: nunca duplicar paciente, no sobre bloqueo, y solo entonces
 * el tope. Dos vías quedan fuera de la política a propósito:
 * - Sin profesional (walk-in): no hay jornada contra la que medir; solo mandan
 *   el cruce del paciente y los cierres de sede.
 * - Fuera de jornada (hora extendida con permiso): no es un sobrecupo sobre
 *   una jornada existente, así que no consume el tope.
 *
 * Devuelve si la reserva consume tope (el servidor fija `isOverbook = 1`) o no
 * (el override era por otro motivo: fecha pasada, hora extendida). Rechaza con
 * `CONFLICT` y mensaje accionable cuando la política dice que no, auditando la
 * denegación.
 */
async function resolveOverbookingUsage(
  context: AuthenticatedContext,
  tx: Pick<RbacDatabase, "select">,
  params: BookingValidationParams,
  issues: BookingIssue[],
  options?: { entityId?: string | null; excludeOverbookId?: string }
): Promise<OverbookingUsage> {
  const deny = (
    verdict: { message: string; reason: string },
    extra?: Record<string, unknown>
  ): never => {
    auditOverbookingDenied(context, {
      entityId: options?.entityId,
      patientId: params.patientId,
      reason: verdict.reason,
    });
    throw new ORPCError("CONFLICT", {
      data: { issues, overbooking: { reason: verdict.reason, ...extra } },
      message: verdict.message,
    });
  };

  if (issues.some((issue) => issue.code === "patient_overlap")) {
    deny(
      evaluateOverbooking({
        ...baseOverbookingContext(),
        patientHasOverlap: true,
      })
    );
  }

  if (issues.some((issue) => issue.code === "blocked")) {
    deny(
      evaluateOverbooking({
        ...baseOverbookingContext(),
        practitionerBlocked: true,
      })
    );
  }

  const remaining = issues.filter(
    (issue) => issue.code !== "patient_overlap" && issue.code !== "blocked"
  );
  if (remaining.length === 0 || !params.practitionerId) {
    return { consumesCap: false, maxPerDay: null };
  }

  const covering = await resolveCoveringSchedule(tx, {
    durationMinutes: params.durationMinutes,
    practitionerId: params.practitionerId,
    scheduledAt: params.scheduledAt,
    siteId: params.siteId,
  });
  if (covering.overbookingLimitPerDay === null) {
    // Hora extendida fuera de la parrilla: el override lo permite, pero no es
    // un sobrecupo y no consume el tope del día.
    return { consumesCap: false, maxPerDay: null };
  }

  const existing = await countOverbookingsToday(
    tx,
    params.practitionerId,
    params.siteId,
    params.scheduledAt,
    options?.excludeOverbookId
  );
  const verdict = evaluateOverbooking({
    existingOverbookingsToday: existing,
    maxPerDay: covering.overbookingLimitPerDay,
    patientHasOverlap: false,
    practitionerBlocked: false,
    scheduleAllowsOverbooking: covering.overbookingLimitPerDay > 0,
    scheduleExists: true,
  });
  if (!verdict.allowed) {
    deny(verdict, {
      existingOverbookingsToday: existing,
      maxPerDay: covering.overbookingLimitPerDay,
    });
  }
  return {
    consumesCap: true,
    maxPerDay: covering.overbookingLimitPerDay,
  };
}

/**
 * Recuento del tope DESPUÉS de escribir, dentro de la misma tx que el
 * insert/update: si otro mostrador consumió el último cupo entre el pre-conteo
 * y nuestra escritura, el exceso se ve aquí y la tx aborta con CONFLICT.
 *
 * ponytail: el pre-conteo y la escritura no son atómicos entre mostradores, y
 * un cap no se puede expresar como constraint de SQLite. Este recuento en la
 * misma tx es lo mínimo: con el busy-timeout de SQLite, la segunda tx en
 * escribir ve la fila de la primera y aborta en vez de dejar el día por encima
 * del tope.
 */
async function assertOverbookingCapAfterWrite(
  context: AuthenticatedContext,
  tx: Pick<RbacDatabase, "select">,
  usage: OverbookingUsage,
  params: {
    patientId: string;
    practitionerId: string | null;
    scheduledAt: Date;
    siteId: string;
  },
  issues: BookingIssue[]
): Promise<void> {
  if (
    !usage.consumesCap ||
    usage.maxPerDay === null ||
    !params.practitionerId
  ) {
    return;
  }
  const existing = await countOverbookingsToday(
    tx,
    params.practitionerId,
    params.siteId,
    params.scheduledAt
  );
  if (existing > usage.maxPerDay) {
    auditOverbookingDenied(context, {
      patientId: params.patientId,
      reason: "daily_cap_reached",
    });
    throw new ORPCError("CONFLICT", {
      data: {
        issues,
        overbooking: {
          existingOverbookingsToday: existing,
          maxPerDay: usage.maxPerDay,
          reason: "daily_cap_reached",
        },
      },
      message: `El profesional ya alcanzó el máximo de sobrecupos para ese día. Lleva ${existing} de ${usage.maxPerDay}.`,
    });
  }
}

export interface SingleBookingInput {
  durationMinutes?: number;
  notes?: string | null;
  override?: boolean;
  overrideReason?: string;
  patientId: string;
  practitionerId?: string | null;
  reason: string;
  scheduledAt: Date;
  seriesId?: string | null;
  seriesIndex?: number | null;
  serviceUnitId?: string | null;
  siteId: string;
  typeId?: string | null;
  visitType?: VisitType | null;
}

/**
 * Núcleo de reserva de UNA cita: resuelve duración, valida pasado y aplica el
 * hard-block (o la política de sobrecupo en vía `override`) dentro de una
 * transacción. Lo comparten `appointments.create` y `bookSeries` — la serie
 * llama una vez por ocurrencia en vez de duplicar esta lógica. La auditoría y
 * los avisos los pone quien llama, no el núcleo.
 *
 * Solo el servidor escribe `isOverbook`: vale 1 cuando la reserva consumió el
 * tope diario de la política; nunca viene del cliente.
 */
// TODO(lote-post): extraer este núcleo y sus ayudas a `services/` (P3-10 del
// review): hoy vive en el router por cercanía con los handlers, pero
// `waitlist` y las series ya lo reutilizan como si fuera servicio.
async function bookSingleAppointment(
  context: AuthenticatedContext,
  input: SingleBookingInput
) {
  const durationMinutes = await resolveAppointmentDuration(context.db, input);

  if (
    !input.override &&
    input.scheduledAt.getTime() < Date.now() - PAST_TOLERANCE_MS
  ) {
    throw new ORPCError("BAD_REQUEST", {
      message: "No se puede agendar una cita en el pasado.",
    });
  }

  const bookingParams: BookingValidationParams = {
    durationMinutes,
    patientId: input.patientId,
    practitionerId: input.practitionerId ?? null,
    scheduledAt: input.scheduledAt,
    siteId: input.siteId,
  };

  const [created] = await context.db.transaction(async (tx) => {
    // SAFETY: collectBookingIssues y la política solo leen vía db.select(); el
    // handle de transacción de drizzle expone la misma forma de select.
    const issues = await collectBookingIssues(tx, bookingParams);

    let usage: OverbookingUsage = { consumesCap: false, maxPerDay: null };
    if (input.override) {
      usage = await resolveOverbookingUsage(context, tx, bookingParams, issues);
    } else if (issues.length > 0) {
      throw new ORPCError("CONFLICT", {
        message:
          "El horario solicitado no está disponible (hard-block de agenda).",
        data: { issues },
      });
    }

    const rows = await tx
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
        seriesId: input.seriesId ?? null,
        seriesIndex: input.seriesIndex ?? null,
        visitType: input.visitType ?? null,
        isOverbook: usage.consumesCap ? 1 : 0,
        createdBy: context.session.user.id,
      })
      .returning();

    await assertOverbookingCapAfterWrite(
      context,
      tx,
      usage,
      bookingParams,
      issues
    );

    return rows;
  });

  if (!created) {
    throw new ORPCError("INTERNAL_SERVER_ERROR", {
      message: "Failed to create appointment.",
    });
  }

  return created;
}

/**
 * Hard-block booking validation against schedules, blocks, and active
 * appointments. Pure reads — call inside a transaction so the re-check and the
 * insert are atomic. The patient-level overlap check always applies; the
 * schedule/block/practitioner checks only apply when a practitioner is set.
 *
 * Exportada para reutilizarla en `waitlist.bookFromWaitlist`: agendar desde la
 * lista de espera pasa por el mismo hard-block transaccional que
 * `appointments.create` (nunca insert directo).
 */
export async function collectBookingIssues(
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

    const created = await bookSingleAppointment(context, {
      durationMinutes: input.durationMinutes,
      notes: input.notes ?? null,
      override: input.override,
      overrideReason: input.overrideReason,
      patientId: input.patientId,
      practitionerId: input.practitionerId ?? null,
      reason: input.reason,
      scheduledAt: input.scheduledAt,
      serviceUnitId: input.serviceUnitId ?? null,
      siteId: input.siteId,
      typeId: input.typeId ?? null,
      visitType: input.visitType ?? null,
    });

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

const cadenceSchema = z.enum(
  RECURRENCE_CADENCES as unknown as [RecurrenceCadence, ...RecurrenceCadence[]]
);

const bookSeriesSchema = z.object({
  patientId: nonEmptyStringSchema,
  siteId: nonEmptyStringSchema,
  practitionerId: nonEmptyStringSchema,
  typeId: nonEmptyStringSchema.nullable().optional(),
  durationMinutes: z.number().int().min(5).max(480).optional(),
  startAt: z.coerce.date(),
  cadence: cadenceSchema,
  occurrences: z.number().int().min(2).max(MAX_OCCURRENCES),
  reason: appointmentReasonSchema,
  notes: appointmentNotesSchema,
  visitType: visitTypeSchema.nullable().optional(),
  override: z.boolean().optional(),
  overrideReason: z.string().min(1).max(500).optional(),
});

const bookedOccurrenceSchema = z.object({
  appointmentId: z.string(),
  scheduledAt: z.date(),
  seriesIndex: z.number(),
});

const failedOccurrenceSchema = z.object({
  issues: z.array(z.object({ code: z.string(), message: z.string() })),
  message: z.string(),
  scheduledAt: z.date(),
  seriesIndex: z.number(),
});

const bookSeriesResponseSchema = z.object({
  booked: z.array(bookedOccurrenceSchema),
  createdCount: z.number(),
  failed: z.array(failedOccurrenceSchema),
  failedCount: z.number(),
  seriesId: z.string(),
  summary: z.string(),
});

/**
 * Reserva UNA ocurrencia de la serie (el `CONFLICT` se devuelve, no se lanza:
 * una fecha sin cupo no tumba la serie). Solo `CONFLICT` se absorbe; cualquier
 * otro error aborta la serie (y lo ya reservado queda, ver `ponytail` abajo).
 * Los issues se sanitizan a código + mensaje genérico: el detalle del motor
 * puede nombrar citas de otros pacientes (ver `sanitizeIssueForSeriesDisplay`).
 */
// TODO(lote-post): incluir `seriesId` en el error cuando la serie queda a
// medias (P3-6 del review): hoy el cliente lo tiene del 200 parcial, pero un
// fallo total no devuelve el identificador para retomar.
async function bookSeriesOccurrence(
  context: AuthenticatedContext,
  input: z.infer<typeof bookSeriesSchema> & { durationMinutes: number },
  series: { scheduledAt: Date; seriesId: string; seriesIndex: number }
): Promise<
  | { appointmentId: string; kind: "booked" }
  | {
      issues: Array<{ code: string; message: string }>;
      kind: "failed";
      message: string;
    }
> {
  try {
    const created = await bookSingleAppointment(context, {
      durationMinutes: input.durationMinutes,
      notes: input.notes ?? null,
      override: input.override,
      overrideReason: input.overrideReason,
      patientId: input.patientId,
      practitionerId: input.practitionerId,
      reason: input.reason,
      scheduledAt: series.scheduledAt,
      siteId: input.siteId,
      typeId: input.typeId ?? null,
      seriesId: series.seriesId,
      seriesIndex: series.seriesIndex,
      visitType: input.visitType ?? null,
    });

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
    await enqueueNotificationSafe(context, {
      appointmentId: created.id,
      kind: "appointment_reminder",
    });
    return { appointmentId: created.id, kind: "booked" };
  } catch (error) {
    if (error instanceof ORPCError && error.code === "CONFLICT") {
      const data = error.data as
        | { issues?: Array<{ code: string; message: string }> }
        | undefined;
      const issues = Array.isArray(data?.issues)
        ? data.issues
            .filter(
              (issue) =>
                typeof issue?.code === "string" &&
                typeof issue?.message === "string"
            )
            .map(sanitizeIssueForSeriesDisplay)
        : [];
      return { issues, kind: "failed", message: error.message };
    }
    throw error;
  }
}

/**
 * Reserva una serie (controles repetidos con cadencia): todas las citas
 * comparten `seriesId` con su posición (`seriesIndex`). Cada ocurrencia pasa
 * por el mismo núcleo que `appointments.create` — hard-block, política de
 * sobrecupo en vía `override` y auditoría — y el `CONFLICT` de una ocurrencia
 * NO tumba la serie: queda en `failed` con sus issues y se sigue con la
 * siguiente (reporte por ocurrencia: creadas vs en conflicto).
 */
const bookSeriesProcedure = permissionProcedure(PERMISSIONS.PATIENTS_WRITE)
  .input(bookSeriesSchema)
  .use(
    patientScopedProcedure(
      PERMISSIONS.PATIENTS_WRITE,
      (input) => (input as z.infer<typeof bookSeriesSchema>).patientId
    )
  )
  .use(
    siteScopedProcedure(
      PERMISSIONS.PATIENTS_WRITE,
      (input) => (input as z.infer<typeof bookSeriesSchema>).siteId
    )
  )
  .output(bookSeriesResponseSchema)
  .handler(async ({ context, input }) => {
    // Antes de reservar nada: no revelar existencia parcial a quien ni siquiera
    // puede forzar (igual que `waitlist.bookFromWaitlist`).
    await requireOverridePermission(context, input);

    const { durationMinutes, occurrences: targets } =
      await resolveSeriesTargets(context.db, input);

    const seriesId = crypto.randomUUID();

    const booked: z.infer<typeof bookedOccurrenceSchema>[] = [];
    const failed: z.infer<typeof failedOccurrenceSchema>[] = [];

    // ponytail: la reserva de la serie NO es atómica entre ocurrencias: cada
    // cita se inserta en su propia transacción (reutilizando
    // `bookSingleAppointment`, el mismo núcleo de `appointments.create`) para
    // que el CONFLICT de una fecha no tumbe las demás. Riesgo conocido: dos
    // mostradores reservando la misma serie a la vez pueden intercalar
    // ocurrencias; el reporte por ocurrencia lo hace visible y cada cita
    // individual sigue protegida por el hard-block transaccional.
    for (const { scheduledAt, seriesIndex } of targets) {
      const outcome = await bookSeriesOccurrence(
        context,
        { ...input, durationMinutes },
        { scheduledAt, seriesId, seriesIndex }
      );
      if (outcome.kind === "booked") {
        booked.push({
          appointmentId: outcome.appointmentId,
          scheduledAt,
          seriesIndex,
        });
      } else {
        failed.push({
          issues: outcome.issues,
          message: outcome.message,
          scheduledAt,
          seriesIndex,
        });
      }
    }

    if (booked.length > 0) {
      recordAuditEventSafe(context, {
        actionCode: "appointment.book_series",
        entityId: seriesId,
        entityType: "appointment",
        patientId: input.patientId,
        reasonCode: input.overrideReason ?? null,
        resultCode: "success",
      });
    }

    const total = targets.length;
    return {
      booked,
      createdCount: booked.length,
      failed,
      failedCount: failed.length,
      seriesId,
      summary:
        failed.length === 0
          ? `${booked.length} de ${total} citas de la serie quedaron agendadas.`
          : `${booked.length} de ${total} citas quedaron agendadas; ${failed.length} sin cupo disponible (ver detalle por fecha).`,
    };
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

type UpdateAppointmentData = Omit<
  z.infer<typeof updateAppointmentSchema>,
  "id" | "override" | "overrideReason" | "expectedUpdatedAt"
>;

/*
 * El tipo de consulta se congela cuando la cita ya tiene atención vinculada o
 * salió de `scheduled`/`confirmed`: cambiar primera-vez/control a posteriori
 * desviaría el CUPS ya facturado. (Terminales las rechaza
 * `requireAppointmentUpdatable`; aquí cubrimos `checked-in`/`in-progress`.)
 */
function assertVisitTypeMutable(
  existing: typeof appointment.$inferSelect,
  data: UpdateAppointmentData
): void {
  const frozen =
    existing.encounterId !== null ||
    !["scheduled", "confirmed"].includes(existing.status);
  if (frozen && data.visitType !== undefined) {
    throw new ORPCError("BAD_REQUEST", {
      message:
        "El tipo de consulta ya no se puede cambiar en esta cita (tiene atención vinculada o ya avanzó de estado).",
    });
  }
}

/**
 * Reprogramación sin `override`: gate de pasado + hard-block transaccional.
 * Separada del handler para no desbordar su complejidad.
 */
async function rescheduleWithoutOverride(
  context: AuthenticatedContext,
  existing: typeof appointment.$inferSelect,
  data: UpdateAppointmentData,
  id: string,
  notifyChange: boolean
) {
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
  await syncNotificationsAfterScheduleChange(context, id, notifyChange);

  return updated;
}

/**
 * Reprogramación forzada (`update` + `override` con cambio de agenda): la misma
 * política que en `create` (nunca duplicar paciente, no sobre bloqueo, tope
 * con CONFLICT accionable) y el mismo flag `isOverbook` cuando consume tope,
 * con recuento post-escritura en la misma tx. Separada del handler para no
 * desbordar su complejidad.
 */
async function rescheduleWithOverride(
  context: AuthenticatedContext,
  existing: typeof appointment.$inferSelect,
  data: UpdateAppointmentData,
  id: string,
  overrideReason: string | undefined,
  notifyChange: boolean
) {
  const params: BookingValidationParams = {
    patientId: data.patientId ?? existing.patientId,
    practitionerId:
      data.practitionerId === undefined
        ? existing.practitionerId
        : data.practitionerId,
    siteId: data.siteId ?? existing.siteId,
    scheduledAt: data.scheduledAt ?? existing.scheduledAt,
    durationMinutes: data.durationMinutes ?? existing.durationMinutes,
    excludeAppointmentId: id,
  };

  const updatedRows = await context.db.transaction(async (tx) => {
    const found = await collectBookingIssues(tx, params);
    const usage = await resolveOverbookingUsage(context, tx, params, found, {
      entityId: id,
      excludeOverbookId: id,
    });
    const rows = await tx
      .update(appointment)
      .set(usage.consumesCap ? { ...data, isOverbook: 1 } : { ...data })
      .where(
        and(
          eq(appointment.id, id),
          notInArray(appointment.status, ["cancelled", "completed", "no-show"])
        )
      )
      .returning();
    await assertOverbookingCapAfterWrite(context, tx, usage, params, found);
    return rows;
  });

  const [updated] = updatedRows;
  if (!updated) {
    throw new ORPCError("NOT_FOUND", {
      message: "Appointment not found.",
    });
  }

  await syncNotificationsAfterScheduleChange(context, id, notifyChange);

  recordAuditEventSafe(context, {
    actionCode: "appointment.override",
    entityId: updated.id,
    entityType: "appointment",
    patientId: updated.patientId,
    reasonCode: overrideReason ?? null,
    resultCode: "success",
  });

  return updated;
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
    const { id, override, overrideReason, expectedUpdatedAt, ...data } = input;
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
    assertVisitTypeMutable(existing, data);

    /*
     * Concurrencia optimista best-effort (sin WHERE atómico): la comprobación
     * va DESPUÉS de los gates de alcance para no oracular. Un actor sin
     * alcance debe recibir FORBIDDEN, no un CONFLICT que confirme que la fila
     * existe y cambió. Entre este SELECT y el UPDATE de abajo hay una ventana
     * de carrera aceptada (último en escribir gana); el check solo frena el
     * pisado accidental del mostrador, no es control de concurrencia estricto.
     */
    if (
      expectedUpdatedAt !== undefined &&
      existing.updatedAt.getTime() !== expectedUpdatedAt.getTime()
    ) {
      throw new ORPCError("CONFLICT", {
        message:
          "La cita cambió desde que la leíste (otro usuario la modificó). Recarga y vuelve a intentarlo.",
      });
    }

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

    if (schedulingChanged && override) {
      // Reprogramación forzada: la misma política que en `create` (nunca
      // duplicar paciente, no sobre bloqueo, tope con CONFLICT accionable) y el
      // mismo flag `isOverbook` cuando consume tope. Sin cambio de agenda no
      // hay política que aplicar (rama de abajo, como hoy).
      return rescheduleWithOverride(
        context,
        existing,
        data,
        id,
        overrideReason,
        scheduleActuallyChanged
      );
    }

    if (schedulingChanged && !override) {
      return rescheduleWithoutOverride(
        context,
        existing,
        data,
        id,
        scheduleActuallyChanged
      );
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

const slotReleaseDecisionSchema = z.object({
  action: z.enum(["republish", "retire"]),
  message: z.string(),
  minutesUntilSlot: z.number(),
  reason: z.enum([
    "republished",
    "already_started",
    "too_close",
    "practitioner_unavailable",
    "schedule_inactive",
  ]),
});

const waitlistCandidateSchema = waitlistEntrySchema
  .pick({
    earliestDate: true,
    id: true,
    latestDate: true,
    patientName: true,
    priority: true,
  })
  .extend({ waitedDays: z.number() });

const cancelAppointmentResponseSchema = appointmentSchema.extend({
  candidates: z.array(waitlistCandidateSchema),
  releaseDecision: slotReleaseDecisionSchema,
});

interface SlotReleaseCandidates {
  candidates: Array<
    Pick<
      WaitlistEntryDisplay,
      "earliestDate" | "id" | "latestDate" | "patientName" | "priority"
    > & { waitedDays: number }
  >;
  releaseDecision: SlotReleaseDecision;
}

/**
 * Compuerta de antelación al cancelar: decide si el cupo liberado vuelve a la
 * agenda y, de ser así, a quiénes de la lista de espera se les puede ofrecer.
 * Resuelve `practitionerAvailable` contra los bloqueos v2 y `scheduleActive`
 * (más modalidad/especialidad del cupo) contra la parrilla que cubre la franja.
 * Nunca auto-reserva: la UI ofrece y el mostrador decide con el paciente.
 */
async function resolveSlotReleaseForCancel(
  context: AuthenticatedContext,
  cancelled: typeof appointment.$inferSelect
): Promise<SlotReleaseCandidates> {
  const now = new Date();
  const slotStartAt = new Date(cancelled.scheduledAt);
  const slotEndAt = new Date(
    slotStartAt.getTime() + cancelled.durationMinutes * 60_000
  );

  const blockRows = (await context.db
    .select()
    .from(scheduleBlock)
    .where(
      and(
        eq(scheduleBlock.siteId, cancelled.siteId),
        cancelled.practitionerId
          ? or(
              isNull(scheduleBlock.practitionerId),
              eq(scheduleBlock.practitionerId, cancelled.practitionerId)
            )
          : undefined,
        lt(scheduleBlock.startsAt, slotEndAt),
        gt(scheduleBlock.endsAt, slotStartAt)
      )
    )
    .limit(1)) as unknown[];

  const scheduleLookup = await resolveCoveringSchedule(context.db, {
    durationMinutes: cancelled.durationMinutes,
    practitionerId: cancelled.practitionerId,
    scheduledAt: new Date(cancelled.scheduledAt),
    siteId: cancelled.siteId,
  });
  const releaseDecision = decideSlotRelease({
    leadMinutes: DEFAULT_CANCELLATION_LEAD_MINUTES,
    now,
    practitionerAvailable: blockRows.length === 0,
    scheduleActive: scheduleLookup.active,
    slotStartAt,
  });

  if (releaseDecision.action !== "republish") {
    return { candidates: [], releaseDecision };
  }

  const rows = await loadWaitlistEntries(context.db, {
    onlyOpen: true,
    siteId: cancelled.siteId,
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  const matches = candidatesForSlot(
    rows.map(rowToWaitlistEntry) as WaitlistEntry[],
    {
      modality: scheduleLookup.modality,
      // Decisión conservadora documentada: una cita cancelada sin profesional
      // no propone entradas que piden un profesional específico (el cupo
      // liberado no tiene dueño y no se asume que «cualquiera» les sirva).
      // Solo las entradas sin profesional elegido (aceptan cualquiera) o las
      // que coinciden exactamente matchean vía `entryMatchesSlot`.
      practitionerId: cancelled.practitionerId ?? "",
      siteId: cancelled.siteId,
      specialtyCode: scheduleLookup.specialtyCode,
      startAt: slotStartAt,
    },
    now
  );

  const candidates = matches
    .slice(0, MAX_RELEASE_CANDIDATES)
    .map((match) => {
      const row = byId.get(match.entry.id);
      if (!row) {
        return null;
      }
      const display = toWaitlistEntryDisplay(row, now);
      // Respuesta recortada a propósito: lo que el mostrador necesita para
      // llamar (nombre, ventana, espera). Sin documento ni IDs de paciente.
      return {
        earliestDate: display.earliestDate,
        id: display.id,
        latestDate: display.latestDate,
        patientName: display.patientName,
        priority: display.priority,
        waitedDays: match.waitedDays,
      };
    })
    .filter((candidate) => candidate !== null);

  return { candidates, releaseDecision };
}

/**
 * Parrilla v2 que cubre la franja: dice si sigue activa, de qué
 * modalidad/especialidad era el cupo (para matchear la lista de espera) y con
 * qué tope diario de sobrecupo (`null` si ninguna parrilla cubre la franja).
 * Sin profesional no hay parrilla que archivar, pero tampoco modalidad conocida.
 */
export async function resolveCoveringSchedule(
  db: Pick<RbacDatabase, "select">,
  ref: {
    durationMinutes: number;
    practitionerId: string | null;
    scheduledAt: Date;
    siteId: string;
  }
): Promise<{
  active: boolean;
  modality: string | null;
  overbookingLimitPerDay: number | null;
  specialtyCode: string | null;
}> {
  if (!ref.practitionerId) {
    return {
      active: true,
      modality: null,
      overbookingLimitPerDay: null,
      specialtyCode: null,
    };
  }

  const slotStartAt = new Date(ref.scheduledAt);
  const { weekday, minute } = dateToWallClock(slotStartAt);
  const scheduleRows = (await db
    .select()
    .from(practitionerSchedule)
    .where(
      and(
        eq(practitionerSchedule.practitionerId, ref.practitionerId),
        eq(practitionerSchedule.siteId, ref.siteId),
        eq(practitionerSchedule.weekday, weekday),
        lte(practitionerSchedule.effectiveFrom, slotStartAt),
        or(
          isNull(practitionerSchedule.effectiveTo),
          gt(practitionerSchedule.effectiveTo, slotStartAt)
        )
      )
    )
    .limit(50)) as Array<{
    endMinute: number;
    modality: string | null;
    overbookingLimitPerDay: number | null;
    specialtyCode: string | null;
    startMinute: number;
  }>;

  const covering = scheduleRows.filter(
    (row) =>
      typeof row.startMinute === "number" &&
      typeof row.endMinute === "number" &&
      row.startMinute <= minute &&
      minute + ref.durationMinutes <= row.endMinute
  );

  if (covering.length === 0) {
    return {
      active: false,
      modality: null,
      overbookingLimitPerDay: null,
      specialtyCode: null,
    };
  }
  const limits = covering
    .map((row) => row.overbookingLimitPerDay)
    .filter((limit): limit is number => typeof limit === "number");
  return {
    active: true,
    modality: covering[0]?.modality ?? null,
    // Ante varias parrillas solapadas manda la más restrictiva.
    overbookingLimitPerDay:
      limits.length > 0
        ? Math.min(...limits)
        : DEFAULT_MAX_OVERBOOKINGS_PER_DAY,
    specialtyCode: covering[0]?.specialtyCode ?? null,
  };
}

const cancelAppointmentProcedure = permissionProcedure(
  PERMISSIONS.PATIENTS_WRITE
)
  .input(cancelAppointmentSchema)
  .output(cancelAppointmentResponseSchema)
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

    // UPDATE condicional: si otra hebra canceló/completó entre el SELECT y
    // este UPDATE, 0 filas → CONFLICT y no se re-disparan notificaciones ni
    // el gate de slot-release (doble-cancel).
    const [cancelled] = await context.db
      .update(appointment)
      .set({
        status: "cancelled",
        cancelledAt: new Date(),
        cancelledReason: input.cancelledReason,
      })
      .where(
        and(
          eq(appointment.id, input.id),
          notInArray(appointment.status, ["cancelled", "completed", "no-show"])
        )
      )
      .returning();

    if (!cancelled) {
      throw new ORPCError("CONFLICT", {
        message: "La cita ya fue cancelada o completada por otro usuario.",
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

    // Compuerta de antelación: si el cupo vuelve a la agenda y hay lista de
    // espera, la respuesta trae a quiénes ofrecerlo (sin auto-reserva). El
    // gate nunca tumba la cancelación: ante cualquier fallo se retira el cupo
    // con un mensaje que pide revisar la lista manualmente.
    let release: SlotReleaseCandidates;
    try {
      release = await resolveSlotReleaseForCancel(context, cancelled);
    } catch {
      release = {
        candidates: [],
        releaseDecision: {
          action: "retire",
          message:
            "La cita se canceló. No se pudo consultar la lista de espera: revise manualmente si hay pacientes a quienes ofrecer el cupo.",
          minutesUntilSlot: 0,
          reason: "schedule_inactive",
        },
      };
    }

    return {
      ...cancelled,
      candidates: release.candidates,
      releaseDecision: release.releaseDecision,
    };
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
  bookSeries: typeof bookSeriesProcedure;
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
  bookSeries: bookSeriesProcedure,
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
