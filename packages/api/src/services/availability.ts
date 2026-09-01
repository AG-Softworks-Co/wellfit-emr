/**
 * Servicio de disponibilidad de agenda: calcula cupos candidatos en el momento
 * a partir de parrillas (`practitioner_schedule`), bloqueos (`schedule_block`)
 * y citas activas. No materializa cupos: la fuente de verdad son los datos
 * derivados, por lo que nunca hay drift entre agenda y reservas.
 *
 * Es PHI-free por construcción: solo devuelve franjas horarias y datos de
 * catálogo (profesional, especialidad, modalidad), nunca datos de paciente.
 */
import {
  appointment,
  practitioner,
  practitionerSchedule,
  scheduleBlock,
} from "@wellfit-emr/db/schema/clinical";
import { and, eq, gt, gte, inArray, lt, ne, type SQL } from "drizzle-orm";

import type { RbacDatabase } from "../security/rbac-sync";
import {
  generateDaySlots,
  type NamedInterval,
  toDayIntervals,
} from "./schedule-engine";

/** Max days per availability search (keeps queries bounded). */
export const MAX_AVAILABILITY_RANGE_DAYS = 14;

/** Max appointment duration (480 min) — used to widen day-range queries. */
export const MAX_AVAILABILITY_DURATION_MINUTES = 480;

/** Statuses that occupy a slot in the agenda. */
export const ACTIVE_APPOINTMENT_STATUSES = [
  "scheduled",
  "confirmed",
  "checked-in",
  "in-progress",
] as const;

export interface AvailabilityQueryParams {
  durationMinutes: number;
  /** Cita a excluir del cálculo (reprogramación: su cupo vuelve a ser libre). */
  excludeAppointmentId?: string;
  fromDate: Date;
  modality?: string | null;
  practitionerId?: string;
  serviceUnitId?: string | null;
  siteId: string;
  /** Clamp the range to today so admission never offers past slots. */
  skipPast?: boolean;
  specialtyCode?: string | null;
  toDate: Date;
}

export interface AvailabilitySlot {
  available: boolean;
  endMinute: number;
  modality: string;
  practitionerId: string;
  practitionerName: string;
  serviceUnitId: string | null;
  specialtyName: string | null;
  startMinute: number;
}

export interface AvailabilityDay {
  /** Local `YYYY-MM-DD`. */
  date: string;
  slots: AvailabilitySlot[];
  weekday: number;
}

export interface AvailabilityResult {
  days: AvailabilityDay[];
  durationMinutes: number;
}

function dayBounds(day: Date): { dayStart: Date; dayEnd: Date } {
  const dayStart = new Date(day.getFullYear(), day.getMonth(), day.getDate());
  const dayEnd = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1);
  return { dayStart, dayEnd };
}

function localDateLabel(day: Date): string {
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
}

function buildScheduleConditions(
  input: AvailabilityQueryParams,
  rangeWeekdays: number[]
): SQL[] {
  const conditions = [
    eq(practitionerSchedule.siteId, input.siteId),
    inArray(practitionerSchedule.weekday, rangeWeekdays),
  ];
  if (input.practitionerId) {
    conditions.push(
      eq(practitionerSchedule.practitionerId, input.practitionerId)
    );
  }
  if (input.serviceUnitId) {
    conditions.push(
      eq(practitionerSchedule.serviceUnitId, input.serviceUnitId)
    );
  }
  if (input.specialtyCode) {
    conditions.push(
      eq(practitionerSchedule.specialtyCode, input.specialtyCode)
    );
  }
  if (input.modality) {
    conditions.push(eq(practitionerSchedule.modality, input.modality));
  }
  return conditions;
}

function buildAppointmentConditions(
  input: AvailabilityQueryParams,
  rangeStart: Date,
  lastDayEnd: Date
): SQL[] {
  const conditions = [
    eq(appointment.siteId, input.siteId),
    inArray(appointment.status, [...ACTIVE_APPOINTMENT_STATUSES]),
    gte(
      appointment.scheduledAt,
      new Date(
        rangeStart.getTime() - MAX_AVAILABILITY_DURATION_MINUTES * 60_000
      )
    ),
    lt(appointment.scheduledAt, lastDayEnd),
  ];
  if (input.practitionerId) {
    conditions.push(eq(appointment.practitionerId, input.practitionerId));
  }
  if (input.excludeAppointmentId) {
    conditions.push(ne(appointment.id, input.excludeAppointmentId));
  }
  return conditions;
}

/**
 * Calcula la disponibilidad (candidatos disponible/ocupado) por día y
 * profesional dentro del rango. El rango no puede exceder
 * `MAX_AVAILABILITY_RANGE_DAYS` días. Deja fuera del rango los cupos pasados
 * cuando `skipPast` está activo (búsqueda de admisión).
 */
