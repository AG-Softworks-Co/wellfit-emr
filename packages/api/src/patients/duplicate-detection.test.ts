import { describe, expect, test } from "bun:test";

import {
  ageAt,
  type CandidatePatient,
  classifyMatch,
  findDuplicates,
  isMinor,
  maskPhone,
  normalizeDocument,
  normalizeForMatch,
} from "./duplicate-detection";

const NOW = new Date("2026-08-29T12:00:00.000Z");

function candidate(
  overrides: Partial<CandidatePatient> = {}
): CandidatePatient {
  return {
    id: "pat-1",
    firstName: "Diana",
    middleName: "Patricia",
    lastName1: "Castro",
    lastName2: "Morales",
    birthDate: new Date("1987-08-28T00:00:00.000Z"),
    primaryDocumentType: "CC",
    primaryDocumentNumber: "1050000006",
    ...overrides,
  };
}

describe("normalización", () => {
  test("ignora tildes, mayúsculas y espacios repetidos al comparar", () => {
    expect(normalizeForMatch("  José   MARÍA ")).toBe("jose maria");
  });

  test("el documento se compara sin puntos ni guiones", () => {
    expect(normalizeDocument("1.050.000-006")).toBe("1050000006");
  });
});

describe("classifyMatch", () => {
  const query = {
    primaryDocumentType: "CC",
    primaryDocumentNumber: "1050000006",
    firstName: "Diana",
    lastName1: "Castro",
    birthDate: new Date("1987-08-28T00:00:00.000Z"),
  };

  test("mismo tipo y número de documento es coincidencia exacta", () => {
    expect(classifyMatch(query, candidate())).toBe("exact_document");
  });

  test("otro tipo de documento con mismo nombre y fecha queda como posible", () => {
    // Caso real y frecuente: el menor con TI cumple 18 y se le crea una CC.
    // No es coincidencia exacta (el índice único no la bloquea), pero sí debe
    // avisarse antes de crear un segundo registro de la misma persona.
    expect(classifyMatch(query, candidate({ primaryDocumentType: "TI" }))).toBe(
      "possible"
    );
  });

  test("otro documento, otro nombre y otra fecha no coincide", () => {
    expect(
      classifyMatch(
        query,
        candidate({
          primaryDocumentType: "TI",
          primaryDocumentNumber: "777",
          firstName: "Pedro",
          birthDate: new Date("1990-01-01T00:00:00.000Z"),
        })
      )
    ).toBe("none");
  });

  test("el formato del documento no cambia el resultado", () => {
    expect(
      classifyMatch(
        query,
        candidate({ primaryDocumentNumber: "1.050.000.006" })
      )
    ).toBe("exact_document");
  });

  test("mismo nombre y fecha con otro documento es coincidencia posible", () => {
    expect(
      classifyMatch(
        query,
        candidate({ id: "pat-2", primaryDocumentNumber: "9999999999" })
      )
    ).toBe("possible");
  });

  test("mismo nombre pero distinta fecha de nacimiento no coincide", () => {
    expect(
      classifyMatch(
        query,
        candidate({
          id: "pat-2",
          primaryDocumentNumber: "9999999999",
          birthDate: new Date("1990-01-01T00:00:00.000Z"),
        })
      )
    ).toBe("none");
  });

  test("sin fecha de nacimiento no se afirma una coincidencia posible", () => {
    expect(
      classifyMatch(
        { ...query, birthDate: null },
        candidate({ id: "pat-2", primaryDocumentNumber: "9999999999" })
      )
    ).toBe("none");
  });

  test("las tildes no impiden detectar el mismo nombre", () => {
    expect(
      classifyMatch(
        { ...query, firstName: "díana", lastName1: "CASTRO" },
        candidate({ id: "pat-2", primaryDocumentNumber: "9999999999" })
      )
    ).toBe("possible");
  });
});

describe("findDuplicates", () => {
  test("descarta lo que no coincide y pone la exacta primero", () => {
    const query = {
      primaryDocumentType: "CC",
      primaryDocumentNumber: "1050000006",
      firstName: "Diana",
      lastName1: "Castro",
      birthDate: new Date("1987-08-28T00:00:00.000Z"),
    };
    const result = findDuplicates(query, [
      candidate({ id: "posible", primaryDocumentNumber: "999" }),
      candidate({ id: "exacto" }),
      candidate({
        id: "otro",
        firstName: "Pedro",
        primaryDocumentNumber: "111",
      }),
    ]);

    expect(result).toHaveLength(2);
    expect(result[0]?.kind).toBe("exact_document");
    expect(result[0]?.candidate.id).toBe("exacto");
    expect(result[1]?.kind).toBe("possible");
  });
});

describe("maskPhone", () => {
  test("solo deja visibles los últimos cuatro dígitos", () => {
    expect(maskPhone("+57 310 555 0198")).toBe("••• ••• 0198");
  });

  test("no rompe con valores vacíos o muy cortos", () => {
    expect(maskPhone(null)).toBeNull();
    expect(maskPhone("123")).toBe("123");
  });
});

describe("edad", () => {
  test("descuenta el año si aún no ha llegado el cumpleaños", () => {
    // Cumple el 28 de agosto; el 29 de agosto de 2026 ya cumplió 39.
    expect(ageAt(new Date("1987-08-28T00:00:00.000Z"), NOW)).toBe(39);
    // Cumple el 30 de agosto: todavía tiene 38.
    expect(ageAt(new Date("1987-08-30T00:00:00.000Z"), NOW)).toBe(38);
  });

  test("maneja el 29 de febrero de un año bisiesto", () => {
    expect(ageAt(new Date("2004-02-29T00:00:00.000Z"), NOW)).toBe(22);
  });

  test("isMinor marca a quien aún no cumple 18", () => {
    expect(isMinor(new Date("2010-01-01T00:00:00.000Z"), NOW)).toBe(true);
    expect(isMinor(new Date("2008-01-01T00:00:00.000Z"), NOW)).toBe(false);
    // Justo el día en que cumple 18 ya deja de ser menor.
    expect(isMinor(new Date("2008-08-29T00:00:00.000Z"), NOW)).toBe(false);
  });
});
