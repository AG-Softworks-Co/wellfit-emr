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
 * subgrupo las dos codificaciones que el catalogo real da al mismo farmaco.
 *
 * Las filas reproducen entradas literales de `CatalogoCUMs`, incluidas las dos
 * de «Penicilina G Benzatinica 1.200.000 U.I.» que el catalogo codifica como
 * `J01CE01` en una y `J01CE08` en otra.
 */

let client: Client;

async function insertEntry(row: {
  code: string;
  enabled?: number;
  extra: Record<string, string> | null;
  name: string;
  tableName?: string;
}): Promise<void> {
  await client.execute({
    args: [
      row.code,
      row.name,
      row.tableName ?? "CatalogoCUMs",
      row.enabled ?? 1,
      row.extra ? JSON.stringify(row.extra) : null,
    ],
    sql: `INSERT INTO rips_reference_entry
            (table_id, code, name, table_name, enabled, extra_data)
          VALUES (5, ?, ?, ?, ?, ?)`,
  });
}

beforeEach(async () => {
  client = createClient({ url: ":memory:" });
  await client.execute(`
    CREATE TABLE "rips_reference_entry" (
      "id" integer PRIMARY KEY AUTOINCREMENT,
      "table_id" integer NOT NULL,
      "table_name" text NOT NULL,
      "code" text NOT NULL,
      "name" text NOT NULL,
      "enabled" integer NOT NULL,
      "extra_data" text
    )
  `);

  await insertEntry({
    code: "19954694-1",
    extra: { Extra_II: "J01CE08", Extra_III: "BENCILPENICILINA BENZATINICA" },
    name: "PENICILINA G BENZATINICA 1.200.000U.I.",
  });
  await insertEntry({
    code: "19963051-1",
    extra: { Extra_II: "J01CE01", Extra_III: "BENZILPENICILINA" },
    name: "PENICILINA G BENZATINICA 1.200.000 U.I.",
  });
  await insertEntry({
    code: "44521-1",
    extra: { Extra_II: "J01CE02", Extra_III: "FENOXIMETILPENICILINA" },
    name: "FENOXIMETIL PENICILINA POTASICA TABLETAS",
  });
  await insertEntry({
    code: "43455-1",
    extra: { Extra_II: "J01GB03", Extra_III: "GENTAMICINA" },
    name: "GENTAMICINA 40MG/1ML SOLUCION INYECTABLE",
  });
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
    expect(groups[0]?.medicationCount).toBe(3);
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
    await insertEntry({
      code: "sin-atc",
      extra: { Extra_III: "ALGO SIN CODIFICAR" },
      name: "ENTRADA SIN ATC",
    });
    await insertEntry({
      code: "atc-vacio",
      extra: { Extra_II: "", Extra_III: "OTRA" },
      name: "ENTRADA CON ATC VACIO",
    });
    await insertEntry({ code: "sin-extra", extra: null, name: "SIN EXTRA" });

    // Recortar un campo vacio a cuatro caracteres daria un grupo inexistente
    // que la lista mostraria como si fuera real.
    const groups = await allergenGroups();
    expect(groups.map((group) => group.code)).toEqual(["J01C", "J01G"]);
  });

  test("ignora las entradas deshabilitadas y las de otras tablas", async () => {
    await insertEntry({
      code: "retirado",
      enabled: 0,
      extra: { Extra_II: "J01MA02", Extra_III: "CIPROFLOXACINA" },
      name: "CIPROFLOXACINA RETIRADA",
    });
    await insertEntry({
      code: "otra-tabla",
      extra: { Extra_II: "J01MA02", Extra_III: "CIPROFLOXACINA" },
      name: "CIPROFLOXACINA",
      tableName: "IUM",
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
