import { describe, expect, test } from "bun:test";
import { createClient } from "@libsql/client";
import { patient } from "@wellfit-emr/db/schema/clinical";
import { drizzle } from "drizzle-orm/libsql";
import type { Context } from "../context";
import { patientInListScopeCondition } from "./patient-horizontal-scope";

function createMemoryDb() {
  const client = createClient({ url: ":memory:" });
  const memDb = drizzle(client);
  return { client, memDb };
}

describe("patientInListScopeCondition — rama siteIds (asimetría lista vs directo)", () => {
  test("la condición incluye pacientes sin ningún vínculo (OR NOT EXISTS)", () => {
    const { memDb } = createMemoryDb();
    const condition = patientInListScopeCondition(
      memDb as unknown as Context["db"],
      {
        siteIds: ["site-a"],
        organizationId: null,
      }
    );
    expect(condition).toBeDefined();
    const built = memDb
      .select({ id: patient.id })
      .from(patient)
      .where(condition)
      .toSQL();
    const sql = built.sql.toLowerCase();
    // EXISTS en las sedes del actor + NOT EXISTS en ambas tablas.
    expect(sql).toContain("exists");
    expect(sql).toContain("not exists");
    expect(built.params).toContain("site-a");
  });

  test("recién registrado visible en list; vínculos solo en sede B invisibles desde sede A", async () => {
    const { client, memDb } = createMemoryDb();
    await client.execute("CREATE TABLE patient (id TEXT PRIMARY KEY)");
    await client.execute(
      "CREATE TABLE encounter (patient_id TEXT, site_id TEXT)"
    );
    await client.execute(
      "CREATE TABLE appointment (patient_id TEXT, site_id TEXT)"
    );
    await client.execute(
      "INSERT INTO patient (id) VALUES ('p-new'), ('p-b'), ('p-a')"
    );
    // p-b solo tiene vínculos en la sede B; p-a en la sede A; p-new ninguno.
    await client.execute(
      "INSERT INTO appointment (patient_id, site_id) VALUES ('p-b', 'site-b')"
    );
    await client.execute(
      "INSERT INTO encounter (patient_id, site_id) VALUES ('p-a', 'site-a')"
    );

    const condition = patientInListScopeCondition(
      memDb as unknown as Context["db"],
      {
        siteIds: ["site-a"],
        organizationId: null,
      }
    );
    const built = memDb
      .select({ id: patient.id })
      .from(patient)
      .where(condition)
      .toSQL();
    const rows = await client.execute({
      sql: built.sql,
      args: built.params as Array<string | number | null>,
    });
    const ids = new Set(
      rows.rows.map((row) => (row as Record<string, unknown>).id)
    );
    // Recién registrado: sin vínculos no hay sede a la que pertenezca.
    expect(ids.has("p-new")).toBe(true);
    // Con vínculo en la sede pedida: visible.
    expect(ids.has("p-a")).toBe(true);
    // Con vínculos SOLO en otra sede: sigue excluido (sin fuga cross-sede).
    expect(ids.has("p-b")).toBe(false);
    client.close();
  });
});
