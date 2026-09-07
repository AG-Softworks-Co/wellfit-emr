/**
 * Dos parrillas del mismo profesional que se pisan.
 *
 * Nada impedia publicar dos parrillas del mismo medico, en la misma sede y a la
 * misma hora. El resultado son dos cupos simultaneos para una sola persona: dos
 * pacientes citados a las 09:00 con el mismo profesional, y nadie se entera
 * hasta que los dos llegan a la sala.
 *
 * El solape se mide en dos dimensiones a la vez —el rango de fechas y la franja
 * horaria— y solo cuenta si ademas comparten algun dia de la semana. Dos
 * parrillas de martes y de jueves no chocan aunque cubran el mismo mes.
 *
 * Modulo puro: quien consulta la base es el router.
 */

export interface ScheduleSpan {
  /** «AAAA-MM-DD» inclusive. */
  endDate: string;
  endTime: string;
  id: string;
  startDate: string;
  startTime: string;
  /** CSV de dias, 0 = domingo. */
  weekdays: string;
}

function parseDays(csv: string): Set<number> {
  return new Set(
    csv
      .split(",")
      .map((value) => Number.parseInt(value.trim(), 10))
      .filter((value) => Number.isInteger(value))
  );
}

function sharesWeekday(a: string, b: string): boolean {
  const days = parseDays(b);
  for (const day of parseDays(a)) {
    if (days.has(day)) {
      return true;
    }
  }
  return false;
}

/** Rangos cerrados que se tocan: `a` empieza antes de que `b` termine, y al reves. */
function rangesOverlapInclusive(
  aStart: string,
  aEnd: string,
  bStart: string,
  bEnd: string
): boolean {
  return aStart <= bEnd && bStart <= aEnd;
}

/**
 * `true` si las dos parrillas coinciden en fecha, dia de la semana y hora.
 *
 * Las horas se comparan como texto «HH:MM», que ordena igual que el reloj.
 */
export function schedulesOverlap(a: ScheduleSpan, b: ScheduleSpan): boolean {
  if (a.id === b.id) {
    return false;
  }
  if (!rangesOverlapInclusive(a.startDate, a.endDate, b.startDate, b.endDate)) {
    return false;
  }
  if (!sharesWeekday(a.weekdays, b.weekdays)) {
    return false;
  }
  // Franjas horarias: el fin es exclusivo, dos turnos que se tocan no chocan.
  return a.startTime < b.endTime && b.startTime < a.endTime;
}

/** Primera parrilla existente que choca con la propuesta, o `null`. */
export function findOverlappingSchedule(
  candidate: ScheduleSpan,
  existing: readonly ScheduleSpan[]
): ScheduleSpan | null {
  return existing.find((row) => schedulesOverlap(candidate, row)) ?? null;
}
