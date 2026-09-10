import { beforeEach, describe, expect, test } from "bun:test";
import type { Client } from "@libsql/client";
import { createClient } from "@libsql/client";

import {
  ALLERGEN_GROUPS_QUERY,
  matchesAllergenSearch,
  toAllergenGroups,
} from "./atc-allergen-groups";

/**
 * El catalogo de alergenos contra SQL real.
 *
 * Lo que aqui se fija no es el mapeo —eso es logica pura— sino la consulta:
 * que agrupe de verdad, que descarte lo que no es ATC y que reuna bajo un solo
 * subgrupo las dos codificaciones que el padron da al mismo farmaco.
 *
 * Las filas reproducen entradas literales del padron de sustancias, incluidas
 * las dos de la penicilina G benzatinica, codificada `J01CE01` en una fuente y
 * `J01CE08` en otra.
 */

let client: Client;

async function insertSubstance(row: {
  catalogCode?: string;
  code: string;
  enabled?: number;
  name: string;
}): Promise<void> {
  await client.execute({
    args: [row.code, row.name, row.catalogCode ?? "ATC", row.enabled ?? 1],
    sql: `INSERT INTO peru_reference_entry
            (catalog_id, code, name, catalog_code, level, enabled)
          VALUES (1, ?, ?, ?, 'substance', ?)`,
  });
}

beforeEach(async () => {
  client = createClient({ url: ":memory:" });
  await client.execute(`
    CREATE TABLE "peru_reference_entry" (
      "id" integer PRIMARY KEY AUTOINCREMENT,
      "catalog_id" integer NOT NULL,
      "catalog_code" text NOT NULL,
      "code" text NOT NULL,
      "name" text NOT NULL,
      "level" text NOT NULL,
      "parent_code" text,
      "extra" text,
      "enabled" integer NOT NULL
    )
  `);

  await insertSubstance({
    code: "J01CE08",
    name: "BENCILPENICILINA BENZATINICA",
  });
  await insertSubstance({ code: "J01CE01", name: "BENZILPENICILINA" });
  await insertSubstance({ code: "J01CE02", name: "FENOXIMETILPENICILINA" });
  await insertSubstance({ code: "J01GB03", name: "GENTAMICINA" });
});

async function allergenGroups() {
  const result = await client.execute(ALLERGEN_GROUPS_QUERY);
  return toAllergenGroups(result.rows as unknown as Record<string, unknown>[]);
}

describe("derivacion de los subgrupos ATC", () => {
  test("agrupa por subgrupo, no por fila", async () => {
    // El alias de la consulta es `atc_group` porque la tabla ya tiene una
    // columna `code`: con ese alias SQLite agrupaba por la columna y devolvia
    // una fila por entrada, sin fallar y sin agrupar nada.
    const groups = await allergenGroups();

    expect(groups.map((group) => group.code)).toEqual(["J01C", "J01G"]);
    expect(groups[0]?.substanceCount).toBe(3);
  });

  test("reune las dos codificaciones del mismo farmaco", async () => {
    const [penicillins] = await allergenGroups();

    expect(penicillins?.code).toBe("J01C");
    expect(penicillins?.substances).toEqual([
      "BENCILPENICILINA BENZATINICA",
      "BENZILPENICILINA",
      "FENOXIMETILPENICILINA",
    ]);
  });

  test("pone el nombre declarado cuando lo hay", async () => {
    const [penicillins] = await allergenGroups();
    expect(penicillins?.label).toBe("Penicilinas");
  });

  test("descarta lo que no es un codigo ATC", async () => {
    await insertSubstance({ code: "SIN-ATC", name: "ALGO SIN CODIFICAR" });
    await insertSubstance({ code: "J01", name: "ATC INCOMPLETO" });

    // Recortar un codigo corto a cuatro caracteres daria un grupo inexistente
    // que la lista mostraria como si fuera real.
    const groups = await allergenGroups();
    expect(groups.map((group) => group.code)).toEqual(["J01C", "J01G"]);
  });

  test("ignora las entradas deshabilitadas y las de otros padrones", async () => {
    await insertSubstance({
      code: "J01MA02",
      enabled: 0,
      name: "CIPROFLOXACINA RETIRADA",
    });
    await insertSubstance({
      catalogCode: "CIE10",
      code: "J01MA03",
      name: "NO ES UNA SUSTANCIA",
    });

    const groups = await allergenGroups();
    expect(groups.some((group) => group.code === "J01M")).toBe(false);
  });

  test("se encuentra escribiendo el farmaco, no el codigo", async () => {
    // El paciente dice «penicilina»; lo que hay que guardar se llama J01C.
    const groups = await allergenGroups();
    const found = groups.filter((group) =>
      matchesAllergenSearch(group, "penicilina")
    );

    expect(found).toHaveLength(1);
    expect(found[0]?.code).toBe("J01C");
  });
});
