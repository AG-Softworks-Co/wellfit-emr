/**
 * Cálculo puro del tablero operativo. Vive fuera del router para poder
 * probarse sin base de datos, igual que `services/schedule-engine.ts`.
 *
 * Portado del PR maestro-de-agenda y adaptado al modelo de main: los cupos no
 * se materializan (`availability_slot` no existe) — el router deriva la
 * capacidad del día con el motor (`computeAvailabilityForRange`) y alimenta
 * `SlotRow` desde ahí. Los estados usan el vocabulario de main (`checked-in`,
 * `in-progress`).
 */

/**
 * Minutos de espera a partir de los cuales un paciente en sala se considera
 * demorado. Umbral operativo del tablero (aún no hay parámetro institucional).
 */
export const WAIT_THRESHOLD_MINUTES = 20;

/** Ocupación a partir de la cual una especialidad se considera saturada. */
export const SATURATION_THRESHOLD = 85;

/** Citas próximas que se listan bajo el flujo de pacientes. */
export const UPCOMING_LIMIT = 6;

export interface DashboardRow {
  /** Momento del check-in; en main es un timestamp real. */
  checkedInAt: Date | null;
  encounterId: string | null;
  firstName: string | null;
  lastName1: string | null;
  lastName2: string | null;
  middleName: string | null;
  practitionerId: string | null;
  practitionerName: string | null;
  scheduledAt: Date;
  serviceUnitId: string | null;
  serviceUnitName: string | null;
  specialtyCode: string | null;
  specialtyName: string | null;
  status: string;
}

export interface SlotRow {
  practitionerId: string | null;
  practitionerName: string | null;
  serviceUnitName: string | null;
  specialtyCode: string | null;
  specialtyName: string | null;
  startAt: Date;
  status: string;
}

export function dayBounds(date: Date): { end: Date; start: Date } {
  const start = new Date(date);
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return { start, end };
}

export function pct(part: number, whole: number): number {
  return whole === 0 ? 0 : Math.round((part / whole) * 100);
}

export function fullName(row: {
  firstName: string | null;
  lastName1: string | null;
  lastName2: string | null;
  middleName: string | null;
}): string {
  return [row.firstName, row.middleName, row.lastName1, row.lastName2]
    .filter(Boolean)
    .join(" ");
}

/**
 * Salud derivada de un conteo: sin registros no se puede afirmar nada, así que
 * el estado queda «desconocido» en vez de simular que todo va bien.
 */
export function healthFromFailures(
  total: number,
  failures: number
): "degraded" | "operational" | "unknown" {
  if (total === 0) {
    return "unknown";
  }
  return failures > 0 ? "degraded" : "operational";
}

export function ripsSyncDetail(
  active: number,
  pending: number,
  synced: number
): string {
  if (active === 0) {
    return "Sin catálogos sincronizados";
  }
  return pending > 0
    ? `${pending} tabla(s) pendiente(s)`
    : `${synced} tablas al día`;
}

/**
 * Espera en sala: main guarda el timestamp real del check-in
 * (`appointment.checkedInAt`), así que la espera se cuenta desde ahí y no
 * desde el `updatedAt` de la fila.
 */
export function waitMinutes(row: DashboardRow, now: Date): number {
  if (!row.checkedInAt) {
    return 0;
  }
  return Math.max(
    0,
    Math.round((now.getTime() - row.checkedInAt.getTime()) / 60_000)
  );
}

/**
 * Una atención abierta es la que tiene `encounter` y no está en un estado
 * terminal (main abre la atención con `startEncounter` → status `in-progress`).
 */
const TERMINAL_STATUSES = new Set(["completed", "cancelled", "no-show"]);

function hasOpenEncounter(row: DashboardRow): boolean {
  return row.encounterId !== null && !TERMINAL_STATUSES.has(row.status);
}

/**
 * En sala esperando: hizo check-in y todavía NO tiene atención abierta. Sin
 * este matiz el mismo paciente se contaría a la vez en «en sala» y «en
 * atención».
 */
function isWaiting(row: DashboardRow): boolean {
  return row.status === "checked-in" && !hasOpenEncounter(row);
}

