import { describe, expect, test } from "bun:test";

import {
  DEFAULT_FIRST_TIME_WINDOW_MONTHS,
  type PriorEncounterRef,
  suggestVisitType,
} from "./visit-type";

const NOW = new Date("2026-09-20T10:00:00-05:00");

function monthsAgo(
  months: number,
  specialtyCode = "MEDGEN"
): PriorEncounterRef {
  const startedAt = new Date(NOW);
  startedAt.setMonth(startedAt.getMonth() - months);
  return { specialtyCode, startedAt };
}

const suggest = (
  encounters: PriorEncounterRef[],
  specialtyCode: string | null = "MEDGEN",
  windowMonths?: number
) => suggestVisitType(encounters, { now: NOW, specialtyCode, windowMonths });

describe("suggestVisitType", () => {
  test("un paciente sin historial es primera vez", () => {
    const result = suggest([]);
    expect(result.visitType).toBe("first_time");
    expect(result.lastVisitAt).toBeNull();
  });

  test("una atención reciente en la misma especialidad es control", () => {
    const result = suggest([monthsAgo(2)]);
    expect(result.visitType).toBe("follow_up");
    expect(result.monthsSinceLastVisit).toBe(2);
  });

  /** Otra especialidad no cuenta: es la primera vez en ésta. */
  test("las atenciones de otra especialidad no cuentan", () => {
    const result = suggest([monthsAgo(1, "DERMAT")]);
    expect(result.visitType).toBe("first_time");
  });

  describe("ventana de doce meses", () => {
    test("justo por debajo del corte sigue siendo control", () => {
      expect(suggest([monthsAgo(11)]).visitType).toBe("follow_up");
    });

    test("en el corte vuelve a ser primera vez", () => {
      expect(
        suggest([monthsAgo(DEFAULT_FIRST_TIME_WINDOW_MONTHS)]).visitType
      ).toBe("first_time");
    });

    test("muy por encima del corte es primera vez", () => {
      const result = suggest([monthsAgo(36)]);
      expect(result.visitType).toBe("first_time");
      expect(result.reason).toContain("36 meses");
    });

    test("la ventana es configurable", () => {
      expect(suggest([monthsAgo(8)], "MEDGEN", 6).visitType).toBe("first_time");
      expect(suggest([monthsAgo(8)], "MEDGEN", 24).visitType).toBe("follow_up");
    });
  });

  test("manda la atención más reciente", () => {
    const result = suggest([monthsAgo(36), monthsAgo(1), monthsAgo(20)]);
    expect(result.visitType).toBe("follow_up");
    expect(result.monthsSinceLastVisit).toBe(1);
  });

  /**
   * Sin especialidad no se puede afirmar que sea la misma consulta: se ignora
   * en vez de adivinar y arriesgar un CPMS equivocado.
   */
  test("sin especialidad en la cita no deduce control", () => {
    expect(suggest([monthsAgo(1)], null).visitType).toBe("first_time");
  });

  test("una atención previa sin especialidad tampoco cuenta", () => {
    const sinEspecialidad: PriorEncounterRef = {
      specialtyCode: null,
      startedAt: new Date(NOW.getTime() - 30 * 86_400_000),
    };
    expect(suggest([sinEspecialidad]).visitType).toBe("first_time");
  });

  test("una atención del mismo mes se explica sin decir «hace 0 meses»", () => {
    const result = suggest([monthsAgo(0)]);
    expect(result.visitType).toBe("follow_up");
    expect(result.reason).toContain("este mes");
  });

  test("toda sugerencia trae un motivo legible", () => {
    for (const result of [
      suggest([]),
      suggest([monthsAgo(2)]),
      suggest([monthsAgo(30)]),
    ]) {
      expect(result.reason.length).toBeGreaterThan(20);
    }
  });
});
