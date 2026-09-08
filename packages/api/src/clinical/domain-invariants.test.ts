import { describe, expect, test } from "bun:test";

import {
  classifyViolations,
  DOMAIN_INVARIANTS,
  hasUnacknowledged,
  type InvariantViolation,
  REASON_BEFORE_RULE,
} from "./domain-invariants";

const INVARIANT = DOMAIN_INVARIANTS[0];
if (!INVARIANT) {
  throw new Error("El catálogo de invariantes no puede estar vacío.");
}

function violation(entityId: string): InvariantViolation {
  return { detail: "detalle", entityId };
}

describe("el catálogo de invariantes", () => {
  test("cada una declara qué afirma y por qué importa", () => {
    /*
      Sin el «por que», quien la vea en rojo a las tres de la manana no sabe si
      esta ante un dato feo o ante un paciente que nadie encuentra.
    */
    for (const invariant of DOMAIN_INVARIANTS) {
      expect(invariant.title.length).toBeGreaterThan(0);
      expect(invariant.why.length).toBeGreaterThan(0);
      expect(invariant.entityType.length).toBeGreaterThan(0);
    }
  });

  test("los identificadores son únicos y estables", () => {
    // Se usan para reconocer excepciones registradas: si dos coincidieran, una
    // excepcion declarada para una silenciaria la otra.
    const ids = DOMAIN_INVARIANTS.map((invariant) => invariant.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test("cada consulta devuelve las columnas que el ejecutor espera", () => {
    for (const invariant of DOMAIN_INVARIANTS) {
      expect(invariant.sql).toContain("entity_id");
      expect(invariant.sql).toContain("detail");
    }
  });

  test("cubre las seis situaciones acordadas", () => {
    const ids = DOMAIN_INVARIANTS.map((invariant) => invariant.id);
    expect(ids).toContain("bed-occupied-by-closed-encounter");
    expect(ids).toContain("inpatient-without-location");
    expect(ids).toContain("closed-without-coverage");
    expect(ids).toContain("closed-without-principal-diagnosis");
    expect(ids).toContain("closed-without-end-date");
    expect(ids).toContain("dispense-after-encounter-closed");
    expect(ids).toContain("overlapping-coverage-periods");
    expect(ids).toContain("active-participant-on-closed-encounter");
  });
});

describe("classifyViolations", () => {
  test("sin excepciones, todo lo que incumple queda sin declarar", () => {
    const result = classifyViolations(
      INVARIANT,
      [violation("a"), violation("b")],
      []
    );
    expect(result.unacknowledged).toHaveLength(2);
    expect(result.acknowledged).toHaveLength(0);
  });

  test("una excepción registrada saca esa fila del rojo, con su motivo", () => {
    const result = classifyViolations(
      INVARIANT,
      [violation("a"), violation("b")],
      [
        {
          entityId: "a",
          invariantId: INVARIANT.id,
          reason: REASON_BEFORE_RULE,
        },
      ]
    );
    expect(result.unacknowledged.map((row) => row.entityId)).toEqual(["b"]);
    expect(result.acknowledged[0]?.reason).toBe(REASON_BEFORE_RULE);
  });

  test("una excepción de otra invariante no vale para esta", () => {
    /*
      Es la comprobacion que impide que declarar una deuda tape otra distinta
      sobre la misma entidad. Un episodio puede incumplir dos reglas por razones
      que no tienen nada que ver.
    */
    const result = classifyViolations(
      INVARIANT,
      [violation("a")],
      [{ entityId: "a", invariantId: "otra-invariante", reason: "lo que sea" }]
    );
    expect(result.unacknowledged).toHaveLength(1);
  });

  test("sin violaciones no hay nada que clasificar", () => {
    const result = classifyViolations(INVARIANT, [], []);
    expect(result.unacknowledged).toHaveLength(0);
    expect(result.acknowledged).toHaveLength(0);
  });
});

describe("hasUnacknowledged", () => {
  test("decide el código de salida solo con lo que nadie ha mirado", () => {
    const soloDeclaradas = classifyViolations(
      INVARIANT,
      [violation("a")],
      [{ entityId: "a", invariantId: INVARIANT.id, reason: REASON_BEFORE_RULE }]
    );
    expect(hasUnacknowledged([soloDeclaradas])).toBe(false);

    const conNuevas = classifyViolations(INVARIANT, [violation("b")], []);
    expect(hasUnacknowledged([soloDeclaradas, conNuevas])).toBe(true);
  });

  test("sin resultados, no hay nada roto", () => {
    expect(hasUnacknowledged([])).toBe(false);
  });
});
