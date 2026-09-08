/**
 * Lo que hay que mirar hoy en esta sede.
 *
 * La agenda del dia enseña todo lo que pasa, y por eso mismo no destaca lo que
 * alguien tiene que atender **ahora**: un paciente que lleva cuarenta minutos
 * en la sala, un profesional que no vino y dejo su agenda publicada, una
 * especialidad con la agenda entera libre porque nadie la ha llenado. Son
 * cosas que hoy se descubren cuando alguien se queja.
 *
 * Esto no es un panel de indicadores: son pocas frases, ordenadas por urgencia,
 * y cada una dice que pasa y cuanto. Un tablero lleno de avisos deja de leerse
 * a la semana.
 *
 * Modulo puro.
 */

export type AlertLevel = "info" | "warning";

export interface DayAlert {
  /** Para agrupar y no repetir el mismo aviso dos veces. */
  id: string;
  level: AlertLevel;
  message: string;
}

export interface AlertAppointment {
  arrivedAt: Date | null;
  practitionerName: string | null;
  specialtyName: string | null;
  status: string;
}

export interface AlertSlot {
  blockReason: string | null;
  practitionerName: string | null;
  serviceUnitName: string | null;
  specialtyName: string | null;
  /** `booked` | `blocked` | `past` | null si esta libre. */
  unavailableReason: string | null;
}

/**
 * A partir de cuanto una espera deja de ser normal.
 *
 * Quince minutos es lo que una persona acepta sin preguntar; a partir de ahi
 * se acerca al mostrador, y es mejor que el mostrador lo sepa antes.
 */
export const WAIT_ALERT_MINUTES = 15;

/** Cuantos cupos libres en una especialidad merecen que alguien lo sepa. */
const FREE_SLOTS_ALERT = 4;

function minutesSince(moment: Date, now: number): number {
  return Math.floor((now - moment.getTime()) / 60_000);
}

/** Pacientes en sala que llevan esperando mas de la cuenta. */
function waitingAlert(
  appointments: readonly AlertAppointment[],
  now: number
): DayAlert | null {
  const waiting = appointments.filter(
    (item) =>
      item.status === "arrived" &&
      item.arrivedAt !== null &&
      minutesSince(item.arrivedAt, now) >= WAIT_ALERT_MINUTES
  );

  if (waiting.length === 0) {
    return null;
  }

  const longest = Math.max(
    ...waiting.map((item) =>
      item.arrivedAt ? minutesSince(item.arrivedAt, now) : 0
    )
  );

  return {
    id: "waiting",
    level: "warning",
    message:
      waiting.length === 1
        ? `Un paciente lleva ${longest} minutos esperando en sala.`
        : `${waiting.length} pacientes llevan mas de ${WAIT_ALERT_MINUTES} minutos esperando; el que mas, ${longest}.`,
  };
}

/**
 * Ausencias registradas hoy.
 *
 * Se agrupan por profesional: una ausencia de toda la mañana son veinte cupos
 * bloqueados, y veinte avisos identicos no dicen nada que no diga uno.
 */
function absenceAlerts(slots: readonly AlertSlot[]): DayAlert[] {
  const absent = new Set<string>();
  for (const slot of slots) {
    if (slot.unavailableReason !== "blocked" || !slot.practitionerName) {
      continue;
    }
    const reason = (slot.blockReason ?? "").toLowerCase();
    if (reason.includes("ausencia") || reason.includes("baja")) {
      absent.add(slot.practitionerName);
    }
  }

  return [...absent].sort().map((name) => ({
    id: `absence:${name}`,
    level: "warning" as const,
    message: `${name} tiene una ausencia registrada hoy.`,
  }));
}

/** Consultorios con horas bloqueadas, para saber que sala no se puede usar. */
function roomAlerts(slots: readonly AlertSlot[]): DayAlert[] {
  const rooms = new Map<string, number>();
  for (const slot of slots) {
    if (slot.unavailableReason !== "blocked" || !slot.serviceUnitName) {
      continue;
    }
    rooms.set(slot.serviceUnitName, (rooms.get(slot.serviceUnitName) ?? 0) + 1);
  }

  return [...rooms]
    .sort((a, b) => b[1] - a[1])
    .map(([room, count]) => ({
      id: `room:${room}`,
      level: "info" as const,
      message: `${room} tiene ${count} ${count === 1 ? "franja bloqueada" : "franjas bloqueadas"} hoy.`,
    }));
}

/**
 * Especialidades con agenda libre de sobra.
 *
 * Es la unica alerta que no avisa de un problema sino de una oportunidad:
 * quien tiene lista de espera puede llenar esos cupos hoy mismo.
 */
function freeCapacityAlerts(slots: readonly AlertSlot[]): DayAlert[] {
  const free = new Map<string, number>();
  for (const slot of slots) {
    if (slot.unavailableReason !== null || !slot.specialtyName) {
      continue;
    }
    free.set(slot.specialtyName, (free.get(slot.specialtyName) ?? 0) + 1);
  }

  return [...free]
    .filter(([, count]) => count >= FREE_SLOTS_ALERT)
    .sort((a, b) => b[1] - a[1])
    .map(([specialty, count]) => ({
      id: `free:${specialty}`,
      level: "info" as const,
      message: `Quedan ${count} cupos libres hoy en ${specialty}.`,
    }));
}

/** Cuantas alertas caben antes de que dejen de leerse. */
const MAX_ALERTS = 4;

/**
 * Las alertas del dia, las urgentes primero y sin pasar de cuatro.
 *
 * El recorte no es capricho: una lista larga de avisos se convierte en un
 * adorno que nadie lee, y entonces el aviso importante tampoco se ve.
 */
export function buildDayAlerts(
  appointments: readonly AlertAppointment[],
  slots: readonly AlertSlot[],
  now: number = Date.now()
): DayAlert[] {
  const alerts: DayAlert[] = [];

  const waiting = waitingAlert(appointments, now);
  if (waiting) {
    alerts.push(waiting);
  }
  alerts.push(...absenceAlerts(slots));
  alerts.push(...roomAlerts(slots));
  alerts.push(...freeCapacityAlerts(slots));

  return alerts
    .sort((a, b) => {
      if (a.level === b.level) {
        return 0;
      }
      return a.level === "warning" ? -1 : 1;
    })
    .slice(0, MAX_ALERTS);
}
