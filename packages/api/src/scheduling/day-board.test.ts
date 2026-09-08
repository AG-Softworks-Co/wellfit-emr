import { describe, expect, test } from "bun:test";

import {
  type BoardAppointment,
  type BoardSlot,
  buildDayBoard,
  timeKey,
} from "./day-board";

/** Hora local del día de la prueba. */
function at(time: string): Date {
  const [hours, minutes] = time.split(":").map(Number);
  return new Date(2026, 8, 7, hours ?? 0, minutes ?? 0, 0, 0);
}

let sequence = 0;

function slot(overrides: Partial<BoardSlot> = {}): BoardSlot {
  sequence++;
  const startAt = overrides.startAt ?? at("08:00");
  return {
    appointmentId: null,
    durationMinutes: 30,
    endAt: new Date(startAt.getTime() + 30 * 60 * 1000),
    id: `slot-${sequence}`,
    practitionerId: "dr-mendoza",
    practitionerName: "Dr. Carlos Mendoza",
    serviceUnitName: "Consultorio 1",
    specialtyCode: "MG",
    specialtyName: "Medicina General",
    startAt,
    status: "available",
    ...overrides,
  };
}

function appointment(
  overrides: Partial<BoardAppointment> = {}
): BoardAppointment {
  return {
    appointmentId: "cita-1",
    durationMinutes: 30,
    patientId: "pac-1",
    patientName: "María Sánchez Ruiz",
    practitionerId: "dr-mendoza",
    scheduledAt: at("08:00"),
    status: "confirmed",
    ...overrides,
  };
}

describe("filas de la rejilla", () => {
  test("son las horas que existen, no un día entero", () => {
    const board = buildDayBoard(
      [slot({ startAt: at("08:00") }), slot({ startAt: at("08:30") })],
      []
    );
    expect(board.rows).toEqual(["08:00", "08:30"]);
  });

  test("una hora repetida entre profesionales aparece una vez", () => {
    const board = buildDayBoard(
      [
        slot({ startAt: at("09:00") }),
        slot({ practitionerId: "dra-perez", startAt: at("09:00") }),
      ],
      []
    );
    expect(board.rows).toEqual(["09:00"]);
  });

  test("la unión contiene las jornadas de todos", () => {
    const board = buildDayBoard(
      [
        slot({ startAt: at("07:00") }),
        slot({ practitionerId: "dra-perez", startAt: at("19:00") }),
      ],
      []
    );
    expect(board.rows).toEqual(["07:00", "19:00"]);
  });

  test("vienen ordenadas por reloj", () => {
    const board = buildDayBoard(
      [
        slot({ startAt: at("14:00") }),
        slot({ startAt: at("09:00") }),
        slot({ startAt: at("11:30") }),
      ],
      []
    );
    expect(board.rows).toEqual(["09:00", "11:30", "14:00"]);
  });
});

describe("columnas", () => {
  test("una por profesional", () => {
    const board = buildDayBoard(
      [
        slot(),
        slot({
          practitionerId: "dra-perez",
          practitionerName: "Dra. Laura Pérez",
        }),
      ],
      []
    );
    expect(board.columns).toHaveLength(2);
  });

  test("traen especialidad y consultorio del profesional", () => {
    const board = buildDayBoard([slot()], []);
    expect(board.columns[0]?.specialtyName).toBe("Medicina General");
    expect(board.columns[0]?.serviceUnitName).toBe("Consultorio 1");
  });

  /** Un tablero de sede se lee por especialidad y dentro de ella por persona. */
  test("se ordenan por especialidad y luego por nombre, sin que el tratamiento mande", () => {
    const board = buildDayBoard(
      [
        slot({
          practitionerId: "c",
          practitionerName: "Dr. Zoilo",
          specialtyName: "Pediatría",
        }),
        slot({
          practitionerId: "a",
          practitionerName: "Dra. Ana",
          specialtyName: "Pediatría",
        }),
        slot({
          practitionerId: "b",
          practitionerName: "Dr. Beto",
          specialtyName: "Cardiología",
        }),
      ],
      []
    );
    expect(board.columns.map((column) => column.practitionerName)).toEqual([
      "Dr. Beto",
      "Dra. Ana",
      "Dr. Zoilo",
    ]);
  });

  /**
   * Los cupos de servicio existen y se pueden reservar: esconderlos haría que
   * la sede pareciera tener menos capacidad de la que tiene.
   */
  test("los cupos sin profesional caen en su propia columna", () => {
    const board = buildDayBoard(
      [slot({ practitionerId: null, practitionerName: null })],
      []
    );
    expect(board.columns).toHaveLength(1);
    expect(board.columns[0]?.practitionerName).toBe("Sin profesional asignado");
  });
});

