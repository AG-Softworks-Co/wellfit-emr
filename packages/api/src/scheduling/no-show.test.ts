import { describe, expect, test } from "bun:test";

import {
  DEFAULT_NO_SHOW_GRACE_MINUTES,
  isNoShow,
  type NoShowCandidate,
  selectNoShowAppointments,
} from "./no-show";

const NOW = new Date("2026-09-20T18:00:00-05:00");

function hoursAgo(hours: number): Date {
  return new Date(NOW.getTime() - hours * 3_600_000);
}

function appointment(
  overrides: Partial<NoShowCandidate> = {}
): NoShowCandidate {
  return {
    durationMinutes: 30,
    encounterId: null,
    id: "apt-1",
    scheduledAt: hoursAgo(6),
    status: "scheduled",
    ...overrides,
  };
}

describe("isNoShow", () => {
  test("marca una cita programada que pasó hace horas", () => {
    expect(isNoShow(appointment(), NOW)).toBe(true);
  });

  test("marca también una cita confirmada", () => {
    expect(isNoShow(appointment({ status: "confirmed" }), NOW)).toBe(true);
  });

  /** El margen protege al paciente que viene en camino. */
  test("no marca una cita que acaba de pasar", () => {
    expect(isNoShow(appointment({ scheduledAt: hoursAgo(1) }), NOW)).toBe(
      false
    );
  });

  test("no marca una cita futura", () => {
    expect(
      isNoShow(
        appointment({ scheduledAt: new Date(NOW.getTime() + 3_600_000) }),
        NOW
      )
    ).toBe(false);
  });

  test("el margen cuenta desde que la cita termina, no desde que empieza", () => {
    // Empieza hace 4 h 20 min y dura 30 min: terminó hace 3 h 50 min.
    const casi = appointment({
      durationMinutes: 30,
      scheduledAt: new Date(NOW.getTime() - (4 * 60 + 20) * 60_000),
    });
    expect(isNoShow(casi, NOW)).toBe(false);
  });

  /**
   * Si hay atención abierta el paciente estuvo, aunque nadie moviera la cita a
   * «en sala». Marcarlo como inasistencia seria un dato falso sobre alguien
   * que si fue atendido.
   */
  test("nunca marca una cita con atención abierta", () => {
    expect(isNoShow(appointment({ encounterId: "encounter-1" }), NOW)).toBe(
      false
    );
  });

  test("no toca una cita en la que el paciente ya llegó", () => {
    expect(isNoShow(appointment({ status: "checked-in" }), NOW)).toBe(false);
  });

  test.each([
    "completed",
    "cancelled",
    "no-show",
  ])("no vuelve a tocar una cita %s", (status) => {
    expect(isNoShow(appointment({ status }), NOW)).toBe(false);
  });

  test("el margen es configurable", () => {
    const cita = appointment({ scheduledAt: hoursAgo(2) });
    expect(isNoShow(cita, NOW, DEFAULT_NO_SHOW_GRACE_MINUTES)).toBe(false);
    expect(isNoShow(cita, NOW, 30)).toBe(true);
  });
});

describe("selectNoShowAppointments", () => {
  test("devuelve solo las marcables", () => {
    const seleccion = selectNoShowAppointments(
      [
        appointment({ id: "vieja" }),
        appointment({ id: "reciente", scheduledAt: hoursAgo(1) }),
        appointment({ id: "atendida", encounterId: "e-1" }),
        appointment({ id: "en-sala", status: "checked-in" }),
      ],
      NOW
    );

    expect(seleccion.map((a) => a.id)).toEqual(["vieja"]);
  });

  test("una agenda al día no produce inasistencias", () => {
    expect(
      selectNoShowAppointments([appointment({ scheduledAt: hoursAgo(1) })], NOW)
    ).toEqual([]);
  });
});
