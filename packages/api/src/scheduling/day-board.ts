/**
 * El dia de la sede, pivotado en columnas por profesional.
 *
 * La agenda del dia se leia como una lista: una cita detras de otra, ordenadas
 * por hora. Sirve para trabajar una cita, pero no para la pregunta que hace
 * quien esta en el mostrador con un paciente delante — «¿quien tiene hueco hoy
 * a las once?»—, ni para la que hace el jefe de servicio — «¿como va la sede?».
 * Las dos se responden mirando **todos los profesionales a la vez**, y para eso
 * hay que girar la agenda: las horas en las filas y las personas en las
 * columnas.
 *
 * Modulo puro: recibe los cupos y las citas ya consultados y devuelve la
 * rejilla. Quien habla con la base es el router.
 */

/** Lo que puede pasar en una celda de la rejilla. */
export type CellState =
  | "available"
  | "blocked"
  | "booked"
  | "cancelled"
  /** Dentro de la jornada del profesional, pero sin cupo: almuerzo, descanso. */
  | "pause"
  /** Fuera de la jornada del profesional ese dia. */
  | "off";

export interface BoardSlot {
  appointmentId: string | null;
  durationMinutes: number;
  endAt: Date;
  id: string;
  practitionerId: string | null;
  practitionerName: string | null;
  serviceUnitName: string | null;
  specialtyCode: string | null;
  specialtyName: string | null;
  startAt: Date;
  /** `available` | `booked` | `blocked` | `cancelled`. */
  status: string;
}

export interface BoardAppointment {
  appointmentId: string;
  durationMinutes: number;
  patientId: string | null;
  patientName: string | null;
  practitionerId: string | null;
  scheduledAt: Date;
  status: string;
}

export interface BoardCell {
  appointmentId: string | null;
  appointmentStatus: string | null;
  /** «HH:MM» local de inicio. */
  label: string;
  patientId: string | null;
  patientName: string | null;
  slotId: string | null;
  state: CellState;
}

export interface BoardColumn {
  /** Cupos que se pueden reservar ahora mismo. */
  availableCount: number;
  bookedCount: number;
  cells: BoardCell[];
  practitionerId: string;
  practitionerName: string;
  serviceUnitName: string | null;
  specialtyCode: string | null;
  specialtyName: string | null;
}

export interface BoardCounts {
  available: number;
  blocked: number;
  booked: number;
  cancelled: number;
  total: number;
}

export interface DayBoard {
  columns: BoardColumn[];
  counts: BoardCounts;
  /** Las horas que se pintan como filas, «HH:MM», en orden. */
  rows: string[];
}

/** «HH:MM» local: la rejilla es del reloj de la sede, no de UTC. */
export function timeKey(moment: Date): string {
  const hours = `${moment.getHours()}`.padStart(2, "0");
  const minutes = `${moment.getMinutes()}`.padStart(2, "0");
  return `${hours}:${minutes}`;
}

/**
 * Las filas de la rejilla.
 *
 * Se toman las horas que existen de verdad en los cupos del dia en vez de
 * pintar de 00:00 a 23:59: una sede que abre de siete a ocho no tiene por que
 * enseñar diecisiete filas vacias, y una que atiende de madrugada no puede
 * quedarse sin las suyas. Si dos profesionales empiezan a horas distintas, la
 * union de las dos rejillas las contiene a ambas.
 */
function collectRows(slots: readonly BoardSlot[]): string[] {
  return [...new Set(slots.map((slot) => timeKey(slot.startAt)))].sort();
}

/** Cupos de un profesional, indexados por hora de inicio. */
function indexByTime(slots: readonly BoardSlot[]): Map<string, BoardSlot> {
  const byTime = new Map<string, BoardSlot>();
  for (const slot of slots) {
    const key = timeKey(slot.startAt);
    const previous = byTime.get(key);
    /*
      Dos cupos a la misma hora del mismo profesional solo pasan con sobrecupo.
      Gana el que tiene cita: la celda tiene que enseñar al paciente, no el
      hueco que ya no existe.
    */
    if (
      !previous ||
      (previous.status !== "booked" && slot.status === "booked")
    ) {
      byTime.set(key, slot);
    }
  }
  return byTime;
}

/**
 * Estado de una hora sin cupo para ese profesional.
 *
 * Distinguir «no trabaja» de «esta en su descanso» no es cosmetico: sobre lo
 * primero no hay nada que hacer, y sobre lo segundo alguien puede decidir
 * abrir un sobrecupo. Pintarlo todo igual obliga a preguntarselo a un tercero.
 */
function emptyState(
  time: string,
  firstTime: string | undefined,
  lastTime: string | undefined
): CellState {
  if (!(firstTime && lastTime)) {
    return "off";
  }
  return time >= firstTime && time <= lastTime ? "pause" : "off";
}

function cellFor(
  slot: BoardSlot,
  time: string,
  appointments: ReadonlyMap<string, BoardAppointment>
): BoardCell {
  const appointment = slot.appointmentId
    ? appointments.get(slot.appointmentId)
    : undefined;

  return {
    appointmentId: slot.appointmentId,
    appointmentStatus: appointment?.status ?? null,
    label: time,
    patientId: appointment?.patientId ?? null,
    patientName: appointment?.patientName ?? null,
    slotId: slot.id,
    state: toCellState(slot.status),
  };
}

