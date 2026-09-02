/**
 * A quién se le ofrece un cupo que acaba de quedar libre.
 *
 * Cuando una cita se cancela con tiempo, el cupo vuelve al público y lo toma
 * quien llame primero. Pero cuando se cancela demasiado cerca, la política lo
 * retira: publicarlo sería prometer una consulta que nadie va a alcanzar a
 * pedir por los canales normales. Ese hueco no está perdido — hay pacientes
 * esperando que sí pueden venir hoy, y a esos se les llama.
 *
 * Este módulo decide a quién, y en qué orden. Es pura: quien lee la base y
 * hace la llamada es el router.
 */

export type WaitlistPriority = "normal" | "priority";

export interface WaitlistEntry {
  /** Ventana en la que el paciente dijo que puede asistir («AAAA-MM-DD»). */
  earliestDate: string | null;
  id: string;
  latestDate: string | null;
  modality: string;
  patientName: string;
  /** `null` = le sirve cualquier profesional de la especialidad. */
  practitionerId: string | null;
  priority: WaitlistPriority;
  requestedAt: Date;
  siteId: string;
  specialtyCode: string | null;
}

export interface OpenSlot {
  /**
   * Modalidad del cupo liberado. `null` cuando no se conoce (p. ej. cita sin
   * profesional asignado): no restringe, igual que la especialidad ausente.
   */
  modality: string | null;
  practitionerId: string;
  siteId: string;
  specialtyCode: string | null;
  startAt: Date;
}

export interface WaitlistMatch {
  entry: WaitlistEntry;
  /** Días que el paciente lleva esperando, para mostrarlo en la lista. */
  waitedDays: number;
}

/** «AAAA-MM-DD» del instante, en hora local. */
export function localDateKey(value: Date): string {
  const year = value.getFullYear();
  const month = `${value.getMonth() + 1}`.padStart(2, "0");
  const day = `${value.getDate()}`.padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function waitedDays(requestedAt: Date, now: Date): number {
  return Math.max(
    0,
    Math.floor((now.getTime() - requestedAt.getTime()) / 86_400_000)
  );
}

/**
 * Una entrada encaja si el cupo cumple TODO lo que el paciente pidió. Lo que
 * la entrada dejó sin especificar no restringe: quien no eligió profesional
 * acepta cualquiera, y quien no puso ventana de fechas acepta cualquier día.
 * Del lado del cupo aplica la misma regla: una modalidad o especialidad
 * desconocida no descarta a nadie.
 */
export function entryMatchesSlot(
  entry: WaitlistEntry,
  slot: OpenSlot
): boolean {
  if (entry.siteId !== slot.siteId) {
    return false;
  }
  if (entry.practitionerId && entry.practitionerId !== slot.practitionerId) {
    return false;
  }
  if (
    entry.specialtyCode &&
    slot.specialtyCode &&
    entry.specialtyCode !== slot.specialtyCode
  ) {
    return false;
  }
  if (slot.modality && entry.modality !== slot.modality) {
    return false;
  }

  const day = localDateKey(slot.startAt);
  if (entry.earliestDate && day < entry.earliestDate) {
    return false;
  }
  if (entry.latestDate && day > entry.latestDate) {
    return false;
  }

  return true;
}

/**
 * Candidatos ordenados: primero la prioridad clínica, y dentro de cada nivel
 * el que lleva más tiempo esperando. El orden por antigüedad es lo que hace
 * que la lista sea defendible ante el paciente y ante una auditoría — quien
 * pidió antes, entra antes.
 */
export function candidatesForSlot(
  entries: readonly WaitlistEntry[],
  slot: OpenSlot,
  now: Date
): WaitlistMatch[] {
  return entries
    .filter((entry) => entryMatchesSlot(entry, slot))
    .sort(compareByPriorityThenAge)
    .map((entry) => ({
      entry,
      waitedDays: waitedDays(entry.requestedAt, now),
    }));
}

function compareByPriorityThenAge(a: WaitlistEntry, b: WaitlistEntry): number {
  if (a.priority !== b.priority) {
    return a.priority === "priority" ? -1 : 1;
  }
  return a.requestedAt.getTime() - b.requestedAt.getTime();
}

export interface WaitlistStats {
  averageWaitDays: number;
  longestWaitDays: number;
  priority: number;
  total: number;
}

/** Resumen de la cola, para el panel y para el indicador de oportunidad. */
export function summarizeWaitlist(
  entries: readonly WaitlistEntry[],
  now: Date
): WaitlistStats {
  if (entries.length === 0) {
    return { averageWaitDays: 0, longestWaitDays: 0, priority: 0, total: 0 };
  }

  const waits = entries.map((entry) => waitedDays(entry.requestedAt, now));
  const total = waits.reduce((sum, days) => sum + days, 0);

  return {
    averageWaitDays: Math.round((total / waits.length) * 10) / 10,
    longestWaitDays: Math.max(...waits),
    priority: entries.filter((entry) => entry.priority === "priority").length,
    total: entries.length,
  };
}
