import { user } from "@ibt-his-platform/db/schema/auth";
import {
  appointment,
  auditEvent,
  encounter,
  patient,
  practitioner,
  practitionerRole,
  serviceUnit,
  site,
} from "@ibt-his-platform/db/schema/clinical";
import {
  availabilitySchedule,
  availabilitySlot,
  scheduleException,
} from "@ibt-his-platform/db/schema/scheduling";
import type { AnyRouter } from "@orpc/server";
import { ORPCError } from "@orpc/server";
import {
  and,
  asc,
  count,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  like,
  lt,
  lte,
  ne,
  or,
} from "drizzle-orm";
import { z } from "zod";
import { patientFullName } from "../clinical/patient-name";
import type { Context } from "../context";
import {
  isKnownSpecialty,
  listSpecialties,
  listSpecialtiesForProfession,
  specialtyNameForCode,
} from "../master-data/specialties";
import { enqueueNotificationSafe } from "../notifications/enqueue";
import {
  type AgendaActor,
  AgendaScopeError,
  resolveAgendaScope,
} from "../scheduling/agenda-scope";
import {
  appointmentStatusLabel,
  canTransitionAppointment,
  patientHasOverlap,
} from "../scheduling/appointment-lifecycle";
import { buildDayBoard } from "../scheduling/day-board";
import {
  describeRecurringBlock,
  expandRecurringBlock,
  RecurringBlockError,
  type RecurringBlockInput,
} from "../scheduling/exception-recurrence";
import { holidaysForYear } from "../scheduling/holidays";
import {
  DEFAULT_NO_SHOW_GRACE_MINUTES,
  selectNoShowAppointments,
} from "../scheduling/no-show";
import { buildOpportunityReport } from "../scheduling/opportunity";
import {
  DEFAULT_MAX_OVERBOOKINGS_PER_DAY,
  evaluateOverbooking,
} from "../scheduling/overbooking-policy";
import {
  describeSeries,
  MAX_OCCURRENCES,
  planSeries,
  RECURRENCE_CADENCES,
  type RecurrenceCadence,
  recurrenceDates,
} from "../scheduling/recurrence";
import { resolveSlotRelease } from "../scheduling/resolve-slot-release";
import {
  assertValidChangeWindow,
  type BookedSlotRef,
  buildDeactivationPlan,
  type ChangeWindow,
  describeScheduleChange,
  planScheduleChange,
  scopeToChangeWindow,
} from "../scheduling/schedule-change";
import {
  bookingPractitionerErrorMessage,
  resolveBookingPractitionerId,
  resolveReschedulePractitionerId,
} from "../scheduling/schedule-offering";
import { findOverlappingSchedule } from "../scheduling/schedule-overlap";
import {
  buildSlotPlan,
  EXCEPTION_TYPES,
  rangesOverlap,
  SCHEDULE_MODALITIES,
  SlotPlanError,
  slotsPerDay,
  timeBlocksEnvelope,
} from "../scheduling/slot-generation";
import { suggestVisitType } from "../scheduling/visit-type";
import { recordAuditEventSafe } from "../security/audit";
import {
  requireActor,
  requirePatientAccess,
  requireSiteAccess,
} from "../security/authorize";
import { PERMISSIONS } from "../security/permissions";
import {
  patientScopedProcedure,
  permissionProcedure,
  siteScopedProcedure,
} from "../security/procedures";
import { createEncounterRecord } from "../services/encounter-creation";

const SCHEDULING_ENTITY = "availability_schedule";
const SLOT_ENTITY = "availability_slot";
const EXCEPTION_ENTITY = "schedule_exception";

const idSchema = z.string().min(1);
const dateStringSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use el formato AAAA-MM-DD");
const timeStringSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):([0-5]\d)$/, "Use el formato HH:MM");
const weekdaysSchema = z
  .string()
  .regex(/^[0-6](,[0-6])*$/, "Días activos inválidos");

const modalitySchema = z.enum(SCHEDULE_MODALITIES);
const exceptionTypeSchema = z.enum(EXCEPTION_TYPES);
const slotStatusSchema = z.enum([
  "available",
  "booked",
  "blocked",
  "cancelled",
]);

const scheduleShapeSchema = z.object({
  /** Null/omit = parrilla service-level (pool del offering). */
  practitionerId: idSchema.nullable().optional(),
  siteId: idSchema,
  /**
   * Servicio y especialidad son obligatorios: Admision filtra por ambos, y una
   * parrilla que no los declare seria invisible al agendar.
   */
  serviceUnitId: idSchema,
  specialtyCode: idSchema,
  startDate: dateStringSchema,
  endDate: dateStringSchema,
  timeBlocks: z
    .array(
      z.object({
        label: z.string().min(1).max(60).optional(),
        startTime: timeStringSchema,
        endTime: timeStringSchema,
      })
    )
    .min(1)
    .max(6),
  slotDurationMinutes: z.number().int().min(5).max(480).default(30),
  bufferMinutes: z.number().int().min(0).max(120).default(0),
  weekdays: weekdaysSchema.default("1,2,3,4,5"),
  modality: modalitySchema.default("presencial"),
  allowOverbooking: z.boolean().default(true),
  /** Antelacion minima para republicar el cupo de una cita cancelada. */
  cancellationLeadMinutes: z.number().int().min(0).max(10_080).default(120),
  /** Tope de sobrecupos por dia sobre esta parrilla. */
  maxOverbookingsPerDay: z.number().int().min(0).max(20).default(2),
  notes: z.string().min(1).nullable().optional(),
});

