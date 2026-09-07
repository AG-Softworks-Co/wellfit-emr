/**
 * Feriados nacionales de Peru y Colombia.
 *
 * Cada feriado se bloqueaba a mano, uno por uno, en cada sede. Son 16 al ano en
 * Peru y 18 en Colombia: alguien tenia que acordarse de los 18, calcular los
 * que dependen de la Pascua y los que la ley Emiliani corre al lunes, y no
 * saltarse ninguno. Cuando se saltaba uno, la agenda publicaba cupos de un dia
 * en que no habia nadie, y el paciente se enteraba al llegar.
 *
 * Este modulo solo calcula el calendario. No consulta la base ni crea
 * bloqueos: eso lo hace el router, que es quien sabe que sedes hay y que citas
 * ya estan agendadas. Separarlo permite enseñar el ano completo y dejar que
 * quien lo revisa desmarque los que su clinica si atiende.
 */

export type HolidayCountry = "CO" | "PE";

export const HOLIDAY_COUNTRIES: readonly HolidayCountry[] = ["PE", "CO"];

export const COUNTRY_LABELS: Record<HolidayCountry, string> = {
  CO: "Colombia",
  PE: "Peru",
};

export interface Holiday {
  /** «AAAA-MM-DD» en hora local. */
  date: string;
  /**
   * `true` cuando la fecha no es fija: depende de la Pascua, o la ley Emiliani
   * la corre al lunes siguiente. Sirve para explicar en pantalla por que el
   * mismo feriado cae en otro dia cada ano.
   */
  movable: boolean;
  name: string;
}

/**
 * Domingo de Pascua por el algoritmo gregoriano anonimo (Meeus/Jones/Butcher).
 *
 * De el cuelgan cuatro feriados en Peru y cinco en Colombia, asi que no se
 * puede tabular: hay que calcularlo para cualquier ano que pidan.
 */
export function easterSunday(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(year, month - 1, day);
}

