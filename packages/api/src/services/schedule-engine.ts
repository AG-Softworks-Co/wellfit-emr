/**
 * Pure scheduling engine — no DB, no I/O. All times are wall-clock minutes of a
 * single calendar day (0 = 00:00, 1440 = next midnight). Intervals are half-open
 * [start, end), so an appointment ending at 09:30 does not conflict with one
 * starting at 09:30.
 */
export const MINUTES_PER_DAY = 1440;

export interface Interval {
  /** Exclusive end, minutes from midnight. */
  endMinute: number;
  /** Inclusive start, minutes from midnight. */
  startMinute: number;
}

export interface NamedInterval extends Interval {
  /** Human-readable owner of the interval, e.g. "Paciente Pérez" or "Vacaciones". */
  label?: string;
}

export interface ScheduleWindow extends Interval {
  /** Minutos de desinfección/preparación tras cada consulta (0 = back-to-back). */
  bufferMinutes?: number;
  serviceUnitId: string | null;
  /** Slot granularity for candidate start times. */
  slotMinutes: number;
  /** JS `getDay()` convention: 0 = Sunday … 6 = Saturday. */
  weekday: number;
}

export interface Slot extends Interval {
  available: boolean;
  serviceUnitId: string | null;
}

export interface BookingIssue {
  code:
    | "no_schedule"
    | "outside_schedule"
    | "blocked"
    | "overlap"
    | "patient_overlap"
    | "buffer";
  message: string;
}

/**
 * True cuando el intervalo solicitado invade el buffer de recuperación de una
 * cita vecina. El buffer es simétrico: la consulta anterior no debe terminar a
 * menos de `bufferMinutes` del inicio pedido, ni la siguiente debe empezar a
 * menos de `bufferMinutes` del fin pedido.
 */
export function violatesBuffer(
  requested: Interval,
  occupied: NamedInterval[],
  bufferMinutes: number
): NamedInterval | undefined {
  if (bufferMinutes <= 0) {
    return;
  }
  return occupied.find(
    (row) =>
      // Cita previa que termina dentro del buffer previo al inicio pedido
      (row.endMinute <= requested.startMinute &&
        requested.startMinute - row.endMinute < bufferMinutes) ||
      // Cita siguiente que empieza dentro del buffer posterior al fin pedido
      (row.startMinute >= requested.endMinute &&
        row.startMinute - requested.endMinute < bufferMinutes)
  );
}

/** Half-open interval overlap. */
export function overlaps(a: Interval, b: Interval): boolean {
  return a.startMinute < b.endMinute && a.endMinute > b.startMinute;
}

/** Wall-clock position of a concrete instant (server-local time).
 *
 * CONTRACT: the deployment must run in the clinic's timezone (`TZ=America/Bogota`).
 * Colombia is a single UTC-5 zone with no DST, so wall-clock minutes in the
 * schedule templates are unambiguous only under that contract. If this ever
 * needs to run multi-zone, replace `dateToWallClock`/`dayBounds` with an
 * explicit timezone conversion per site.
 */
export function dateToWallClock(date: Date): {
  weekday: number;
  minute: number;
} {
  return {
    weekday: date.getDay(),
    minute: date.getHours() * 60 + date.getMinutes(),
  };
}

/**
 * Convert concrete datetime intervals to minute intervals within the calendar
 * day of `day`. Intervals that do not touch the day are dropped; intervals that
 * cross midnight are clamped to the day boundaries.
 */
export function toDayIntervals(
  day: Date,
  intervals: Array<{ startsAt: Date; endsAt: Date }>
): NamedInterval[] {
  const dayStart = new Date(day.getFullYear(), day.getMonth(), day.getDate());
  const result: NamedInterval[] = [];
  for (const { startsAt, endsAt } of intervals) {
    const start = Math.floor(
      (startsAt.getTime() - dayStart.getTime()) / 60_000
    );
    const end = Math.ceil((endsAt.getTime() - dayStart.getTime()) / 60_000);
    const clampedStart = Math.max(0, start);
    const clampedEnd = Math.min(MINUTES_PER_DAY, end);
    if (clampedEnd > clampedStart) {
      result.push({ startMinute: clampedStart, endMinute: clampedEnd });
    }
  }
  return result;
}

