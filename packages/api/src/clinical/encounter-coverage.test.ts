import { describe, expect, test } from "bun:test";

import {
  assertCoverageBeforeClosing,
  type CoveragePeriod,
  currentCoveragePeriod,
  isEffectiveAt,
  type PatientCoverage,
  planCoverageChange,
  validateCoverageChange,
} from "./encounter-coverage";

const HOUR = 60 * 60 * 1000;
const PATIENT = "paciente-1";
const AHORA = new Date("2026-09-08T12:00:00.000Z");

function cobertura(overrides: Partial<PatientCoverage> = {}): PatientCoverage {
  return {
    effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
    effectiveTo: null,
    id: "cobertura-sis",
    patientId: PATIENT,
    ...overrides,
  };
}

function tramo(overrides: Partial<CoveragePeriod> = {}): CoveragePeriod {
  return {
    coverageId: "cobertura-sis",
    endedAt: null,
    startedAt: new Date(AHORA.getTime() - 3 * HOUR),
    ...overrides,
  };
}

function validar(
  overrides: Partial<Parameters<typeof validateCoverageChange>[0]> = {}
) {
  return validateCoverageChange({
    coverage: cobertura(),
    encounterEndedAt: null,
    encounterPatientId: PATIENT,
    occurredAt: AHORA,
    previous: null,
    reason: null,
    ...overrides,
  });
}

describe("asignar cobertura por primera vez", () => {
  test("no exige motivo: completar no es corregir", () => {
    expect(validar()).toBeNull();
  });

  test("una cobertura inexistente se rechaza", () => {
    expect(validar({ coverage: null })?.code).toBe("COVERAGE_NOT_FOUND");
  });

  test("la cobertura de otro paciente se rechaza", () => {
    /*
      No es un error de tecleo cualquiera: facturaria la atencion de alguien
      contra la poliza de un tercero.
    */
    const error = validar({
      coverage: cobertura({ patientId: "otro-paciente" }),
    });
    expect(error?.code).toBe("COVERAGE_OF_ANOTHER_PATIENT");
    expect(error?.message).toContain("otro paciente");
  });

  test("una cobertura que aún no empieza no cubre la atención", () => {
    expect(
      validar({
        coverage: cobertura({
          effectiveFrom: new Date(AHORA.getTime() + 24 * HOUR),
        }),
      })?.code
    ).toBe("COVERAGE_NOT_EFFECTIVE");
  });

  test("una cobertura ya vencida tampoco", () => {
    expect(
      validar({
        coverage: cobertura({
          effectiveTo: new Date(AHORA.getTime() - 24 * HOUR),
        }),
      })?.code
    ).toBe("COVERAGE_NOT_EFFECTIVE");
  });
});

describe("cambiar de cobertura durante el episodio", () => {
  test("exige motivo, porque sí se está corrigiendo algo", () => {
    const error = validar({
      coverage: cobertura({ id: "cobertura-eps" }),
      previous: tramo(),
    });
    expect(error?.code).toBe("REASON_REQUIRED");
  });

  test("un motivo de relleno no basta", () => {
    expect(
      validar({
        coverage: cobertura({ id: "cobertura-eps" }),
        previous: tramo(),
        reason: "ok",
      })?.code
    ).toBe("REASON_REQUIRED");
  });

  test("con motivo real pasa", () => {
    expect(
      validar({
        coverage: cobertura({ id: "cobertura-eps" }),
        previous: tramo(),
        reason: "La EPS rechazó la afiliación; se factura al SIS.",
      })
    ).toBeNull();
  });

  test("reasignar la misma cobertura no es un cambio", () => {
    // Distinguirlo importa: «ya la tiene» explica lo que pasa, mientras que
    // pedir un motivo para no cambiar nada solo confunde.
    expect(
      validar({ previous: tramo(), reason: "Motivo cualquiera" })?.code
    ).toBe("SAME_COVERAGE");
  });
});

describe("el episodio cerrado", () => {
  test("no admite cambios de cobertura", () => {
    /*
      R—07: lo que ya ocurrio no se reescribe. Un episodio cerrado con una
      cobertura equivocada se corrige con una correccion registrada, que deja
      ver las dos, no sustituyendo una por otra en silencio.
    */
    const error = validar({
      encounterEndedAt: new Date(AHORA.getTime() - HOUR),
    });
    expect(error?.code).toBe("ENCOUNTER_CLOSED");
    expect(error?.message).toContain("corrección");
  });
});

describe("currentCoveragePeriod", () => {
  test("devuelve el tramo sin cerrar", () => {
    const cerrado = tramo({
      coverageId: "cobertura-eps",
      endedAt: new Date(AHORA.getTime() - HOUR),
    });
    expect(currentCoveragePeriod([cerrado, tramo()])?.coverageId).toBe(
      "cobertura-sis"
    );
  });

  test("sin tramos, no hay cobertura vigente", () => {
    expect(currentCoveragePeriod([])).toBeNull();
  });

  test("con todos cerrados tampoco", () => {
    expect(currentCoveragePeriod([tramo({ endedAt: AHORA })])).toBeNull();
  });
});

describe("planCoverageChange", () => {
  test("el primer tramo no cierra nada", () => {
    const plan = planCoverageChange({
      coverageId: "cobertura-sis",
      occurredAt: AHORA,
      previous: null,
    });
    expect(plan.closePeriod).toBeNull();
    expect(plan.openPeriod.coverageId).toBe("cobertura-sis");
  });

  test("un cambio cierra el anterior en el mismo instante en que abre el nuevo", () => {
    // Sin esto quedaria un hueco —o un solape— en la linea de tiempo, y lo
    // prestado en ese intervalo no tendria financiador o tendria dos.
    const plan = planCoverageChange({
      coverageId: "cobertura-eps",
      occurredAt: AHORA,
      previous: { ...tramo(), id: "tramo-1" },
    });
    expect(plan.closePeriod?.endedAt).toEqual(AHORA);
    expect(plan.openPeriod.startedAt).toEqual(AHORA);
  });
});

describe("assertCoverageBeforeClosing", () => {
  test("sin financiador no se cierra el episodio", () => {
    const error = assertCoverageBeforeClosing(null);
    expect(error?.message).toContain("reportar");
  });

  test("con financiador sí", () => {
    expect(assertCoverageBeforeClosing("cobertura-sis")).toBeNull();
  });
});

describe("isEffectiveAt", () => {
  test("el mismo día de inicio ya cubre", () => {
    const desde = new Date("2026-09-08T00:00:00.000Z");
    expect(isEffectiveAt(cobertura({ effectiveFrom: desde }), desde)).toBe(
      true
    );
  });

  test("una cobertura abierta cubre cualquier fecha posterior", () => {
    expect(
      isEffectiveAt(cobertura(), new Date("2030-01-01T00:00:00.000Z"))
    ).toBe(true);
  });

  test("el último día de vigencia todavía cubre", () => {
    const hasta = new Date("2026-09-08T12:00:00.000Z");
    expect(isEffectiveAt(cobertura({ effectiveTo: hasta }), hasta)).toBe(true);
  });
});