/** Fechas locales, nunca UTC: un feriado es un dia del calendario del pais. */
function toIsoDate(date: Date): string {
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  const day = `${date.getDate()}`.padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function addDays(from: Date, days: number): Date {
  const next = new Date(from);
  next.setDate(next.getDate() + days);
  return next;
}

/**
 * Ley Emiliani: el feriado que no cae en lunes se traslada al lunes siguiente.
 *
 * Colombia mueve asi siete de sus dieciocho feriados. Un feriado que ya es
 * lunes se queda donde esta.
 */
export function nextMonday(date: Date): Date {
  const weekday = date.getDay();
  return weekday === 1 ? date : addDays(date, (8 - weekday) % 7);
}

/** Feriado de fecha fija: mes 1-12. */
function fixed(
  year: number,
  month: number,
  day: number,
  name: string
): Holiday {
  return {
    date: toIsoDate(new Date(year, month - 1, day)),
    movable: false,
    name,
  };
}

/** Feriado que la ley Emiliani corre al lunes siguiente. */
function emiliani(
  year: number,
  month: number,
  day: number,
  name: string
): Holiday {
  return {
    date: toIsoDate(nextMonday(new Date(year, month - 1, day))),
    movable: true,
    name,
  };
}

/** Feriado anclado a la Pascua, con desplazamiento en dias. */
function paschal(easter: Date, offset: number, name: string): Holiday {
  return { date: toIsoDate(addDays(easter, offset)), movable: true, name };
}

/**
 * Peru, 16 feriados segun la Ley 31794.
 *
 * Los cuatro ultimos —7 de junio, 23 de julio, 6 de agosto y 9 de diciembre—
 * se incorporaron en 2024. Antes de ese ano no eran feriados y el calendario
 * no debe inventarlos hacia atras.
 */
function peruHolidays(year: number): Holiday[] {
  const easter = easterSunday(year);
  const holidays: Holiday[] = [
    fixed(year, 1, 1, "Año Nuevo"),
    paschal(easter, -3, "Jueves Santo"),
    paschal(easter, -2, "Viernes Santo"),
    fixed(year, 5, 1, "Día del Trabajo"),
    fixed(year, 6, 29, "San Pedro y San Pablo"),
    fixed(year, 7, 28, "Fiestas Patrias"),
    fixed(year, 7, 29, "Fiestas Patrias"),
    fixed(year, 8, 30, "Santa Rosa de Lima"),
    fixed(year, 10, 8, "Combate de Angamos"),
    fixed(year, 11, 1, "Todos los Santos"),
    fixed(year, 12, 8, "Inmaculada Concepción"),
    fixed(year, 12, 25, "Navidad"),
  ];

  if (year >= 2024) {
    holidays.push(
      fixed(year, 6, 7, "Batalla de Arica y Día de la Bandera"),
      fixed(year, 7, 23, "Día de la Fuerza Aérea del Perú"),
      fixed(year, 8, 6, "Batalla de Junín"),
      fixed(year, 12, 9, "Batalla de Ayacucho")
    );
  }

  return holidays;
}

/**
 * Colombia, 18 feriados.
 *
 * Siete los corre la ley Emiliani al lunes siguiente, y tres mas cuelgan de la
 * Pascua *y ademas* se corren: Ascension, Corpus Christi y Sagrado Corazon
 * caen siempre en lunes, a 43, 64 y 71 dias de la Pascua.
 */
function colombiaHolidays(year: number): Holiday[] {
  const easter = easterSunday(year);
  return [
    fixed(year, 1, 1, "Año Nuevo"),
    emiliani(year, 1, 6, "Reyes Magos"),
    emiliani(year, 3, 19, "Día de San José"),
    paschal(easter, -3, "Jueves Santo"),
    paschal(easter, -2, "Viernes Santo"),
    fixed(year, 5, 1, "Día del Trabajo"),
    paschal(easter, 43, "Ascensión del Señor"),
    paschal(easter, 64, "Corpus Christi"),
    paschal(easter, 71, "Sagrado Corazón"),
    emiliani(year, 6, 29, "San Pedro y San Pablo"),
    fixed(year, 7, 20, "Día de la Independencia"),
    fixed(year, 8, 7, "Batalla de Boyacá"),
    emiliani(year, 8, 15, "Asunción de la Virgen"),
    emiliani(year, 10, 12, "Día de la Raza"),
    emiliani(year, 11, 1, "Todos los Santos"),
    emiliani(year, 11, 11, "Independencia de Cartagena"),
    fixed(year, 12, 8, "Inmaculada Concepción"),
    fixed(year, 12, 25, "Navidad"),
  ];
}

/**
 * Dos feriados el mismo dia son un solo dia sin atencion.
 *
 * En Colombia pasa de verdad: cuando la Pascua cae tarde, el Sagrado Corazon
 * y el San Pedro corrido al lunes coinciden —2025, 2030 y 2038— y el pais
 * tiene 17 dias festivos, no 18. Si se dejaran los dos por separado se
 * crearian dos bloqueos sobre las mismas horas, y el segundo no encontraria
 * ningun cupo libre que bloquear: quedaria registrado como si no hubiera
 * hecho nada.
 */
function mergeSameDay(holidays: readonly Holiday[]): Holiday[] {
  const byDate = new Map<string, Holiday>();
  for (const holiday of holidays) {
    const previous = byDate.get(holiday.date);
    byDate.set(
      holiday.date,
      previous
        ? {
            ...previous,
            movable: true,
            name: `${previous.name} y ${holiday.name}`,
          }
        : holiday
    );
  }
  return [...byDate.values()];
}

/**
 * Feriados nacionales del ano, ordenados por fecha y sin repetir dia.
 *
 * Peru conserva las dos Fiestas Patrias porque son dos dias distintos, 28 y
 * 29 de julio, no un feriado por duplicado.
 */
export function holidaysForYear(
  country: HolidayCountry,
  year: number
): Holiday[] {
  const holidays =
    country === "PE" ? peruHolidays(year) : colombiaHolidays(year);
  return mergeSameDay(holidays).sort((a, b) => a.date.localeCompare(b.date));
}

/** Instante local en que empieza el dia «AAAA-MM-DD». */
export function startOfLocalDay(isoDate: string): Date {
  const [year, month, day] = isoDate.split("-").map(Number);
  return new Date(year ?? 0, (month ?? 1) - 1, day ?? 1, 0, 0, 0, 0);
}

/** Instante local en que empieza el dia siguiente: fin exclusivo del feriado. */
export function endOfLocalDay(isoDate: string): Date {
  return addDays(startOfLocalDay(isoDate), 1);
}
