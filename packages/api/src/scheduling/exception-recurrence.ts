/**
 * Bloqueos que se repiten.
 *
 * «Reunion clinica todos los viernes de 15:00 a 16:00» habia que crearla
 * semana a semana: las excepciones eran de una sola vez. En una parrilla anual
 * son cincuenta bloqueos a mano, y el que se olvidara dejaba la agenda
 * publicando un cupo a una hora en que el medico esta en la reunion.
 *
 * Este modulo calcula **las ocurrencias**. No bloquea cupos ni consulta la
 * base: eso lo hace el router. Separarlo permite enseñar las cincuenta fechas
 * y el impacto antes de tocar nada.
 */

export type BlockCadence = "monthly" | "weekly";

export const BLOCK_CADENCES: readonly BlockCadence[] = ["weekly", "monthly"];

/**
 * Tope de ocurrencias por serie.
 *
 * Un ano de lunes a viernes son 261 dias habiles: 300 cubre el caso mas amplio
 * que tiene sentido y frena una serie que abarque decadas por un error al
 * teclear el ano.
 */
export const MAX_BLOCK_OCCURRENCES = 300;

export interface RecurringBlockInput {
  cadence: BlockCadence;
  endTime: string;
  /** «AAAA-MM-DD» inclusive. */
  fromDate: string;
  /** Cadencia semanal: 1 es todas las semanas, 2 una si y otra no. */
  intervalWeeks?: number;
  /** «HH:MM» local. */
  startTime: string;
  /** «AAAA-MM-DD» inclusive: la ultima ocurrencia puede caer ese mismo dia. */
  untilDate: string;
  /** Dias de la semana, 0 = domingo. */
  weekdays: readonly number[];
  /**
   * Solo para la cadencia mensual: 1 a 4 es «el primer/segundo/... dia elegido
   * del mes», y -1 es «el ultimo». Un comite que se reune el primer lunes no se
   * puede expresar con semanas.
   */
  weekOfMonth?: number;
}

export interface BlockOccurrence {
  endAt: Date;
  startAt: Date;
}

export class RecurringBlockError extends Error {}

const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function minutesFromTime(time: string): number {
  const match = TIME_PATTERN.exec(time);
  if (!match) {
    throw new RecurringBlockError(`Hora invalida: «${time}». Use HH:MM.`);
  }
  return Number(match[1]) * 60 + Number(match[2]);
}

function localDay(isoDate: string): Date {
  if (!DATE_PATTERN.test(isoDate)) {
    throw new RecurringBlockError(
      `Fecha invalida: «${isoDate}». Use AAAA-MM-DD.`
    );
  }
  const [year, month, day] = isoDate.split("-").map(Number);
  return new Date(year ?? 0, (month ?? 1) - 1, day ?? 1, 0, 0, 0, 0);
}

function atMinutes(day: Date, minutes: number): Date {
  const moment = new Date(day);
  moment.setHours(0, minutes, 0, 0);
  return moment;
}

function addDays(from: Date, days: number): Date {
  const next = new Date(from);
  next.setDate(next.getDate() + days);
  return next;
}

function assertInput(input: RecurringBlockInput): void {
  if (input.weekdays.length === 0) {
    throw new RecurringBlockError("Elija al menos un dia de la semana.");
  }
  for (const weekday of input.weekdays) {
    if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) {
      throw new RecurringBlockError(`Dia de la semana invalido: ${weekday}.`);
    }
  }
  if (minutesFromTime(input.endTime) <= minutesFromTime(input.startTime)) {
    throw new RecurringBlockError(
      "La hora final del bloqueo debe ser posterior a la inicial."
    );
  }
  if (localDay(input.untilDate) < localDay(input.fromDate)) {
    throw new RecurringBlockError(
      "La fecha final de la repeticion debe ser igual o posterior a la inicial."
    );
  }
  const interval = input.intervalWeeks ?? 1;
  if (!Number.isInteger(interval) || interval < 1 || interval > 8) {
    throw new RecurringBlockError(
      "El intervalo debe estar entre 1 y 8 semanas."
    );
  }
  if (input.cadence === "monthly") {
    const week = input.weekOfMonth ?? 1;
    if (week !== -1 && (!Number.isInteger(week) || week < 1 || week > 4)) {
      throw new RecurringBlockError(
        "La semana del mes debe ser 1 a 4, o -1 para la ultima."
      );
    }
  }
}