export function buildMetrics(
  rows: readonly DashboardRow[],
  previousTotal: number,
  slots: { available: number; blocked: number; booked: number },
  now: Date
) {
  const total = rows.length;
  const waitingRows = rows.filter(isWaiting);
  const inProgress = rows.filter(hasOpenEncounter);
  const completed = rows.filter((row) => row.status === "completed").length;
  const noShow = rows.filter((row) => row.status === "no-show").length;

  // Ocupación = reservados / (reservados + libres). Los bloqueados quedan
  // fuera: son capacidad retirada, no capacidad desaprovechada.
  const capacity = slots.booked + slots.available;

  return {
    appointments: {
      total,
      confirmed: rows.filter((row) => row.status === "confirmed").length,
      previousTotal,
    },
    waiting: {
      count: waitingRows.length,
      overThreshold: waitingRows.filter(
        (row) => waitMinutes(row, now) > WAIT_THRESHOLD_MINUTES
      ).length,
      thresholdMinutes: WAIT_THRESHOLD_MINUTES,
    },
    inProgress: {
      count: inProgress.length,
      activeUnits: new Set(
        inProgress.map((row) => row.serviceUnitId).filter(Boolean)
      ).size,
    },
    completed: { count: completed, pctOfAgenda: pct(completed, total) },
    noShow: { count: noShow, pct: pct(noShow, total) },
    occupancy: {
      pct: pct(slots.booked, capacity),
      freeSlots: slots.available,
      bookedSlots: slots.booked,
      totalSlots: capacity,
    },
  };
}

/**
 * Curva por hora. Cada cita se cuenta en la hora en que está PROGRAMADA y se
 * reparte según su estado actual, que es lo que el tablero puede afirmar sin
 * un histórico de transiciones.
 */
export function buildHourly(rows: readonly DashboardRow[]) {
  const byHour = new Map<
    number,
    {
      completed: number;
      inAttention: number;
      scheduled: number;
      waiting: number;
    }
  >();

  for (const row of rows) {
    const hour = row.scheduledAt.getHours();
    const bucket = byHour.get(hour) ?? {
      scheduled: 0,
      waiting: 0,
      inAttention: 0,
      completed: 0,
    };
    if (row.status === "completed") {
      bucket.completed++;
    } else if (hasOpenEncounter(row)) {
      bucket.inAttention++;
    } else if (row.status === "checked-in") {
      bucket.waiting++;
    } else if (row.status === "scheduled" || row.status === "confirmed") {
      bucket.scheduled++;
    }
    byHour.set(hour, bucket);
  }

  return [...byHour.entries()]
    .map(([hour, value]) => ({ hour, ...value }))
    .sort((a, b) => a.hour - b.hour);
}

export function buildPatientFlow(rows: readonly DashboardRow[]) {
  const inAttention = rows.filter(hasOpenEncounter).length;
  const inRoom = rows.filter(isWaiting).length;
  const completed = rows.filter((row) => row.status === "completed").length;
  return {
    scheduled: rows.length,
    // «Llegaron» acumula a todo el que ya pasó por recepción.
    arrived: inRoom + inAttention + completed,
    inRoom,
    inAttention,
    completed,
  };
}

export function buildSpecialtyOccupancy(slotRows: readonly SlotRow[]) {
  const map = new Map<
    string,
    { booked: number; free: number; name: string; specialtyCode: string | null }
  >();

  for (const slot of slotRows) {
    // El motor de main no entrega código de especialidad por cupo: la clave
    // cae al nombre (que el router llena desde las parrillas).
    const key = slot.specialtyCode ?? slot.specialtyName ?? "__none__";
    const entry = map.get(key) ?? {
      booked: 0,
      free: 0,
      name: slot.specialtyName ?? "Sin especialidad",
      specialtyCode: slot.specialtyCode,
    };
    if (slot.status === "booked") {
      entry.booked++;
    } else if (slot.status === "available") {
      entry.free++;
    }
    map.set(key, entry);
  }

  return [...map.values()]
    .map((entry) => {
      const total = entry.booked + entry.free;
      const value = pct(entry.booked, total);
      return {
        specialtyCode: entry.specialtyCode,
        specialtyName: entry.name,
        booked: entry.booked,
        freeSlots: entry.free,
        total,
        pct: value,
        saturated: value >= SATURATION_THRESHOLD,
      };
    })
    .filter((entry) => entry.total > 0)
    .sort((a, b) => b.pct - a.pct);
}

