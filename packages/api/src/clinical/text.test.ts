import { describe, expect, test } from "bun:test";

import { normalizeForComparison, uniqueBy } from "./text";

describe("forma canonica para comparar", () => {
  test("quita acentos y mayusculas", () => {
    expect(normalizeForComparison(" Penicilína ")).toBe("PENICILINA");
    expect(normalizeForComparison("IBUPROFENO")).toBe(
      normalizeForComparison("Ibuprofeno")
    );
  });

  test("no confunde textos distintos", () => {
    expect(normalizeForComparison("Amoxicilina")).not.toBe(
      normalizeForComparison("Ampicilina")
    );
  });
});

describe("deduplicar por clave", () => {
  test("deja uno por clave", () => {
    const items = [
      { id: "a", name: "Gentamicina" },
      { id: "b", name: "GENTAMICINA" },
      { id: "c", name: "Warfarina" },
    ];

    expect(
      uniqueBy(items, (item) => normalizeForComparison(item.name))
    ).toEqual([
      { id: "a", name: "Gentamicina" },
      { id: "c", name: "Warfarina" },
    ]);
  });

  test("conserva el primero, no el ultimo", () => {
    // El primero es el que el sistema vio antes; la ortografia que se muestra
    // es la que llego, no la que la repitio.
    const items = [{ name: "Ibuprofeno" }, { name: "IBUPROFENO" }];
    expect(
      uniqueBy(items, (item) => normalizeForComparison(item.name))[0]?.name
    ).toBe("Ibuprofeno");
  });

  test("una lista vacia no rompe nada", () => {
    expect(uniqueBy([], (item: { name: string }) => item.name)).toEqual([]);
  });
});