/**
 * Ordinal del dia dentro de su mes: el tercer martes de marzo devuelve 3.
 *
 * Se cuenta por dia de la semana, no por semana del calendario. El «primer
 * lunes» es el primer lunes que aparece, aunque el mes empiece en jueves.
 */
function weekdayOrdinal(day: Date): number {
  return Math.floor((day.getDate() - 1) / 7) + 1;
}

/** `true` si no hay otro dia igual de la semana mas adelante en el mes. */
function isLastWeekdayOfMonth(day: Date): boolean {
  return addDays(day, 7).getMonth() !== day.getMonth();
}

function matchesMonthly(day: Date, weekOfMonth: number): boolean {
  return weekOfMonth === -1
    ? isLastWeekdayOfMonth(day)
    : weekdayOrdinal(day) === weekOfMonth;
}

/**
 * `true` si el dia cae en una semana que toca segun el intervalo.
 *
 * Las semanas se cuentan desde el inicio de la serie, no desde el lunes del
 * calendario: «una semana si y otra no» empieza a contar el dia que se pidio.
 */
function matchesWeekly(day: Date, from: Date, intervalWeeks: number): boolean {
  if (intervalWeeks === 1) {
    return true;
  }
  const elapsedDays = Math.round(
    (day.getTime() - from.getTime()) / (24 * 60 * 60 * 1000)
  );
  return Math.floor(elapsedDays / 7) % intervalWeeks === 0;
}

/**
 * Las ocurrencias del bloqueo, en orden.
 *
 * Se recorre dia a dia en hora local para no arrastrar el desfase del huso: un
 * bloqueo de las 15:00 tiene que ser las 15:00 de la clinica todas las
 * semanas, tambien cuando el pais cambia de hora.
 */
export function expandRecurringBlock(
  input: RecurringBlockInput
): BlockOccurrence[] {
  assertInput(input);

  const startMinutes = minutesFromTime(input.startTime);
  const endMinutes = minutesFromTime(input.endTime);
  const weekdays = new Set(input.weekdays);
  const from = localDay(input.fromDate);
  const until = localDay(input.untilDate);
  const intervalWeeks = input.intervalWeeks ?? 1;
  const weekOfMonth = input.weekOfMonth ?? 1;

  const occurrences: BlockOccurrence[] = [];

  for (let day = from; day <= until; day = addDays(day, 1)) {
    if (!weekdays.has(day.getDay())) {
      continue;
    }
    const matches =
      input.cadence === "monthly"
        ? matchesMonthly(day, weekOfMonth)
        : matchesWeekly(day, from, intervalWeeks);
    if (!matches) {
      continue;
    }

    occurrences.push({
      endAt: atMinutes(day, endMinutes),
      startAt: atMinutes(day, startMinutes),
    });

    if (occurrences.length > MAX_BLOCK_OCCURRENCES) {
      throw new RecurringBlockError(
        `La repeticion genera mas de ${MAX_BLOCK_OCCURRENCES} bloqueos. Acorte el periodo o reduzca los dias.`
      );
    }
  }

  if (occurrences.length === 0) {
    throw new RecurringBlockError(
      "La repeticion no cae en ningun dia del periodo elegido."
    );
  }

  return occurrences;
}

const WEEKDAY_NAMES = [
  "domingo",
  "lunes",
  "martes",
  "miercoles",
  "jueves",
  "viernes",
  "sabado",
];

const ORDINAL_NAMES: Record<number, string> = {
  "-1": "el ultimo",
  1: "el primer",
  2: "el segundo",
  3: "el tercer",
  4: "el cuarto",
};

/** Frase para la pantalla y para el motivo que queda registrado. */
export function describeRecurringBlock(input: RecurringBlockInput): string {
  const days = [...input.weekdays]
    .sort((a, b) => a - b)
    .map((weekday) => WEEKDAY_NAMES[weekday])
    .join(", ");
  const band = `de ${input.startTime} a ${input.endTime}`;

  if (input.cadence === "monthly") {
    const ordinal = ORDINAL_NAMES[input.weekOfMonth ?? 1] ?? "el primer";
    return `Cada mes, ${ordinal} ${days}, ${band}`;
  }

  const interval = input.intervalWeeks ?? 1;
  const cadence = interval === 1 ? "Cada semana" : `Cada ${interval} semanas`;
  return `${cadence}, ${days}, ${band}`;
}