const scheduleSchema = z.object({
  id: z.string(),
  practitionerId: z.string().nullable(),
  practitionerName: z.string().nullable(),
  siteId: z.string(),
  serviceUnitId: z.string().nullable(),
  serviceUnitName: z.string().nullable(),
  specialtyCode: z.string().nullable(),
  specialtyName: z.string().nullable(),
  startDate: z.string(),
  endDate: z.string(),
  startTime: z.string(),
  endTime: z.string(),
  timeBlocks: z.array(
    z.object({
      label: z.string(),
      startTime: z.string(),
      endTime: z.string(),
    })
  ),
  slotDurationMinutes: z.number(),
  bufferMinutes: z.number(),
  weekdays: z.string(),
  modality: z.string(),
  allowOverbooking: z.boolean(),
  cancellationLeadMinutes: z.number(),
  maxOverbookingsPerDay: z.number(),
  status: z.string(),
  notes: z.string().nullable(),
  generatedSlots: z.number(),
  bookedSlots: z.number(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

const slotSchema = z.object({
  id: z.string(),
  scheduleId: z.string().nullable(),
  practitionerId: z.string().nullable(),
  practitionerName: z.string().nullable(),
  siteId: z.string(),
  serviceUnitId: z.string().nullable(),
  serviceUnitName: z.string().nullable(),
  specialtyCode: z.string().nullable(),
  specialtyName: z.string().nullable(),
  startAt: z.date(),
  endAt: z.date(),
  durationMinutes: z.number(),
  modality: z.string(),
  status: z.string(),
  appointmentId: z.string().nullable(),
  patientId: z.string().nullable(),
  patientName: z.string().nullable(),
  appointmentReason: z.string().nullable(),
});

const exceptionSchema = z.object({
  id: z.string(),
  practitionerId: z.string().nullable(),
  practitionerName: z.string().nullable(),
  siteId: z.string(),
  exceptionType: z.string(),
  startAt: z.date(),
  endAt: z.date(),
  reason: z.string(),
  affectedAppointments: z.number(),
  blockedSlots: z.number(),
  status: z.string(),
  seriesId: z.string().nullable(),
  recurrenceLabel: z.string().nullable(),
  releasedAt: z.date().nullable(),
  createdAt: z.date(),
});

const impactAppointmentSchema = z.object({
  appointmentId: z.string(),
  scheduledAt: z.date(),
  durationMinutes: z.number(),
  reason: z.string(),
  status: z.string(),
  patientId: z.string(),
  patientName: z.string().nullable(),
  practitionerId: z.string().nullable(),
  practitionerName: z.string().nullable(),
});

/**
 * Inicio efectivo de una busqueda de cupos reservables: nunca antes de ahora.
 * Un cupo cuya hora ya paso no puede ofrecerse aunque siga marcado `available`.
 */
function bookableRangeStart(fromDate: Date): Date {
  const now = new Date();
  return fromDate.getTime() > now.getTime() ? fromDate : now;
}

/** Bloquea reservas en el pasado (tolerancia de 1 minuto por latencia de reloj). */
function assertNotInThePast(startAt: Date): void {
  if (startAt.getTime() < Date.now() - 60_000) {
    throw new ORPCError("BAD_REQUEST", {
      message: "No es posible agendar en un horario que ya paso.",
    });
  }
}

/** Impide dos citas activas del mismo paciente en horarios solapados. */
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Dia calendario, resuelto SIEMPRE en la zona del servidor.
 *
 * `z.coerce.date()` interpreta «2026-08-31» como medianoche UTC, que en
 * Colombia (UTC-5) es el dia anterior: la lista del dia devolvia los pacientes
 * de ayer sin avisar de nada. La interfaz no lo notaba porque manda
 * `new Date("2026-08-31T00:00:00")`, que ya es hora local; cualquier
 * integracion o script que mandara la fecha sola recibia el dia equivocado.
 *
 * Una marca de tiempo completa se respeta tal cual y solo se lleva al inicio
 * de su dia local, asi que el contrato anterior sigue funcionando igual.
 */
const localDaySchema = z.union([z.string(), z.date()]).transform((value) => {
  if (typeof value === "string") {
    const parts = DATE_ONLY.exec(value);
    if (parts) {
      return new Date(
        Number(parts[1]),
        Number(parts[2]) - 1,
        Number(parts[3]),
        0,
        0,
        0,
        0
      );
    }
  }
  const day = new Date(value);
  day.setHours(0, 0, 0, 0);
  return day;
});

async function assertPatientHasNoOverlap(
  context: Context,
  patientId: string,
  startAt: Date,
  durationMinutes: number,
  excludeAppointmentId?: string
): Promise<void> {
  const dayStart = new Date(startAt);
  dayStart.setHours(0, 0, 0, 0);
  const dayEnd = new Date(dayStart);
  dayEnd.setDate(dayEnd.getDate() + 1);

  const sameDay = await context.db
    .select({
      id: appointment.id,
      scheduledAt: appointment.scheduledAt,
      durationMinutes: appointment.durationMinutes,
    })
    .from(appointment)
    .where(
      and(
        eq(appointment.patientId, patientId),
        inArray(appointment.status, ["scheduled", "confirmed", "arrived"]),
        gte(appointment.scheduledAt, dayStart),
        lt(appointment.scheduledAt, dayEnd)
      )
    );

  const clash = patientHasOverlap(
    sameDay,
    startAt,
    durationMinutes,
    excludeAppointmentId
  );

  if (clash) {
    throw new ORPCError("CONFLICT", {
      message:
        "El paciente ya tiene otra cita activa que se cruza con este horario.",
    });
  }
}

async function assertPractitionerHasNoOverlap(
  context: Context,
  practitionerId: string,
  startAt: Date,
  durationMinutes: number,
  excludeAppointmentId?: string
): Promise<void> {
  const dayStart = new Date(startAt);
  dayStart.setHours(0, 0, 0, 0);
  const dayEnd = new Date(dayStart);
  dayEnd.setDate(dayEnd.getDate() + 1);

  const sameDay = await context.db
    .select({
      id: appointment.id,
      scheduledAt: appointment.scheduledAt,
      durationMinutes: appointment.durationMinutes,
    })
    .from(appointment)
    .where(
      and(
        eq(appointment.practitionerId, practitionerId),
        inArray(appointment.status, ["scheduled", "confirmed", "arrived"]),
        gte(appointment.scheduledAt, dayStart),
        lt(appointment.scheduledAt, dayEnd)
      )
    );

  const clash = patientHasOverlap(
    sameDay,
    startAt,
    durationMinutes,
    excludeAppointmentId
  );

  if (clash) {
    throw new ORPCError("CONFLICT", {
      message:
        "El profesional ya tiene otra cita activa que se cruza con este horario.",
    });
  }
}

/** Clave `YYYY-MM-DD` en hora local, alineada con la generacion de la parrilla. */
function localDateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** Medianoche local de un `YYYY-MM-DD`, para acotar ventanas de cambio. */
function startOfLocalDay(dateStr: string): Date {
  return new Date(`${dateStr}T00:00:00`);
}

/** Primer instante del día siguiente: límite superior exclusivo de la ventana. */
function endOfLocalDay(dateStr: string): Date {
  const next = startOfLocalDay(dateStr);
  next.setDate(next.getDate() + 1);
  return next;
}

function toPlanError(error: unknown): never {
  if (error instanceof SlotPlanError) {
    throw new ORPCError("BAD_REQUEST", { message: error.message });
  }
  throw error;
}

// ─── Catálogo de especialidades ─────────────────────────────────────────────

/**
 * El catalogo de especialidades, tal cual lo declara master-data.
 *
 * La pantalla ya consumia este endpoint —no habia array duplicado en React— y
 * eso se conserva: lo que ha cambiado es de donde saca la lista el servidor.
 * Antes era una constante de TypeScript; ahora es
 * `config/master-data/specialties.v0.yaml`. Añadir una especialidad al fichero
 * la pone en el desplegable sin tocar una linea de React ni de este router.
 *
 * Se devuelve tambien `profession` y `codeStatus`. El primero es lo que impide
 * que la pantalla vuelva a ofrecer una especialidad medica para una enfermera;
 * el segundo es honestidad: ninguna de estas denominaciones esta confirmada
 * contra un padron oficial, y quien las pinta puede decirlo.
 *
 * `name` conserva el nombre del campo en el contrato. Los consumidores lo leen
 * asi y renombrarlo no aporta nada que no cueste mas de lo que vale.
 */
const listSpecialtiesProcedure = permissionProcedure(
  PERMISSIONS.SCHEDULING_READ
)
  .input(z.object({ profession: z.string().min(1).optional() }).optional())
  .output(
    z.array(
      z.object({
        code: z.string(),
        codeStatus: z.string(),
        name: z.string(),
        profession: z.string(),
      })
    )
  )
  .handler(({ input }) => {
    const entries = input?.profession
      ? listSpecialtiesForProfession(input.profession)
      : listSpecialties();
    return entries.map((entry) => ({
      code: entry.code,
      codeStatus: entry.code_status,
      name: entry.display_name,
      profession: entry.profession,
    }));
  });

// ─── Parrillas de disponibilidad ────────────────────────────────────────────

const previewScheduleProcedure = permissionProcedure(
  PERMISSIONS.SCHEDULING_READ
)
  .input(scheduleShapeSchema)
  .output(
    z.object({
      totalSlots: z.number(),
      slotsPerDay: z.number(),
      activeDays: z.number(),
      firstSlotAt: z.date().nullable(),
      lastSlotAt: z.date().nullable(),
      preview: z.array(z.object({ startAt: z.date(), endAt: z.date() })),
    })
  )
  .handler(({ input }) => {
    let plan: { startAt: Date; endAt: Date }[];
    try {
      plan = buildSlotPlan(input);
    } catch (error) {
      return toPlanError(error);
    }

    const perDay = slotsPerDay(input);
    const activeDays = new Set(plan.map((slot) => slot.startAt.toDateString()))
      .size;

    return {
      totalSlots: plan.length,
      slotsPerDay: perDay,
      activeDays,
      firstSlotAt: plan.at(0)?.startAt ?? null,
      lastSlotAt: plan.at(-1)?.endAt ?? null,
      preview: plan.slice(0, 24),
    };
  });

/**
 * Un profesional solo puede tener parrilla donde tiene responsabilidad
 * asistencial vigente. Antes los dos maestros no se hablaban: se podia armar
 * la agenda de un medico en una sede donde no ejerce, y el paciente acababa
 * citado con alguien que nunca iba a estar ahi.
 *
 * Un `practitioner_role` sin sede vale para toda la organizacion. La vigencia
 * se comprueba contra el primer dia de la parrilla; no se exige que cubra el
 * rango completo porque los contratos se renuevan y bloquear por eso seria
 * ruido, no seguridad.
 */
async function assertPractitionerIsResponsibleAt(
  context: Context,
  practitionerId: string,
  siteId: string,
  startDate: string
): Promise<void> {
  // La parrilla guarda la fecha como «AAAA-MM-DD» y el rol como marca de
  // tiempo. Se compara al mediodia local para que ningun desfase de zona
  // horaria mueva el dia.
  const [year = 0, month = 1, day = 1] = startDate.split("-").map(Number);
  const startsOn = new Date(year, month - 1, day, 12, 0, 0, 0);

  const [role] = await context.db
    .select({ id: practitionerRole.id })
    .from(practitionerRole)
    .where(
      and(
        eq(practitionerRole.practitionerId, practitionerId),
        or(
          isNull(practitionerRole.siteId),
          eq(practitionerRole.siteId, siteId)
        ),
        lte(practitionerRole.startAt, startsOn),
        or(
          isNull(practitionerRole.endAt),
          gte(practitionerRole.endAt, startsOn)
        )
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

/**
 * Impide publicar dos parrillas del mismo profesional que se pisen.
 *
 * Sin esto se podian crear dos parrillas identicas y el profesional quedaba con
 * dos cupos a la misma hora: dos pacientes citados a las 09:00 con el mismo
 * medico, y nadie se entera hasta que llegan los dos.
 */
async function assertNoOverlappingSchedule(
  context: Context,
  practitionerId: string,
  input: {
    endDate: string;
    siteId: string;
    startDate: string;
    weekdays: string;
  },
  envelope: { endTime: string; startTime: string }
): Promise<void> {
  const existing = await context.db
    .select({
      endDate: availabilitySchedule.endDate,
      endTime: availabilitySchedule.endTime,
      id: availabilitySchedule.id,
      startDate: availabilitySchedule.startDate,
      startTime: availabilitySchedule.startTime,
      weekdays: availabilitySchedule.weekdays,
    })
    .from(availabilitySchedule)
    .where(
      and(
        eq(availabilitySchedule.practitionerId, practitionerId),
        eq(availabilitySchedule.siteId, input.siteId),
        eq(availabilitySchedule.status, "active")
      )
    );

  const clash = findOverlappingSchedule(
    {
      endDate: input.endDate,
      endTime: envelope.endTime,
      id: "nueva",
      startDate: input.startDate,
      startTime: envelope.startTime,
      weekdays: input.weekdays,
    },
    existing
  );

  if (clash) {
    throw new ORPCError("CONFLICT", {
      message: `El profesional ya tiene una parrilla activa que se cruza con esta (${clash.startDate} a ${clash.endDate}, ${clash.startTime}–${clash.endTime}). Ajuste el horario o archive la anterior.`,
    });
  }
}

const createScheduleProcedure = permissionProcedure(
  PERMISSIONS.SCHEDULING_MANAGE
)
  .input(scheduleShapeSchema)
  .use(
    siteScopedProcedure(
      PERMISSIONS.SCHEDULING_MANAGE,
      (input) => (input as z.infer<typeof scheduleShapeSchema>).siteId
    )
  )
  .output(z.object({ id: z.string(), generatedSlots: z.number() }))
  .handler(async ({ context, input }) => {
    let plan: { startAt: Date; endAt: Date }[];
    let envelope: { startTime: string; endTime: string };
    try {
      plan = buildSlotPlan(input);
      envelope = timeBlocksEnvelope(input.timeBlocks);
    } catch (error) {
      return toPlanError(error);
    }

    const practitionerId = input.practitionerId ?? null;

    if (practitionerId) {
      const [target] = await context.db
        .select({ id: practitioner.id, active: practitioner.active })
        .from(practitioner)
        .where(eq(practitioner.id, practitionerId))
        .limit(1);

      if (!target) {
        throw new ORPCError("NOT_FOUND", {
          message: "Profesional no encontrado.",
        });
      }
      if (!target.active) {
        throw new ORPCError("BAD_REQUEST", {
          message: "El profesional está inactivo.",
        });
      }

      await assertPractitionerIsResponsibleAt(
        context,
        practitionerId,
        input.siteId,
        input.startDate
      );

      await assertNoOverlappingSchedule(
        context,
        practitionerId,
        input,
        envelope
      );
    }

    /*
      La parrilla se publica con una especialidad, y hasta ahora se aceptaba
      cualquier cadena: `specialtyNameForCode` devolvia `null` para lo que no
      conociera y la parrilla nacia igual, con un codigo que ninguna pantalla
      sabia nombrar. Se comprueba contra el catalogo antes de escribir.
    */
    if (!isKnownSpecialty(input.specialtyCode)) {
      throw new ORPCError("BAD_REQUEST", {
        message: `Especialidad no reconocida: «${input.specialtyCode}». Las declaradas en specialties.v0.yaml son ${listSpecialties()
          .map((entry) => entry.code)
          .join(", ")}.`,
      });
    }

    const scheduleId = crypto.randomUUID();
    const specialtyName = specialtyNameForCode(input.specialtyCode);

    const generated = await context.db.transaction(async (tx) => {
      await tx.insert(availabilitySchedule).values({
        id: scheduleId,
        practitionerId,
        siteId: input.siteId,
        serviceUnitId: input.serviceUnitId,
        specialtyCode: input.specialtyCode,
        specialtyName,
        startDate: input.startDate,
        endDate: input.endDate,
        startTime: envelope.startTime,
        endTime: envelope.endTime,
        timeBlocksJson: input.timeBlocks.map((block, index) => ({
          label: block.label?.trim() || `Turno ${index + 1}`,
          startTime: block.startTime,
          endTime: block.endTime,
        })),
        slotDurationMinutes: input.slotDurationMinutes,
        bufferMinutes: input.bufferMinutes,
        weekdays: input.weekdays,
        modality: input.modality,
        allowOverbooking: input.allowOverbooking,
        cancellationLeadMinutes: input.cancellationLeadMinutes,
        maxOverbookingsPerDay: input.maxOverbookingsPerDay,
        status: "active",
        notes: input.notes ?? null,
        createdBy: context.session.user.id,
      });

      const rangeStart = plan.at(0)?.startAt;
      const rangeEnd = plan.at(-1)?.endAt;
      const existing =
        rangeStart && rangeEnd
          ? await tx
              .select({
                startAt: availabilitySlot.startAt,
                endAt: availabilitySlot.endAt,
              })
              .from(availabilitySlot)
              .where(
                and(
                  eq(availabilitySlot.siteId, input.siteId),
                  eq(availabilitySlot.serviceUnitId, input.serviceUnitId),
                  eq(availabilitySlot.specialtyCode, input.specialtyCode),
                  practitionerId
                    ? eq(availabilitySlot.practitionerId, practitionerId)
                    : isNull(availabilitySlot.practitionerId),
                  gte(availabilitySlot.startAt, rangeStart),
                  lt(availabilitySlot.startAt, rangeEnd),
                  ne(availabilitySlot.status, "cancelled")
                )
              )
          : [];

      const blocking = await tx
        .select({
          startAt: scheduleException.startAt,
          endAt: scheduleException.endAt,
        })
        .from(scheduleException)
        .where(
          and(
            eq(scheduleException.status, "active"),
            eq(scheduleException.siteId, input.siteId),
            practitionerId
              ? or(
                  eq(scheduleException.practitionerId, practitionerId),
                  isNull(scheduleException.practitionerId)
                )
              : isNull(scheduleException.practitionerId)
          )
        );

      const rows = plan
        .filter(
          (slot) =>
            !existing.some((row) =>
              rangesOverlap(slot.startAt, slot.endAt, row.startAt, row.endAt)
            )
        )
        .map((slot) => {
          const blocked = blocking.some((row) =>
            rangesOverlap(slot.startAt, slot.endAt, row.startAt, row.endAt)
          );
          return {
            id: crypto.randomUUID(),
            scheduleId,
            practitionerId,
            siteId: input.siteId,
            serviceUnitId: input.serviceUnitId,
            specialtyCode: input.specialtyCode,
            specialtyName,
            startAt: slot.startAt,
            endAt: slot.endAt,
            durationMinutes: input.slotDurationMinutes,
            modality: input.modality,
            status: blocked ? "blocked" : "available",
          };
        });

      for (let i = 0; i < rows.length; i += 200) {
        await tx.insert(availabilitySlot).values(rows.slice(i, i + 200));
      }

      return rows.length;
    });

    recordAuditEventSafe(context, {
      actionCode: "scheduling.schedule.create",
      entityType: SCHEDULING_ENTITY,
      entityId: scheduleId,
      resultCode: "success",
    });

    return { id: scheduleId, generatedSlots: generated };
  });

const listSchedulesProcedure = permissionProcedure(PERMISSIONS.SCHEDULING_READ)
  .input(
    z.object({
      siteId: idSchema,
      practitionerId: idSchema.optional(),
      specialtyCode: idSchema.optional(),
      status: z.enum(["active", "archived"]).optional(),
      limit: z.number().int().min(1).max(200).default(50),
      offset: z.number().int().min(0).default(0),
    })
  )
  .use(
    siteScopedProcedure(
      PERMISSIONS.SCHEDULING_READ,
      (input) => (input as { siteId: string }).siteId
    )
  )
  .output(
    z.object({
      schedules: z.array(scheduleSchema),
      total: z.number(),
      limit: z.number(),
      offset: z.number(),
    })
  )
  .handler(async ({ context, input }) => {
    const where = and(
      eq(availabilitySchedule.siteId, input.siteId),
      input.practitionerId
        ? eq(availabilitySchedule.practitionerId, input.practitionerId)
        : undefined,
      input.specialtyCode
        ? eq(availabilitySchedule.specialtyCode, input.specialtyCode)
        : undefined,
      input.status ? eq(availabilitySchedule.status, input.status) : undefined
    );

    const [rows, totalRows] = await Promise.all([
      context.db
        .select({
          schedule: availabilitySchedule,
          practitionerName: practitioner.fullName,
          serviceUnitName: serviceUnit.name,
        })
        .from(availabilitySchedule)
        .leftJoin(
          practitioner,
          eq(practitioner.id, availabilitySchedule.practitionerId)
        )
        .leftJoin(
          serviceUnit,
          eq(serviceUnit.id, availabilitySchedule.serviceUnitId)
        )
        .where(where)
        .orderBy(asc(availabilitySchedule.startDate))
        .limit(input.limit)
        .offset(input.offset),
      context.db
        .select({ value: count() })
        .from(availabilitySchedule)
        .where(where),
    ]);

    const scheduleIds = rows.map((row) => row.schedule.id);
    const slotStats =
      scheduleIds.length > 0
        ? await context.db
            .select({
              scheduleId: availabilitySlot.scheduleId,
              status: availabilitySlot.status,
              value: count(),
            })
            .from(availabilitySlot)
            .where(inArray(availabilitySlot.scheduleId, scheduleIds))
            .groupBy(availabilitySlot.scheduleId, availabilitySlot.status)
        : [];

    const totals = new Map<string, { generated: number; booked: number }>();
    for (const stat of slotStats) {
      if (!stat.scheduleId) {
        continue;
      }
      const entry = totals.get(stat.scheduleId) ?? { generated: 0, booked: 0 };
      entry.generated += stat.value;
      if (stat.status === "booked") {
        entry.booked += stat.value;
      }
      totals.set(stat.scheduleId, entry);
    }

    return {
      schedules: rows.map((row) => ({
        ...row.schedule,
        practitionerName: row.practitionerName,
        serviceUnitName: row.serviceUnitName,
        timeBlocks: row.schedule.timeBlocksJson ?? [],
        generatedSlots: totals.get(row.schedule.id)?.generated ?? 0,
        bookedSlots: totals.get(row.schedule.id)?.booked ?? 0,
      })),
      total: totalRows.at(0)?.value ?? 0,
      limit: input.limit,
      offset: input.offset,
    };
  });

const updateScheduleProcedure = permissionProcedure(
  PERMISSIONS.SCHEDULING_MANAGE
)
  .input(
    z.object({
      id: idSchema,
      status: z.enum(["active", "archived"]).optional(),
      notes: z.string().min(1).nullable().optional(),
      allowOverbooking: z.boolean().optional(),
      cancellationLeadMinutes: z.number().int().min(0).max(10_080).optional(),
      maxOverbookingsPerDay: z.number().int().min(0).max(20).optional(),
    })
  )
  .output(z.object({ id: z.string(), status: z.string() }))
  .handler(async ({ context, input }) => {
    const [existing] = await context.db
      .select()
      .from(availabilitySchedule)
      .where(eq(availabilitySchedule.id, input.id))
      .limit(1);

    if (!existing) {
      throw new ORPCError("NOT_FOUND", { message: "Parrilla no encontrada." });
    }

    await requireSiteAccess(
      context,
      existing.siteId,
      PERMISSIONS.SCHEDULING_MANAGE
    );

    const [updated] = await context.db
      .update(availabilitySchedule)
      .set({
        status: input.status ?? existing.status,
        notes: input.notes === undefined ? existing.notes : input.notes,
        allowOverbooking: input.allowOverbooking ?? existing.allowOverbooking,
        cancellationLeadMinutes:
          input.cancellationLeadMinutes ?? existing.cancellationLeadMinutes,
        maxOverbookingsPerDay:
          input.maxOverbookingsPerDay ?? existing.maxOverbookingsPerDay,
      })
      .where(eq(availabilitySchedule.id, input.id))
      .returning();

    recordAuditEventSafe(context, {
      actionCode: "scheduling.schedule.update",
      entityType: SCHEDULING_ENTITY,
      entityId: input.id,
      resultCode: "success",
    });

    return { id: input.id, status: updated?.status ?? existing.status };
  });

/** Forma del horario que se puede cambiar sin rehacer la parrilla entera. */
const scheduleShapeChangeSchema = z.object({
  bufferMinutes: z.number().int().min(0).max(120).optional(),
  /**
   * Ventana de aplicación. Sin ella el cambio reescribe toda la vigencia.
   * `effectiveFrom` deja intactas las semanas anteriores; `effectiveUntil`
   * acota el cambio a un tramo (p. ej. «solo esta semana») y en ese caso la
   * forma guardada de la parrilla **no** se toca: solo se ajustan sus cupos.
   */
  effectiveFrom: dateStringSchema.optional(),
  effectiveUntil: dateStringSchema.optional(),
  endDate: dateStringSchema.optional(),
  id: idSchema,
  modality: modalitySchema.optional(),
  slotDurationMinutes: z.number().int().min(5).max(480).optional(),
  startDate: dateStringSchema.optional(),
  timeBlocks: z
    .array(
      z.object({
        endTime: timeStringSchema,
        label: z.string().min(1).max(60).optional(),
        startTime: timeStringSchema,
      })
    )
    .min(1)
    .max(6)
    .optional(),
  weekdays: weekdaysSchema.optional(),
});

const scheduleChangePreviewSchema = z.object({
  orphanedAppointments: z.array(
    z.object({
      appointmentId: z.string().nullable(),
      patientName: z.string(),
      startAt: z.date(),
    })
  ),
  preservedAppointments: z.number(),
  removedSlots: z.number(),
  summary: z.string(),
  newSlots: z.number(),
});

/**
 * Compara la parrilla vigente con la propuesta y devuelve lo que pasaria.
 *
 * Es obligatorio mirar esto antes de aplicar: recortar una jornada puede dejar
 * a un paciente citado a una hora que el profesional ya no atiende, y esa es
 * una decision que toma una persona, no el sistema.
 */
async function buildScheduleChangePlan(
  context: Context,
  input: z.infer<typeof scheduleShapeChangeSchema>
) {
  const [existing] = await context.db
    .select()
    .from(availabilitySchedule)
    .where(eq(availabilitySchedule.id, input.id))
    .limit(1);

  if (!existing) {
    throw new ORPCError("NOT_FOUND", { message: "Parrilla no encontrada." });
  }

  await requireSiteAccess(
    context,
    existing.siteId,
    PERMISSIONS.SCHEDULING_MANAGE
  );

  const currentBlocks = existing.timeBlocksJson as {
    endTime: string;
    label?: string;
    startTime: string;
  }[];

  const shape = {
    bufferMinutes: input.bufferMinutes ?? existing.bufferMinutes,
    endDate: input.endDate ?? existing.endDate,
    modality: input.modality ?? existing.modality,
    practitionerId: existing.practitionerId,
    serviceUnitId: existing.serviceUnitId,
    siteId: existing.siteId,
    slotDurationMinutes:
      input.slotDurationMinutes ?? existing.slotDurationMinutes,
    specialtyCode: existing.specialtyCode,
    startDate: input.startDate ?? existing.startDate,
    timeBlocks: input.timeBlocks ?? currentBlocks,
    weekdays: input.weekdays ?? existing.weekdays,
  };

  let plannedSlots: { endAt: Date; startAt: Date }[];
  try {
    plannedSlots = buildSlotPlan(shape as Parameters<typeof buildSlotPlan>[0]);
  } catch (error) {
    return toPlanError(error);
  }

  const slotRows = await context.db
    .select({
      appointmentId: availabilitySlot.appointmentId,
      durationMinutes: availabilitySlot.durationMinutes,
      firstName: patient.firstName,
      lastName1: patient.lastName1,
      slotId: availabilitySlot.id,
      startAt: availabilitySlot.startAt,
      status: availabilitySlot.status,
    })
    .from(availabilitySlot)
    .leftJoin(patient, eq(availabilitySlot.patientId, patient.id))
    .where(eq(availabilitySlot.scheduleId, input.id));

  // El cambio solo puede tocar lo que cae dentro de la ventana pedida.
  const window: ChangeWindow = {
    from: input.effectiveFrom ? startOfLocalDay(input.effectiveFrom) : null,
    until: input.effectiveUntil ? endOfLocalDay(input.effectiveUntil) : null,
  };
  try {
    assertValidChangeWindow(window);
  } catch (error) {
    throw new ORPCError("BAD_REQUEST", {
      message: error instanceof Error ? error.message : String(error),
    });
  }

  const scopedRows = scopeToChangeWindow(slotRows, window);
  plannedSlots = scopeToChangeWindow(plannedSlots, window);

  const bookedSlots: BookedSlotRef[] = scopedRows
    .filter((row) => row.status === "booked")
    .map((row) => ({
      appointmentId: row.appointmentId,
      durationMinutes: row.durationMinutes,
      patientName:
        [row.firstName, row.lastName1].filter(Boolean).join(" ") || "Paciente",
      slotId: row.slotId,
      startAt: row.startAt,
    }));

  const freeSlots = scopedRows
    .filter((row) => row.status !== "booked")
    .map((row) => ({ slotId: row.slotId, startAt: row.startAt }));

  const plan = planScheduleChange({
    bookedSlots,
    freeSlots,
    plannedSlots: plannedSlots as Parameters<
      typeof planScheduleChange
    >[0]["plannedSlots"],
  });

  // Un cambio acotado por arriba es un ajuste de tramo, no una parrilla nueva:
  // se aplican los cupos pero la configuración vigente se conserva.
  return { existing, plan, shape, persistShape: !input.effectiveUntil };
}

const previewScheduleChangeProcedure = permissionProcedure(
  PERMISSIONS.SCHEDULING_MANAGE
)
  .input(scheduleShapeChangeSchema)
  .output(scheduleChangePreviewSchema)
  .handler(async ({ context, input }) => {
    const { plan } = await buildScheduleChangePlan(context, input);

    return {
      newSlots: plan.slotsToCreate.length,
      orphanedAppointments: plan.orphanedAppointments.map((row) => ({
        appointmentId: row.appointmentId,
        patientName: row.patientName,
        startAt: row.startAt,
      })),
      preservedAppointments: plan.preservedAppointments,
      removedSlots: plan.removedSlotIds.length,
      summary: describeScheduleChange(plan),
    };
  });

/**
 * Aplica el cambio de horario. Se niega si alguna cita quedaria fuera, salvo
 * que quien lo pide confirme explicitamente que ya las reprogramo: mover el
 * horario dejando pacientes colgados no puede ser el camino facil.
 */
const applyScheduleChangeProcedure = permissionProcedure(
  PERMISSIONS.SCHEDULING_MANAGE
)
  .input(
    scheduleShapeChangeSchema.extend({
      acknowledgeOrphanedAppointments: z.boolean().default(false),
    })
  )
  .output(
    z.object({
      id: z.string(),
      newSlots: z.number(),
      orphanedAppointments: z.number(),
      removedSlots: z.number(),
      summary: z.string(),
    })
  )
  .handler(async ({ context, input }) => {
    const { existing, persistShape, plan, shape } =
      await buildScheduleChangePlan(context, input);

    if (
      plan.orphanedAppointments.length > 0 &&
      !input.acknowledgeOrphanedAppointments
    ) {
      const nombres = plan.orphanedAppointments
        .slice(0, 3)
        .map((row) => row.patientName)
        .join(", ");
      throw new ORPCError("CONFLICT", {
        message: `El nuevo horario deja fuera ${plan.orphanedAppointments.length} cita(s) ya agendada(s) (${nombres}). Reprograme esas citas, o confirme el cambio aceptando que quedaran fuera de la parrilla.`,
      });
    }

    await context.db.transaction(async (tx) => {
      if (plan.removedSlotIds.length > 0) {
        await tx
          .delete(availabilitySlot)
          .where(inArray(availabilitySlot.id, plan.removedSlotIds));
      }

      if (plan.slotsToCreate.length > 0) {
        await tx.insert(availabilitySlot).values(
          plan.slotsToCreate.map((slot) => ({
            durationMinutes: shape.slotDurationMinutes,
            endAt: slot.endAt,
            id: crypto.randomUUID(),
            modality: shape.modality,
            practitionerId: existing.practitionerId,
            scheduleId: existing.id,
            serviceUnitId: existing.serviceUnitId,
            siteId: existing.siteId,
            specialtyCode: existing.specialtyCode,
            specialtyName: existing.specialtyName,
            startAt: slot.startAt,
            status: "available",
          }))
        );
      }

      if (!persistShape) {
        // Ajuste de un tramo acotado: los cupos cambian, la parrilla no.
        return;
      }

      const envelope = timeBlocksEnvelope(shape.timeBlocks);
      await tx
        .update(availabilitySchedule)
        .set({
          bufferMinutes: shape.bufferMinutes,
          endDate: shape.endDate,
          endTime: envelope.endTime,
          modality: shape.modality,
          slotDurationMinutes: shape.slotDurationMinutes,
          startDate: shape.startDate,
          startTime: envelope.startTime,
          // La etiqueta es opcional al pedirla y obligatoria al guardarla:
          // un turno sin nombre se muestra como «Turno 1», «Turno 2»…
          timeBlocksJson: shape.timeBlocks.map((block, index) => ({
            endTime: block.endTime,
            label: block.label?.trim() || `Turno ${index + 1}`,
            startTime: block.startTime,
          })),
          weekdays: shape.weekdays,
        })
        .where(eq(availabilitySchedule.id, existing.id));
    });

    recordAuditEventSafe(context, {
      actionCode: "scheduling.schedule.change_hours",
      entityType: SCHEDULING_ENTITY,
      entityId: existing.id,
      resultCode: "success",
    });

    return {
      id: existing.id,
      newSlots: plan.slotsToCreate.length,
      orphanedAppointments: plan.orphanedAppointments.length,
      removedSlots: plan.removedSlotIds.length,
      summary: describeScheduleChange(plan),
    };
  });

/**
 * Desactivar una parrilla no es borrarla.
 *
 * `deleteSchedule` exige que no haya ni una cita agendada, y una parrilla en
 * producción casi nunca cumple eso: siempre queda alguna cita futura. Sin una
 * salida intermedia, la única alternativa real era archivar la parrilla —que
 * hoy no cierra sus cupos— y dejar que Admisión siguiera agendando en una
 * agenda que ya nadie va a atender.
 *
 * Esta operación cierra los cupos libres desde una fecha en adelante (quedan
 * como `closed`, «retirado»), recorta la vigencia y archiva la parrilla. Las
 * citas ya agendadas nunca se tocan: se listan para que una persona decida.
 */
const scheduleDeactivationInputSchema = z.object({
  effectiveFrom: dateStringSchema.optional(),
  id: idSchema,
});

const scheduleDeactivationPreviewSchema = z.object({
  affectedAppointments: z.array(
    z.object({
      appointmentId: z.string().nullable(),
      patientName: z.string(),
      startAt: z.date(),
    })
  ),
  effectiveFrom: z.string(),
  freeSlotsToClose: z.number(),
  pastSlotsPreserved: z.number(),
  summary: z.string(),
});

async function buildScheduleDeactivationPlan(
  context: Context,
  input: z.infer<typeof scheduleDeactivationInputSchema>
) {
  const [existing] = await context.db
    .select()
    .from(availabilitySchedule)
    .where(eq(availabilitySchedule.id, input.id))
    .limit(1);

  if (!existing) {
    throw new ORPCError("NOT_FOUND", { message: "Parrilla no encontrada." });
  }

  await requireSiteAccess(
    context,
    existing.siteId,
    PERMISSIONS.SCHEDULING_MANAGE
  );

  const effectiveFrom = input.effectiveFrom ?? localDateKey(new Date());
  const boundary = startOfLocalDay(effectiveFrom);

  const slotRows = await context.db
    .select({
      appointmentId: availabilitySlot.appointmentId,
      firstName: patient.firstName,
      lastName1: patient.lastName1,
      slotId: availabilitySlot.id,
      startAt: availabilitySlot.startAt,
      status: availabilitySlot.status,
    })
    .from(availabilitySlot)
    .leftJoin(patient, eq(availabilitySlot.patientId, patient.id))
    .where(eq(availabilitySlot.scheduleId, input.id));

  const plan = buildDeactivationPlan(slotRows, boundary);

  return { ...plan, effectiveFrom, existing };
}

const previewScheduleDeactivationProcedure = permissionProcedure(
  PERMISSIONS.SCHEDULING_MANAGE
)
  .input(scheduleDeactivationInputSchema)
  .output(scheduleDeactivationPreviewSchema)
  .handler(async ({ context, input }) => {
    const plan = await buildScheduleDeactivationPlan(context, input);
    return {
      affectedAppointments: plan.affectedAppointments,
      effectiveFrom: plan.effectiveFrom,
      freeSlotsToClose: plan.freeSlotIds.length,
      pastSlotsPreserved: plan.pastSlotsPreserved,
      summary: plan.summary,
    };
  });

const deactivateScheduleProcedure = permissionProcedure(
  PERMISSIONS.SCHEDULING_MANAGE
)
  .input(
    scheduleDeactivationInputSchema.extend({
      acknowledgeAffectedAppointments: z.boolean().default(false),
    })
  )
  .output(
    z.object({
      affectedAppointments: z.number(),
      closedSlots: z.number(),
      id: z.string(),
      status: z.string(),
      summary: z.string(),
    })
  )
  .handler(async ({ context, input }) => {
    const plan = await buildScheduleDeactivationPlan(context, input);

    if (
      plan.affectedAppointments.length > 0 &&
      !input.acknowledgeAffectedAppointments
    ) {
      const nombres = plan.affectedAppointments
        .slice(0, 3)
        .map((row) => row.patientName)
        .join(", ");
      throw new ORPCError("CONFLICT", {
        message: `La parrilla tiene ${plan.affectedAppointments.length} cita(s) agendada(s) desde esa fecha (${nombres}). Reprograme o cancele esas citas, o confirme que las atenderá fuera de esta parrilla.`,
      });
    }

    await context.db.transaction(async (tx) => {
      if (plan.freeSlotIds.length > 0) {
        await tx
          .update(availabilitySlot)
          .set({ status: "closed" })
          .where(inArray(availabilitySlot.id, plan.freeSlotIds));
      }

      // La vigencia se recorta al día anterior al corte para que la parrilla
      // siga contando lo que sí ocurrió, en vez de fingir que nunca existió.
      const previousDay = startOfLocalDay(plan.effectiveFrom);
      previousDay.setDate(previousDay.getDate() - 1);
      const trimmedEndDate = localDateKey(previousDay);

      await tx
        .update(availabilitySchedule)
        .set({
          endDate:
            trimmedEndDate < plan.existing.startDate
              ? plan.existing.startDate
              : trimmedEndDate,
          status: "archived",
        })
        .where(eq(availabilitySchedule.id, plan.existing.id));
    });

    recordAuditEventSafe(context, {
      actionCode: "scheduling.schedule.deactivate",
      entityType: SCHEDULING_ENTITY,
      entityId: plan.existing.id,
      resultCode: "success",
    });

    return {
      affectedAppointments: plan.affectedAppointments.length,
      closedSlots: plan.freeSlotIds.length,
      id: plan.existing.id,
      status: "archived",
      summary: plan.summary,
    };
  });

const deleteScheduleProcedure = permissionProcedure(
  PERMISSIONS.SCHEDULING_MANAGE
)
  .input(z.object({ id: idSchema }))
  .output(z.object({ id: z.string(), removedSlots: z.number() }))
  .handler(async ({ context, input }) => {
    const [existing] = await context.db
      .select()
      .from(availabilitySchedule)
      .where(eq(availabilitySchedule.id, input.id))
      .limit(1);

    if (!existing) {
      throw new ORPCError("NOT_FOUND", { message: "Parrilla no encontrada." });
    }

    await requireSiteAccess(
      context,
      existing.siteId,
      PERMISSIONS.SCHEDULING_MANAGE
    );

    const [booked] = await context.db
      .select({ value: count() })
      .from(availabilitySlot)
      .where(
        and(
          eq(availabilitySlot.scheduleId, input.id),
          eq(availabilitySlot.status, "booked")
        )
      );

    if ((booked?.value ?? 0) > 0) {
      throw new ORPCError("BAD_REQUEST", {
        message:
          "La parrilla tiene citas agendadas. Cancele o reprograme las citas antes de eliminarla.",
      });
    }

    const removed = await context.db.transaction(async (tx) => {
      const [slotCount] = await tx
        .select({ value: count() })
        .from(availabilitySlot)
        .where(eq(availabilitySlot.scheduleId, input.id));
      await tx
        .delete(availabilitySlot)
        .where(eq(availabilitySlot.scheduleId, input.id));
      await tx
        .delete(availabilitySchedule)
        .where(eq(availabilitySchedule.id, input.id));
      return slotCount?.value ?? 0;
    });

    recordAuditEventSafe(context, {
      actionCode: "scheduling.schedule.delete",
      entityType: SCHEDULING_ENTITY,
      entityId: input.id,
      resultCode: "success",
    });

    return { id: input.id, removedSlots: removed };
  });

// ─── Slots ──────────────────────────────────────────────────────────────────

const listSlotsSchema = z.object({
  siteId: idSchema,
  practitionerId: idSchema.optional(),
  specialtyCode: idSchema.optional(),
  serviceUnitId: idSchema.optional(),
  modality: modalitySchema.optional(),
  status: slotStatusSchema.optional(),
  fromDate: z.coerce.date(),
  toDate: z.coerce.date(),
  limit: z.number().int().min(1).max(2000).default(500),
});

const listSlotsProcedure = permissionProcedure(PERMISSIONS.SCHEDULING_READ)
  .input(listSlotsSchema)
  .use(
    siteScopedProcedure(
      PERMISSIONS.SCHEDULING_READ,
      (input) => (input as { siteId: string }).siteId
    )
  )
  .output(z.object({ slots: z.array(slotSchema), total: z.number() }))
  .handler(async ({ context, input }) => {
    if (input.toDate.getTime() < input.fromDate.getTime()) {
      throw new ORPCError("BAD_REQUEST", {
        message: "El rango de fechas es inválido.",
      });
    }

    const canSeePhi = context.actor.permissions.has(PERMISSIONS.PATIENTS_READ);

    const rows = await context.db
      .select({
        slot: availabilitySlot,
        practitionerName: practitioner.fullName,
        serviceUnitName: serviceUnit.name,
        appointmentReason: appointment.reason,
        firstName: patient.firstName,
        middleName: patient.middleName,
        lastName1: patient.lastName1,
        lastName2: patient.lastName2,
      })
      .from(availabilitySlot)
      .leftJoin(
        practitioner,
        eq(practitioner.id, availabilitySlot.practitionerId)
      )
      .leftJoin(serviceUnit, eq(serviceUnit.id, availabilitySlot.serviceUnitId))
      .leftJoin(appointment, eq(appointment.id, availabilitySlot.appointmentId))
      .leftJoin(patient, eq(patient.id, availabilitySlot.patientId))
      .where(
        and(
          eq(availabilitySlot.siteId, input.siteId),
          gte(availabilitySlot.startAt, input.fromDate),
          lte(availabilitySlot.startAt, input.toDate),
          input.practitionerId
            ? eq(availabilitySlot.practitionerId, input.practitionerId)
            : undefined,
          input.specialtyCode
            ? eq(availabilitySlot.specialtyCode, input.specialtyCode)
            : undefined,
          input.serviceUnitId
            ? eq(availabilitySlot.serviceUnitId, input.serviceUnitId)
            : undefined,
          input.modality
            ? eq(availabilitySlot.modality, input.modality)
            : undefined,
          input.status ? eq(availabilitySlot.status, input.status) : undefined
        )
      )
      .orderBy(asc(availabilitySlot.startAt))
      .limit(input.limit);

    return {
      total: rows.length,
      slots: rows.map((row) => ({
        ...row.slot,
        practitionerName: row.practitionerName,
        serviceUnitName: row.serviceUnitName,
        appointmentReason: canSeePhi ? row.appointmentReason : null,
        patientId: canSeePhi ? row.slot.patientId : null,
        patientName:
          canSeePhi && row.firstName
            ? patientFullName({
                firstName: row.firstName,
                middleName: row.middleName,
                lastName1: row.lastName1 ?? "",
                lastName2: row.lastName2,
              })
            : null,
      })),
    };
  });

/** Búsqueda de cupos libres para Admisión (no expone PHI). */
const searchAvailabilityProcedure = permissionProcedure(
  PERMISSIONS.SCHEDULING_READ
)
  .input(
    z.object({
      siteId: idSchema,
      practitionerId: idSchema.optional(),
      serviceUnitId: idSchema.optional(),
      specialtyCode: idSchema.optional(),
      modality: modalitySchema.optional(),
      fromDate: z.coerce.date(),
      toDate: z.coerce.date(),
      limit: z.number().int().min(1).max(500).default(200),
    })
  )
  .use(
    siteScopedProcedure(
      PERMISSIONS.SCHEDULING_READ,
      (input) => (input as { siteId: string }).siteId
    )
  )
  .output(
    z.object({
      slots: z.array(
        slotSchema.omit({
          patientId: true,
          patientName: true,
          appointmentReason: true,
        })
      ),
      total: z.number(),
    })
  )
  .handler(async ({ context, input }) => {
    const rows = await context.db
      .select({
        slot: availabilitySlot,
        practitionerName: practitioner.fullName,
        serviceUnitName: serviceUnit.name,
      })
      .from(availabilitySlot)
      .leftJoin(
        practitioner,
        eq(practitioner.id, availabilitySlot.practitionerId)
      )
      .leftJoin(serviceUnit, eq(serviceUnit.id, availabilitySlot.serviceUnitId))
      .where(
        and(
          eq(availabilitySlot.siteId, input.siteId),
          eq(availabilitySlot.status, "available"),
          gte(availabilitySlot.startAt, bookableRangeStart(input.fromDate)),
          lte(availabilitySlot.startAt, input.toDate),
          input.practitionerId
            ? eq(availabilitySlot.practitionerId, input.practitionerId)
            : undefined,
          input.serviceUnitId
            ? eq(availabilitySlot.serviceUnitId, input.serviceUnitId)
            : undefined,
          input.specialtyCode
            ? eq(availabilitySlot.specialtyCode, input.specialtyCode)
            : undefined,
          input.modality
            ? eq(availabilitySlot.modality, input.modality)
            : undefined
        )
      )
      .orderBy(asc(availabilitySlot.startAt))
      .limit(input.limit);

    return {
      total: rows.length,
      slots: rows.map((row) => ({
        ...row.slot,
        practitionerName: row.practitionerName,
        serviceUnitName: row.serviceUnitName,
      })),
    };
  });

/** Admisión: reserva un cupo libre y crea la cita en una transacción. */
const bookSlotSchema = z.object({
  slotId: idSchema,
  patientId: idSchema,
  /** Requerido cuando el cupo es service-level o la especialidad exige MF. */
  practitionerId: idSchema.optional(),
  reason: z.string().min(1),
  notes: z.string().min(1).nullable().optional(),
  /**
   * Primera vez o control. Se deja opcional a proposito: las citas creadas
   * antes de que existiera el campo quedan en `null` y no se les inventa un
   * valor, porque el codigo CPMS de la factura depende de esto.
   */
  visitType: z.enum(["first_time", "follow_up"]).nullable().optional(),
});

const bookSlotProcedure = permissionProcedure(PERMISSIONS.PATIENTS_WRITE)
  .input(bookSlotSchema)
  .use(
    patientScopedProcedure(
      PERMISSIONS.PATIENTS_WRITE,
      (input) => (input as z.infer<typeof bookSlotSchema>).patientId
    )
  )
  .output(z.object({ appointmentId: z.string(), slotId: z.string() }))
  .handler(async ({ context, input }) => {
    const [slot] = await context.db
      .select()
      .from(availabilitySlot)
      .where(eq(availabilitySlot.id, input.slotId))
      .limit(1);

    if (!slot) {
      throw new ORPCError("NOT_FOUND", { message: "Cupo no encontrado." });
    }

    await requireSiteAccess(context, slot.siteId, PERMISSIONS.PATIENTS_WRITE);

    if (slot.status !== "available") {
      throw new ORPCError("CONFLICT", {
        message: "El cupo ya no está disponible.",
      });
    }

    assertNotInThePast(slot.startAt);
    await assertPatientHasNoOverlap(
      context,
      input.patientId,
      slot.startAt,
      slot.durationMinutes
    );

    let resolvedPractitionerId: string;
    try {
      resolvedPractitionerId = resolveBookingPractitionerId({
        slotPractitionerId: slot.practitionerId,
        requestedPractitionerId: input.practitionerId,
        specialtyCode: slot.specialtyCode,
      });
    } catch (error) {
      const code =
        error instanceof Error ? error.message : "PRACTITIONER_REQUIRED";
      throw new ORPCError("BAD_REQUEST", {
        message: bookingPractitionerErrorMessage(code),
      });
    }

    await assertPractitionerIsResponsibleAt(
      context,
      resolvedPractitionerId,
      slot.siteId,
      localDateKey(slot.startAt)
    );
    await assertPractitionerHasNoOverlap(
      context,
      resolvedPractitionerId,
      slot.startAt,
      slot.durationMinutes
    );

    const appointmentId = crypto.randomUUID();

    await context.db.transaction(async (tx) => {
      await tx.insert(appointment).values({
        id: appointmentId,
        patientId: input.patientId,
        practitionerId: resolvedPractitionerId,
        siteId: slot.siteId,
        serviceUnitId: slot.serviceUnitId,
        scheduledAt: slot.startAt,
        durationMinutes: slot.durationMinutes,
        status: "scheduled",
        reason: input.reason,
        notes: input.notes ?? null,
        visitType: input.visitType ?? null,
        createdBy: context.session.user.id,
      });

      const claimed = await tx
        .update(availabilitySlot)
        .set({
          status: "booked",
          appointmentId,
          patientId: input.patientId,
          practitionerId: resolvedPractitionerId,
        })
        .where(
          and(
            eq(availabilitySlot.id, input.slotId),
            eq(availabilitySlot.status, "available")
          )
        )
        .returning({ id: availabilitySlot.id });

      if (claimed.length === 0) {
        throw new ORPCError("CONFLICT", {
          message: "El cupo ya no está disponible.",
        });
      }
    });

    // El recordatorio se programa solo. Si falla, la cita ya quedo agendada:
    // encolar un aviso nunca debe tumbar la reserva.
    await enqueueNotificationSafe(context, {
      appointmentId,
      kind: "appointment_reminder",
    });

    recordAuditEventSafe(context, {
      actionCode: "scheduling.slot.book",
      entityType: SLOT_ENTITY,
      entityId: input.slotId,
      patientId: input.patientId,
      resultCode: "success",
    });
    // Segundo evento a nombre de la cita: el historial del panel de agenda se
    // consulta por `entityId = appointmentId`.
    recordAuditEventSafe(context, {
      actionCode: "scheduling.appointment.book",
      entityType: "appointment",
      entityId: appointmentId,
      patientId: input.patientId,
      resultCode: "success",
    });

    return { appointmentId, slotId: input.slotId };
  });

/** Libera un cupo y cancela la cita asociada. */
const releaseSlotProcedure = permissionProcedure(PERMISSIONS.PATIENTS_WRITE)
  .input(z.object({ slotId: idSchema, cancelledReason: z.string().min(1) }))
  .output(
    z.object({
      slotId: z.string(),
      appointmentId: z.string().nullable(),
      /** Misma politica que al cancelar desde la agenda. */
      slotRelease: z.object({
        action: z.enum(["republish", "retire"]),
        message: z.string(),
        minutesUntilSlot: z.number(),
        reason: z.string(),
        slotId: z.string().nullable(),
      }),
    })
  )
  .handler(async ({ context, input }) => {
    const [slot] = await context.db
      .select()
      .from(availabilitySlot)
      .where(eq(availabilitySlot.id, input.slotId))
      .limit(1);

    if (!slot) {
      throw new ORPCError("NOT_FOUND", { message: "Cupo no encontrado." });
    }
    if (slot.status !== "booked") {
      throw new ORPCError("BAD_REQUEST", {
        message: "El cupo no tiene una cita agendada.",
      });
    }

    await requireSiteAccess(context, slot.siteId, PERMISSIONS.PATIENTS_WRITE);
    if (slot.patientId) {
      await requirePatientAccess(context, slot.patientId, "write");
    }

    const releasedAppointmentId = slot.appointmentId;
    const release = releasedAppointmentId
      ? await resolveSlotRelease(context, releasedAppointmentId)
      : {
          decision: {
            action: "republish" as const,
            message: "El cupo volvió a quedar disponible.",
            minutesUntilSlot: 0,
            reason: "republished" as const,
            slotId: input.slotId,
          },
        };

    await context.db.transaction(async (tx) => {
      if (releasedAppointmentId) {
        await tx
          .update(appointment)
          .set({
            status: "cancelled",
            cancelledAt: new Date(),
            cancelledReason: input.cancelledReason,
          })
          .where(eq(appointment.id, releasedAppointmentId));
      }
      await tx
        .update(availabilitySlot)
        .set({
          /*
           * Liberar desde el Maestro de Agenda se saltaba la politica y
           * republicaba siempre, incluso un cupo de dentro de diez minutos.
           * Ahora decide lo mismo que al cancelar desde la agenda.
           */
          status:
            release.decision.action === "republish" ? "available" : "closed",
          appointmentId: null,
          patientId: null,
        })
        .where(eq(availabilitySlot.id, input.slotId));
    });

    recordAuditEventSafe(context, {
      actionCode: "scheduling.slot.release",
      entityType: SLOT_ENTITY,
      entityId: input.slotId,
      patientId: slot.patientId,
      resultCode: "success",
    });

    return {
      slotId: input.slotId,
      appointmentId: releasedAppointmentId,
      slotRelease: release.decision,
    };
  });

// ─── Excepciones y bloqueos ─────────────────────────────────────────────────

const exceptionRangeSchema = z.object({
  siteId: idSchema,
  practitionerId: idSchema.nullable().optional(),
  startAt: z.coerce.date(),
  endAt: z.coerce.date(),
  /**
   * La vista previa no lo usaba para calcular, pero aceptarlo hace que se
   * valide aqui y no al pulsar «Crear»: antes se podia previsualizar un
   * bloqueo con un tipo que `createException` iba a rechazar despues.
   */
  exceptionType: exceptionTypeSchema.optional(),
});

function assertRange(startAt: Date, endAt: Date): void {
  if (endAt.getTime() <= startAt.getTime()) {
    throw new ORPCError("BAD_REQUEST", {
      message: "La fecha/hora final debe ser posterior a la inicial.",
    });
  }
}

const previewExceptionImpactProcedure = permissionProcedure(
  PERMISSIONS.SCHEDULING_READ
)
  .input(exceptionRangeSchema)
  .use(
    siteScopedProcedure(
      PERMISSIONS.SCHEDULING_READ,
      (input) => (input as { siteId: string }).siteId
    )
  )
  .output(
    z.object({
      affectedAppointments: z.array(impactAppointmentSchema),
      affectedSlots: z.number(),
      availableSlots: z.number(),
    })
  )
  .handler(async ({ context, input }) => {
    assertRange(input.startAt, input.endAt);

    const practitionerFilter = input.practitionerId
      ? eq(appointment.practitionerId, input.practitionerId)
      : undefined;

    const appointmentRows = await context.db
      .select({
        appointment,
        firstName: patient.firstName,
        middleName: patient.middleName,
        lastName1: patient.lastName1,
        lastName2: patient.lastName2,
        practitionerName: practitioner.fullName,
      })
      .from(appointment)
      .leftJoin(patient, eq(patient.id, appointment.patientId))
      .leftJoin(practitioner, eq(practitioner.id, appointment.practitionerId))
      .where(
        and(
          eq(appointment.siteId, input.siteId),
          inArray(appointment.status, ["scheduled", "confirmed"]),
          gte(appointment.scheduledAt, input.startAt),
          lt(appointment.scheduledAt, input.endAt),
          practitionerFilter
        )
      )
      .orderBy(asc(appointment.scheduledAt));

    const slotRows = await context.db
      .select({
        status: availabilitySlot.status,
        value: count(),
      })
      .from(availabilitySlot)
      .where(
        and(
          eq(availabilitySlot.siteId, input.siteId),
          gte(availabilitySlot.startAt, input.startAt),
          lt(availabilitySlot.startAt, input.endAt),
          input.practitionerId
            ? eq(availabilitySlot.practitionerId, input.practitionerId)
            : undefined
        )
      )
      .groupBy(availabilitySlot.status);

    const canSeePhi = context.actor.permissions.has(PERMISSIONS.PATIENTS_READ);

    return {
      affectedAppointments: appointmentRows.map((row) => ({
        appointmentId: row.appointment.id,
        scheduledAt: row.appointment.scheduledAt,
        durationMinutes: row.appointment.durationMinutes,
        reason: canSeePhi ? row.appointment.reason : "—",
        status: row.appointment.status,
        patientId: row.appointment.patientId,
        patientName:
          canSeePhi && row.firstName
            ? patientFullName({
                firstName: row.firstName,
                middleName: row.middleName,
                lastName1: row.lastName1 ?? "",
                lastName2: row.lastName2,
              })
            : null,
        practitionerId: row.appointment.practitionerId,
        practitionerName: row.practitionerName,
      })),
      affectedSlots: slotRows.reduce((total, row) => total + row.value, 0),
      availableSlots:
        slotRows.find((row) => row.status === "available")?.value ?? 0,
    };
  });

const createExceptionSchema = exceptionRangeSchema.extend({
  exceptionType: exceptionTypeSchema,
  reason: z.string().min(1),
  /** Cancela automáticamente las citas del rango con el motivo indicado. */
  cancelAffectedAppointments: z.boolean().default(false),
});

const createExceptionProcedure = permissionProcedure(
  PERMISSIONS.SCHEDULING_MANAGE
)
  .input(createExceptionSchema)
  .use(
    /*
      El alcance por sede se comprueba contra `scheduling.manage`, el mismo
      permiso de la puerta exterior.

      Decia `scheduling.overbook`, y `siteScopedProcedure` no solo comprueba la
      sede: tambien exige el permiso que se le pasa. Como ningun rol tiene los
      dos —el Maestro de Agenda tiene `manage` y no `overbook`; Admision, al
      reves— **nadie podia bloquear la agenda**: ni un feriado, ni unas
      vacaciones, ni una baja. La pantalla de Bloqueos existia y respondia
      «Access denied» a todo el mundo.
    */
    siteScopedProcedure(
      PERMISSIONS.SCHEDULING_MANAGE,
      (input) => (input as { siteId: string }).siteId
    )
  )
  .output(
    z.object({
      id: z.string(),
      blockedSlots: z.number(),
      cancelledAppointments: z.number(),
      pendingAppointments: z.number(),
    })
  )
  .handler(async ({ context, input }) => {
    assertRange(input.startAt, input.endAt);

    const practitionerId = input.practitionerId ?? null;

    const pending = await context.db
      .select({ id: appointment.id })
      .from(appointment)
      .where(
        and(
          eq(appointment.siteId, input.siteId),
          inArray(appointment.status, ["scheduled", "confirmed"]),
          gte(appointment.scheduledAt, input.startAt),
          lt(appointment.scheduledAt, input.endAt),
          practitionerId
            ? eq(appointment.practitionerId, practitionerId)
            : undefined
        )
      );

    if (pending.length > 0 && !input.cancelAffectedAppointments) {
      throw new ORPCError("CONFLICT", {
        message: `El rango afecta ${pending.length} cita(s) programada(s). Reprograme o confirme la cancelación masiva para continuar.`,
      });
    }

    const exceptionId = crypto.randomUUID();

    const result = await context.db.transaction(async (tx) => {
      await tx.insert(scheduleException).values({
        id: exceptionId,
        practitionerId,
        siteId: input.siteId,
        exceptionType: input.exceptionType,
        startAt: input.startAt,
        endAt: input.endAt,
        reason: input.reason,
        status: "active",
        createdBy: context.session.user.id,
      });

      let cancelled = 0;
      if (pending.length > 0) {
        const cancelledRows = await tx
          .update(appointment)
          .set({
            status: "cancelled",
            cancelledAt: new Date(),
            cancelledReason: `Bloqueo de agenda: ${input.reason}`,
          })
          .where(
            inArray(
              appointment.id,
              pending.map((row) => row.id)
            )
          )
          .returning({ id: appointment.id });
        cancelled = cancelledRows.length;

        await tx
          .update(availabilitySlot)
          .set({ status: "available", appointmentId: null, patientId: null })
          .where(
            inArray(
              availabilitySlot.appointmentId,
              pending.map((row) => row.id)
            )
          );
      }

      const blocked = await tx
        .update(availabilitySlot)
        .set({ status: "blocked", blockedByExceptionId: exceptionId })
        .where(
          and(
            eq(availabilitySlot.siteId, input.siteId),
            eq(availabilitySlot.status, "available"),
            gte(availabilitySlot.startAt, input.startAt),
            lt(availabilitySlot.startAt, input.endAt),
            practitionerId
              ? eq(availabilitySlot.practitionerId, practitionerId)
              : undefined
          )
        )
        .returning({ id: availabilitySlot.id });

      await tx
        .update(scheduleException)
        .set({
          blockedSlots: blocked.length,
          affectedAppointments: cancelled,
        })
        .where(eq(scheduleException.id, exceptionId));

      return { blocked: blocked.length, cancelled };
    });

    recordAuditEventSafe(context, {
      actionCode: "scheduling.exception.create",
      entityType: EXCEPTION_ENTITY,
      entityId: exceptionId,
      resultCode: "success",
    });

    return {
      id: exceptionId,
      blockedSlots: result.blocked,
      cancelledAppointments: result.cancelled,
      pendingAppointments: pending.length,
    };
  });

const listExceptionsProcedure = permissionProcedure(PERMISSIONS.SCHEDULING_READ)
  .input(
    z.object({
      siteId: idSchema,
      practitionerId: idSchema.optional(),
      status: z.enum(["active", "released"]).optional(),
      limit: z.number().int().min(1).max(200).default(50),
      offset: z.number().int().min(0).default(0),
    })
  )
  .use(
    siteScopedProcedure(
      PERMISSIONS.SCHEDULING_READ,
      (input) => (input as { siteId: string }).siteId
    )
  )
  .output(
    z.object({
      exceptions: z.array(exceptionSchema),
      total: z.number(),
      limit: z.number(),
      offset: z.number(),
    })
  )
  .handler(async ({ context, input }) => {
    const where = and(
      eq(scheduleException.siteId, input.siteId),
      input.practitionerId
        ? eq(scheduleException.practitionerId, input.practitionerId)
        : undefined,
      input.status ? eq(scheduleException.status, input.status) : undefined
    );

    const [rows, totalRows] = await Promise.all([
      context.db
        .select({
          exception: scheduleException,
          practitionerName: practitioner.fullName,
        })
        .from(scheduleException)
        .leftJoin(
          practitioner,
          eq(practitioner.id, scheduleException.practitionerId)
        )
        .where(where)
        .orderBy(asc(scheduleException.startAt))
        .limit(input.limit)
        .offset(input.offset),
      context.db
        .select({ value: count() })
        .from(scheduleException)
        .where(where),
    ]);

    return {
      exceptions: rows.map((row) => ({
        ...row.exception,
        practitionerName: row.practitionerName,
      })),
      total: totalRows.at(0)?.value ?? 0,
      limit: input.limit,
      offset: input.offset,
    };
  });

const releaseExceptionProcedure = permissionProcedure(
  PERMISSIONS.SCHEDULING_MANAGE
)
  .input(z.object({ id: idSchema }))
  .output(z.object({ id: z.string(), releasedSlots: z.number() }))
  .handler(async ({ context, input }) => {
    const [existing] = await context.db
      .select()
      .from(scheduleException)
      .where(eq(scheduleException.id, input.id))
      .limit(1);

    if (!existing) {
      throw new ORPCError("NOT_FOUND", { message: "Bloqueo no encontrado." });
    }
    if (existing.status !== "active") {
      throw new ORPCError("BAD_REQUEST", {
        message: "El bloqueo ya fue liberado.",
      });
    }

    await requireSiteAccess(
      context,
      existing.siteId,
      PERMISSIONS.SCHEDULING_MANAGE
    );

    const released = await context.db.transaction(async (tx) => {
      const rows = await tx
        .update(availabilitySlot)
        .set({ status: "available", blockedByExceptionId: null })
        .where(
          and(
            eq(availabilitySlot.blockedByExceptionId, input.id),
            eq(availabilitySlot.status, "blocked")
          )
        )
        .returning({ id: availabilitySlot.id });

      await tx
        .update(scheduleException)
        .set({ status: "released", releasedAt: new Date() })
        .where(eq(scheduleException.id, input.id));

      return rows.length;
    });

    recordAuditEventSafe(context, {
      actionCode: "scheduling.exception.release",
      entityType: EXCEPTION_ENTITY,
      entityId: input.id,
      resultCode: "success",
    });

    return { id: input.id, releasedSlots: released };
  });

/*
  Bloqueos que se crean de a muchos: los feriados de un ano y las ocurrencias
  de un bloqueo recurrente.

  Los dos hacen lo mismo que `createException` —insertar la excepcion, cancelar
  las citas que estorban y marcar los cupos como bloqueados— pero decenas de
  veces y bajo una sola transaccion. Comparten `seriesId` para poder liberarse
  juntos: quien pone los dieciocho feriados de Colombia tiene que poder
  quitarlos de una vez cuando la clinica decide abrir el 12 de octubre.
*/

interface BlockRange {
  endAt: Date;
  reason: string;
  startAt: Date;
}

interface BlockTarget {
  exceptionType: string;
  practitionerId: string | null;
  siteId: string;
}

/**
 * Condicion de «cae dentro de alguno de estos rangos».
 *
 * La usan la tabla de citas y la de cupos, que son columnas de tablas
 * distintas aunque guarden lo mismo: un instante.
 */
function withinAnyRange(
  column: typeof appointment.scheduledAt | typeof availabilitySlot.startAt,
  ranges: readonly BlockRange[]
) {
  return or(
    ...ranges.map((range) =>
      and(gte(column, range.startAt), lt(column, range.endAt))
    )
  );
}

/** Citas vivas que caen dentro de los rangos que se van a bloquear. */
async function findPendingInRanges(
  context: Context,
  target: BlockTarget,
  ranges: readonly BlockRange[]
): Promise<{ id: string }[]> {
  return await context.db
    .select({ id: appointment.id })
    .from(appointment)
    .where(
      and(
        eq(appointment.siteId, target.siteId),
        inArray(appointment.status, ["scheduled", "confirmed"]),
        withinAnyRange(appointment.scheduledAt, ranges),
        target.practitionerId
          ? eq(appointment.practitionerId, target.practitionerId)
          : undefined
      )
    );
}

interface SeriesMeta {
  createdBy: string;
  recurrenceLabel: string | null;
  seriesId: string;
}

type BlockTx = Parameters<Parameters<Context["db"]["transaction"]>[0]>[0];

/** Inserta una excepcion y bloquea los cupos libres de su rango. */
async function insertBlock(
  tx: BlockTx,
  target: BlockTarget,
  range: BlockRange,
  meta: SeriesMeta
): Promise<number> {
  const exceptionId = crypto.randomUUID();

  await tx.insert(scheduleException).values({
    id: exceptionId,
    practitionerId: target.practitionerId,
    siteId: target.siteId,
    exceptionType: target.exceptionType,
    startAt: range.startAt,
    endAt: range.endAt,
    reason: range.reason,
    seriesId: meta.seriesId,
    recurrenceLabel: meta.recurrenceLabel,
    status: "active",
    createdBy: meta.createdBy,
  });

  const blocked = await tx
    .update(availabilitySlot)
    .set({ status: "blocked", blockedByExceptionId: exceptionId })
    .where(
      and(
        eq(availabilitySlot.siteId, target.siteId),
        eq(availabilitySlot.status, "available"),
        gte(availabilitySlot.startAt, range.startAt),
        lt(availabilitySlot.startAt, range.endAt),
        target.practitionerId
          ? eq(availabilitySlot.practitionerId, target.practitionerId)
          : undefined
      )
    )
    .returning({ id: availabilitySlot.id });

  await tx
    .update(scheduleException)
    .set({ blockedSlots: blocked.length })
    .where(eq(scheduleException.id, exceptionId));

  return blocked.length;
}

/** Cancela las citas del rango y devuelve sus cupos al estado libre. */
async function cancelPendingInTx(
  tx: BlockTx,
  ids: readonly string[],
  reason: string
): Promise<number> {
  if (ids.length === 0) {
    return 0;
  }
  const cancelled = await tx
    .update(appointment)
    .set({
      status: "cancelled",
      cancelledAt: new Date(),
      cancelledReason: `Bloqueo de agenda: ${reason}`,
    })
    .where(inArray(appointment.id, [...ids]))
    .returning({ id: appointment.id });

  await tx
    .update(availabilitySlot)
    .set({ status: "available", appointmentId: null, patientId: null })
    .where(inArray(availabilitySlot.appointmentId, [...ids]));

  return cancelled.length;
}

/** Un destino y los rangos que le tocan. Varios planes = varias sedes. */
interface BlockPlan {
  ranges: readonly BlockRange[];
  target: BlockTarget;
}

interface PlanOutcome {
  blockedSlots: number;
  cancelledAppointments: number;
  createdBlocks: number;
  siteId: string;
}

interface BatchBlockResult {
  blockedSlots: number;
  cancelledAppointments: number;
  createdBlocks: number;
  perSite: PlanOutcome[];
  seriesId: string;
}

/**
 * Aplica todos los planes en una sola transaccion.
 *
 * Un plan por sede: los feriados de una institucion con cinco sedes entran o
 * no entran juntos, sin dejar tres sedes con el calendario puesto y dos sin
 * el. Las citas se cancelan **antes** de bloquear, para que el cupo que libera
 * la cancelacion quede bloqueado y no vuelva al mostrador como disponible.
 *
 * El `seriesId` es el mismo para todos los planes: es lo que permite deshacer
 * de una vez lo que se aplico de una vez, aunque abarque varias sedes.
 */
async function applyBlockBatch(
  context: Context,
  plans: readonly BlockPlan[],
  options: {
    cancelAffectedAppointments: boolean;
    createdBy: string;
    reason: string;
    recurrenceLabel: string | null;
  }
): Promise<BatchBlockResult> {
  const pendingByPlan = await Promise.all(
    plans.map((plan) => findPendingInRanges(context, plan.target, plan.ranges))
  );
  const pendingTotal = pendingByPlan.reduce(
    (total, rows) => total + rows.length,
    0
  );

  if (pendingTotal > 0 && !options.cancelAffectedAppointments) {
    throw new ORPCError("CONFLICT", {
      message: `El periodo afecta ${pendingTotal} cita(s) programada(s). Reprograme o confirme la cancelación masiva para continuar.`,
    });
  }

  const meta: SeriesMeta = {
    createdBy: options.createdBy,
    recurrenceLabel: options.recurrenceLabel,
    seriesId: crypto.randomUUID(),
  };

  return await context.db.transaction(async (tx) => {
    const perSite: PlanOutcome[] = [];

    for (const [index, plan] of plans.entries()) {
      const cancelledAppointments = await cancelPendingInTx(
        tx,
        (pendingByPlan[index] ?? []).map((row) => row.id),
        options.reason
      );

      let blockedSlots = 0;
      for (const range of plan.ranges) {
        blockedSlots += await insertBlock(tx, plan.target, range, meta);
      }

      perSite.push({
        blockedSlots,
        cancelledAppointments,
        createdBlocks: plan.ranges.length,
        siteId: plan.target.siteId,
      });
    }

    return {
      blockedSlots: perSite.reduce((total, row) => total + row.blockedSlots, 0),
      cancelledAppointments: perSite.reduce(
        (total, row) => total + row.cancelledAppointments,
        0
      ),
      createdBlocks: perSite.reduce(
        (total, row) => total + row.createdBlocks,
        0
      ),
      perSite,
      seriesId: meta.seriesId,
    };
  });
}

/*
  Feriados nacionales.

  Cada feriado se bloqueaba a mano. Son dieciseis al ano en Peru y dieciocho en
  Colombia, varios de ellos moviles: alguien tenia que acordarse de todos,
  calcular los que dependen de la Pascua y los que la ley Emiliani corre al
  lunes, y no saltarse ninguno. Cuando se saltaba uno, la agenda publicaba
  cupos de un dia en que no habia nadie, y el paciente se enteraba al llegar.

  El pais lo dice quien lo pide, no la sede: la base no guarda pais y no se va
  a inventar aqui una columna que nadie llena. La pantalla lo elige; el permiso
  por sede se comprueba igual.
*/

const holidayCountrySchema = z.enum(["PE", "CO"]);

/** El ano que se puede publicar: desde el primero con la ley peruana vigente. */
const holidayYearSchema = z.number().int().min(2024).max(2100);

const holidaySchema = z.object({
  /** `true` solo si esta bloqueado en TODAS las sedes consultadas. */
  alreadyBlocked: z.boolean(),
  /** En cuantas de las sedes consultadas ya esta bloqueado. */
  blockedSites: z.number(),
  date: z.string(),
  movable: z.boolean(),
  name: z.string(),
});

/**
 * Un feriado no se aplica a una sede: se aplica a la institucion.
 *
 * Un hospital con cinco sedes tenia que repetir la operacion cinco veces, y
 * bastaba con que alguien se distrajera en la cuarta para que esa sede
 * publicara cupos el 25 de diciembre. Se piden las sedes de una vez y se
 * escriben bajo una sola transaccion.
 *
 * Como el alcance ya no es una sede sino varias, el permiso se comprueba sede
 * por sede con `requireSiteAccess`: `siteScopedProcedure` solo sabe mirar una,
 * y dejarlo asi habria permitido colar en la lista una sede ajena.
 */
const siteIdsSchema = z.array(idSchema).min(1).max(100);

async function assertSitesAllowed(
  context: Context,
  siteIds: readonly string[],
  permission: string
): Promise<void> {
  for (const siteId of new Set(siteIds)) {
    await requireSiteAccess(context, siteId, permission);
  }
}

/** Nombre de cada sede, para que el informe no hable de identificadores. */
async function siteNames(
  context: Context,
  siteIds: readonly string[]
): Promise<Map<string, string>> {
  const rows = await context.db
    .select({ id: site.id, name: site.name })
    .from(site)
    .where(inArray(site.id, [...new Set(siteIds)]));
  return new Map(rows.map((row) => [row.id, row.name]));
}

/** Dias del ano ya bloqueados como feriado, por sede. */
async function blockedHolidayDays(
  context: Context,
  siteIds: readonly string[],
  year: number
): Promise<Map<string, Set<string>>> {
  const rows = await context.db
    .select({
      siteId: scheduleException.siteId,
      startAt: scheduleException.startAt,
    })
    .from(scheduleException)
    .where(
      and(
        inArray(scheduleException.siteId, [...new Set(siteIds)]),
        eq(scheduleException.exceptionType, "holiday"),
        eq(scheduleException.status, "active"),
        gte(scheduleException.startAt, startOfLocalDay(`${year}-01-01`)),
        lt(scheduleException.startAt, endOfLocalDay(`${year}-12-31`))
      )
    );

  const bySite = new Map<string, Set<string>>();
  for (const siteId of siteIds) {
    bySite.set(siteId, new Set());
  }
  for (const row of rows) {
    bySite.get(row.siteId)?.add(localDateKey(row.startAt));
  }
  return bySite;
}

const listHolidaysProcedure = permissionProcedure(PERMISSIONS.SCHEDULING_READ)
  .input(
    z.object({
      country: holidayCountrySchema,
      siteIds: siteIdsSchema,
      year: holidayYearSchema,
    })
  )
  .output(z.object({ holidays: z.array(holidaySchema) }))
  .handler(async ({ context, input }) => {
    await assertSitesAllowed(
      context,
      input.siteIds,
      PERMISSIONS.SCHEDULING_READ
    );

    /*
      Se marca en cuantas sedes esta ya bloqueado para que aplicar dos veces el
      mismo ano no cree duplicados, y para que quien mira la lista distinga
      «puesto en todas» de «puesto en tres de cinco», que es el estado en que
      queda una institucion que dio de alta una sede a mitad de ano.
    */
    const blocked = await blockedHolidayDays(
      context,
      input.siteIds,
      input.year
    );
    const total = new Set(input.siteIds).size;

    return {
      holidays: holidaysForYear(input.country, input.year).map((holiday) => {
        let blockedSites = 0;
        for (const days of blocked.values()) {
          if (days.has(holiday.date)) {
            blockedSites++;
          }
        }
        return {
          ...holiday,
          alreadyBlocked: blockedSites === total,
          blockedSites,
        };
      }),
    };
  });

const applyHolidaysProcedure = permissionProcedure(
  PERMISSIONS.SCHEDULING_MANAGE
)
  .input(
    z.object({
      cancelAffectedAppointments: z.boolean().default(false),
      country: holidayCountrySchema,
      /**
       * Vacio significa todos los del ano. Una clinica que si atiende el 1 de
       * mayo desmarca ese dia en la pantalla y el resto se aplica igual.
       */
      dates: z.array(z.string()).default([]),
      siteIds: siteIdsSchema,
      year: holidayYearSchema,
    })
  )
  .output(
    z.object({
      /** Fechas que se aplicaron en al menos una sede. */
      appliedDates: z.array(z.string()),
      blockedSlots: z.number(),
      cancelledAppointments: z.number(),
      /** Que paso en cada sede, con su nombre: el informe no habla de ids. */
      perSite: z.array(
        z.object({
          appliedDates: z.array(z.string()),
          blockedSlots: z.number(),
          cancelledAppointments: z.number(),
          siteId: z.string(),
          siteName: z.string(),
          skippedDates: z.array(z.string()),
        })
      ),
      seriesId: z.string().nullable(),
      /** Fechas que no hizo falta tocar en ninguna sede. */
      skippedDates: z.array(z.string()),
    })
  )
  .handler(async ({ context, input }) => {
    await assertSitesAllowed(
      context,
      input.siteIds,
      PERMISSIONS.SCHEDULING_MANAGE
    );

    const catalog = holidaysForYear(input.country, input.year);
    const wanted =
      input.dates.length > 0
        ? new Set(input.dates)
        : new Set(catalog.map((holiday) => holiday.date));

    const selected = catalog.filter((holiday) => wanted.has(holiday.date));
    if (selected.length === 0) {
      throw new ORPCError("BAD_REQUEST", {
        message:
          "Ninguna de las fechas indicadas es feriado nacional de ese año.",
      });
    }

    /*
      Cada sede va por su cuenta al decidir que falta: una que se dio de alta a
      mitad de ano puede tener puestos los de diciembre y ninguno de los de
      marzo. Aplicar sobre lo que ya esta no duplica, se omite.
    */
    const blocked = await blockedHolidayDays(
      context,
      input.siteIds,
      input.year
    );
    const names = await siteNames(context, input.siteIds);

    const perSitePlan = [...new Set(input.siteIds)].map((siteId) => {
      const already = blocked.get(siteId) ?? new Set<string>();
      return {
        pending: selected.filter((holiday) => !already.has(holiday.date)),
        siteId,
        skipped: selected
          .filter((holiday) => already.has(holiday.date))
          .map((holiday) => holiday.date),
      };
    });

    const plans: BlockPlan[] = perSitePlan
      .filter((entry) => entry.pending.length > 0)
      .map((entry) => ({
        ranges: entry.pending.map((holiday) => ({
          endAt: endOfLocalDay(holiday.date),
          reason: `Feriado nacional: ${holiday.name}`,
          startAt: startOfLocalDay(holiday.date),
        })),
        target: {
          exceptionType: "holiday",
          practitionerId: null,
          siteId: entry.siteId,
        },
      }));

    const emptyReport = perSitePlan.map((entry) => ({
      appliedDates: [] as string[],
      blockedSlots: 0,
      cancelledAppointments: 0,
      siteId: entry.siteId,
      siteName: names.get(entry.siteId) ?? entry.siteId,
      skippedDates: entry.skipped,
    }));

    if (plans.length === 0) {
      return {
        appliedDates: [],
        blockedSlots: 0,
        cancelledAppointments: 0,
        perSite: emptyReport,
        seriesId: null,
        skippedDates: selected.map((holiday) => holiday.date),
      };
    }

    const label = `Feriados nacionales ${input.country} ${input.year}`;
    const result = await applyBlockBatch(context, plans, {
      cancelAffectedAppointments: input.cancelAffectedAppointments,
      createdBy: context.session.user.id,
      reason: label,
      recurrenceLabel: label,
    });

    recordAuditEventSafe(context, {
      actionCode: "scheduling.exception.holidays",
      entityType: EXCEPTION_ENTITY,
      entityId: result.seriesId,
      resultCode: "success",
    });

    const outcomeBySite = new Map(
      result.perSite.map((outcome) => [outcome.siteId, outcome])
    );
    const perSite = perSitePlan.map((entry) => {
      const outcome = outcomeBySite.get(entry.siteId);
      return {
        appliedDates: entry.pending.map((holiday) => holiday.date),
        blockedSlots: outcome?.blockedSlots ?? 0,
        cancelledAppointments: outcome?.cancelledAppointments ?? 0,
        siteId: entry.siteId,
        siteName: names.get(entry.siteId) ?? entry.siteId,
        skippedDates: entry.skipped,
      };
    });

    const appliedDates = [
      ...new Set(perSite.flatMap((entry) => entry.appliedDates)),
    ].sort();

    return {
      appliedDates,
      blockedSlots: result.blockedSlots,
      cancelledAppointments: result.cancelledAppointments,
      perSite,
      seriesId: result.seriesId,
      skippedDates: selected
        .map((holiday) => holiday.date)
        .filter((date) => !appliedDates.includes(date)),
    };
  });

/*
  Bloqueos recurrentes.

  «Reunion clinica todos los viernes de 15:00 a 16:00» habia que crearla semana
  a semana. Las ocurrencias se materializan como excepciones normales y
  comparten `seriesId`: todo lo que ya lee excepciones —la parrilla, el
  calendario maestro, la agenda del dia— sigue funcionando sin cambios.
*/

const recurringBlockSchema = z.object({
  cadence: z.enum(["weekly", "monthly"]),
  endTime: z.string(),
  fromDate: z.string(),
  intervalWeeks: z.number().int().min(1).max(8).optional(),
  practitionerId: idSchema.nullable().optional(),
  siteId: idSchema,
  startTime: z.string(),
  untilDate: z.string(),
  weekOfMonth: z.number().int().min(-1).max(4).optional(),
  weekdays: z.array(z.number().int().min(0).max(6)),
});

/** Traduce el error del modulo puro en un 400 con su propio mensaje. */
function expandOrBadRequest(input: RecurringBlockInput) {
  try {
    return expandRecurringBlock(input);
  } catch (error) {
    if (error instanceof RecurringBlockError) {
      throw new ORPCError("BAD_REQUEST", { message: error.message });
    }
    throw error;
  }
}

const previewRecurringBlockProcedure = permissionProcedure(
  PERMISSIONS.SCHEDULING_READ
)
  .input(recurringBlockSchema)
  .use(
    siteScopedProcedure(
      PERMISSIONS.SCHEDULING_READ,
      (input) => (input as { siteId: string }).siteId
    )
  )
  .output(
    z.object({
      affectedAppointments: z.number(),
      availableSlots: z.number(),
      description: z.string(),
      occurrences: z.array(z.object({ endAt: z.date(), startAt: z.date() })),
    })
  )
  .handler(async ({ context, input }) => {
    const occurrences = expandOrBadRequest(input);
    const ranges = occurrences.map((occurrence) => ({
      endAt: occurrence.endAt,
      reason: "",
      startAt: occurrence.startAt,
    }));
    const target: BlockTarget = {
      exceptionType: "other",
      practitionerId: input.practitionerId ?? null,
      siteId: input.siteId,
    };

    const [pending, slots] = await Promise.all([
      findPendingInRanges(context, target, ranges),
      context.db
        .select({ value: count() })
        .from(availabilitySlot)
        .where(
          and(
            eq(availabilitySlot.siteId, input.siteId),
            eq(availabilitySlot.status, "available"),
            withinAnyRange(availabilitySlot.startAt, ranges),
            input.practitionerId
              ? eq(availabilitySlot.practitionerId, input.practitionerId)
              : undefined
          )
        ),
    ]);

    return {
      affectedAppointments: pending.length,
      availableSlots: slots.at(0)?.value ?? 0,
      description: describeRecurringBlock(input),
      occurrences,
    };
  });

const createRecurringBlockProcedure = permissionProcedure(
  PERMISSIONS.SCHEDULING_MANAGE
)
  .input(
    recurringBlockSchema.extend({
      cancelAffectedAppointments: z.boolean().default(false),
      exceptionType: exceptionTypeSchema,
      reason: z.string().min(1),
    })
  )
  .use(
    siteScopedProcedure(
      PERMISSIONS.SCHEDULING_MANAGE,
      (input) => (input as { siteId: string }).siteId
    )
  )
  .output(
    z.object({
      blockedSlots: z.number(),
      cancelledAppointments: z.number(),
      createdBlocks: z.number(),
      description: z.string(),
      seriesId: z.string(),
    })
  )
  .handler(async ({ context, input }) => {
    const occurrences = expandOrBadRequest(input);
    const description = describeRecurringBlock(input);

    const result = await applyBlockBatch(
      context,
      [
        {
          ranges: occurrences.map((occurrence) => ({
            endAt: occurrence.endAt,
            reason: input.reason,
            startAt: occurrence.startAt,
          })),
          target: {
            exceptionType: input.exceptionType,
            practitionerId: input.practitionerId ?? null,
            siteId: input.siteId,
          },
        },
      ],
      {
        cancelAffectedAppointments: input.cancelAffectedAppointments,
        createdBy: context.session.user.id,
        reason: input.reason,
        recurrenceLabel: description,
      }
    );

    recordAuditEventSafe(context, {
      actionCode: "scheduling.exception.recurring.create",
      entityType: EXCEPTION_ENTITY,
      entityId: result.seriesId,
      resultCode: "success",
    });

    return { ...result, description };
  });

/**
 * Libera la serie entera.
 *
 * Quitar cincuenta bloqueos de uno en uno no es una opcion: quien pone una
 * serie tiene que poder deshacerla igual de rapido. Solo se liberan las
 * ocurrencias activas; las que alguien ya solto se quedan como estan.
 */
const releaseExceptionSeriesProcedure = permissionProcedure(
  PERMISSIONS.SCHEDULING_MANAGE
)
  .input(z.object({ seriesId: idSchema }))
  .output(
    z.object({
      releasedBlocks: z.number(),
      releasedSlots: z.number(),
      seriesId: z.string(),
    })
  )
  .handler(async ({ context, input }) => {
    const rows = await context.db
      .select({ id: scheduleException.id, siteId: scheduleException.siteId })
      .from(scheduleException)
      .where(
        and(
          eq(scheduleException.seriesId, input.seriesId),
          eq(scheduleException.status, "active")
        )
      );

    if (rows.length === 0) {
      throw new ORPCError("NOT_FOUND", {
        message: "No hay bloqueos activos con esa serie.",
      });
    }

    /*
      Una serie de feriados abarca varias sedes, asi que no basta con mirar la
      primera: quien libera tiene que poder hacerlo en todas las que toca.
    */
    await assertSitesAllowed(
      context,
      rows.map((row) => row.siteId),
      PERMISSIONS.SCHEDULING_MANAGE
    );

    const ids = rows.map((row) => row.id);

    const releasedSlots = await context.db.transaction(async (tx) => {
      const slots = await tx
        .update(availabilitySlot)
        .set({ status: "available", blockedByExceptionId: null })
        .where(
          and(
            inArray(availabilitySlot.blockedByExceptionId, ids),
            eq(availabilitySlot.status, "blocked")
          )
        )
        .returning({ id: availabilitySlot.id });

      await tx
        .update(scheduleException)
        .set({ status: "released", releasedAt: new Date() })
        .where(inArray(scheduleException.id, ids));

      return slots.length;
    });

    recordAuditEventSafe(context, {
      actionCode: "scheduling.exception.series.release",
      entityType: EXCEPTION_ENTITY,
      entityId: input.seriesId,
      resultCode: "success",
    });

    return {
      releasedBlocks: ids.length,
      releasedSlots,
      seriesId: input.seriesId,
    };
  });

/**
 * Conteo de cupos libres por dia para el calendario de Admision.
 * Permite ver de un vistazo que dias tienen disponibilidad antes de elegir hora.
 */
const availabilityCalendarProcedure = permissionProcedure(
  PERMISSIONS.SCHEDULING_READ
)
  .input(
    z.object({
      siteId: idSchema,
      practitionerId: idSchema.optional(),
      serviceUnitId: idSchema.optional(),
      specialtyCode: idSchema.optional(),
      modality: modalitySchema.optional(),
      fromDate: z.coerce.date(),
      toDate: z.coerce.date(),
    })
  )
  .use(
    siteScopedProcedure(
      PERMISSIONS.SCHEDULING_READ,
      (input) => (input as { siteId: string }).siteId
    )
  )
  .output(
    z.object({
      days: z.array(
        z.object({
          date: z.string(),
          availableSlots: z.number(),
        })
      ),
      totalAvailable: z.number(),
    })
  )
  .handler(async ({ context, input }) => {
    if (input.toDate.getTime() < input.fromDate.getTime()) {
      throw new ORPCError("BAD_REQUEST", {
        message: "El rango de fechas es invalido.",
      });
    }

    const rows = await context.db
      .select({ startAt: availabilitySlot.startAt })
      .from(availabilitySlot)
      .where(
        and(
          eq(availabilitySlot.siteId, input.siteId),
          eq(availabilitySlot.status, "available"),
          gte(availabilitySlot.startAt, bookableRangeStart(input.fromDate)),
          lte(availabilitySlot.startAt, input.toDate),
          input.practitionerId
            ? eq(availabilitySlot.practitionerId, input.practitionerId)
            : undefined,
          input.serviceUnitId
            ? eq(availabilitySlot.serviceUnitId, input.serviceUnitId)
            : undefined,
          input.specialtyCode
            ? eq(availabilitySlot.specialtyCode, input.specialtyCode)
            : undefined,
          input.modality
            ? eq(availabilitySlot.modality, input.modality)
            : undefined
        )
      );

    // Se agrupa en hora local del servidor, igual que la parrilla generada.
    const counts = new Map<string, number>();
    for (const row of rows) {
      const key = localDateKey(row.startAt);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }

    return {
      days: [...counts.entries()]
        .map(([date, availableSlots]) => ({ date, availableSlots }))
        .sort((a, b) => a.date.localeCompare(b.date)),
      totalAvailable: rows.length,
    };
  });

/** Profesionales con cupos libres en el rango, para el panel de Admision. */
const listAvailablePractitionersProcedure = permissionProcedure(
  PERMISSIONS.SCHEDULING_READ
)
  .input(
    z.object({
      siteId: idSchema,
      serviceUnitId: idSchema.optional(),
      specialtyCode: idSchema.optional(),
      modality: modalitySchema.optional(),
      fromDate: z.coerce.date(),
      toDate: z.coerce.date(),
    })
  )
  .use(
    siteScopedProcedure(
      PERMISSIONS.SCHEDULING_READ,
      (input) => (input as { siteId: string }).siteId
    )
  )
  .output(
    z.object({
      practitioners: z.array(
        z.object({
          practitionerId: z.string(),
          practitionerName: z.string().nullable(),
          specialtyName: z.string().nullable(),
          availableSlots: z.number(),
        })
      ),
      totalAvailable: z.number(),
    })
  )
  .handler(async ({ context, input }) => {
    const rows = await context.db
      .select({
        practitionerId: availabilitySlot.practitionerId,
        practitionerName: practitioner.fullName,
        specialtyName: availabilitySlot.specialtyName,
        value: count(),
      })
      .from(availabilitySlot)
      .leftJoin(
        practitioner,
        eq(practitioner.id, availabilitySlot.practitionerId)
      )
      .where(
        and(
          eq(availabilitySlot.siteId, input.siteId),
          eq(availabilitySlot.status, "available"),
          gte(availabilitySlot.startAt, bookableRangeStart(input.fromDate)),
          lte(availabilitySlot.startAt, input.toDate),
          input.serviceUnitId
            ? eq(availabilitySlot.serviceUnitId, input.serviceUnitId)
            : undefined,
          input.specialtyCode
            ? eq(availabilitySlot.specialtyCode, input.specialtyCode)
            : undefined,
          input.modality
            ? eq(availabilitySlot.modality, input.modality)
            : undefined
        )
      )
      .groupBy(
        availabilitySlot.practitionerId,
        practitioner.fullName,
        availabilitySlot.specialtyName
      );

    return {
      practitioners: rows
        .filter(
          (row): row is typeof row & { practitionerId: string } =>
            row.practitionerId !== null
        )
        .map((row) => ({
          practitionerId: row.practitionerId,
          practitionerName: row.practitionerName,
          specialtyName: row.specialtyName,
          availableSlots: row.value,
        }))
        .sort((a, b) => b.availableSlots - a.availableSlots),
      totalAvailable: rows.reduce((total, row) => total + row.value, 0),
    };
  });

/** Comprobante de la cita para la pantalla de confirmacion e impresion. */
const getBookingReceiptProcedure = permissionProcedure(
  PERMISSIONS.PATIENTS_READ
)
  .input(z.object({ appointmentId: idSchema }))
  .output(
    z.object({
      appointmentId: z.string(),
      scheduledAt: z.date(),
      durationMinutes: z.number(),
      status: z.string(),
      reason: z.string(),
      notes: z.string().nullable(),
      patientId: z.string(),
      patientName: z.string(),
      patientDocument: z.string(),
      practitionerName: z.string().nullable(),
      specialtyName: z.string().nullable(),
      siteName: z.string().nullable(),
      serviceUnitName: z.string().nullable(),
      modality: z.string().nullable(),
      createdAt: z.date(),
    })
  )
  .handler(async ({ context, input }) => {
    const [row] = await context.db
      .select({
        appointment,
        firstName: patient.firstName,
        middleName: patient.middleName,
        lastName1: patient.lastName1,
        lastName2: patient.lastName2,
        documentType: patient.primaryDocumentType,
        documentNumber: patient.primaryDocumentNumber,
        practitionerName: practitioner.fullName,
        siteName: site.name,
        serviceUnitName: serviceUnit.name,
      })
      .from(appointment)
      .leftJoin(patient, eq(patient.id, appointment.patientId))
      .leftJoin(practitioner, eq(practitioner.id, appointment.practitionerId))
      .leftJoin(site, eq(site.id, appointment.siteId))
      .leftJoin(serviceUnit, eq(serviceUnit.id, appointment.serviceUnitId))
      .where(eq(appointment.id, input.appointmentId))
      .limit(1);

    if (!row) {
      throw new ORPCError("NOT_FOUND", { message: "Cita no encontrada." });
    }

    await requirePatientAccess(context, row.appointment.patientId, "read");
    await requireSiteAccess(
      context,
      row.appointment.siteId,
      PERMISSIONS.PATIENTS_READ
    );

    const [slot] = await context.db
      .select({
        specialtyName: availabilitySlot.specialtyName,
        modality: availabilitySlot.modality,
      })
      .from(availabilitySlot)
      .where(eq(availabilitySlot.appointmentId, input.appointmentId))
      .limit(1);

    return {
      appointmentId: row.appointment.id,
      scheduledAt: row.appointment.scheduledAt,
      durationMinutes: row.appointment.durationMinutes,
      status: row.appointment.status,
      reason: row.appointment.reason,
      notes: row.appointment.notes,
      patientId: row.appointment.patientId,
      patientName: patientFullName({
        firstName: row.firstName ?? "",
        middleName: row.middleName,
        lastName1: row.lastName1 ?? "",
        lastName2: row.lastName2,
      }),
      patientDocument: [row.documentType, row.documentNumber]
        .filter(Boolean)
        .join(" "),
      practitionerName: row.practitionerName,
      specialtyName: slot?.specialtyName ?? null,
      siteName: row.siteName,
      serviceUnitName: row.serviceUnitName,
      modality: slot?.modality ?? null,
      createdAt: row.appointment.createdAt,
    };
  });

// ─── Ciclo de vida de la cita (Admision) ────────────────────────────────────

/**
 * Bloqueo optimista: `updated_at` se refresca en cada `update` (`$onUpdate`),
 * así que sirve de token de version. Si el cliente envia el sello que vio y no
 * coincide, otro usuario tocó la cita entre medias y la operacion se rechaza
 * en vez de pisar su cambio.
 */
function assertAppointmentUnchanged(
  current: Date,
  expected: Date | undefined
): void {
  if (expected && current.getTime() !== expected.getTime()) {
    throw new ORPCError("CONFLICT", {
      message:
        "Otro usuario modificó esta cita mientras la tenía abierta. Se recargaron los datos: revise el estado actual antes de repetir la acción.",
    });
  }
}

const setAppointmentStatusProcedure = permissionProcedure(
  PERMISSIONS.PATIENTS_WRITE
)
  .input(
    z.object({
      appointmentId: idSchema,
      status: z.enum(["confirmed", "arrived", "no-show", "completed"]),
      /** Sello que el cliente vio; si cambió, se rechaza el cambio. */
      expectedUpdatedAt: z.coerce.date().optional(),
    })
  )
  .output(z.object({ appointmentId: z.string(), status: z.string() }))
  .handler(async ({ context, input }) => {
    const [existing] = await context.db
      .select()
      .from(appointment)
      .where(eq(appointment.id, input.appointmentId))
      .limit(1);

    if (!existing) {
      throw new ORPCError("NOT_FOUND", { message: "Cita no encontrada." });
    }

    await requirePatientAccess(context, existing.patientId, "write");
    await requireSiteAccess(
      context,
      existing.siteId,
      PERMISSIONS.PATIENTS_WRITE
    );

    assertAppointmentUnchanged(existing.updatedAt, input.expectedUpdatedAt);

    if (!canTransitionAppointment(existing.status, input.status)) {
      throw new ORPCError("BAD_REQUEST", {
        message: `No es posible pasar la cita de "${appointmentStatusLabel(existing.status)}" a "${appointmentStatusLabel(input.status)}".`,
      });
    }

    await context.db
      .update(appointment)
      /*
        Registrar llegada sella la hora. El estado decia «en sala» pero no
        desde cuando, y la hora de la cita no sirve para medirlo: un paciente
        puede llegar media hora antes o veinte minutos tarde. Solo se sella la
        primera vez —volver a marcar llegada no reinicia la espera de quien
        lleva cuarenta minutos sentado—.
      */
      .set(
        input.status === "arrived"
          ? {
              arrivedAt: existing.arrivedAt ?? new Date(),
              status: input.status,
            }
          : { status: input.status }
      )
      .where(eq(appointment.id, input.appointmentId));

    recordAuditEventSafe(context, {
      actionCode: `scheduling.appointment.${input.status}`,
      entityType: "appointment",
      entityId: input.appointmentId,
      patientId: existing.patientId,
      resultCode: "success",
    });

    return { appointmentId: input.appointmentId, status: input.status };
  });

/** Mueve la cita a otro cupo: libera el anterior y reserva el nuevo. */
const rescheduleAppointmentProcedure = permissionProcedure(
  PERMISSIONS.PATIENTS_WRITE
)
  .input(
    z.object({
      appointmentId: idSchema,
      newSlotId: idSchema,
      reason: z.string().min(1).optional(),
      expectedUpdatedAt: z.coerce.date().optional(),
    })
  )
  .output(
    z.object({
      appointmentId: z.string(),
      scheduledAt: z.date(),
      previousSlotId: z.string().nullable(),
    })
  )
  .handler(async ({ context, input }) => {
    const [existing] = await context.db
      .select()
      .from(appointment)
      .where(eq(appointment.id, input.appointmentId))
      .limit(1);

    if (!existing) {
      throw new ORPCError("NOT_FOUND", { message: "Cita no encontrada." });
    }
    assertAppointmentUnchanged(existing.updatedAt, input.expectedUpdatedAt);

    if (existing.status === "cancelled" || existing.status === "completed") {
      throw new ORPCError("BAD_REQUEST", {
        message: `No es posible reprogramar una cita ${existing.status === "cancelled" ? "cancelada" : "completada"}.`,
      });
    }

    await requirePatientAccess(context, existing.patientId, "write");
    await requireSiteAccess(
      context,
      existing.siteId,
      PERMISSIONS.PATIENTS_WRITE
    );

    const [target] = await context.db
      .select()
      .from(availabilitySlot)
      .where(eq(availabilitySlot.id, input.newSlotId))
      .limit(1);

    if (!target) {
      throw new ORPCError("NOT_FOUND", { message: "Cupo no encontrado." });
    }
    if (target.status !== "available") {
      throw new ORPCError("CONFLICT", {
        message: "El cupo destino ya no esta disponible.",
      });
    }

    await requireSiteAccess(context, target.siteId, PERMISSIONS.PATIENTS_WRITE);
    assertNotInThePast(target.startAt);
    await assertPatientHasNoOverlap(
      context,
      existing.patientId,
      target.startAt,
      target.durationMinutes,
      input.appointmentId
    );

    // El cupo destino puede ser service-level (`practitionerId` nulo). Sin esto
    // la cita se quedaria sin profesional, saltandose las guardas de reserva y
    // dejando la atencion sin responsable aguas abajo.
    let reschedulePractitionerId: string;
    try {
      reschedulePractitionerId = resolveReschedulePractitionerId({
        slotPractitionerId: target.practitionerId,
        currentPractitionerId: existing.practitionerId,
        specialtyCode: target.specialtyCode,
      });
    } catch (error) {
      const code =
        error instanceof Error ? error.message : "PRACTITIONER_REQUIRED";
      throw new ORPCError("BAD_REQUEST", {
        message: bookingPractitionerErrorMessage(code),
      });
    }

    await assertPractitionerHasNoOverlap(
      context,
      reschedulePractitionerId,
      target.startAt,
      target.durationMinutes,
      input.appointmentId
    );

    const [previousSlot] = await context.db
      .select({ id: availabilitySlot.id })
      .from(availabilitySlot)
      .where(eq(availabilitySlot.appointmentId, input.appointmentId))
      .limit(1);

    await context.db.transaction(async (tx) => {
      const claimed = await tx
        .update(availabilitySlot)
        .set({
          status: "booked",
          appointmentId: input.appointmentId,
          patientId: existing.patientId,
        })
        .where(
          and(
            eq(availabilitySlot.id, input.newSlotId),
            eq(availabilitySlot.status, "available")
          )
        )
        .returning({ id: availabilitySlot.id });

      if (claimed.length === 0) {
        throw new ORPCError("CONFLICT", {
          message: "El cupo destino ya no esta disponible.",
        });
      }

      if (previousSlot) {
        await tx
          .update(availabilitySlot)
          .set({ status: "available", appointmentId: null, patientId: null })
          .where(eq(availabilitySlot.id, previousSlot.id));
      }

      await tx
        .update(appointment)
        .set({
          scheduledAt: target.startAt,
          durationMinutes: target.durationMinutes,
          practitionerId: reschedulePractitionerId,
          siteId: target.siteId,
          serviceUnitId: target.serviceUnitId,
          status: "scheduled",
          notes: input.reason
            ? `${existing.notes ? `${existing.notes}\n` : ""}Reprogramada: ${input.reason}`
            : existing.notes,
        })
        .where(eq(appointment.id, input.appointmentId));
    });

    recordAuditEventSafe(context, {
      actionCode: "scheduling.appointment.reschedule",
      entityType: "appointment",
      entityId: input.appointmentId,
      patientId: existing.patientId,
      resultCode: "success",
    });

    return {
      appointmentId: input.appointmentId,
      scheduledAt: target.startAt,
      previousSlotId: previousSlot?.id ?? null,
    };
  });

/**
 * Abre la atencion clinica desde la cita y las vincula
 * (`appointment.encounter_id`), cerrando el circuito agenda -> expediente.
 */
const startEncounterProcedure = permissionProcedure(
  PERMISSIONS.ENCOUNTERS_WRITE
)
  .input(
    z.object({
      appointmentId: idSchema,
      serviceUnitId: idSchema,
      /*
        Sin `default`. Los que habia —«ambulatory» e «intramural»— no existian
        en ningun vocabulario del sistema: entraban por esta puerta porque esta
        puerta no comprobaba nada. Ahora la clase se exige explicita y el punto
        unico de creacion la valida contra `ENCOUNTER_CLASSES`.
      */
      encounterClass: z.string().min(1),
    })
  )
  .output(z.object({ encounterId: z.string(), appointmentId: z.string() }))
  .handler(async ({ context, input }) => {
    const [existing] = await context.db
      .select()
      .from(appointment)
      .where(eq(appointment.id, input.appointmentId))
      .limit(1);

    if (!existing) {
      throw new ORPCError("NOT_FOUND", { message: "Cita no encontrada." });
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
        appointmentId: input.appointmentId,
      };
    }
    if (existing.status === "cancelled") {
      throw new ORPCError("BAD_REQUEST", {
        message: "La cita esta cancelada.",
      });
    }

    /*
      Esta puerta no crea episodios: invoca al unico punto que los crea. Antes
      insertaba directamente y por eso se saltaba toda la validacion de
      vocabulario — asi entraron a la base «intramural» y compañia.

      La cita y el episodio se mueven dentro de la misma transaccion: si la
      segunda escritura falla, no puede quedar un episodio abierto que ninguna
      cita reconozca.
    */
    let encounterId = "";
    await context.db.transaction(async (tx) => {
      const created = await createEncounterRecord({
        actorId: context.session.user.id,
        db: context.db,
        input: {
          encounterClass: input.encounterClass,
          patientId: existing.patientId,
          reasonForVisit: existing.reason,
          serviceUnitId: input.serviceUnitId,
          siteId: existing.siteId,
          startedAt: new Date(),
        },
        writer: tx,
      });
      encounterId = created.id;

      await tx
        .update(appointment)
        .set({ encounterId, status: "arrived" })
        .where(eq(appointment.id, input.appointmentId));
    });

    recordAuditEventSafe(context, {
      actionCode: "scheduling.appointment.start_encounter",
      entityType: "encounter",
      entityId: encounterId,
      patientId: existing.patientId,
      resultCode: "success",
    });
    recordAuditEventSafe(context, {
      actionCode: "scheduling.appointment.start_encounter",
      entityType: "appointment",
      entityId: input.appointmentId,
      patientId: existing.patientId,
      resultCode: "success",
    });

    return { encounterId, appointmentId: input.appointmentId };
  });

/** Agenda del dia para la consola de Admision. */
const opportunityMetricSchema = z.object({
  averageDays: z.number(),
  maxDays: z.number(),
  medianDays: z.number(),
  p90Days: z.number(),
  total: z.number(),
});

/**
 * Oportunidad: dias entre que el paciente pide la cita y la fecha asignada.
 *
 * El dato ya existia —`createdAt` es cuando se pidio y `scheduledAt` para
 * cuando se dio— pero nadie restaba lo uno de lo otro. Es el indicador que
 * audita el ministerio y el que dice si la oferta alcanza para la demanda.
 */
const opportunityReportProcedure = permissionProcedure(
  PERMISSIONS.PATIENTS_READ
)
  .input(
    z.object({
      siteId: idSchema,
      fromDate: localDaySchema,
      toDate: localDaySchema,
      specialtyCode: idSchema.optional(),
    })
  )
  .use(
    siteScopedProcedure(
      PERMISSIONS.PATIENTS_READ,
      (input) => (input as { siteId: string }).siteId
    )
  )
  .output(
    z.object({
      bySpecialty: z.array(
        opportunityMetricSchema.extend({ specialtyName: z.string() })
      ),
      overall: opportunityMetricSchema,
    })
  )
  .handler(async ({ context, input }) => {
    const rangeEnd = new Date(input.toDate);
    rangeEnd.setDate(rangeEnd.getDate() + 1);

    const conditions = [
      eq(appointment.siteId, input.siteId),
      gte(appointment.scheduledAt, input.fromDate),
      lt(appointment.scheduledAt, rangeEnd),
    ];
    if (input.specialtyCode) {
      conditions.push(eq(availabilitySlot.specialtyCode, input.specialtyCode));
    }

    const rows = await context.db
      .select({
        requestedAt: appointment.createdAt,
        scheduledAt: appointment.scheduledAt,
        specialtyName: availabilitySlot.specialtyName,
        status: appointment.status,
      })
      .from(appointment)
      .leftJoin(
        availabilitySlot,
        eq(availabilitySlot.appointmentId, appointment.id)
      )
      .where(and(...conditions));

    return buildOpportunityReport(rows);
  });

/**
 * Marca como inasistidas las citas que pasaron sin que el paciente llegara.
 *
 * Hacerlo a mano se olvida, y entonces la agenda de ayer queda llena de citas
 * «programadas» que nunca ocurrieron y el indicador de inasistencia miente.
 * `dryRun` deja ver que se marcaria antes de tocar nada.
 */
const closeNoShowsProcedure = permissionProcedure(PERMISSIONS.PATIENTS_WRITE)
  .input(
    z.object({
      siteId: idSchema,
      date: localDaySchema,
      graceMinutes: z
        .number()
        .int()
        .min(15)
        .max(1440)
        .default(DEFAULT_NO_SHOW_GRACE_MINUTES),
      dryRun: z.boolean().default(false),
    })
  )
  .use(
    siteScopedProcedure(
      PERMISSIONS.PATIENTS_WRITE,
      (input) => (input as { siteId: string }).siteId
    )
  )
  .output(
    z.object({
      appointments: z.array(
        z.object({
          id: z.string(),
          patientName: z.string(),
          scheduledAt: z.date(),
        })
      ),
      marked: z.number(),
      reviewed: z.number(),
    })
  )
  .handler(async ({ context, input }) => {
    const dayStart = new Date(input.date);
    const dayEnd = new Date(dayStart);
    dayEnd.setDate(dayEnd.getDate() + 1);

    const rows = await context.db
      .select({
        durationMinutes: appointment.durationMinutes,
        encounterId: appointment.encounterId,
        firstName: patient.firstName,
        id: appointment.id,
        lastName1: patient.lastName1,
        patientId: appointment.patientId,
        scheduledAt: appointment.scheduledAt,
        status: appointment.status,
      })
      .from(appointment)
      .leftJoin(patient, eq(appointment.patientId, patient.id))
      .where(
        and(
          eq(appointment.siteId, input.siteId),
          gte(appointment.scheduledAt, dayStart),
          lt(appointment.scheduledAt, dayEnd)
        )
      );

    const pending = selectNoShowAppointments(
      rows,
      new Date(),
      input.graceMinutes
    );

    if (!input.dryRun && pending.length > 0) {
      await context.db
        .update(appointment)
        .set({ status: "no-show" })
        .where(
          inArray(
            appointment.id,
            pending.map((row) => row.id)
          )
        );

      for (const row of pending) {
        const full = rows.find((candidate) => candidate.id === row.id);
        recordAuditEventSafe(context, {
          actionCode: "scheduling.appointment.no_show_auto",
          entityType: "appointment",
          entityId: row.id,
          patientId: full?.patientId ?? null,
          resultCode: "success",
        });
      }
    }

    return {
      appointments: pending.map((row) => {
        const full = rows.find((candidate) => candidate.id === row.id);
        return {
          id: row.id,
          patientName:
            [full?.firstName, full?.lastName1].filter(Boolean).join(" ") ||
            "Paciente",
          scheduledAt: row.scheduledAt,
        };
      }),
      marked: input.dryRun ? 0 : pending.length,
      reviewed: rows.length,
    };
  });

const cadenceSchema = z.enum(
  RECURRENCE_CADENCES as unknown as [RecurrenceCadence, ...RecurrenceCadence[]]
);

const seriesInputSchema = z.object({
  patientId: idSchema,
  siteId: idSchema,
  /** Cupo de la primera cita: fija hora y offering; practitioner si service-level. */
  firstSlotId: idSchema,
  practitionerId: idSchema.optional(),
  cadence: cadenceSchema,
  occurrences: z.number().int().min(2).max(MAX_OCCURRENCES),
  reason: z.string().min(1),
  notes: z.string().min(1).nullable().optional(),
});

const seriesOccurrenceSchema = z.object({
  slotId: z.string().nullable(),
  startAt: z.date().nullable(),
  targetAt: z.date(),
});

/**
 * Reune los cupos libres del mismo profesional en el rango de la serie y deja
 * que `planSeries` decida cual sirve para cada fecha.
 */
async function buildSeriesPlan(
  context: Context,
  input: z.infer<typeof seriesInputSchema>
) {
  const [first] = await context.db
    .select()
    .from(availabilitySlot)
    .where(eq(availabilitySlot.id, input.firstSlotId))
    .limit(1);

  if (!first) {
    throw new ORPCError("NOT_FOUND", {
      message: "Cupo inicial no encontrado.",
    });
  }
  if (first.status !== "available") {
    throw new ORPCError("CONFLICT", {
      message: "El cupo inicial ya no está disponible.",
    });
  }

  let resolvedPractitionerId: string;
  try {
    resolvedPractitionerId = resolveBookingPractitionerId({
      slotPractitionerId: first.practitionerId,
      requestedPractitionerId: input.practitionerId,
      specialtyCode: first.specialtyCode,
    });
  } catch (error) {
    const code =
      error instanceof Error ? error.message : "PRACTITIONER_REQUIRED";
    throw new ORPCError("BAD_REQUEST", {
      message: bookingPractitionerErrorMessage(code),
    });
  }

  // Serie: el profesional resuelto atiende todas las ocurrencias, asi que el
  // solape hay que comprobarlo antes de reservar el primer cupo.
  await assertPractitionerHasNoOverlap(
    context,
    resolvedPractitionerId,
    first.startAt,
    first.durationMinutes
  );

  const targets = recurrenceDates(
    first.startAt,
    input.cadence,
    input.occurrences
  );
  const lastTarget = targets.at(-1) ?? first.startAt;
  const rangeEnd = new Date(lastTarget);
  rangeEnd.setHours(23, 59, 59, 999);

  if (!(first.serviceUnitId && first.specialtyCode)) {
    throw new ORPCError("BAD_REQUEST", {
      message: "El cupo no tiene servicio o especialidad definidos.",
    });
  }

  const candidates = await context.db
    .select({ id: availabilitySlot.id, startAt: availabilitySlot.startAt })
    .from(availabilitySlot)
    .where(
      and(
        first.practitionerId
          ? eq(availabilitySlot.practitionerId, first.practitionerId)
          : and(
              isNull(availabilitySlot.practitionerId),
              eq(availabilitySlot.serviceUnitId, first.serviceUnitId),
              eq(availabilitySlot.specialtyCode, first.specialtyCode)
            ),
        eq(availabilitySlot.siteId, first.siteId),
        eq(availabilitySlot.status, "available"),
        gte(availabilitySlot.startAt, first.startAt),
        lte(availabilitySlot.startAt, rangeEnd)
      )
    );

  return {
    first,
    plan: planSeries(targets, candidates),
    resolvedPractitionerId,
  };
}

/**
 * Muestra la serie propuesta ANTES de tocar la agenda: que fechas tienen cupo y
 * cuales no. Sin esto habria que reservar para descubrir que la mitad del ciclo
 * no cabe.
 */
const previewSeriesProcedure = permissionProcedure(PERMISSIONS.SCHEDULING_READ)
  .input(seriesInputSchema)
  .use(
    siteScopedProcedure(
      PERMISSIONS.SCHEDULING_READ,
      (input) => (input as { siteId: string }).siteId
    )
  )
  .output(
    z.object({
      matched: z.number(),
      occurrences: z.array(seriesOccurrenceSchema),
      summary: z.string(),
      unmatched: z.number(),
    })
  )
  .handler(async ({ context, input }) => {
    const { plan } = await buildSeriesPlan(context, input);

    return {
      matched: plan.matched,
      occurrences: plan.occurrences.map((row) => ({
        slotId: row.slot?.id ?? null,
        startAt: row.slot?.startAt ?? null,
        targetAt: row.targetAt,
      })),
      summary: describeSeries(plan),
      unmatched: plan.unmatched,
    };
  });

/**
 * Reserva la serie completa. Todas las citas comparten `seriesId`, asi que
 * despues se pueden ver juntas y cancelar de una vez.
 *
 * Las fechas sin cupo NO se inventan: se informan y quien agenda decide. Va
 * todo en una transaccion — media serie reservada seria peor que ninguna.
 */
const bookSeriesProcedure = permissionProcedure(PERMISSIONS.PATIENTS_WRITE)
  .input(seriesInputSchema)
  .use(
    siteScopedProcedure(
      PERMISSIONS.PATIENTS_WRITE,
      (input) => (input as { siteId: string }).siteId
    )
  )
  .output(
    z.object({
      appointmentIds: z.array(z.string()),
      booked: z.number(),
      seriesId: z.string(),
      skipped: z.array(z.date()),
      summary: z.string(),
    })
  )
  .handler(async ({ context, input }) => {
    await requirePatientAccess(context, input.patientId, "write");
    const { first, plan, resolvedPractitionerId } = await buildSeriesPlan(
      context,
      input
    );

    const bookable = plan.occurrences.filter((row) => row.slot !== null);
    if (bookable.length === 0) {
      throw new ORPCError("BAD_REQUEST", {
        message:
          "Ninguna fecha de la serie tiene cupo disponible. Ajuste la cadencia o publique más agenda.",
      });
    }

    const seriesId = crypto.randomUUID();
    const appointmentIds: string[] = [];

    await context.db.transaction(async (tx) => {
      let index = 0;
      for (const row of bookable) {
        index++;
        const slot = row.slot;
        if (!slot) {
          continue;
        }
        const appointmentId = crypto.randomUUID();
        appointmentIds.push(appointmentId);

        await tx.insert(appointment).values({
          createdBy: context.session.user.id,
          durationMinutes: first.durationMinutes,
          id: appointmentId,
          notes: input.notes ?? null,
          patientId: input.patientId,
          practitionerId: resolvedPractitionerId,
          reason: input.reason,
          scheduledAt: slot.startAt,
          seriesId,
          seriesIndex: index,
          serviceUnitId: first.serviceUnitId,
          siteId: first.siteId,
          status: "scheduled",
        });

        await tx
          .update(availabilitySlot)
          .set({
            appointmentId,
            patientId: input.patientId,
            practitionerId: resolvedPractitionerId,
            status: "booked",
          })
          .where(eq(availabilitySlot.id, slot.id));
      }
    });

    recordAuditEventSafe(context, {
      actionCode: "scheduling.appointment.book_series",
      entityType: "appointment",
      entityId: seriesId,
      patientId: input.patientId,
      resultCode: "success",
    });

    return {
      appointmentIds,
      booked: appointmentIds.length,
      seriesId,
      skipped: plan.occurrences
        .filter((row) => row.slot === null)
        .map((row) => row.targetAt),
      summary: describeSeries(plan),
    };
  });

/**
 * Sugiere si la cita es de primera vez o de control mirando el historial del
 * paciente en esa especialidad. Es una sugerencia: quien agenda la confirma o
 * la corrige, porque hay remisiones que son primera vez aunque el paciente
 * viniera el mes pasado.
 */
const suggestVisitTypeProcedure = permissionProcedure(PERMISSIONS.PATIENTS_READ)
  .input(
    z.object({
      patientId: idSchema,
      specialtyCode: idSchema.nullable().optional(),
    })
  )
  .output(
    z.object({
      lastVisitAt: z.date().nullable(),
      monthsSinceLastVisit: z.number().nullable(),
      reason: z.string(),
      visitType: z.enum(["first_time", "follow_up"]),
    })
  )
  .handler(async ({ context, input }) => {
    await requirePatientAccess(context, input.patientId, "read");

    const rows = await context.db
      .select({
        specialtyCode: availabilitySlot.specialtyCode,
        startedAt: encounter.startedAt,
      })
      .from(encounter)
      .leftJoin(appointment, eq(appointment.encounterId, encounter.id))
      .leftJoin(
        availabilitySlot,
        eq(availabilitySlot.appointmentId, appointment.id)
      )
      .where(eq(encounter.patientId, input.patientId));

    return suggestVisitType(rows, {
      now: new Date(),
      specialtyCode: input.specialtyCode ?? null,
    });
  });

/*
  La rejilla del dia: horas en las filas, profesionales en las columnas.

  La agenda del dia se leia como una lista, y eso deja sin responder las dos
  preguntas que se hacen delante del paciente: «¿quien tiene hueco hoy a las
  once?» y «¿como va la sede?». Las dos se contestan mirando a todos los
  profesionales a la vez.

  Se sirve desde el servidor y no pivotando en el navegador porque el nombre
  del paciente no vive en el cupo: hay que cruzar dos tablas, y quien no tiene
  `patients.read` debe recibir la misma rejilla sin esa parte — la capacidad de
  la sede no es informacion clinica.
*/

const boardCellSchema = z.object({
  appointmentId: z.string().nullable(),
  appointmentStatus: z.string().nullable(),
  label: z.string(),
  patientId: z.string().nullable(),
  patientName: z.string().nullable(),
  slotId: z.string().nullable(),
  state: z.enum([
    "available",
    "blocked",
    "booked",
    "cancelled",
    "pause",
    "off",
  ]),
});

/**
 * El profesional cuya agenda se lee, decidido **en el servidor**.
 *
 * `practitionerId` llegaba del cliente y nadie lo contrastaba con quien
 * preguntaba: omitirlo devolvia la sede entera, y poner el identificador de
 * otra persona devolvia su agenda con nombres de paciente. Se comprobo. Quien
 * no tiene `scheduling.view_any_agenda` recibe la suya, la pida o no.
 *
 * Traduce aqui el error del modulo puro: `agenda-scope.ts` no sabe de oRPC y no
 * tiene por que saberlo.
 */
async function resolveAgendaPractitioner(
  context: Context,
  requested?: string
): Promise<string | undefined> {
  const actor = await requireActor(context);
  const agendaActor: AgendaActor = {
    canViewAnyAgenda: actor.permissions.has(
      PERMISSIONS.SCHEDULING_VIEW_ANY_AGENDA
    ),
    practitionerId: actor.practitionerId,
  };

  try {
    return (
      resolveAgendaScope(agendaActor, requested).practitionerId ?? undefined
    );
  } catch (error) {
    if (error instanceof AgendaScopeError) {
      throw new ORPCError("FORBIDDEN", { message: error.message });
    }
    throw error;
  }
}

/** Igual, para las pantallas que aceptan varios profesionales a la vez. */
async function resolveAgendaPractitioners(
  context: Context,
  requested?: readonly string[]
): Promise<string[] | undefined> {
  const actor = await requireActor(context);
  if (actor.permissions.has(PERMISSIONS.SCHEDULING_VIEW_ANY_AGENDA)) {
    return requested && requested.length > 0 ? [...requested] : undefined;
  }

  /*
    Con varios, pedir «los mios y los de otra» no se puede atender a medias:
    devolver solo la parte propia daria una pantalla que dice menos de lo que
    se pidio sin explicar por que.
  */
  const single = await resolveAgendaPractitioner(
    context,
    requested && requested.length > 0 ? requested[0] : undefined
  );
  if (requested && requested.length > 1) {
    throw new ORPCError("FORBIDDEN", {
      message: "Solo puede consultar su propia agenda.",
    });
  }
  return single ? [single] : undefined;
}

const dayBoardProcedure = permissionProcedure(PERMISSIONS.SCHEDULING_READ)
  .input(
    z.object({
      date: localDaySchema,
      modality: modalitySchema.optional(),
      practitionerId: idSchema.optional(),
      serviceUnitId: idSchema.optional(),
      siteId: idSchema,
      specialtyCode: idSchema.optional(),
    })
  )
  .use(
    siteScopedProcedure(
      PERMISSIONS.SCHEDULING_READ,
      (input) => (input as { siteId: string }).siteId
    )
  )
  .output(
    z.object({
      columns: z.array(
        z.object({
          availableCount: z.number(),
          bookedCount: z.number(),
          cells: z.array(boardCellSchema),
          practitionerId: z.string(),
          practitionerName: z.string(),
          serviceUnitName: z.string().nullable(),
          specialtyCode: z.string().nullable(),
          specialtyName: z.string().nullable(),
        })
      ),
      counts: z.object({
        available: z.number(),
        blocked: z.number(),
        booked: z.number(),
        cancelled: z.number(),
        total: z.number(),
      }),
      rows: z.array(z.string()),
    })
  )
  .handler(async ({ context, input }) => {
    const scopedPractitionerId = await resolveAgendaPractitioner(
      context,
      input.practitionerId
    );
    const dayStart = new Date(input.date);
    const dayEnd = new Date(dayStart);
    dayEnd.setDate(dayEnd.getDate() + 1);

    const slotRows = await context.db
      .select({
        appointmentId: availabilitySlot.appointmentId,
        durationMinutes: availabilitySlot.durationMinutes,
        endAt: availabilitySlot.endAt,
        id: availabilitySlot.id,
        practitionerId: availabilitySlot.practitionerId,
        practitionerName: practitioner.fullName,
        serviceUnitName: serviceUnit.name,
        specialtyCode: availabilitySlot.specialtyCode,
        specialtyName: availabilitySlot.specialtyName,
        startAt: availabilitySlot.startAt,
        status: availabilitySlot.status,
      })
      .from(availabilitySlot)
      .leftJoin(
        practitioner,
        eq(practitioner.id, availabilitySlot.practitionerId)
      )
      .leftJoin(serviceUnit, eq(serviceUnit.id, availabilitySlot.serviceUnitId))
      .where(
        and(
          eq(availabilitySlot.siteId, input.siteId),
          gte(availabilitySlot.startAt, dayStart),
          lt(availabilitySlot.startAt, dayEnd),
          scopedPractitionerId
            ? eq(availabilitySlot.practitionerId, scopedPractitionerId)
            : undefined,
          input.specialtyCode
            ? eq(availabilitySlot.specialtyCode, input.specialtyCode)
            : undefined,
          input.serviceUnitId
            ? eq(availabilitySlot.serviceUnitId, input.serviceUnitId)
            : undefined,
          input.modality
            ? eq(availabilitySlot.modality, input.modality)
            : undefined
        )
      )
      .orderBy(asc(availabilitySlot.startAt));

    /*
      Las citas se piden aparte y solo si quien mira puede ver pacientes. Sin
      ese permiso la rejilla llega igual —con sus cupos ocupados— pero sin
      nombres: se ve la capacidad de la sede, no quien la ocupa.
    */
    const canSeePhi = context.actor.permissions.has(PERMISSIONS.PATIENTS_READ);
    const appointments = canSeePhi
      ? await context.db
          .select({
            appointmentId: appointment.id,
            durationMinutes: appointment.durationMinutes,
            firstName: patient.firstName,
            lastName1: patient.lastName1,
            lastName2: patient.lastName2,
            middleName: patient.middleName,
            patientId: appointment.patientId,
            practitionerId: appointment.practitionerId,
            scheduledAt: appointment.scheduledAt,
            status: appointment.status,
          })
          .from(appointment)
          .leftJoin(patient, eq(patient.id, appointment.patientId))
          .where(
            and(
              eq(appointment.siteId, input.siteId),
              gte(appointment.scheduledAt, dayStart),
              lt(appointment.scheduledAt, dayEnd)
            )
          )
      : [];

    return buildDayBoard(
      slotRows,
      appointments.map((row) => ({
        appointmentId: row.appointmentId,
        durationMinutes: row.durationMinutes,
        patientId: row.patientId,
        patientName: row.firstName
          ? patientFullName({
              firstName: row.firstName,
              lastName1: row.lastName1 ?? "",
              lastName2: row.lastName2,
              middleName: row.middleName,
            })
          : null,
        practitionerId: row.practitionerId,
        scheduledAt: row.scheduledAt,
        status: row.status,
      }))
    );
  });

const dailyWorklistProcedure = permissionProcedure(PERMISSIONS.PATIENTS_READ)
  .input(
    z.object({
      siteId: idSchema,
      date: localDaySchema,
      practitionerId: idSchema.optional(),
      specialtyCode: idSchema.optional(),
      status: z
        .enum([
          "scheduled",
          "confirmed",
          "arrived",
          "completed",
          "cancelled",
          "no-show",
        ])
        .optional(),
    })
  )
  .use(
    siteScopedProcedure(
      PERMISSIONS.PATIENTS_READ,
      (input) => (input as { siteId: string }).siteId
    )
  )
  .output(
    z.object({
      appointments: z.array(
        z.object({
          appointmentId: z.string(),
          scheduledAt: z.date(),
          durationMinutes: z.number(),
          status: z.string(),
          reason: z.string(),
          notes: z.string().nullable(),
          patientId: z.string(),
          patientName: z.string(),
          patientDocument: z.string(),
          /** Para la edad: la ficha la calcula, no la guarda. */
          patientBirthDate: z.date().nullable(),
          /** Cuando llego al mostrador: de aqui sale el tiempo de espera. */
          arrivedAt: z.date().nullable(),
          /** `presencial` | `teleconsulta`, del cupo que ocupa la cita. */
          modality: z.string().nullable(),
          /** `first-visit` | `follow-up`, cuando se registro. */
          visitType: z.string().nullable(),
          practitionerId: z.string().nullable(),
          practitionerName: z.string().nullable(),
          serviceUnitId: z.string().nullable(),
          serviceUnitName: z.string().nullable(),
          specialtyName: z.string().nullable(),
          siteName: z.string().nullable(),
          encounterId: z.string().nullable(),
        })
      ),
      counts: z.object({
        total: z.number(),
        scheduled: z.number(),
        confirmed: z.number(),
        arrived: z.number(),
        completed: z.number(),
        cancelled: z.number(),
        noShow: z.number(),
      }),
    })
  )
  .handler(async ({ context, input }) => {
    const scopedPractitionerId = await resolveAgendaPractitioner(
      context,
      input.practitionerId
    );
    const dayStart = new Date(input.date);
    const dayEnd = new Date(dayStart);
    dayEnd.setDate(dayEnd.getDate() + 1);

    const rows = await context.db
      .select({
        appointment,
        firstName: patient.firstName,
        middleName: patient.middleName,
        lastName1: patient.lastName1,
        lastName2: patient.lastName2,
        documentType: patient.primaryDocumentType,
        documentNumber: patient.primaryDocumentNumber,
        birthDate: patient.birthDate,
        practitionerName: practitioner.fullName,
        serviceUnitName: serviceUnit.name,
        siteName: site.name,
        specialtyName: availabilitySlot.specialtyName,
        specialtyCode: availabilitySlot.specialtyCode,
        modality: availabilitySlot.modality,
      })
      .from(appointment)
      .leftJoin(patient, eq(patient.id, appointment.patientId))
      .leftJoin(practitioner, eq(practitioner.id, appointment.practitionerId))
      .leftJoin(serviceUnit, eq(serviceUnit.id, appointment.serviceUnitId))
      .leftJoin(site, eq(site.id, appointment.siteId))
      .leftJoin(
        availabilitySlot,
        eq(availabilitySlot.appointmentId, appointment.id)
      )
      .where(
        and(
          eq(appointment.siteId, input.siteId),
          gte(appointment.scheduledAt, dayStart),
          lt(appointment.scheduledAt, dayEnd),
          scopedPractitionerId
            ? eq(appointment.practitionerId, scopedPractitionerId)
            : undefined,
          input.specialtyCode
            ? eq(availabilitySlot.specialtyCode, input.specialtyCode)
            : undefined,
          input.status ? eq(appointment.status, input.status) : undefined
        )
      )
      .orderBy(asc(appointment.scheduledAt));

    const counts = {
      total: rows.length,
      scheduled: 0,
      confirmed: 0,
      arrived: 0,
      completed: 0,
      cancelled: 0,
      noShow: 0,
    };
    for (const row of rows) {
      if (row.appointment.status === "scheduled") {
        counts.scheduled++;
      } else if (row.appointment.status === "confirmed") {
        counts.confirmed++;
      } else if (row.appointment.status === "arrived") {
        counts.arrived++;
      } else if (row.appointment.status === "completed") {
        counts.completed++;
      } else if (row.appointment.status === "cancelled") {
        counts.cancelled++;
      } else if (row.appointment.status === "no-show") {
        counts.noShow++;
      }
    }

    return {
      appointments: rows.map((row) => ({
        appointmentId: row.appointment.id,
        scheduledAt: row.appointment.scheduledAt,
        durationMinutes: row.appointment.durationMinutes,
        status: row.appointment.status,
        reason: row.appointment.reason,
        notes: row.appointment.notes,
        patientId: row.appointment.patientId,
        patientName: patientFullName({
          firstName: row.firstName ?? "",
          middleName: row.middleName,
          lastName1: row.lastName1 ?? "",
          lastName2: row.lastName2,
        }),
        patientDocument: [row.documentType, row.documentNumber]
          .filter(Boolean)
          .join(" "),
        patientBirthDate: row.birthDate,
        arrivedAt: row.appointment.arrivedAt,
        modality: row.modality,
        visitType: row.appointment.visitType,
        practitionerId: row.appointment.practitionerId,
        practitionerName: row.practitionerName,
        serviceUnitId: row.appointment.serviceUnitId,
        serviceUnitName: row.serviceUnitName,
        specialtyName: row.specialtyName,
        siteName: row.siteName,
        encounterId: row.appointment.encounterId,
      })),
      counts,
    };
  });

/**
 * Rejilla completa de un dia para Admision: devuelve todos los cupos de la
 * agenda, marcando cuales son reservables. Los ocupados o bloqueados se
 * muestran deshabilitados (sin exponer PHI) para que el admisionista vea la
 * ocupacion real de la jornada, no solo los huecos.
 */
const dayAvailabilityProcedure = permissionProcedure(
  PERMISSIONS.SCHEDULING_READ
)
  .input(
    z.object({
      siteId: idSchema,
      date: localDaySchema,
      practitionerId: idSchema.optional(),
      serviceUnitId: idSchema.optional(),
      specialtyCode: idSchema.optional(),
      modality: modalitySchema.optional(),
    })
  )
  .use(
    siteScopedProcedure(
      PERMISSIONS.SCHEDULING_READ,
      (input) => (input as { siteId: string }).siteId
    )
  )
  .output(
    z.object({
      slots: z.array(
        z.object({
          id: z.string(),
          startAt: z.date(),
          endAt: z.date(),
          durationMinutes: z.number(),
          modality: z.string(),
          practitionerId: z.string().nullable(),
          practitionerName: z.string().nullable(),
          specialtyName: z.string().nullable(),
          serviceUnitName: z.string().nullable(),
          /** Indica si el operador debe elegir profesional antes de confirmar. */
          requiresPractitionerSelection: z.boolean(),
          /** `true` solo si es reservable ahora mismo. */
          bookable: z.boolean(),
          /** Por que no es reservable: `booked` | `blocked` | `past`. */
          unavailableReason: z.string().nullable(),
          /**
           * Motivo del bloqueo, cuando lo hay.
           *
           * «Bloqueado» a secas no le sirve a quien mira la agenda: no es lo
           * mismo un almuerzo —que se puede interrumpir por una urgencia— que
           * una capacitacion institucional o la ausencia del profesional.
           */
          blockReason: z.string().nullable(),
          blockType: z.string().nullable(),
        })
      ),
      bookableCount: z.number(),
    })
  )
  .handler(async ({ context, input }) => {
    const dayStart = new Date(input.date);
    const dayEnd = new Date(dayStart);
    dayEnd.setDate(dayEnd.getDate() + 1);

    const rows = await context.db
      .select({
        blockReason: scheduleException.reason,
        blockType: scheduleException.exceptionType,
        practitionerName: practitioner.fullName,
        serviceUnitName: serviceUnit.name,
        slot: availabilitySlot,
      })
      .from(availabilitySlot)
      .leftJoin(
        practitioner,
        eq(practitioner.id, availabilitySlot.practitionerId)
      )
      .leftJoin(serviceUnit, eq(serviceUnit.id, availabilitySlot.serviceUnitId))
      .leftJoin(
        scheduleException,
        eq(scheduleException.id, availabilitySlot.blockedByExceptionId)
      )
      .where(
        and(
          eq(availabilitySlot.siteId, input.siteId),
          gte(availabilitySlot.startAt, dayStart),
          lt(availabilitySlot.startAt, dayEnd),
          ne(availabilitySlot.status, "cancelled"),
          input.practitionerId
            ? eq(availabilitySlot.practitionerId, input.practitionerId)
            : undefined,
          input.serviceUnitId
            ? eq(availabilitySlot.serviceUnitId, input.serviceUnitId)
            : undefined,
          input.specialtyCode
            ? eq(availabilitySlot.specialtyCode, input.specialtyCode)
            : undefined,
          input.modality
            ? eq(availabilitySlot.modality, input.modality)
            : undefined
        )
      )
      .orderBy(asc(availabilitySlot.startAt));

    const now = Date.now();
    const slots = rows.map((row) => {
      let unavailableReason: string | null = null;
      if (row.slot.status === "booked") {
        unavailableReason = "booked";
      } else if (row.slot.status === "blocked") {
        unavailableReason = "blocked";
      } else if (row.slot.startAt.getTime() < now) {
        unavailableReason = "past";
      }

      return {
        blockReason: row.blockReason,
        blockType: row.blockType,
        bookable: unavailableReason === null,
        durationMinutes: row.slot.durationMinutes,
        endAt: row.slot.endAt,
        id: row.slot.id,
        modality: row.slot.modality,
        practitionerId: row.slot.practitionerId,
        practitionerName: row.practitionerName,
        requiresPractitionerSelection: !row.slot.practitionerId,
        serviceUnitName: row.serviceUnitName,
        specialtyName: row.slot.specialtyName,
        startAt: row.slot.startAt,
        unavailableReason,
      };
    });

    return {
      slots,
      bookableCount: slots.filter((slot) => slot.bookable).length,
    };
  });

/** Citas por dia (tira de navegacion de la agenda del dia). */
const appointmentCountsByDayProcedure = permissionProcedure(
  PERMISSIONS.PATIENTS_READ
)
  .input(
    z.object({
      siteId: idSchema,
      fromDate: z.coerce.date(),
      toDate: z.coerce.date(),
      practitionerId: idSchema.optional(),
      specialtyCode: idSchema.optional(),
    })
  )
  .use(
    siteScopedProcedure(
      PERMISSIONS.PATIENTS_READ,
      (input) => (input as { siteId: string }).siteId
    )
  )
  .output(
    z.object({
      days: z.array(z.object({ date: z.string(), appointments: z.number() })),
    })
  )
  .handler(async ({ context, input }) => {
    const scopedPractitionerId = await resolveAgendaPractitioner(
      context,
      input.practitionerId
    );
    const rows = await context.db
      .select({
        scheduledAt: appointment.scheduledAt,
      })
      .from(appointment)
      .leftJoin(
        availabilitySlot,
        eq(availabilitySlot.appointmentId, appointment.id)
      )
      .where(
        and(
          eq(appointment.siteId, input.siteId),
          gte(appointment.scheduledAt, input.fromDate),
          lte(appointment.scheduledAt, input.toDate),
          ne(appointment.status, "cancelled"),
          scopedPractitionerId
            ? eq(appointment.practitionerId, scopedPractitionerId)
            : undefined,
          input.specialtyCode
            ? eq(availabilitySlot.specialtyCode, input.specialtyCode)
            : undefined
        )
      );

    const counts = new Map<string, number>();
    for (const row of rows) {
      const key = localDateKey(row.scheduledAt);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }

    return {
      days: [...counts.entries()]
        .map(([date, appointments]) => ({ date, appointments }))
        .sort((a, b) => a.date.localeCompare(b.date)),
    };
  });

// ─── Agenda de citas (consola /appointments) ────────────────────────────────

const agendaStatusSchema = z.enum([
  "scheduled",
  "confirmed",
  "arrived",
  "completed",
  "cancelled",
  "no-show",
]);

const agendaAppointmentSchema = z.object({
  appointmentId: z.string(),
  durationMinutes: z.number(),
  encounterId: z.string().nullable(),
  modality: z.string().nullable(),
  notes: z.string().nullable(),
  patientAge: z.number().nullable(),
  patientDocument: z.string(),
  patientId: z.string(),
  patientName: z.string(),
  patientPhone: z.string().nullable(),
  patientSex: z.string().nullable(),
  practitionerId: z.string().nullable(),
  practitionerName: z.string().nullable(),
  reason: z.string(),
  scheduledAt: z.date(),
  serviceUnitId: z.string().nullable(),
  serviceUnitName: z.string().nullable(),
  siteId: z.string(),
  siteName: z.string().nullable(),
  specialtyCode: z.string().nullable(),
  specialtyName: z.string().nullable(),
  status: z.string(),
  /** Sello para detectar que otro usuario modifico la cita. */
  updatedAt: z.date(),
});

function ageFrom(birthDate: Date): number {
  const today = new Date();
  let age = today.getFullYear() - birthDate.getFullYear();
  const monthDiff = today.getMonth() - birthDate.getMonth();
  if (
    monthDiff < 0 ||
    (monthDiff === 0 && today.getDate() < birthDate.getDate())
  ) {
    age--;
  }
  return age;
}

interface AgendaCountable {
  status: string;
}

interface AgendaSearchable {
  appointmentId: string;
  patientDocument: string;
  patientName: string;
  reason: string;
  specialtyName: string | null;
}

const AGENDA_COUNT_KEYS: Record<
  string,
  "arrived" | "cancelled" | "completed" | "confirmed" | "noShow" | "scheduled"
> = {
  scheduled: "scheduled",
  confirmed: "confirmed",
  arrived: "arrived",
  completed: "completed",
  cancelled: "cancelled",
  "no-show": "noShow",
};

function countAgendaByStatus(rows: readonly AgendaCountable[]) {
  const counts = {
    total: rows.length,
    scheduled: 0,
    confirmed: 0,
    arrived: 0,
    completed: 0,
    cancelled: 0,
    noShow: 0,
  };
  for (const row of rows) {
    const key = AGENDA_COUNT_KEYS[row.status];
    if (key) {
      counts[key]++;
    }
  }
  return counts;
}

/** Busqueda libre: paciente, documento, motivo, especialidad o id de cita. */
function agendaRowMatches(row: AgendaSearchable, term: string): boolean {
  return (
    row.patientName.toLowerCase().includes(term) ||
    row.patientDocument.toLowerCase().includes(term) ||
    row.reason.toLowerCase().includes(term) ||
    (row.specialtyName?.toLowerCase().includes(term) ?? false) ||
    row.appointmentId.toLowerCase().startsWith(term)
  );
}

/**
 * Tablero de la agenda por rango (vistas dia/semana/mes/lista).
 * `dailyWorklist` resuelve un solo dia; aqui se necesita el rango completo,
 * varios profesionales y busqueda por paciente/documento/motivo en una sola
 * consulta (evita N peticiones por dia y el N+1 de nombres).
 */
const agendaBoardProcedure = permissionProcedure(PERMISSIONS.PATIENTS_READ)
  .input(
    z.object({
      siteId: idSchema,
      fromDate: z.coerce.date(),
      toDate: z.coerce.date(),
      practitionerIds: z.array(idSchema).optional(),
      specialtyCode: idSchema.optional(),
      modality: modalitySchema.optional(),
      status: agendaStatusSchema.optional(),
      search: z.string().trim().optional(),
      includeSlots: z.boolean().default(true),
    })
  )
  .use(
    siteScopedProcedure(
      PERMISSIONS.PATIENTS_READ,
      (input) => (input as { siteId: string }).siteId
    )
  )
  .output(
    z.object({
      appointments: z.array(agendaAppointmentSchema),
      blocks: z.array(
        z.object({
          endAt: z.date(),
          exceptionType: z.string(),
          id: z.string(),
          practitionerId: z.string().nullable(),
          reason: z.string(),
          startAt: z.date(),
        })
      ),
      counts: z.object({
        arrived: z.number(),
        cancelled: z.number(),
        completed: z.number(),
        confirmed: z.number(),
        noShow: z.number(),
        scheduled: z.number(),
        total: z.number(),
      }),
      freeSlots: z.array(
        z.object({
          durationMinutes: z.number(),
          endAt: z.date(),
          id: z.string(),
          modality: z.string(),
          practitionerId: z.string().nullable(),
          practitionerName: z.string().nullable(),
          serviceUnitId: z.string().nullable(),
          specialtyCode: z.string().nullable(),
          startAt: z.date(),
        })
      ),
    })
  )
  .handler(async ({ context, input }) => {
    const scopedPractitionerIds = await resolveAgendaPractitioners(
      context,
      input.practitionerIds
    );
    if (input.toDate.getTime() < input.fromDate.getTime()) {
      throw new ORPCError("BAD_REQUEST", {
        message: "El rango de fechas es invalido.",
      });
    }

    const practitionerFilter =
      scopedPractitionerIds && scopedPractitionerIds.length > 0
        ? inArray(appointment.practitionerId, scopedPractitionerIds)
        : undefined;

    const rows = await context.db
      .select({
        appointment,
        firstName: patient.firstName,
        middleName: patient.middleName,
        lastName1: patient.lastName1,
        lastName2: patient.lastName2,
        birthDate: patient.birthDate,
        sexAtBirth: patient.sexAtBirth,
        documentType: patient.primaryDocumentType,
        documentNumber: patient.primaryDocumentNumber,
        practitionerName: practitioner.fullName,
        serviceUnitName: serviceUnit.name,
        siteName: site.name,
        specialtyCode: availabilitySlot.specialtyCode,
        specialtyName: availabilitySlot.specialtyName,
        modality: availabilitySlot.modality,
      })
      .from(appointment)
      .leftJoin(patient, eq(patient.id, appointment.patientId))
      .leftJoin(practitioner, eq(practitioner.id, appointment.practitionerId))
      .leftJoin(serviceUnit, eq(serviceUnit.id, appointment.serviceUnitId))
      .leftJoin(site, eq(site.id, appointment.siteId))
      .leftJoin(
        availabilitySlot,
        eq(availabilitySlot.appointmentId, appointment.id)
      )
      .where(
        and(
          eq(appointment.siteId, input.siteId),
          gte(appointment.scheduledAt, input.fromDate),
          lte(appointment.scheduledAt, input.toDate),
          practitionerFilter,
          input.specialtyCode
            ? eq(availabilitySlot.specialtyCode, input.specialtyCode)
            : undefined,
          input.modality
            ? eq(availabilitySlot.modality, input.modality)
            : undefined,
          input.status ? eq(appointment.status, input.status) : undefined
        )
      )
      .orderBy(asc(appointment.scheduledAt));

    const mapped = rows.map((row) => ({
      appointmentId: row.appointment.id,
      scheduledAt: row.appointment.scheduledAt,
      durationMinutes: row.appointment.durationMinutes,
      status: row.appointment.status,
      reason: row.appointment.reason,
      notes: row.appointment.notes,
      modality: row.modality,
      patientId: row.appointment.patientId,
      patientName: patientFullName({
        firstName: row.firstName ?? "",
        middleName: row.middleName,
        lastName1: row.lastName1 ?? "",
        lastName2: row.lastName2,
      }),
      patientDocument: [row.documentType, row.documentNumber]
        .filter(Boolean)
        .join(" "),
      patientAge: row.birthDate ? ageFrom(row.birthDate) : null,
      patientSex: row.sexAtBirth ?? null,
      patientPhone: null as string | null,
      practitionerId: row.appointment.practitionerId,
      practitionerName: row.practitionerName,
      serviceUnitId: row.appointment.serviceUnitId,
      serviceUnitName: row.serviceUnitName,
      specialtyCode: row.specialtyCode,
      specialtyName: row.specialtyName,
      siteId: row.appointment.siteId,
      siteName: row.siteName,
      encounterId: row.appointment.encounterId,
      updatedAt: row.appointment.updatedAt,
    }));

    // La busqueda se aplica sobre el resultado ya compuesto porque cubre el
    // nombre completo del paciente, que no existe como columna.
    const term = input.search?.toLowerCase();
    const appointments = term
      ? mapped.filter((row) => agendaRowMatches(row, term))
      : mapped;

    const counts = countAgendaByStatus(appointments);

    const slotPractitionerFilter =
      scopedPractitionerIds && scopedPractitionerIds.length > 0
        ? inArray(availabilitySlot.practitionerId, scopedPractitionerIds)
        : undefined;

    const freeSlots = input.includeSlots
      ? (
          await context.db
            .select({
              slot: availabilitySlot,
              practitionerName: practitioner.fullName,
            })
            .from(availabilitySlot)
            .leftJoin(
              practitioner,
              eq(practitioner.id, availabilitySlot.practitionerId)
            )
            .where(
              and(
                eq(availabilitySlot.siteId, input.siteId),
                eq(availabilitySlot.status, "available"),
                gte(availabilitySlot.startAt, input.fromDate),
                lte(availabilitySlot.startAt, input.toDate),
                slotPractitionerFilter,
                input.specialtyCode
                  ? eq(availabilitySlot.specialtyCode, input.specialtyCode)
                  : undefined,
                input.modality
                  ? eq(availabilitySlot.modality, input.modality)
                  : undefined
              )
            )
            .orderBy(asc(availabilitySlot.startAt))
        ).map((row) => ({
          id: row.slot.id,
          startAt: row.slot.startAt,
          endAt: row.slot.endAt,
          durationMinutes: row.slot.durationMinutes,
          modality: row.slot.modality,
          practitionerId: row.slot.practitionerId,
          practitionerName: row.practitionerName,
          serviceUnitId: row.slot.serviceUnitId,
          specialtyCode: row.slot.specialtyCode,
        }))
      : [];

    const blocks = (
      await context.db
        .select()
        .from(scheduleException)
        .where(
          and(
            eq(scheduleException.siteId, input.siteId),
            eq(scheduleException.status, "active"),
            lte(scheduleException.startAt, input.toDate),
            gte(scheduleException.endAt, input.fromDate)
          )
        )
    ).map((row) => ({
      id: row.id,
      startAt: row.startAt,
      endAt: row.endAt,
      practitionerId: row.practitionerId,
      reason: row.reason,
      exceptionType: row.exceptionType,
    }));

    return { appointments, blocks, counts, freeSlots };
  });

/**
 * Catalogo del selector multiple de profesionales: especialidad, consultorio y
 * modalidad se derivan de la parrilla real (`availability_slot`), que es donde
 * viven esos datos — `practitioner_role` no los modela.
 */
const agendaPractitionersProcedure = permissionProcedure(
  PERMISSIONS.SCHEDULING_READ
)
  .input(
    z.object({
      siteId: idSchema,
      fromDate: z.coerce.date(),
      toDate: z.coerce.date(),
    })
  )
  .use(
    siteScopedProcedure(
      PERMISSIONS.SCHEDULING_READ,
      (input) => (input as { siteId: string }).siteId
    )
  )
  .output(
    z.object({
      practitioners: z.array(
        z.object({
          availableSlots: z.number(),
          bookedSlots: z.number(),
          modalities: z.array(z.string()),
          practitionerId: z.string(),
          practitionerName: z.string().nullable(),
          serviceUnitNames: z.array(z.string()),
          specialtyCode: z.string().nullable(),
          specialtyName: z.string().nullable(),
        })
      ),
    })
  )
  .handler(async ({ context, input }) => {
    const rows = await context.db
      .select({
        practitionerId: availabilitySlot.practitionerId,
        practitionerName: practitioner.fullName,
        specialtyCode: availabilitySlot.specialtyCode,
        specialtyName: availabilitySlot.specialtyName,
        serviceUnitName: serviceUnit.name,
        modality: availabilitySlot.modality,
        status: availabilitySlot.status,
      })
      .from(availabilitySlot)
      .leftJoin(
        practitioner,
        eq(practitioner.id, availabilitySlot.practitionerId)
      )
      .leftJoin(serviceUnit, eq(serviceUnit.id, availabilitySlot.serviceUnitId))
      .where(
        and(
          eq(availabilitySlot.siteId, input.siteId),
          gte(availabilitySlot.startAt, input.fromDate),
          lte(availabilitySlot.startAt, input.toDate)
        )
      );

    const byPractitioner = new Map<
      string,
      {
        availableSlots: number;
        bookedSlots: number;
        modalities: Set<string>;
        practitionerId: string;
        practitionerName: string | null;
        serviceUnitNames: Set<string>;
        specialtyCode: string | null;
        specialtyName: string | null;
      }
    >();

    for (const row of rows) {
      if (!row.practitionerId) {
        continue;
      }
      const entry = byPractitioner.get(row.practitionerId) ?? {
        practitionerId: row.practitionerId,
        practitionerName: row.practitionerName,
        specialtyCode: row.specialtyCode,
        specialtyName: row.specialtyName,
        serviceUnitNames: new Set<string>(),
        modalities: new Set<string>(),
        availableSlots: 0,
        bookedSlots: 0,
      };
      if (row.serviceUnitName) {
        entry.serviceUnitNames.add(row.serviceUnitName);
      }
      entry.modalities.add(row.modality);
      if (row.status === "available") {
        entry.availableSlots++;
      } else if (row.status === "booked") {
        entry.bookedSlots++;
      }
      byPractitioner.set(row.practitionerId, entry);
    }

    return {
      practitioners: [...byPractitioner.values()]
        .map((entry) => ({
          practitionerId: entry.practitionerId,
          practitionerName: entry.practitionerName,
          specialtyCode: entry.specialtyCode,
          specialtyName: entry.specialtyName,
          serviceUnitNames: [...entry.serviceUnitNames],
          modalities: [...entry.modalities],
          availableSlots: entry.availableSlots,
          bookedSlots: entry.bookedSlots,
        }))
        .sort((a, b) =>
          (a.practitionerName ?? "").localeCompare(b.practitionerName ?? "")
        ),
    };
  });

/**
 * Traza de una cita para el panel de detalle. `auditEvents.list` exige
 * `audit.read`, que Admision no tiene; aqui basta `patients.read` mas el
 * alcance del paciente, y solo se devuelven los eventos de esa cita.
 */
const appointmentHistoryProcedure = permissionProcedure(
  PERMISSIONS.PATIENTS_READ
)
  .input(z.object({ appointmentId: idSchema }))
  .output(
    z.object({
      events: z.array(
        z.object({
          actionCode: z.string(),
          actorName: z.string().nullable(),
          id: z.number(),
          occurredAt: z.date(),
          resultCode: z.string(),
        })
      ),
    })
  )
  .handler(async ({ context, input }) => {
    const [existing] = await context.db
      .select()
      .from(appointment)
      .where(eq(appointment.id, input.appointmentId))
      .limit(1);

    if (!existing) {
      throw new ORPCError("NOT_FOUND", { message: "Cita no encontrada." });
    }

    await requirePatientAccess(context, existing.patientId, "read");
    await requireSiteAccess(
      context,
      existing.siteId,
      PERMISSIONS.PATIENTS_READ
    );

    const rows = await context.db
      .select({
        id: auditEvent.id,
        actionCode: auditEvent.actionCode,
        occurredAt: auditEvent.occurredAt,
        resultCode: auditEvent.resultCode,
        actorName: user.name,
      })
      .from(auditEvent)
      .leftJoin(user, eq(user.id, auditEvent.userId))
      .where(
        and(
          eq(auditEvent.entityId, input.appointmentId),
          like(auditEvent.actionCode, "scheduling.%")
        )
      )
      .orderBy(asc(auditEvent.occurredAt));

    return {
      events: rows.map((row) => ({
        id: row.id,
        actionCode: row.actionCode,
        occurredAt: row.occurredAt,
        resultCode: row.resultCode,
        actorName: row.actorName,
      })),
    };
  });

/**
 * Sobrecupo: agenda una cita fuera de la parrilla (sin reclamar un cupo).
 * Exige `scheduling.manage` ademas de `patients.write` porque salta la
 * capacidad configurada, y deja traza explicita con el motivo.
 */
/**
 * Reune lo que la politica de sobrecupo necesita comprobar contra la base:
 * si el profesional tiene parrilla ese dia en esa sede, si esa parrilla admite
 * excederse y con que tope, y si una excepcion vigente cubre la franja.
 *
 * `allowOverbooking` existia en la tabla desde el principio pero nadie lo
 * consultaba: era una bandera muerta que el Maestro de Agenda podia mover sin
 * ningun efecto. Aqui empieza a significar algo.
 */
async function loadOverbookingContext(
  context: Context,
  input: {
    practitionerId?: string | null;
    scheduledAt: Date;
    siteId: string;
  }
): Promise<{
  existingOverbookingsToday: number;
  maxPerDay: number;
  practitionerBlocked: boolean;
  scheduleAllowsOverbooking: boolean;
  scheduleExists: boolean;
}> {
  const dayStart = new Date(input.scheduledAt);
  dayStart.setHours(0, 0, 0, 0);
  const dayEnd = new Date(dayStart);
  dayEnd.setDate(dayEnd.getDate() + 1);

  if (!input.practitionerId) {
    /*
     * Sobrecupo sin profesional asignado: no hay parrilla contra la que medir
     * capacidad, asi que la politica no aplica y solo manda el cruce del
     * paciente, que ya se comprobo aparte.
     */
    return {
      existingOverbookingsToday: 0,
      maxPerDay: DEFAULT_MAX_OVERBOOKINGS_PER_DAY,
      practitionerBlocked: false,
      scheduleAllowsOverbooking: true,
      scheduleExists: true,
    };
  }

  const practitionerId = input.practitionerId;
  const dayKey = formatLocalDate(input.scheduledAt);

  const [schedule] = await context.db
    .select({
      allowOverbooking: availabilitySchedule.allowOverbooking,
      maxPerDay: availabilitySchedule.maxOverbookingsPerDay,
    })
    .from(availabilitySchedule)
    .where(
      and(
        eq(availabilitySchedule.practitionerId, practitionerId),
        eq(availabilitySchedule.siteId, input.siteId),
        eq(availabilitySchedule.status, "active"),
        lte(availabilitySchedule.startDate, dayKey),
        gte(availabilitySchedule.endDate, dayKey)
      )
    )
    .limit(1);

  const [blocking] = await context.db
    .select({ exceptionId: scheduleException.id })
    .from(scheduleException)
    .where(
      and(
        eq(scheduleException.status, "active"),
        eq(scheduleException.practitionerId, practitionerId),
        lte(scheduleException.startAt, input.scheduledAt),
        gt(scheduleException.endAt, input.scheduledAt)
      )
    )
    .limit(1);

  const [used] = await context.db
    .select({ value: count() })
    .from(appointment)
    .where(
      and(
        eq(appointment.practitionerId, practitionerId),
        gte(appointment.scheduledAt, dayStart),
        lt(appointment.scheduledAt, dayEnd),
        inArray(appointment.status, ["scheduled", "confirmed", "arrived"]),
        like(appointment.notes, "%Sobrecupo:%")
      )
    );

  return {
    existingOverbookingsToday: used?.value ?? 0,
    maxPerDay: schedule?.maxPerDay ?? DEFAULT_MAX_OVERBOOKINGS_PER_DAY,
    practitionerBlocked: Boolean(blocking),
    scheduleAllowsOverbooking: schedule?.allowOverbooking ?? false,
    scheduleExists: Boolean(schedule),
  };
}

/** «AAAA-MM-DD» en hora local, que es como la parrilla guarda sus fechas. */
function formatLocalDate(value: Date): string {
  const year = value.getFullYear();
  const month = `${value.getMonth() + 1}`.padStart(2, "0");
  const day = `${value.getDate()}`.padStart(2, "0");
  return `${year}-${month}-${day}`;
}

const bookOverbookingProcedure = permissionProcedure(
  PERMISSIONS.SCHEDULING_OVERBOOK
)
  .input(
    z.object({
      patientId: idSchema,
      siteId: idSchema,
      practitionerId: idSchema.nullable().optional(),
      serviceUnitId: idSchema.nullable().optional(),
      scheduledAt: z.coerce.date(),
      durationMinutes: z.number().int().min(5).max(480).default(30),
      reason: z.string().min(1),
      notes: z.string().nullable().optional(),
      /** Justificacion obligatoria: queda en las notas y en la auditoria. */
      overbookingReason: z.string().min(1),
    })
  )
  .use(
    siteScopedProcedure(
      PERMISSIONS.SCHEDULING_OVERBOOK,
      (input) => (input as { siteId: string }).siteId
    )
  )
  .output(
    z.object({
      appointmentId: z.string(),
      conflictingAppointments: z.number(),
      scheduledAt: z.date(),
    })
  )
  .handler(async ({ context, input }) => {
    await requirePatientAccess(context, input.patientId, "write");
    assertNotInThePast(input.scheduledAt);

    // El sobrecupo salta la capacidad del profesional, pero NUNCA permite
    // duplicar al mismo paciente en horarios que se cruzan.
    await assertPatientHasNoOverlap(
      context,
      input.patientId,
      input.scheduledAt,
      input.durationMinutes
    );

    const policy = await loadOverbookingContext(context, input);
    const verdict = evaluateOverbooking({
      ...policy,
      patientHasOverlap: false,
    });

    if (!verdict.allowed) {
      recordAuditEventSafe(context, {
        actionCode: "scheduling.appointment.overbook",
        entityType: "appointment",
        entityId: input.patientId,
        patientId: input.patientId,
        resultCode: "denied",
      });
      throw new ORPCError("BAD_REQUEST", { message: verdict.message });
    }

    const requestedEnd = new Date(
      input.scheduledAt.getTime() + input.durationMinutes * 60_000
    );

    const sameSlotRows = input.practitionerId
      ? await context.db
          .select({
            id: appointment.id,
            scheduledAt: appointment.scheduledAt,
            durationMinutes: appointment.durationMinutes,
          })
          .from(appointment)
          .where(
            and(
              eq(appointment.practitionerId, input.practitionerId),
              inArray(appointment.status, ["scheduled", "confirmed", "arrived"])
            )
          )
      : [];

    const conflicting = sameSlotRows.filter((row) => {
      const start = row.scheduledAt.getTime();
      const end = start + row.durationMinutes * 60_000;
      return (
        input.scheduledAt.getTime() < end && requestedEnd.getTime() > start
      );
    }).length;

    const appointmentId = crypto.randomUUID();
    const notes = [input.notes, `Sobrecupo: ${input.overbookingReason}`]
      .filter(Boolean)
      .join(" · ");

    await context.db.insert(appointment).values({
      id: appointmentId,
      patientId: input.patientId,
      practitionerId: input.practitionerId ?? null,
      siteId: input.siteId,
      serviceUnitId: input.serviceUnitId ?? null,
      scheduledAt: input.scheduledAt,
      durationMinutes: input.durationMinutes,
      status: "scheduled",
      reason: input.reason,
      notes,
      createdBy: context.session.user.id,
    });

    recordAuditEventSafe(context, {
      actionCode: "scheduling.appointment.overbook",
      entityType: "appointment",
      entityId: appointmentId,
      patientId: input.patientId,
      resultCode: "success",
    });

    return {
      appointmentId,
      conflictingAppointments: conflicting,
      scheduledAt: input.scheduledAt,
    };
  });

export interface SchedulingRouter extends Record<string, AnyRouter> {
  agendaBoard: typeof agendaBoardProcedure;
  agendaPractitioners: typeof agendaPractitionersProcedure;
  applyHolidays: typeof applyHolidaysProcedure;
  applyScheduleChange: typeof applyScheduleChangeProcedure;
  appointmentCountsByDay: typeof appointmentCountsByDayProcedure;
  appointmentHistory: typeof appointmentHistoryProcedure;
  availabilityCalendar: typeof availabilityCalendarProcedure;
  bookOverbooking: typeof bookOverbookingProcedure;
  bookSeries: typeof bookSeriesProcedure;
  bookSlot: typeof bookSlotProcedure;
  closeNoShows: typeof closeNoShowsProcedure;
  createException: typeof createExceptionProcedure;
  createRecurringBlock: typeof createRecurringBlockProcedure;
  createSchedule: typeof createScheduleProcedure;
  dailyWorklist: typeof dailyWorklistProcedure;
  dayAvailability: typeof dayAvailabilityProcedure;
  dayBoard: typeof dayBoardProcedure;
  deactivateSchedule: typeof deactivateScheduleProcedure;
  deleteSchedule: typeof deleteScheduleProcedure;
  getBookingReceipt: typeof getBookingReceiptProcedure;
  listAvailablePractitioners: typeof listAvailablePractitionersProcedure;
  listExceptions: typeof listExceptionsProcedure;
  listHolidays: typeof listHolidaysProcedure;
  listSchedules: typeof listSchedulesProcedure;
  listSlots: typeof listSlotsProcedure;
  listSpecialties: typeof listSpecialtiesProcedure;
  opportunityReport: typeof opportunityReportProcedure;
  previewExceptionImpact: typeof previewExceptionImpactProcedure;
  previewRecurringBlock: typeof previewRecurringBlockProcedure;
  previewSchedule: typeof previewScheduleProcedure;
  previewScheduleChange: typeof previewScheduleChangeProcedure;
  previewScheduleDeactivation: typeof previewScheduleDeactivationProcedure;
  previewSeries: typeof previewSeriesProcedure;
  releaseException: typeof releaseExceptionProcedure;
  releaseExceptionSeries: typeof releaseExceptionSeriesProcedure;
  releaseSlot: typeof releaseSlotProcedure;
  rescheduleAppointment: typeof rescheduleAppointmentProcedure;
  searchAvailability: typeof searchAvailabilityProcedure;
  setAppointmentStatus: typeof setAppointmentStatusProcedure;
  startEncounter: typeof startEncounterProcedure;
  suggestVisitType: typeof suggestVisitTypeProcedure;
  updateSchedule: typeof updateScheduleProcedure;
}

export const schedulingRouter: SchedulingRouter = {
  agendaBoard: agendaBoardProcedure,
  agendaPractitioners: agendaPractitionersProcedure,
  appointmentCountsByDay: appointmentCountsByDayProcedure,
  appointmentHistory: appointmentHistoryProcedure,
  bookOverbooking: bookOverbookingProcedure,
  availabilityCalendar: availabilityCalendarProcedure,
  bookSeries: bookSeriesProcedure,
  previewSeries: previewSeriesProcedure,
  suggestVisitType: suggestVisitTypeProcedure,
  closeNoShows: closeNoShowsProcedure,
  opportunityReport: opportunityReportProcedure,
  dailyWorklist: dailyWorklistProcedure,
  dayBoard: dayBoardProcedure,
  dayAvailability: dayAvailabilityProcedure,
  bookSlot: bookSlotProcedure,
  applyHolidays: applyHolidaysProcedure,
  createException: createExceptionProcedure,
  createRecurringBlock: createRecurringBlockProcedure,
  applyScheduleChange: applyScheduleChangeProcedure,
  previewScheduleChange: previewScheduleChangeProcedure,
  createSchedule: createScheduleProcedure,
  deactivateSchedule: deactivateScheduleProcedure,
  previewScheduleDeactivation: previewScheduleDeactivationProcedure,
  deleteSchedule: deleteScheduleProcedure,
  getBookingReceipt: getBookingReceiptProcedure,
  listAvailablePractitioners: listAvailablePractitionersProcedure,
  listExceptions: listExceptionsProcedure,
  listHolidays: listHolidaysProcedure,
  listSchedules: listSchedulesProcedure,
  listSlots: listSlotsProcedure,
  listSpecialties: listSpecialtiesProcedure,
  previewExceptionImpact: previewExceptionImpactProcedure,
  previewRecurringBlock: previewRecurringBlockProcedure,
  previewSchedule: previewScheduleProcedure,
  releaseException: releaseExceptionProcedure,
  releaseExceptionSeries: releaseExceptionSeriesProcedure,
  rescheduleAppointment: rescheduleAppointmentProcedure,
  releaseSlot: releaseSlotProcedure,
  setAppointmentStatus: setAppointmentStatusProcedure,
  startEncounter: startEncounterProcedure,
  searchAvailability: searchAvailabilityProcedure,
  updateSchedule: updateScheduleProcedure,
};
