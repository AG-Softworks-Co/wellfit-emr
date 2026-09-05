import { describe, expect, test } from "bun:test";

import {
  type AiDecision,
  classifyDecision,
  computeInputDigest,
  describeDecision,
  summarizeDecisions,
} from "./suggestion-governance";

const HEX_64 = /^[0-9a-f]{64}$/;

describe("qué hizo el clínico con lo que propuso el modelo", () => {
  test("conservar todo es una aceptación", () => {
    const resultado = classifyDecision(
      { documentNumber: "70000001", firstName: "María" },
      { documentNumber: "70000001", firstName: "María" }
    );
    expect(resultado.decision).toBe("accepted");
    expect(resultado.acceptedFields).toEqual(["documentNumber", "firstName"]);
  });

  test("corregir un solo campo ya no es aceptación en bloque", () => {
    // Es la distinción que da sentido a la medida: aceptar sin mirar y aceptar
    // tras verificar dejan el mismo dato pero no significan lo mismo.
    const resultado = classifyDecision(
      { documentNumber: "70000001", firstName: "Maria" },
      { documentNumber: "70000001", firstName: "María Elena" }
    );
    expect(resultado.decision).toBe("edited");
    expect(resultado.editedFields).toEqual(["firstName"]);
    expect(resultado.acceptedFields).toEqual(["documentNumber"]);
  });

  test("no conservar nada es un descarte", () => {
    const resultado = classifyDecision(
      { documentNumber: "70000001", firstName: "Maria" },
      {}
    );
    expect(resultado.decision).toBe("rejected");
    expect(resultado.discardedFields).toEqual(["documentNumber", "firstName"]);
  });

  test("un campo vacío en la propuesta no cuenta como decisión", () => {
    // El modelo no propuso nada ahí; no hay nada que aceptar ni rechazar.
    const resultado = classifyDecision(
      { documentNumber: "70000001", secondLastName: null },
      { documentNumber: "70000001", secondLastName: "Pérez" }
    );
    expect(resultado.decision).toBe("accepted");
    expect(resultado.editedFields).toEqual([]);
  });

  test("lo que la persona añade por su cuenta no se atribuye al modelo", () => {
    const resultado = classifyDecision(
      { documentNumber: "70000001" },
      { documentNumber: "70000001", phone: "999888777" }
    );
    expect(resultado.acceptedFields).toEqual(["documentNumber"]);
    expect(resultado.editedFields).toEqual([]);
    expect(resultado.discardedFields).toEqual([]);
  });

  test("una propuesta vacía queda sin revisar, no aceptada", () => {
    expect(classifyDecision({}, { firstName: "María" }).decision).toBe(
      "pending"
    );
  });

  test("los espacios sobrantes no cuentan como corrección", () => {
    expect(
      classifyDecision({ firstName: "María" }, { firstName: "  María  " })
        .decision
    ).toBe("accepted");
  });

  test("un número y su texto son el mismo valor", () => {
    expect(
      classifyDecision({ pdfTotalPages: 3 }, { pdfTotalPages: "3" }).decision
    ).toBe("accepted");
  });
});

describe("huella de la entrada", () => {
  test("la misma entrada da la misma huella", async () => {
    const a = await computeInputDigest("historia clínica.pdf|12 páginas");
    const b = await computeInputDigest("historia clínica.pdf|12 páginas");
    expect(a).toBe(b);
  });

  test("una entrada distinta da otra huella", async () => {
    const a = await computeInputDigest("documento-a.pdf");
    const b = await computeInputDigest("documento-b.pdf");
    expect(a).not.toBe(b);
  });

  test("la huella no contiene el texto original", async () => {
    // El punto de guardar una huella y no el contenido: no duplicar datos
    // personales en un almacén con otra retención.
    const huella = await computeInputDigest("María Elena Rojas Pérez");
    expect(huella).not.toContain("María");
    expect(huella).toMatch(HEX_64);
  });
});

describe("resumen para gobernanza", () => {
  test("la tasa de aceptación ignora lo no revisado", () => {
    // Contar lo pendiente como rechazo castigaría al modelo por algo que nadie
    // miró; contarlo como aceptación afirmaría una decisión que no ocurrió.
    const stats = summarizeDecisions([
      "accepted",
      "accepted",
      "edited",
      "rejected",
      "pending",
      "pending",
    ] as AiDecision[]);
    expect(stats.total).toBe(6);
    expect(stats.reviewed).toBe(4);
    expect(stats.acceptanceRate).toBe(0.5);
  });

  test("sin nada revisado la tasa es desconocida, no cero", () => {
    const stats = summarizeDecisions(["pending", "pending"] as AiDecision[]);
    expect(stats.acceptanceRate).toBeNull();
  });

  test("sin sugerencias el resumen es cero, no vacío", () => {
    const stats = summarizeDecisions([]);
    expect(stats.total).toBe(0);
    expect(stats.byDecision.accepted).toBe(0);
    expect(stats.acceptanceRate).toBeNull();
  });

  test("la descripción dice cuántos campos siguieron cada camino", () => {
    const texto = describeDecision(
      classifyDecision(
        { a: "1", b: "2", c: "3" },
        { a: "1", b: "distinto", c: null }
      )
    );
    expect(texto).toContain("1 sin cambios");
    expect(texto).toContain("1 corregidos");
    expect(texto).toContain("1 descartados");
  });
});
