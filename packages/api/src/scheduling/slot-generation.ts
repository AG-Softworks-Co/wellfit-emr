/**
 * Generación de parrillas horarias (Maestro de Agenda).
 * Lógica pura y determinista: no toca la base de datos ni la sesión.
 */

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;
const MINUTES_PER_DAY = 24 * 60;
/**
 * Tope de cupos por parrilla.
 *
 * 5.000 se quedaba corto para escenarios normales de hospital: un ano de lunes
 * a viernes con citas de 20 minutos son 5.520 cupos, y un semestre de lunes a
 * domingo con jornada de 14 horas tambien lo pasaba. Las clinicas publican
 * calendario anual, asi que el tope tiene que dar para un ano de verdad.
 *
 * 20.000 cubre el caso mas exigente que tiene sentido —un ano, todos los dias,
 * jornada larga, citas cortas— y sigue frenando una configuracion absurda
 * antes de que intente escribir cientos de miles de filas.
 */
const MAX_GENERATED_SLOTS = 20_000;

/** Bloque de jornada (p. ej. Turno Mañana 08:00–13:00). */
export interface TimeBlock {
  endTime: string;
  label?: string;
  startTime: string;
}

export interface SlotPlanInput {
  bufferMinutes: number;
  endDate: string;
  slotDurationMinutes: number;
  startDate: string;
  /** Uno o varios bloques de jornada dentro del mismo día. */
  timeBlocks: readonly TimeBlock[];
  /** CSV `0`=domingo … `6`=sábado. */
  weekdays: string;
}

export interface PlannedSlot {
  endAt: Date;
  startAt: Date;
}

export class SlotPlanError extends Error {}

export function parseWeekdays(csv: string): number[] {
  const days = csv
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .map((part) => Number.parseInt(part, 10));

  if (days.length === 0) {
    throw new SlotPlanError("Seleccione al menos un día activo.");
  }
  if (days.some((day) => Number.isNaN(day) || day < 0 || day > 6)) {
    throw new SlotPlanError("Días activos inválidos (use valores de 0 a 6).");
  }

  return [...new Set(days)].sort((a, b) => a - b);
}

export function serializeWeekdays(days: readonly number[]): string {
  return [...new Set(days)].sort((a, b) => a - b).join(",");
}

function parseLocalDate(value: string): { y: number; m: number; d: number } {
  if (!DATE_PATTERN.test(value)) {
    throw new SlotPlanError(`Fecha inválida: ${value} (use AAAA-MM-DD).`);
  }
  const parts = value.split("-").map((part) => Number.parseInt(part, 10));
  return { y: parts[0] ?? 0, m: parts[1] ?? 1, d: parts[2] ?? 1 };
}

export function minutesFromTime(value: string): number {
  const match = TIME_PATTERN.exec(value);
  if (!match) {
    throw new SlotPlanError(`Hora inválida: ${value} (use HH:MM).`);
  }
  return (
    Number.parseInt(match[1] ?? "0", 10) * 60 +
    Number.parseInt(match[2] ?? "0", 10)
  );
}

