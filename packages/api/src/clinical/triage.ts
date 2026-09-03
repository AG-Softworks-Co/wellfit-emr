/**
 * Triaje de emergencia.
 *
 * Peru clasifica en cuatro prioridades en los servicios de emergencia. Los
 * NOMBRES y el orden son de uso corriente; los **tiempos maximos de atencion**
 * que aqui se declaran son objetivos operativos del producto, no una cifra
 * normativa: el catalogo los marca como tales y quedan abiertos en GAP-EMG-001
 * hasta que Legal aporte la norma tecnica.
 *
 * Logica pura, sin base de datos.
 */

export const TRIAGE_PRIORITIES = ["I", "II", "III", "IV"] as const;
export type TriagePriority = (typeof TRIAGE_PRIORITIES)[number];

export interface TriageLevel {
  /** Minutos objetivo hasta la primera atencion medica. */
  code: TriagePriority;
  colorToken: "critical" | "high" | "medium" | "low";
  description: string;
  label: string;
  targetMinutes: number | null;
}

/**
 * Prioridad I no lleva tiempo objetivo porque no admite espera: la atencion es
 * inmediata. Poner un numero ahi sugeriria que cinco minutos es aceptable.
 */
export const TRIAGE_LEVELS: Readonly<Record<TriagePriority, TriageLevel>> = {
  I: {
    code: "I",
    colorToken: "critical",
    description:
      "Riesgo vital inmediato. Atención sin espera y en sala de reanimación.",
    label: "Emergencia",
    targetMinutes: null,
  },
  II: {
    code: "II",
    colorToken: "high",
    description:
      "Riesgo de deterioro rápido. Requiere atención médica prioritaria.",
    label: "Urgencia mayor",
    targetMinutes: 15,
  },
  III: {
    code: "III",
    colorToken: "medium",
    description: "Condición aguda estable, sin riesgo vital inmediato.",
    label: "Urgencia menor",
    targetMinutes: 60,
  },
  IV: {
    code: "IV",
    colorToken: "low",
    description:
      "Consulta que podría resolverse en consulta externa. No es emergencia.",
    label: "No urgente",
    targetMinutes: 180,
  },
};

export function isTriagePriority(value: string): value is TriagePriority {
  return (TRIAGE_PRIORITIES as readonly string[]).includes(value);
}

export function triageLevel(value: string): TriageLevel | undefined {
  return isTriagePriority(value) ? TRIAGE_LEVELS[value] : undefined;
}

export function triageLabel(value: string): string {
  return triageLevel(value)?.label ?? value;
}

export interface QueueEntry {
  assessedAt: Date;
  priority: string;
  startedCareAt: Date | null;
}

export interface QueueEntryStatus {
  /** Minutos esperando; se detiene cuando la atencion empieza. */
  breached: boolean;
  overdueMinutes: number;
  waitedMinutes: number;
}

/**
 * Estado de espera de un paciente en la cola.
 *
 * `breached` es lo que hace util la pantalla: dice a quien hay que ver **ya**,
 * no solo quien lleva mas tiempo. Un IV que lleva dos horas esta dentro de
 * objetivo; un II que lleva veinte minutos, no.
 */
export function queueEntryStatus(
  entry: QueueEntry,
  now: Date = new Date()
): QueueEntryStatus {
  const end = entry.startedCareAt ?? now;
  const waitedMinutes = Math.max(
    0,
    Math.round((end.getTime() - entry.assessedAt.getTime()) / 60_000)
  );

  const level = triageLevel(entry.priority);
  if (!level || level.targetMinutes === null) {
    // Prioridad I: cualquier espera es excedida mientras no se le atienda.
    const breached = level?.code === "I" && entry.startedCareAt === null;
    return {
      breached,
      overdueMinutes: breached ? waitedMinutes : 0,
      waitedMinutes,
    };
  }

  const overdue = waitedMinutes - level.targetMinutes;
  return {
    breached: overdue > 0 && entry.startedCareAt === null,
    overdueMinutes: Math.max(0, overdue),
    waitedMinutes,
  };
}

export interface SortableQueueEntry extends QueueEntry {
  id: string;
}

/**
 * Orden de la cola: primero la prioridad, luego el tiempo de espera.
 *
 * Ordenar solo por hora de llegada es lo que hace que un infarto espere detras
 * de un resfriado; ordenar solo por prioridad deja a los IV sin atender para
 * siempre. La combinacion es la que usa una sala real.
 */
export function sortEmergencyQueue<T extends SortableQueueEntry>(
  entries: T[]
): T[] {
  const rank = (priority: string): number => {
    const index = (TRIAGE_PRIORITIES as readonly string[]).indexOf(priority);
    return index === -1 ? TRIAGE_PRIORITIES.length : index;
  };

  return [...entries].sort((a, b) => {
    const byPriority = rank(a.priority) - rank(b.priority);
    if (byPriority !== 0) {
      return byPriority;
    }
    return a.assessedAt.getTime() - b.assessedAt.getTime();
  });
}

export interface OccupancyInput {
  capacity: number;
  occupied: number;
}

export interface Occupancy {
  available: number;
  capacity: number;
  occupied: number;
  /** Porcentaje entero, 0 cuando no hay camas declaradas. */
  ratio: number;
}

/**
 * Ocupacion de un servicio. Devuelve 0 % sin camas declaradas en vez de dividir
 * entre cero: un servicio sin camas registradas no esta «lleno».
 */
export function occupancy(input: OccupancyInput): Occupancy {
  const capacity = Math.max(0, input.capacity);
  const occupied = Math.min(Math.max(0, input.occupied), capacity);
  return {
    available: capacity - occupied,
    capacity,
    occupied,
    ratio: capacity === 0 ? 0 : Math.round((occupied / capacity) * 100),
  };
}