export function formatMinute(minute: number): string {
  const hours = Math.floor(minute / 60) % 24;
  const minutes = minute % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

function formatWindow({ startMinute, endMinute }: Interval): string {
  return `${formatMinute(startMinute)}–${formatMinute(endMinute)}`;
}

export interface ValidateBookingInput {
  appointments: NamedInterval[];
  blocks: NamedInterval[];
  durationMinutes: number;
  startMinute: number;
  weekday: number;
  windows: ScheduleWindow[];
}

/**
 * Hard-block validation: the requested [start, start + duration) must sit fully
 * inside at least one schedule window, not touch any block, and not overlap any
 * active appointment. Returns every violation found.
 */
export function validateBookingWindow(
  input: ValidateBookingInput
): BookingIssue[] {
  const issues: BookingIssue[] = [];
  const endMinute = input.startMinute + input.durationMinutes;
  const requested: Interval = {
    startMinute: input.startMinute,
    endMinute,
  };

  const dayWindows = input.windows.filter((w) => w.weekday === input.weekday);
  if (dayWindows.length === 0) {
    issues.push({
      code: "no_schedule",
      message:
        "El profesional no tiene horario configurado para este día de la semana.",
    });
    return issues;
  }

  const fittingWindow = dayWindows.find(
    (w) => input.startMinute >= w.startMinute && endMinute <= w.endMinute
  );
  if (!fittingWindow) {
    issues.push({
      code: "outside_schedule",
      message: `Fuera del horario de atención (${dayWindows
        .map(formatWindow)
        .join(", ")}).`,
    });
    return issues;
  }

  const block = input.blocks.find((b) => overlaps(requested, b));
  if (block) {
    issues.push({
      code: "blocked",
      message: `El horario está bloqueado${
        block.label ? `: ${block.label}` : ""
      } (${formatWindow(block)}).`,
    });
  }

  const appointment = input.appointments.find((a) => overlaps(requested, a));
  if (appointment) {
    issues.push({
      code: "overlap",
      message: `Solapa con${
        appointment.label ? ` ${appointment.label}` : " otra cita"
      } (${formatWindow(appointment)}).`,
    });
  }

  const bufferMinutes = fittingWindow.bufferMinutes ?? 0;
  const bufferViolation = violatesBuffer(
    requested,
    input.appointments,
    bufferMinutes
  );
  if (bufferViolation) {
    issues.push({
      code: "buffer",
      message: `El horario no respeta los ${bufferMinutes} min de preparación con ${
        bufferViolation.label ? `${bufferViolation.label} ` : "la cita vecina "
      }(${formatWindow(bufferViolation)}).`,
    });
  }

  return issues;
}

export interface GenerateDaySlotsInput {
  appointments: NamedInterval[];
  blocks: NamedInterval[];
  durationMinutes: number;
  windows: ScheduleWindow[];
}

/**
 * Candidate slots at each window's granularity. A slot is available when the
 * full requested duration fits inside its window, does not overlap any block
 * or active appointment, and respects the window's recovery buffer with its
 * neighbours.
 */
export function generateDaySlots(
  input: GenerateDaySlotsInput
): Array<Slot & { weekday: number }> {
  const slots: Array<Slot & { weekday: number }> = [];

  for (const window of input.windows) {
    const bufferMinutes = window.bufferMinutes ?? 0;
    for (
      let start = window.startMinute;
      start + input.durationMinutes <= window.endMinute;
      start += window.slotMinutes
    ) {
      const requested: Interval = {
        startMinute: start,
        endMinute: start + input.durationMinutes,
      };
      const available = !(
        input.blocks.some((b) => overlaps(requested, b)) ||
        input.appointments.some((a) => overlaps(requested, a)) ||
        violatesBuffer(requested, input.appointments, bufferMinutes)
      );

      slots.push({
        weekday: window.weekday,
        startMinute: start,
        endMinute: start + input.durationMinutes,
        serviceUnitId: window.serviceUnitId,
        available,
      });
    }
  }

  return slots.sort((a, b) => a.startMinute - b.startMinute);
}
