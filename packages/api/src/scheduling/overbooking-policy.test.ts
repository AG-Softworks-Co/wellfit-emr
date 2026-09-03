import { describe, expect, test } from "bun:test";

import {
  DEFAULT_MAX_OVERBOOKINGS_PER_DAY,
  evaluateOverbooking,
  type OverbookingContext,
} from "./overbooking-policy";

function evaluate(overrides: Partial<OverbookingContext> = {}) {
  return evaluateOverbooking({
    existingOverbookingsToday: 0,
    maxPerDay: DEFAULT_MAX_OVERBOOKINGS_PER_DAY,
    patientHasOverlap: false,
    practitionerBlocked: false,
    scheduleAllowsOverbooking: true,
    scheduleExists: true,
    ...overrides,
  });
}

describe("evaluateOverbooking", () => {
  test("permite el sobrecupo cuando todo está en orden", () => {
    const decision = evaluate();
    expect(decision.allowed).toBe(true);
    expect(decision.reason).toBe("allowed");
  });

  test("dice en qué número de sobrecupo va", () => {
    expect(evaluate({ existingOverbookingsToday: 1 }).message).toContain(
      "2 de 2"
    );
  });

  /** Se puede exceder la capacidad, no duplicar al paciente. */
  test("nunca duplica al paciente en horarios que se cruzan", () => {
    const decision = evaluate({ patientHasOverlap: true });
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toBe("patient_overlap");
  });

  test("no abre sobrecupo en un día que el profesional no trabaja", () => {
    expect(evaluate({ scheduleExists: false }).reason).toBe("no_schedule");
  });

  /** Se podía sobrecupar dentro de las vacaciones de un profesional. */
  test("no abre sobrecupo sobre una franja bloqueada", () => {
    expect(evaluate({ practitionerBlocked: true }).reason).toBe(
      "practitioner_blocked"
    );
  });

  test("respeta una parrilla con el sobrecupo cerrado", () => {
    const decision = evaluate({ scheduleAllowsOverbooking: false });
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toBe("schedule_forbids");
  });

  test("corta al alcanzar el tope del día", () => {
    const decision = evaluate({ existingOverbookingsToday: 2, maxPerDay: 2 });
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toBe("daily_cap_reached");
    expect(decision.message).toContain("2 de 2");
  });

  test("permite el último sobrecupo antes del tope", () => {
    expect(
      evaluate({ existingOverbookingsToday: 1, maxPerDay: 2 }).allowed
    ).toBe(true);
  });

  test("un tope de cero cierra el sobrecupo por completo", () => {
    expect(evaluate({ maxPerDay: 0 }).reason).toBe("daily_cap_reached");
  });

  /**
   * El orden importa: si el profesional no trabaja ese día, decir «alcanzó el
   * tope» mandaría a Admisión a resolver el problema equivocado.
   */
  test("la ausencia de parrilla pesa más que el tope", () => {
    expect(
      evaluate({ existingOverbookingsToday: 9, scheduleExists: false }).reason
    ).toBe("no_schedule");
  });

  test("el cruce del paciente pesa más que todo lo demás", () => {
    expect(
      evaluate({
        patientHasOverlap: true,
        practitionerBlocked: true,
        scheduleExists: false,
      }).reason
    ).toBe("patient_overlap");
  });

  test("todo rechazo trae un mensaje accionable", () => {
    const rechazos = [
      evaluate({ patientHasOverlap: true }),
      evaluate({ scheduleExists: false }),
      evaluate({ practitionerBlocked: true }),
      evaluate({ scheduleAllowsOverbooking: false }),
      evaluate({ maxPerDay: 0 }),
    ];

    for (const rechazo of rechazos) {
      expect(rechazo.allowed).toBe(false);
      expect(rechazo.message.length).toBeGreaterThan(30);
    }
  });
});
