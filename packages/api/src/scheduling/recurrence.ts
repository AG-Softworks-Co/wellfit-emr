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

/** Resumen para la confirmación: qué se va a agendar y qué queda pendiente. */
export function describeSeries(matched: number, total: number): string {
  if (matched === total) {
    return `${matched} citas, todas con cupo disponible.`;
  }
  if (matched === 0) {
    return "Ninguna fecha de la serie tiene cupo disponible.";
  }
  return `${matched} de ${total} citas tienen cupo. Las otras ${total - matched} habrá que agendarlas aparte.`;
}