describe("estado de cada celda", () => {
  test("un cupo libre es reservable", () => {
    const board = buildDayBoard([slot()], []);
    expect(board.columns[0]?.cells[0]?.state).toBe("available");
  });

  test("un cupo con cita trae el nombre del paciente y su estado", () => {
    const board = buildDayBoard(
      [slot({ appointmentId: "cita-1", status: "booked" })],
      [appointment()]
    );
    const cell = board.columns[0]?.cells[0];
    expect(cell?.state).toBe("booked");
    expect(cell?.patientName).toBe("María Sánchez Ruiz");
    expect(cell?.appointmentStatus).toBe("confirmed");
  });

  /** La capacidad de la sede no es información clínica. */
  test("sin las citas, el cupo sigue ocupado pero sin nombre", () => {
    const board = buildDayBoard(
      [slot({ appointmentId: "cita-1", status: "booked" })],
      []
    );
    const cell = board.columns[0]?.cells[0];
    expect(cell?.state).toBe("booked");
    expect(cell?.patientName).toBeNull();
  });

  test("un cupo bloqueado se distingue de uno libre", () => {
    const board = buildDayBoard([slot({ status: "blocked" })], []);
    expect(board.columns[0]?.cells[0]?.state).toBe("blocked");
  });

  /**
   * La tabla tiene mas estados que los cuatro previstos. Ofrecer uno que el
   * servidor va a rechazar es peor que pintarlo bloqueado de mas: la primera
   * falla delante del paciente, la segunda solo esconde un cupo.
   */
  test.each([
    ["closed"],
    ["held"],
    ["lo-que-venga"],
  ])("un estado no previsto (%s) no se ofrece como libre", (status) => {
    const board = buildDayBoard([slot({ status })], []);
    expect(board.columns[0]?.cells[0]?.state).toBe("blocked");
  });

  test("y no cuenta como cupo disponible", () => {
    const board = buildDayBoard(
      [
        slot({ startAt: at("08:00") }),
        slot({ startAt: at("08:30"), status: "closed" }),
      ],
      []
    );
    expect(board.counts.available).toBe(1);
    expect(board.counts.blocked).toBe(1);
  });

  test("un hueco dentro de la jornada es una pausa", () => {
    // Trabaja de 08:00 a 10:00 y no tiene cupo a las 09:00.
    const board = buildDayBoard(
      [
        slot({ startAt: at("08:00") }),
        slot({ startAt: at("10:00") }),
        slot({ practitionerId: "dra-perez", startAt: at("09:00") }),
      ],
      []
    );
    const mendoza = board.columns.find(
      (column) => column.practitionerId === "dr-mendoza"
    );
    expect(mendoza?.cells.map((cell) => cell.state)).toEqual([
      "available",
      "pause",
      "available",
    ]);
  });

  test("fuera de la jornada no es una pausa, es que no trabaja", () => {
    const board = buildDayBoard(
      [
        slot({ startAt: at("08:00") }),
        slot({ practitionerId: "dra-perez", startAt: at("18:00") }),
      ],
      []
    );
    const mendoza = board.columns.find(
      (column) => column.practitionerId === "dr-mendoza"
    );
    expect(mendoza?.cells.map((cell) => cell.state)).toEqual([
      "available",
      "off",
    ]);
  });

  test("cada columna tiene una celda por fila, siempre", () => {
    const board = buildDayBoard(
      [
        slot({ startAt: at("08:00") }),
        slot({ startAt: at("09:00") }),
        slot({ practitionerId: "dra-perez", startAt: at("10:00") }),
      ],
      []
    );
    for (const column of board.columns) {
      expect(column.cells).toHaveLength(board.rows.length);
    }
  });

  /** Solo el sobrecupo pone dos cupos a la misma hora del mismo profesional. */
  test("con sobrecupo, la celda enseña la cita y no el hueco", () => {
    const board = buildDayBoard(
      [
        slot({ startAt: at("09:00"), status: "available" }),
        slot({
          appointmentId: "cita-1",
          startAt: at("09:00"),
          status: "booked",
        }),
      ],
      [appointment({ scheduledAt: at("09:00") })]
    );
    expect(board.columns[0]?.cells[0]?.state).toBe("booked");
    expect(board.columns[0]?.cells[0]?.patientName).toBe("María Sánchez Ruiz");
  });
});

describe("recuentos", () => {
  test("cuentan por estado y suman el total", () => {
    const board = buildDayBoard(
      [
        slot({ startAt: at("08:00") }),
        slot({
          appointmentId: "cita-1",
          startAt: at("08:30"),
          status: "booked",
        }),
        slot({ startAt: at("09:00"), status: "blocked" }),
        slot({ startAt: at("09:30"), status: "cancelled" }),
      ],
      [appointment({ scheduledAt: at("08:30") })]
    );
    expect(board.counts).toEqual({
      available: 1,
      blocked: 1,
      booked: 1,
      cancelled: 1,
      total: 4,
    });
  });

  /** Las pausas y las horas fuera de jornada no son capacidad: no se cuentan. */
  test("las celdas vacías no entran en el total", () => {
    const board = buildDayBoard(
      [
        slot({ startAt: at("08:00") }),
        slot({ practitionerId: "dra-perez", startAt: at("18:00") }),
      ],
      []
    );
    expect(board.counts.total).toBe(2);
  });

  test("cada columna cuenta lo suyo", () => {
    const board = buildDayBoard(
      [
        slot({ startAt: at("08:00") }),
        slot({
          appointmentId: "cita-1",
          startAt: at("08:30"),
          status: "booked",
        }),
      ],
      [appointment({ scheduledAt: at("08:30") })]
    );
    expect(board.columns[0]?.availableCount).toBe(1);
    expect(board.columns[0]?.bookedCount).toBe(1);
  });

  test("un día sin cupos devuelve una rejilla vacía, no un error", () => {
    const board = buildDayBoard([], []);
    expect(board.rows).toEqual([]);
    expect(board.columns).toEqual([]);
    expect(board.counts.total).toBe(0);
  });
});

describe("timeKey", () => {
  test("da la hora local con dos dígitos", () => {
    expect(timeKey(at("07:05"))).toBe("07:05");
    expect(timeKey(at("19:30"))).toBe("19:30");
  });
});
