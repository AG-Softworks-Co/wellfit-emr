import { type Scenario, Scenario as ScenarioImpl, signIn } from "./client";

/**
 * Recorrido E2E de la agenda del día girada: horas en las filas, profesionales
 * en las columnas.
 *
 * La agenda se leía como una lista, y así no se responden las dos preguntas
 * que se hacen a diario: «¿quién tiene hueco hoy a las once?», delante del
 * paciente, y «¿cómo va la sede?», delante del jefe de servicio.
 *
 * Lo que se defiende aquí no es que el endpoint responda, sino que la rejilla
 * **diga la verdad**: que una reserva cambie la celda que le toca y ninguna
 * otra, que los filtros acoten de verdad, y que el Maestro de Agenda vea la
 * capacidad de la sede sin ver el nombre de ningún paciente.
 */

interface BoardCell {
  appointmentId: string | null;
  appointmentStatus: string | null;
  label: string;
  patientId: string | null;
  patientName: string | null;
  slotId: string | null;
  state: string;
}

interface BoardColumn {
  availableCount: number;
  bookedCount: number;
  cells: BoardCell[];
  practitionerId: string;
  practitionerName: string;
  serviceUnitName: string | null;
  specialtyCode: string | null;
  specialtyName: string | null;
}

interface Board {
  columns: BoardColumn[];
  counts: {
    available: number;
    blocked: number;
    booked: number;
    cancelled: number;
    total: number;
  };
  rows: string[];
}

interface Session {
  rpc<T>(path: string, input?: unknown): Promise<T>;
}

/** Lo que el servidor decide hacer con el cupo al cancelar. */
interface Cancellation {
  slotRelease: { action: string; message: string };
}

