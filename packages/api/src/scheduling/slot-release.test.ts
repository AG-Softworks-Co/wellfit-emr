import { describe, expect, test } from "bun:test";

import {
  DEFAULT_CANCELLATION_LEAD_MINUTES,
  decideSlotRelease,
  formatLead,
} from "./slot-release";

const NOW = new Date("2026-09-01T09:00:00.000Z");

function at(minutesFromNow: number): Date {
  return new Date(NOW.getTime() + minutesFromNow * 60_000);
}

function decide(overrides: Partial<Parameters<typeof decideSlotRelease>[0]>) {
  return decideSlotRelease({
    leadMinutes: DEFAULT_CANCELLATION_LEAD_MINUTES,
    now: NOW,
    practitionerAvailable: true,
    scheduleActive: true,
    slotStartAt: at(300),
    ...overrides,
  });
}

describe("decideSlotRelease", () => {
  test("republica el cupo cuando sobra tiempo", () => {
    const decision = decide({ slotStartAt: at(300) });
    expect(decision.action).toBe("republish");
    expect(decision.reason).toBe("republished");
  });

  test("republica justo en el límite de la antelación", () => {
    expect(decide({ slotStartAt: at(120) }).action).toBe("republish");
  });

  test("retira el cupo un minuto por debajo del límite", () => {
    const decision = decide({ slotStartAt: at(119) });
    expect(decision.action).toBe("retire");
    expect(decision.reason).toBe("too_close");
  });

  /**
   * El caso que motivó todo esto: cancelar diez minutos antes dejaba el cupo
   * publicado y la agenda prometía una consulta que nadie iba a alcanzar.
   */
  test("no republica una cancelación de última hora", () => {
    expect(decide({ slotStartAt: at(10) }).reason).toBe("too_close");
  });

  test("un cupo cuya hora ya pasó nunca se republica", () => {
    const decision = decide({ slotStartAt: at(-30) });
    expect(decision.action).toBe("retire");
    expect(decision.reason).toBe("already_started");
  });

  test("la hora exacta de inicio ya cuenta como pasada", () => {
    expect(decide({ slotStartAt: at(0) }).reason).toBe("already_started");
  });

  test("no republica si el profesional tiene la franja bloqueada", () => {
    const decision = decide({ practitionerAvailable: false });
    expect(decision.action).toBe("retire");
    expect(decision.reason).toBe("practitioner_unavailable");
  });

  test("no republica sobre una parrilla archivada", () => {
    const decision = decide({ scheduleActive: false });
    expect(decision.action).toBe("retire");
    expect(decision.reason).toBe("schedule_inactive");
  });

  /** El motivo mostrado debe ser el que de verdad manda. */
  test("una hora ya pasada pesa más que el bloqueo del profesional", () => {
    expect(
      decide({ practitionerAvailable: false, slotStartAt: at(-5) }).reason
    ).toBe("already_started");
  });

  test("la antelación es configurable por parrilla", () => {
    const slotStartAt = at(300);
    expect(decide({ leadMinutes: 1440, slotStartAt }).action).toBe("retire");
    expect(decide({ leadMinutes: 30, slotStartAt }).action).toBe("republish");
  });

  test("siempre informa cuántos minutos faltaban", () => {
    expect(decide({ slotStartAt: at(45) }).minutesUntilSlot).toBe(45);
  });

  test("el mensaje explica el motivo en español", () => {
    expect(decide({ slotStartAt: at(30) }).message).toContain("2 h");
    expect(decide({ practitionerAvailable: false }).message).toContain(
      "bloqueada"
    );
  });
});

describe("formatLead", () => {
  test.each([
    [0, "0 min"],
    [45, "45 min"],
    [60, "1 h"],
    [120, "2 h"],
    [135, "2 h 15 min"],
    [-10, "0 min"],
  ])("%i minutos → %s", (minutes, expected) => {
    expect(formatLead(minutes)).toBe(expected);
  });
});