export async function computeAvailabilityForRange(
  db: RbacDatabase,
  input: AvailabilityQueryParams
): Promise<AvailabilityResult> {
  let fromDate = new Date(input.fromDate);
  if (input.skipPast) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    if (fromDate < today) {
      fromDate = new Date(today);
    }
  }

  const toDate = new Date(input.toDate);
  if (toDate.getTime() < fromDate.getTime()) {
    throw new RangeError("El rango de fechas es inválido.");
  }

  const { dayStart: rangeStart } = dayBounds(fromDate);
  const { dayEnd: lastDayEnd } = dayBounds(toDate);
  const rangeDays = Math.round(
    (lastDayEnd.getTime() - rangeStart.getTime()) / 86_400_000
  );
  if (rangeDays > MAX_AVAILABILITY_RANGE_DAYS) {
    throw new RangeError(
      `El rango no puede exceder ${MAX_AVAILABILITY_RANGE_DAYS} días.`
    );
  }

  // ── Weekdays presentes en el rango (una sola query de parrillas) ──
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

  const scheduleConditions = buildScheduleConditions(input, rangeWeekdays);

  const scheduleRows = await db
    .select({
      schedule: practitionerSchedule,
      practitionerName: practitioner.fullName,
    })
    .from(practitionerSchedule)
    .leftJoin(
      practitioner,
      eq(practitioner.id, practitionerSchedule.practitionerId)
    )
    .where(and(...scheduleConditions));

  // Bloqueos completos de la sede + de cualquier profesional (se filtran luego
  // por profesional al construir cada columna).
  const blockRows = await db
    .select()
    .from(scheduleBlock)
    .where(
      and(
        eq(scheduleBlock.siteId, input.siteId),
        lt(scheduleBlock.startsAt, lastDayEnd),
        gt(scheduleBlock.endsAt, rangeStart)
      )
    );

  const appointmentConditions = buildAppointmentConditions(
    input,
    rangeStart,
    lastDayEnd
  );

  const appointmentRows = await db
    .select({
      id: appointment.id,
      practitionerId: appointment.practitionerId,
      scheduledAt: appointment.scheduledAt,
      durationMinutes: appointment.durationMinutes,
    })
    .from(appointment)
    .where(and(...appointmentConditions));

  const days: AvailabilityDay[] = [];
  for (
    let cursor = new Date(rangeStart);
    cursor < lastDayEnd;
    cursor.setDate(cursor.getDate() + 1)
  ) {
    const day = new Date(cursor);
    const weekday = day.getDay();
    const dayScheduleRows = scheduleRows.filter(
      (row) =>
        row.schedule.weekday === weekday &&
        row.schedule.effectiveFrom <= day &&
        (!row.schedule.effectiveTo || row.schedule.effectiveTo > day)
    );

    const dayBlocks: Array<{
      interval: NamedInterval;
      practitionerId: string | null;
    }> = toDayIntervals(
      day,
      blockRows.map((row) => ({
        startsAt: new Date(row.startsAt),
        endsAt: new Date(row.endsAt),
      }))
    ).map((interval, index) => ({
      interval,
      practitionerId: blockRows[index]?.practitionerId ?? null,
    }));

    const slots: AvailabilitySlot[] = [];
    for (const row of dayScheduleRows) {
      const practitionerId = row.schedule.practitionerId;

      // Bloqueos que aplican a este profesional: de toda la sede o suyos.
      const practitionerBlocks = dayBlocks
        .filter(
          (entry) =>
            entry.practitionerId === null ||
            entry.practitionerId === practitionerId
        )
        .map((entry) => entry.interval);

      const practitionerAppointments = appointmentRows
        .filter(
          (appointmentRow) => appointmentRow.practitionerId === practitionerId
        )
        .map((appointmentRow) => ({
          startsAt: new Date(appointmentRow.scheduledAt),
          endsAt: new Date(
            new Date(appointmentRow.scheduledAt).getTime() +
              appointmentRow.durationMinutes * 60_000
          ),
        }));

      const generated = generateDaySlots({
        windows: [
          {
            weekday: row.schedule.weekday,
            startMinute: row.schedule.startMinute,
            endMinute: row.schedule.endMinute,
            slotMinutes: row.schedule.slotMinutes,
            serviceUnitId: row.schedule.serviceUnitId,
            bufferMinutes: row.schedule.bufferMinutes,
          },
        ],
        blocks: practitionerBlocks,
        appointments: toDayIntervals(day, practitionerAppointments),
        durationMinutes: input.durationMinutes,
      });

      for (const slot of generated) {
        slots.push({
          startMinute: slot.startMinute,
          endMinute: slot.endMinute,
          serviceUnitId: slot.serviceUnitId,
          practitionerId,
          practitionerName: row.practitionerName ?? "Profesional",
          specialtyName: row.schedule.specialtyName,
          modality: row.schedule.modality,
          available: slot.available,
        });
      }
    }

    slots.sort((a, b) => a.startMinute - b.startMinute);
    days.push({ date: localDateLabel(day), weekday, slots });
  }

  return { durationMinutes: input.durationMinutes, days };
}

/** Filtros disponibles para la búsqueda de admisión, según parrillas del sitio. */
export async function loadAvailabilityFilters(
  db: RbacDatabase,
  siteId: string
) {
  const rows = await db
    .select({
      specialtyCode: practitionerSchedule.specialtyCode,
      specialtyName: practitionerSchedule.specialtyName,
      modality: practitionerSchedule.modality,
    })
    .from(practitionerSchedule)
    .where(eq(practitionerSchedule.siteId, siteId));

  const specialties = new Map<string, string>();
  const modalities = new Set<string>();
  for (const row of rows) {
    if (row.specialtyCode && row.specialtyName) {
      specialties.set(row.specialtyCode, row.specialtyName);
    }
    modalities.add(row.modality);
  }

  return {
    specialties: [...specialties.entries()].map(([code, name]) => ({
      code,
      name,
    })),
    modalities: [...modalities],
  };
}