function localDay(value: Date): string {
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${value.getFullYear()}-${month}-${day}`;
}

/**
 * Primer día con rejilla en las próximas semanas.
 *
 * Se busca en vez de fijar una fecha porque el seed publica la parrilla desde
 * el día en que se ejecuta: una fecha fija haría que el recorrido solo
 * funcionara en la base de quien lo escribió.
 */
/**
 * Primera celda libre **que aún no ha pasado**, con su columna.
 *
 * La rejilla enseña el día entero, incluidas las horas de esta mañana: son
 * cupos que existen y que nadie ocupó, pero el servidor no deja citar sobre
 * ellos. Buscar sin mirar el reloj hacía que el recorrido intentara reservar a
 * las siete de la mañana de hoy.
 */
function firstFreeCell(
  board: Board,
  date: string
): { cell: BoardCell; column: BoardColumn } | null {
  const now = Date.now();
  for (const column of board.columns) {
    if (!column.practitionerId) {
      continue;
    }
    const cell = column.cells.find(
      (candidate) =>
        candidate.state === "available" &&
        candidate.slotId &&
        new Date(`${date}T${candidate.label}:00`).getTime() > now
    );
    if (cell) {
      return { cell, column };
    }
  }
  return null;
}

async function findBoardDay(
  session: Session,
  siteId: string
): Promise<{ board: Board; date: string } | null> {
  let fallback: { board: Board; date: string } | null = null;

  for (let offset = 0; offset < 21; offset++) {
    const date = localDay(new Date(Date.now() + offset * 24 * 60 * 60 * 1000));
    const board = await session.rpc<Board>("scheduling/dayBoard", {
      date,
      siteId,
    });
    if (board.columns.length <= 1) {
      continue;
    }
    fallback ??= { board, date };

    /*
      Se prefiere un dia que **todavia tenga un hueco por venir**.
      Ejecutando el recorrido a las ocho de la tarde, la jornada de hoy ya ha
      terminado: quedan columnas y celdas, pero ninguna reservable, y el
      recorrido fallaba por la hora a la que se lanzo y no por un defecto.
    */
    if (firstFreeCell(board, date)) {
      return { board, date };
    }
  }

  return fallback;
}

function cellAt(board: Board, practitionerId: string, time: string) {
  const column = board.columns.find(
    (candidate) => candidate.practitionerId === practitionerId
  );
  return column?.cells.find((cell) => cell.label === time) ?? null;
}

/** La forma de la rejilla: columnas completas y filas ordenadas. */
function checkShape(scenario: Scenario, board: Board, date: string): void {
  scenario.record(
    "la sede trae varias columnas, una por profesional",
    board.columns.length > 1,
    `${date}: ${board.columns.length} profesionales · ${board.rows.length} franjas`
  );

  scenario.record(
    "cada columna trae especialidad y consultorio",
    board.columns.every(
      (column) => column.specialtyName !== null && column.specialtyName !== ""
    ),
    board.columns
      .slice(0, 3)
      .map(
        (column) =>
          `${column.practitionerName} · ${column.specialtyName} · ${column.serviceUnitName ?? "sin consultorio"}`
      )
      .join(" | ")
  );

  /*
    Sin esto la rejilla se desalinea en silencio: la celda de las 11:00 de una
    columna quedaría a la altura de las 10:30 de la de al lado, y quien la lea
    citará a alguien a una hora en la que el profesional no está.
  */
  scenario.record(
    "cada columna tiene exactamente una celda por franja",
    board.columns.every((column) => column.cells.length === board.rows.length),
    `${board.rows.length} franjas en las ${board.columns.length} columnas`
  );

  scenario.record(
    "las franjas vienen ordenadas por reloj",
    board.rows.every(
      (time, index) => index === 0 || time > (board.rows[index - 1] ?? "")
    ),
    `${board.rows.at(0)} → ${board.rows.at(-1)}`
  );

  const estados = new Set(
    board.columns.flatMap((column) => column.cells.map((cell) => cell.state))
  );
  scenario.record(
    "los recuentos cuadran con las celdas",
    board.counts.total ===
      board.columns.reduce(
        (total, column) =>
          total +
          column.cells.filter(
            (cell) => cell.state !== "off" && cell.state !== "pause"
          ).length,
        0
      ),
    `${board.counts.total} cupos · estados: ${[...estados].sort().join(", ")}`
  );
}

/** Los filtros tienen que acotar de verdad, no adornar la pantalla. */
async function checkFilters(
  scenario: Scenario,
  session: Session,
  siteId: string,
  date: string,
  board: Board
): Promise<void> {
  const target = board.columns.find((column) => column.practitionerId);
  if (!target) {
    return;
  }

  const byPractitioner = await session.rpc<Board>("scheduling/dayBoard", {
    date,
    practitionerId: target.practitionerId,
    siteId,
  });
  scenario.record(
    "filtrar por profesional deja una sola columna",
    byPractitioner.columns.length === 1 &&
      byPractitioner.columns[0]?.practitionerId === target.practitionerId,
    `${byPractitioner.columns.length} columna(s) · ${byPractitioner.columns[0]?.practitionerName ?? "—"}`
  );

  const specialtyCode = target.specialtyCode ?? "";
  if (specialtyCode) {
    const bySpecialty = await session.rpc<Board>("scheduling/dayBoard", {
      date,
      siteId,
      specialtyCode,
    });
    scenario.record(
      "filtrar por especialidad deja solo esa especialidad",
      bySpecialty.columns.length > 0 &&
        bySpecialty.columns.every(
          (column) => column.specialtyCode === specialtyCode
        ),
      `${specialtyCode}: ${bySpecialty.columns.length} de ${board.columns.length} columnas`
    );
  }

  const unknown = await session.rpc<Board>("scheduling/dayBoard", {
    date,
    siteId,
    specialtyCode: "NO-EXISTE",
  });
  scenario.record(
    "una especialidad sin agenda devuelve rejilla vacía, no un error",
    unknown.columns.length === 0 && unknown.counts.total === 0
  );
}

/**
 * Reservar mueve la celda que le toca y ninguna otra.
 *
 * Es la comprobación que da valor al tablero: si la rejilla no siguiera a la
 * reserva, dos personas citarían sobre el mismo hueco mirando la misma
 * pantalla.
 */
/**
 * Reserva el cupo con el primer paciente al que se le pueda.
 *
 * Tomar `patients[0]` a ciegas hacia depender el recorrido de quien encabezara
 * la lista: en cuanto ese paciente tenia una cita que se cruzaba, fallaba por
 * el estado de la base y no por un defecto del producto.
 *
 * **Reserva de verdad en vez de sondear.** Sondear —reservar y liberar— gastaba
 * el cupo: liberar no siempre lo republica, porque cuando falta poco para la
 * hora la politica es retirarlo. Quien sabe si hay cruce es `bookSlot`, asi que
 * se le pide lo que se quiere y se acepta la primera respuesta buena.
 */
async function bookWithAnyPatient(
  sessions: { admin: Session; reception: Session },
  slotId: string
): Promise<{ appointmentId: string; patientId: string } | null> {
  const { patients } = await sessions.admin.rpc<{ patients: { id: string }[] }>(
    "patients/list",
    { limit: 25, offset: 0 }
  );
  if (patients.length === 0) {
    throw new Error("No hay pacientes. Ejecute `bun run seed`.");
  }

  for (const candidate of patients) {
    try {
      const booked = await sessions.reception.rpc<{ appointmentId: string }>(
        "scheduling/bookSlot",
        {
          patientId: candidate.id,
          reason: "Control — recorrido de la rejilla del día",
          slotId,
        }
      );
      return { appointmentId: booked.appointmentId, patientId: candidate.id };
    } catch {
      /* Ese paciente ya tiene algo que se cruza: se prueba el siguiente. */
    }
  }

  return null;
}

async function checkBookingMovesTheCell(
  scenario: Scenario,
  sessions: { admin: Session; reception: Session; scheduler: Session },
  siteId: string,
  date: string
): Promise<void> {
  /*
    Se relee la rejilla justo antes de reservar. La instantánea con la que se
    comprobó la forma ya tiene unos segundos, y en ese rato los recorridos
    anteriores han reservado y cancelado sobre la misma sede: reservar contra
    una lectura vieja fallaría por un cupo que otro tomó, y eso no diría nada
    sobre el tablero.
  */
  const fresh = await sessions.reception.rpc<Board>("scheduling/dayBoard", {
    date,
    siteId,
  });
  const free = firstFreeCell(fresh, date);
  if (!free?.cell.slotId) {
    scenario.record(
      "hay un hueco libre futuro en la rejilla",
      false,
      "la sede no tiene ningún cupo libre por venir ese día"
    );
    return;
  }

  /*
    Un paciente **al que se le pueda agendar ese cupo**, no el primero de la
    lista. Tomar `patients[0]` a ciegas hacia depender el recorrido de quien
    encabezara la lista ese dia: en cuanto ese paciente tenia una cita que se
    cruzaba, el recorrido fallaba por el estado de la base y no por un defecto
    del producto. Es la misma leccion que ya obligo a buscar el episodio con
    acto sin facturar en vez de tomar el primero abierto.
  */
  const reservation = await bookWithAnyPatient(sessions, free.cell.slotId);
  scenario.record(
    "hay un paciente al que agendarle el cupo",
    reservation !== null,
    reservation
      ? "reservado"
      : "todos los pacientes de la lista ya tienen una cita que se cruza"
  );
  if (!reservation) {
    return;
  }

  const before = fresh.counts.available;
  const appointmentId = reservation.appointmentId;
  let cancellation: Cancellation | null = null;

  try {
    const after = await sessions.reception.rpc<Board>("scheduling/dayBoard", {
      date,
      siteId,
    });
    const cell = cellAt(after, free.column.practitionerId, free.cell.label);

    scenario.record(
      "la celda reservada pasa a ocupada y trae al paciente",
      cell?.state === "booked" && Boolean(cell?.patientName),
      `${free.column.practitionerName} ${free.cell.label}: ${cell?.state} · ${cell?.patientName ?? "sin nombre"}`
    );

    scenario.record(
      "y el recuento de disponibles baja exactamente en uno",
      after.counts.available === before - 1,
      `${before} → ${after.counts.available}`
    );

    scenario.record(
      "el total de cupos no cambia: se movió uno, no se creó ninguno",
      after.counts.total === fresh.counts.total,
      `${fresh.counts.total} → ${after.counts.total}`
    );

    /*
      La comprobación de privacidad se hace aquí, con la cita viva. Hecha sobre
      un día cualquiera pasaba en verde sin probar nada: si no hay ningún cupo
      ocupado, «no se ve ningún nombre» es cierto por vacío.
    */
    await checkSchedulerSeesNoNames(
      scenario,
      sessions.scheduler,
      siteId,
      date,
      free.cell.label
    );
  } finally {
    if (appointmentId) {
      cancellation = await sessions.reception
        .rpc<Cancellation>("appointments/cancel", {
          cancelledReason: "Fin del recorrido de la rejilla del día",
          id: appointmentId,
        })
        .catch(() => null);
    }
  }

  const restored = await sessions.reception.rpc<Board>("scheduling/dayBoard", {
    date,
    siteId,
  });

  /*
    Cancelar no siempre devuelve el cupo: solo si queda antelación suficiente
    para que alguien pueda ocuparlo. Si no la hay, el cupo se retira, y eso es
    lo correcto — republicar una hora a la que ya nadie llega es ofrecer una
    cita que nadie va a poder usar. La comprobación sigue a la decisión que
    tomó el servidor en vez de dar una por supuesta.
  */
  const republished = cancellation?.slotRelease.action === "republish";
  scenario.record(
    republished
      ? "cancelar a tiempo devuelve el hueco a la rejilla"
      : "cancelar sin antelación retira el cupo, y la rejilla lo refleja",
    restored.counts.available === (republished ? before : before - 1),
    `${restored.counts.available} disponibles · ${cancellation?.slotRelease.message ?? "sin decisión"}`
  );
}

/**
 * El Maestro de Agenda administra la capacidad sin ver a los pacientes.
 *
 * Es la misma separación de funciones que ya se defiende al reservar: publica
 * cupos, pero el nombre de quien los ocupa no es asunto suyo.
 */
async function checkSchedulerSeesNoNames(
  scenario: Scenario,
  scheduler: Session,
  siteId: string,
  date: string,
  bookedTime: string
): Promise<void> {
  const board = await scheduler.rpc<Board>("scheduling/dayBoard", {
    date,
    siteId,
  });

  const occupied = board.columns.flatMap((column) =>
    column.cells.filter((cell) => cell.state === "booked")
  );

  scenario.record(
    "el maestro de agenda ve la rejilla de la sede",
    board.columns.length > 0,
    `${board.columns.length} columnas · ${board.counts.total} cupos`
  );

  scenario.record(
    "y ve ocupado el cupo que admisión acaba de reservar",
    occupied.some((cell) => cell.label === bookedTime),
    `${occupied.length} cupo(s) ocupado(s), uno de ellos a las ${bookedTime}`
  );

  scenario.record(
    "pero sin el nombre de quien lo ocupa: la capacidad no es dato clínico",
    occupied.length > 0 && occupied.every((cell) => cell.patientName === null),
    `${occupied.length} ocupados, ninguno con nombre`
  );
}

export async function runAgendaDayBoardScenario(): Promise<Scenario> {
  const scenario = new ScenarioImpl(
    "Agenda · la rejilla del día por profesional"
  );
  const reception = await signIn("reception@ibt-his.local");
  const scheduler = await signIn("scheduling@ibt-his.local");
  const admin = await signIn("seed@ibt-his.local");

  const { sites } = await admin.rpc<{ sites: { id: string }[] }>(
    "facilities/listSites",
    { limit: 1, offset: 0 }
  );
  const siteId = sites[0]?.id ?? "";
  if (!siteId) {
    throw new Error("Falta la sede. Ejecute `bun run seed`.");
  }

  const found = await findBoardDay(reception, siteId);
  scenario.record(
    "hay un día con agenda publicada para varios profesionales",
    found !== null,
    found ? found.date : "ninguno en tres semanas"
  );
  if (!found) {
    return scenario;
  }

  checkShape(scenario, found.board, found.date);
  await checkFilters(scenario, reception, siteId, found.date, found.board);
  await checkBookingMovesTheCell(
    scenario,
    { admin, reception, scheduler },
    siteId,
    found.date
  );

  return scenario;
}
