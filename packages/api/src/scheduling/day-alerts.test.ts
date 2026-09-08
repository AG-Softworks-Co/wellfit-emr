import { describe, expect, test } from "bun:test";

import {
  type AlertAppointment,
  type AlertSlot,
  buildDayAlerts,
  WAIT_ALERT_MINUTES,
} from "./day-alerts";

const NOW = new Date(2026, 8, 6, 10, 0, 0, 0).getTime();

function waited(minutes: number, status = "arrived"): AlertAppointment {
  return {
    arrivedAt: new Date(NOW - minutes * 60_000),
    practitionerName: "Dra. Laura Pérez",
    specialtyName: "Cardiología",
    status,
  };
}

function slot(overrides: Partial<AlertSlot> = {}): AlertSlot {
  return {
    blockReason: null,
    practitionerName: "Dr. Carlos Mendoza",
    serviceUnitName: "Consultorio 3",
    specialtyName: "Cardiología",
    unavailableReason: null,
    ...overrides,
  };
}

function messages(
  appointments: AlertAppointment[],
  slots: AlertSlot[] = []
): string[] {
  return buildDayAlerts(appointments, slots, NOW).map((alert) => alert.message);
}

describe("pacientes esperando", () => {
  test("una espera corta no genera aviso", () => {
    expect(messages([waited(5)])).toEqual([]);
  });

  test("pasados los quince minutos sí avisa", () => {
    expect(messages([waited(WAIT_ALERT_MINUTES)])[0]).toContain(
      "Un paciente lleva 15 minutos"
    );
  });

  test("varios esperando se cuentan y se nombra al que más lleva", () => {
    const alert = messages([waited(20), waited(45), waited(3)])[0];
    expect(alert).toContain("2 pacientes");
    expect(alert).toContain("45");
  });

  /** Sin el sello de llegada no se puede saber cuánto lleva: no se inventa. */
  test("en sala pero sin hora de llegada no cuenta", () => {
    expect(
      messages([
        {
          arrivedAt: null,
          practitionerName: null,
          specialtyName: null,
          status: "arrived",
        },
      ])
    ).toEqual([]);
  });

  test("una cita atendida ya no espera", () => {
    expect(messages([waited(60, "completed")])).toEqual([]);
  });
});

describe("ausencias", () => {
  test("una ausencia se nombra una sola vez aunque bloquee veinte cupos", () => {
    const slots = Array.from({ length: 20 }, () =>
      slot({
        blockReason: "Ausencia del profesional",
        unavailableReason: "blocked",
      })
    );
    const found = messages([], slots).filter((text) =>
      text.includes("ausencia registrada")
    );
    expect(found).toHaveLength(1);
    expect(found[0]).toContain("Dr. Carlos Mendoza");
  });

  test("un almuerzo no es una ausencia", () => {
    expect(
      messages(
        [],
        [slot({ blockReason: "Almuerzo", unavailableReason: "blocked" })]
      ).filter((text) => text.includes("ausencia"))
    ).toEqual([]);
  });
});

describe("consultorios y capacidad", () => {
  test("un consultorio bloqueado dice cuántas franjas", () => {
    const slots = [
      slot({ blockReason: "Mantenimiento", unavailableReason: "blocked" }),
      slot({ blockReason: "Mantenimiento", unavailableReason: "blocked" }),
    ];
    expect(messages([], slots)[0]).toContain("Consultorio 3 tiene 2");
  });

  test("cuatro cupos libres en una especialidad merecen aviso", () => {
    const slots = Array.from({ length: 4 }, () => slot());
    expect(messages([], slots)[0]).toContain(
      "4 cupos libres hoy en Cardiología"
    );
  });

  test("tres cupos libres todavía no", () => {
    const slots = Array.from({ length: 3 }, () => slot());
    expect(messages([], slots)).toEqual([]);
  });

  test("un cupo ocupado no cuenta como libre", () => {
    const slots = [
      ...Array.from({ length: 4 }, () => slot()),
      slot({ unavailableReason: "booked" }),
    ];
    expect(messages([], slots)[0]).toContain("4 cupos libres");
  });
});

describe("orden y tope", () => {
  test("lo urgente va primero", () => {
    const slots = Array.from({ length: 6 }, () => slot());
    const alerts = buildDayAlerts([waited(30)], slots, NOW);
    expect(alerts[0]?.level).toBe("warning");
  });

  /** Una lista larga de avisos se vuelve adorno y deja de leerse. */
  test("nunca se enseñan más de cuatro", () => {
    const slots = ["A", "B", "C", "D", "E", "F"].flatMap((name) =>
      Array.from({ length: 5 }, () => slot({ specialtyName: name }))
    );
    expect(buildDayAlerts([waited(30)], slots, NOW)).toHaveLength(4);
  });

  test("un día tranquilo no genera ninguna", () => {
    expect(buildDayAlerts([], [], NOW)).toEqual([]);
  });
});