export interface TeamMember {
  delayMinutes: number | null;
  practitionerId: string;
  practitionerName: string | null;
  serviceUnitName: string | null;
  specialtyName: string | null;
  startAt: Date | null;
  status: string;
}

/** Siembra el equipo con quien tiene parrilla hoy y su inicio previsto. */
function seedTeamFromSlots(
  slotRows: readonly SlotRow[]
): Map<string, TeamMember> {
  const members = new Map<string, TeamMember>();
  for (const slot of slotRows) {
    if (!slot.practitionerId) {
      continue;
    }
    const current = members.get(slot.practitionerId);
    if (current?.startAt && current.startAt <= slot.startAt) {
      continue;
    }
    members.set(slot.practitionerId, {
      practitionerId: slot.practitionerId,
      practitionerName: slot.practitionerName,
      specialtyName: slot.specialtyName,
      serviceUnitName: slot.serviceUnitName,
      startAt: slot.startAt,
      status: "not_started",
      delayMinutes: null,
    });
  }
  return members;
}

/** Una atención abierta manda sobre cualquier otro estado del profesional. */
function applyAppointmentToMember(
  members: Map<string, TeamMember>,
  row: DashboardRow
): void {
  if (!row.practitionerId) {
    return;
  }
  const entry = members.get(row.practitionerId) ?? {
    practitionerId: row.practitionerId,
    practitionerName: row.practitionerName,
    specialtyName: row.specialtyName,
    serviceUnitName: row.serviceUnitName,
    startAt: row.scheduledAt,
    status: "not_started",
    delayMinutes: null,
  };
  entry.practitionerName ??= row.practitionerName;
  entry.specialtyName ??= row.specialtyName;
  entry.serviceUnitName ??= row.serviceUnitName;

  if (hasOpenEncounter(row)) {
    entry.status = "in_attention";
    entry.serviceUnitName = row.serviceUnitName ?? entry.serviceUnitName;
  } else if (entry.status === "not_started" && row.status === "completed") {
    entry.status = "available";
  }
  members.set(row.practitionerId, entry);
}

/** Retraso: hay pacientes en sala esperando y el profesional no atiende. */
function markDelayedMembers(
  members: Map<string, TeamMember>,
  rows: readonly DashboardRow[],
  now: Date
): void {
  for (const row of rows) {
    if (!(row.practitionerId && isWaiting(row))) {
      continue;
    }
    const entry = members.get(row.practitionerId);
    if (!entry || entry.status === "in_attention") {
      continue;
    }
    const delay = waitMinutes(row, now);
    if (delay > WAIT_THRESHOLD_MINUTES) {
      entry.status = "delayed";
      entry.delayMinutes = delay;
    }
  }
}

/** Estado operativo del profesional, derivado de sus citas y cupos del día. */
export function buildClinicalTeam(
  rows: readonly DashboardRow[],
  slotRows: readonly SlotRow[],
  now: Date
) {
  const members = seedTeamFromSlots(slotRows);
  for (const row of rows) {
    applyAppointmentToMember(members, row);
  }
  markDelayedMembers(members, rows, now);

  const list = [...members.values()].sort((a, b) =>
    (a.practitionerName ?? "").localeCompare(b.practitionerName ?? "")
  );

  return {
    scheduled: list.length,
    active: list.filter(
      (member) =>
        member.status === "in_attention" || member.status === "available"
    ).length,
    paused: list.filter((member) => member.status === "delayed").length,
    notStarted: list.filter((member) => member.status === "not_started").length,
    members: list,
  };
}

const UPCOMING_STATUSES = new Set(["scheduled", "confirmed", "checked-in"]);

/** Próximas citas del día que aún no han ocurrido. Solo con `patients.read`. */
export function buildUpcoming(
  rows: ReadonlyArray<DashboardRow & { appointmentId: string }>,
  now: Date
) {
  return rows
    .filter(
      (row) => row.scheduledAt >= now && UPCOMING_STATUSES.has(row.status)
    )
    .sort((a, b) => a.scheduledAt.getTime() - b.scheduledAt.getTime())
    .slice(0, UPCOMING_LIMIT)
    .map((row) => ({
      appointmentId: row.appointmentId,
      scheduledAt: row.scheduledAt,
      patientName: fullName(row),
      practitionerName: row.practitionerName,
      specialtyName: row.specialtyName,
      status: row.status,
    }));
}