/**
 * Solo `available` se ofrece; lo demas se pinta como no reservable.
 *
 * El `default` era optimista y devolvia «libre» para cualquier estado que no
 * reconociera. La tabla tiene mas de los cuatro previstos —`closed`, entre
 * otros— y el mostrador acababa ofreciendo un cupo que el servidor rechazaba
 * con «el cupo ya no esta disponible» delante del paciente. Que un estado
 * nuevo se pinte como bloqueado es un fallo visible; que se pinte como libre
 * es una cita que no se puede dar.
 */
function toCellState(slotStatus: string): CellState {
  switch (slotStatus) {
    case "available":
      return "available";
    case "booked":
      return "booked";
    case "cancelled":
      return "cancelled";
    default:
      return "blocked";
  }
}

function emptyCell(time: string, state: CellState): BoardCell {
  return {
    appointmentId: null,
    appointmentStatus: null,
    label: time,
    patientId: null,
    patientName: null,
    slotId: null,
    state,
  };
}

/** Nombre visible de un profesional cuando el cupo no lo trae. */
const UNNAMED_PRACTITIONER = "Sin profesional asignado";

/**
 * Agrupa los cupos por profesional conservando su ficha.
 *
 * Los cupos de servicio —sin profesional hasta que alguien reserva— caen todos
 * en una columna comun: existen, se pueden reservar, y esconderlos haria que
 * la sede pareciera tener menos capacidad de la que tiene.
 */
function groupByPractitioner(
  slots: readonly BoardSlot[]
): Map<string, BoardSlot[]> {
  const byPractitioner = new Map<string, BoardSlot[]>();
  for (const slot of slots) {
    const key = slot.practitionerId ?? "";
    const bucket = byPractitioner.get(key);
    if (bucket) {
      bucket.push(slot);
    } else {
      byPractitioner.set(key, [slot]);
    }
  }
  return byPractitioner;
}

function buildColumn(
  practitionerId: string,
  slots: readonly BoardSlot[],
  rows: readonly string[],
  appointments: ReadonlyMap<string, BoardAppointment>
): BoardColumn {
  const byTime = indexByTime(slots);
  const times = [...byTime.keys()].sort();
  const firstTime = times.at(0);
  const lastTime = times.at(-1);

  const cells = rows.map((time) => {
    const slot = byTime.get(time);
    return slot
      ? cellFor(slot, time, appointments)
      : emptyCell(time, emptyState(time, firstTime, lastTime));
  });

  const reference = slots.at(0);

  return {
    availableCount: cells.filter((cell) => cell.state === "available").length,
    bookedCount: cells.filter((cell) => cell.state === "booked").length,
    cells,
    practitionerId,
    practitionerName: reference?.practitionerName ?? UNNAMED_PRACTITIONER,
    serviceUnitName: reference?.serviceUnitName ?? null,
    specialtyCode: reference?.specialtyCode ?? null,
    specialtyName: reference?.specialtyName ?? null,
  };
}

/**
 * El tratamiento no ordena a nadie.
 *
 * Comparando el nombre entero, «Dr. Zoilo» va antes que «Dra. Ana»: el punto
 * ordena antes que la «a», asi que todas las doctoras quedaban detras de todos
 * los doctores. Quien busca una columna busca un apellido.
 */
const TITLE_PREFIX = /^(dr|dra|lic|mg|mtro|mtra|esp)\.?\s+/i;

function sortableName(fullName: string): string {
  return fullName.replace(TITLE_PREFIX, "");
}

/**
 * Ordena las columnas por especialidad y luego por nombre.
 *
 * Es como se lee un tablero de sede: primero se busca la especialidad y dentro
 * de ella a la persona. Ordenar por identificador dejaria las columnas en un
 * orden distinto cada dia.
 */
function compareColumns(a: BoardColumn, b: BoardColumn): number {
  const bySpecialty = (a.specialtyName ?? "").localeCompare(
    b.specialtyName ?? "",
    "es"
  );
  return bySpecialty === 0
    ? sortableName(a.practitionerName).localeCompare(
        sortableName(b.practitionerName),
        "es"
      )
    : bySpecialty;
}

function countStates(columns: readonly BoardColumn[]): BoardCounts {
  const counts: BoardCounts = {
    available: 0,
    blocked: 0,
    booked: 0,
    cancelled: 0,
    total: 0,
  };

  for (const column of columns) {
    for (const cell of column.cells) {
      if (cell.state === "off" || cell.state === "pause") {
        continue;
      }
      counts[cell.state]++;
      counts.total++;
    }
  }

  return counts;
}

/**
 * La rejilla del dia: horas en las filas, profesionales en las columnas.
 *
 * Las citas se pasan aparte de los cupos porque el nombre del paciente no vive
 * en el cupo, y porque quien no tiene permiso para verlo recibe la misma
 * rejilla sin esa parte: la capacidad de la sede no es informacion clinica.
 */
export function buildDayBoard(
  slots: readonly BoardSlot[],
  appointments: readonly BoardAppointment[]
): DayBoard {
  const rows = collectRows(slots);
  const byAppointment = new Map(
    appointments.map((appointment) => [appointment.appointmentId, appointment])
  );

  const columns = [...groupByPractitioner(slots)]
    .map(([practitionerId, practitionerSlots]) =>
      buildColumn(practitionerId, practitionerSlots, rows, byAppointment)
    )
    .sort(compareColumns);

  return { columns, counts: countStates(columns), rows };
}