export function formatMinutes(totalMinutes: number): string {
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

function localDateAt(
  base: { y: number; m: number; d: number },
  dayOffset: number,
  minutesOfDay: number
): Date {
  return new Date(
    base.y,
    base.m - 1,
    base.d + dayOffset,
    Math.floor(minutesOfDay / 60),
    minutesOfDay % 60,
    0,
    0
  );
}

function daysBetween(from: string, to: string): number {
  const a = parseLocalDate(from);
  const b = parseLocalDate(to);
  const start = new Date(a.y, a.m - 1, a.d).getTime();
  const end = new Date(b.y, b.m - 1, b.d).getTime();
  return Math.round((end - start) / 86_400_000);
}

/** Valida los bloques y los devuelve ordenados; rechaza solapes entre turnos. */
export function normalizeTimeBlocks(
  blocks: readonly TimeBlock[]
): { startMinutes: number; endMinutes: number; label: string }[] {
  if (blocks.length === 0) {
    throw new SlotPlanError("Defina al menos un bloque de jornada.");
  }

  const normalized = blocks
    .map((block, index) => ({
      startMinutes: minutesFromTime(block.startTime),
      endMinutes: minutesFromTime(block.endTime),
      label: block.label?.trim() || `Turno ${index + 1}`,
    }))
    .sort((a, b) => a.startMinutes - b.startMinutes);

  for (const block of normalized) {
    if (block.endMinutes <= block.startMinutes) {
      throw new SlotPlanError(
        `${block.label}: la hora final debe ser posterior a la inicial.`
      );
    }
  }

  for (let i = 1; i < normalized.length; i++) {
    const previous = normalized[i - 1];
    const current = normalized[i];
    if (previous && current && current.startMinutes < previous.endMinutes) {
      throw new SlotPlanError(
        `Los bloques "${previous.label}" y "${current.label}" se solapan.`
      );
    }
  }

  return normalized;
}

/**
 * Un turno mas corto que la propia cita no produce ningun cupo, y eso pasaba en
 * silencio: la parrilla se vaciaba y quien la editaba creia haberla guardado
 * bien. Vale mas negarse y decir cual es el turno que no cabe.
 */
function assertBlocksFitSlot(
  blocks: readonly {
    endMinutes: number;
    label: string;
    startMinutes: number;
  }[],
  slotSpan: number
): void {
  for (const block of blocks) {
    const blockMinutes = block.endMinutes - block.startMinutes;
    if (blockMinutes < slotSpan) {
      throw new SlotPlanError(
        `${block.label}: dura ${blockMinutes} min y no cabe una cita de ${slotSpan} min. Alargue el turno o acorte la cita.`
      );
    }
  }
}

/** Construye la parrilla completa de slots planificados para la vigencia. */
export function buildSlotPlan(input: SlotPlanInput): PlannedSlot[] {
  const span = daysBetween(input.startDate, input.endDate);
  if (span < 0) {
    throw new SlotPlanError(
      "La fecha final debe ser igual o posterior a la inicial."
    );
  }
  if (span > 366) {
    throw new SlotPlanError("El rango de vigencia no puede superar 366 días.");
  }
  if (input.slotDurationMinutes < 5 || input.slotDurationMinutes > 480) {
    throw new SlotPlanError("La duración debe estar entre 5 y 480 minutos.");
  }
  if (input.bufferMinutes < 0 || input.bufferMinutes > 120) {
    throw new SlotPlanError(
      "El intervalo de desinfección debe estar entre 0 y 120 minutos."
    );
  }

  const blocks = normalizeTimeBlocks(input.timeBlocks);

  assertBlocksFitSlot(blocks, input.slotDurationMinutes + input.bufferMinutes);

  const weekdays = new Set(parseWeekdays(input.weekdays));
  const base = parseLocalDate(input.startDate);
  const step = input.slotDurationMinutes + input.bufferMinutes;
  const slots: PlannedSlot[] = [];

  for (let offset = 0; offset <= span; offset++) {
    const dayStart = localDateAt(base, offset, 0);
    if (!weekdays.has(dayStart.getDay())) {
      continue;
    }

    for (const block of blocks) {
      for (
        let cursor = block.startMinutes;
        cursor + input.slotDurationMinutes <= block.endMinutes &&
        cursor < MINUTES_PER_DAY;
        cursor += step
      ) {
        slots.push({
          startAt: localDateAt(base, offset, cursor),
          endAt: localDateAt(base, offset, cursor + input.slotDurationMinutes),
        });

        if (slots.length > MAX_GENERATED_SLOTS) {
          throw new SlotPlanError(
            `La configuración genera más de ${MAX_GENERATED_SLOTS} slots. Reduzca el rango de fechas o aumente la duración.`
          );
        }
      }
    }
  }

  return slots;
}

/** Cantidad de slots por día activo, sumando todos los bloques de jornada. */
export function slotsPerDay(input: SlotPlanInput): number {
  const blocks = normalizeTimeBlocks(input.timeBlocks);
  const step = input.slotDurationMinutes + input.bufferMinutes;
  let total = 0;
  for (const block of blocks) {
    for (
      let cursor = block.startMinutes;
      cursor + input.slotDurationMinutes <= block.endMinutes;
      cursor += step
    ) {
      total++;
    }
  }
  return total;
}

/** Envolvente de la jornada (primera apertura y último cierre) para listados. */
export function timeBlocksEnvelope(blocks: readonly TimeBlock[]): {
  startTime: string;
  endTime: string;
} {
  const normalized = normalizeTimeBlocks(blocks);
  const first = normalized.at(0);
  const last = normalized.at(-1);
  return {
    startTime: formatMinutes(first?.startMinutes ?? 0),
    endTime: formatMinutes(last?.endMinutes ?? 0),
  };
}

export function rangesOverlap(
  aStart: Date,
  aEnd: Date,
  bStart: Date,
  bEnd: Date
): boolean {
  return aStart.getTime() < bEnd.getTime() && aEnd.getTime() > bStart.getTime();
}

/** Especialidades habilitadas para la parrilla (catálogo operativo interno). */
export const SPECIALTIES: readonly { code: string; name: string }[] = [
  { code: "MEDGEN", name: "Medicina General" },
  { code: "MEDFAM", name: "Medicina Familiar" },
  { code: "MEDINT", name: "Medicina Interna" },
  { code: "PEDIAT", name: "Pediatría" },
  { code: "GINOBS", name: "Ginecología y Obstetricia" },
  { code: "CIRGEN", name: "Cirugía General" },
  { code: "ORTOPE", name: "Ortopedia y Traumatología" },
  { code: "CARDIO", name: "Cardiología" },
  { code: "DERMAT", name: "Dermatología" },
  { code: "OFTALM", name: "Oftalmología" },
  { code: "OTORRI", name: "Otorrinolaringología" },
  { code: "PSIQUI", name: "Psiquiatría" },
  { code: "PSICOL", name: "Psicología" },
  { code: "NUTRIC", name: "Nutrición y Dietética" },
  { code: "FISIOT", name: "Fisioterapia" },
  { code: "ODONTO", name: "Odontología General" },
  { code: "ENFERM", name: "Enfermería" },
  { code: "URGENC", name: "Urgencias" },
];

export function specialtyNameForCode(code: string | null): string | null {
  if (!code) {
    return null;
  }
  return SPECIALTIES.find((item) => item.code === code)?.name ?? null;
}

export const SCHEDULE_MODALITIES = [
  "presencial",
  "telemedicina",
  "domiciliaria",
] as const;

export const EXCEPTION_TYPES = [
  "holiday",
  "vacation",
  "training",
  "maintenance",
  "sick_leave",
  "other",
] as const;
