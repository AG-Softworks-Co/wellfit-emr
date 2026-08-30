/**
 * Series de citas: los controles que se repiten con una cadencia.
 *
 * Un ciclo de fisioterapia, un control mensual de hipertensión o una serie de
 * curaciones se agendaban cita por cita. Además de ser trabajo repetido, se
 * perdía la relación entre ellas: nadie podía ver la serie completa ni
 * cancelarla de una vez, y si el paciente abandonaba a la tercera sesión
 * quedaban citas sueltas ocupando cupos.
 *
 * Este módulo calcula **las fechas objetivo**. No busca cupos ni reserva nada:
 * de eso se encarga el router, que es quien sabe qué hay libre. Separarlo
 * permite enseñar la serie propuesta antes de tocar la agenda.
 */

export type RecurrenceCadence =
  | "weekly"
  | "biweekly"
  | "monthly"
  | "bimonthly"
  | "quarterly";

export const RECURRENCE_CADENCES: readonly RecurrenceCadence[] = [
  "weekly",
  "biweekly",
  "monthly",
  "bimonthly",
  "quarterly",
];

export const CADENCE_LABELS: Record<RecurrenceCadence, string> = {
  biweekly: "Cada 15 días",
  bimonthly: "Cada 2 meses",
  monthly: "Mensual",
  quarterly: "Trimestral",
  weekly: "Semanal",
};

/** Doce ocurrencias cubren un año de control mensual sin desbordar la agenda. */
export const MAX_OCCURRENCES = 12;

const WEEK_STEPS: Partial<Record<RecurrenceCadence, number>> = {
  biweekly: 14,
  weekly: 7,
};

const MONTH_STEPS: Partial<Record<RecurrenceCadence, number>> = {
  bimonthly: 2,
  monthly: 1,
  quarterly: 3,
};

/**
 * Suma meses conservando el día, o el último del mes cuando no existe.
 *
 * `setMonth` desborda: el 31 de enero más un mes daría el 3 de marzo, y el
 * paciente aparecería citado un día que no eligió nadie. Un control mensual
 * iniciado un día 31 debe caer el 28 o 29 de febrero, no colarse en marzo.
 */
export function addMonthsClamped(from: Date, months: number): Date {
  const day = from.getDate();
  const target = new Date(from);
  target.setDate(1);
  target.setMonth(target.getMonth() + months);

  const lastDayOfTargetMonth = new Date(
    target.getFullYear(),
    target.getMonth() + 1,
    0
  ).getDate();

  target.setDate(Math.min(day, lastDayOfTargetMonth));
  target.setHours(
    from.getHours(),
    from.getMinutes(),
    from.getSeconds(),
    from.getMilliseconds()
  );
  return target;
}

/**
 * Fechas de la serie, incluida la primera. Todas conservan la hora del inicio:
 * un control semanal de los martes a las 09:00 sigue siendo martes a las 09:00.
 */
export function recurrenceDates(
  startAt: Date,
  cadence: RecurrenceCadence,
  occurrences: number
): Date[] {
  const total = Math.max(1, Math.min(MAX_OCCURRENCES, occurrences));
  const dates: Date[] = [];

  for (let index = 0; index < total; index++) {
    const days = WEEK_STEPS[cadence];
    if (days === undefined) {
      const months = MONTH_STEPS[cadence] ?? 1;
      dates.push(addMonthsClamped(startAt, months * index));
    } else {
      dates.push(new Date(startAt.getTime() + days * index * 86_400_000));
    }
  }

  return dates;
}

export interface SeriesCandidateSlot {
  id: string;
  startAt: Date;
}

export interface SeriesOccurrence {
  /** Cupo elegido, o `null` si ese día no había ninguno servible. */
  slot: SeriesCandidateSlot | null;
  targetAt: Date;
}

export interface SeriesPlan {
  matched: number;
  occurrences: SeriesOccurrence[];
  unmatched: number;
}

/**
 * Empareja cada fecha objetivo con el cupo libre más cercano **dentro del mismo
 * día**, midiendo la distancia contra la hora pedida.
 *
 * No se busca en días vecinos a propósito: si el 15 no hay agenda, mover la
 * sesión al 16 sin decírselo a nadie rompe la cadencia que el profesional
 * pidió. Es mejor mostrar el hueco y que una persona decida.
 *
 * Un mismo cupo no se asigna dos veces, aunque dos fechas objetivo caigan en
 * el mismo día.
 */
export function planSeries(
  targets: readonly Date[],
  availableSlots: readonly SeriesCandidateSlot[]
): SeriesPlan {
  const taken = new Set<string>();
  const occurrences: SeriesOccurrence[] = [];

  for (const targetAt of targets) {
    const sameDay = availableSlots.filter(
      (slot) => !taken.has(slot.id) && isSameLocalDay(slot.startAt, targetAt)
    );

    const closest = sameDay.reduce<SeriesCandidateSlot | null>((best, slot) => {
      if (!best) {
        return slot;
      }
      const bestGap = Math.abs(best.startAt.getTime() - targetAt.getTime());
      const gap = Math.abs(slot.startAt.getTime() - targetAt.getTime());
      return gap < bestGap ? slot : best;
    }, null);

    if (closest) {
      taken.add(closest.id);
    }
    occurrences.push({ slot: closest, targetAt });
  }

  const matched = occurrences.filter((row) => row.slot !== null).length;

  return {
    matched,
    occurrences,
    unmatched: occurrences.length - matched,
  };
}

export function isSameLocalDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/** Resumen para la confirmación: qué se va a agendar y qué queda pendiente. */
export function describeSeries(plan: SeriesPlan): string {
  if (plan.unmatched === 0) {
    return `${plan.matched} citas, todas con cupo disponible.`;
  }
  if (plan.matched === 0) {
    return "Ninguna fecha de la serie tiene cupo disponible.";
  }
  return `${plan.matched} de ${plan.occurrences.length} citas tienen cupo. Las otras ${plan.unmatched} habrá que agendarlas aparte.`;
}
