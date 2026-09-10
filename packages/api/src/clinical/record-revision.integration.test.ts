import { beforeEach, describe, expect, test } from "bun:test";
import type { Client } from "@libsql/client";
import { createClient } from "@libsql/client";

import {
  changedFields,
  computeRevisionHash,
  type RecordSnapshot,
  type StoredRevision,
  validateCorrection,
  verifyRevisionChain,
} from "./record-revision";

/**
 * Prueba de integración de R—07 sobre la escritura real.
 *
 * La lógica pura ya está cubierta; lo que aquí se fija es lo que el router hace
 * contra la base de datos: que la fila viva y su revisión se escriban en la
 * misma transacción, que una corrección sin motivo **no deje rastro** —ni la
 * fila cambiada ni la revisión—, y que la cadena guardada se pueda verificar
 * leyéndola de vuelta.
 */

const DIAGNOSIS_ID = "dx-1";

async function createDb(): Promise<Client> {
  const client = createClient({ url: ":memory:" });

  await client.execute(`
    CREATE TABLE "diagnosis" (
      "id" text PRIMARY KEY NOT NULL,
      "encounter_id" text NOT NULL,
      "code_system" text NOT NULL,
      "code" text NOT NULL,
      "description" text NOT NULL,
      "diagnosis_certainty" text NOT NULL,
      "rank" integer
    )
  `);
  await client.execute(`
    CREATE TABLE "clinical_record_revision" (
      "id" text PRIMARY KEY NOT NULL,
      "entity_type" text NOT NULL,
      "entity_id" text NOT NULL,
      "encounter_id" text,
      "patient_id" text NOT NULL,
      "revision_no" integer NOT NULL,
      "changed_fields" text,
      "change_reason" text,
      "payload_json" text NOT NULL,
      "hash_sha256" text NOT NULL,
      "previous_hash_sha256" text,
      "author_user_id" text NOT NULL,
      "author_practitioner_id" text,
      "occurred_at" integer NOT NULL
    )
  `);
  await client.execute(`
    CREATE UNIQUE INDEX "clinical_record_revision_unique_idx"
      ON "clinical_record_revision" ("entity_type", "entity_id", "revision_no")
  `);

  await client.execute({
    args: [DIAGNOSIS_ID, "enc-1", "CIE10", "J45", "Asma", "PRESUNTIVO", 1],
    sql: `INSERT INTO "diagnosis"
      ("id","encounter_id","code_system","code","description","diagnosis_certainty","rank")
      VALUES (?,?,?,?,?,?,?)`,
  });

  return client;
}

function snapshotOf(row: Record<string, unknown>): RecordSnapshot {
  return {
    code: row.code as string,
    codeSystem: row.code_system as string,
    description: row.description as string,
    diagnosisCertainty: row.diagnosis_certainty as string,
    rank: row.rank as number | null,
  };
}

async function currentDiagnosis(
  client: Client
): Promise<Record<string, unknown>> {
  const result = await client.execute({
    args: [DIAGNOSIS_ID],
    sql: 'SELECT * FROM "diagnosis" WHERE "id" = ?',
  });
  return result.rows[0] as unknown as Record<string, unknown>;
}

async function storedRevisions(client: Client): Promise<StoredRevision[]> {
  const result = await client.execute({
    args: [DIAGNOSIS_ID],
    sql: `SELECT * FROM "clinical_record_revision"
          WHERE "entity_id" = ? ORDER BY "revision_no" ASC`,
  });
  return result.rows.map((row) => ({
    changeReason: (row.change_reason as string | null) ?? null,
    entityId: row.entity_id as string,
    entityType: "diagnosis" as const,
    hashSha256: row.hash_sha256 as string,
    occurredAt: new Date(Number(row.occurred_at)),
    payload: JSON.parse(row.payload_json as string) as RecordSnapshot,
    previousHashSha256: (row.previous_hash_sha256 as string | null) ?? null,
    revisionNo: Number(row.revision_no),
  }));
}

/**
 * Reproduce lo que hace el router: valida, y solo si la corrección es admisible
 * abre la transacción que actualiza la fila y escribe la revisión.
 */
async function applyCorrection(
  client: Client,
  updates: { code?: string; description?: string; rank?: number | null },
  changeReason: string | null
): Promise<{ error: string | null }> {
  const existing = await currentDiagnosis(client);
  const before = snapshotOf(existing);
  const after = snapshotOf({ ...existing, ...toColumns(updates) });

  const problem = validateCorrection(
    changeReason,
    changedFields(before, after)
  );
  if (problem) {
    return { error: problem.code };
  }

  const previous = (await storedRevisions(client)).at(-1) ?? null;
  const revisionNo = (previous?.revisionNo ?? 0) + 1;
  const occurredAt = new Date();
  const hash = await computeRevisionHash({
    changeReason,
    entityId: DIAGNOSIS_ID,
    entityType: "diagnosis",
    occurredAt,
    payload: after,
    previousHashSha256: previous?.hashSha256 ?? null,
    revisionNo,
  });

  // `batch` en modo escritura es una transacción: o entran la fila corregida y
  // su revisión, o no entra ninguna de las dos.
  await client.batch(
    [
      {
        args: [
          after.code as string,
          after.description as string,
          after.rank as number | null,
          DIAGNOSIS_ID,
        ],
        sql: `UPDATE "diagnosis" SET "code" = ?, "description" = ?, "rank" = ? WHERE "id" = ?`,
      },
      {
        args: [
          crypto.randomUUID(),
          "diagnosis",
          DIAGNOSIS_ID,
          "enc-1",
          "pat-1",
          revisionNo,
          changedFields(before, after).join(","),
          changeReason,
          JSON.stringify(after),
          hash,
          previous?.hashSha256 ?? null,
          "user-1",
          occurredAt.getTime(),
        ],
        sql: `INSERT INTO "clinical_record_revision"
        ("id","entity_type","entity_id","encounter_id","patient_id","revision_no",
         "changed_fields","change_reason","payload_json","hash_sha256",
         "previous_hash_sha256","author_user_id","occurred_at")
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      },
    ],
    "write"
  );

  return { error: null };
}

function toColumns(updates: {
  code?: string;
  description?: string;
  rank?: number | null;
}) {
  const columns: Record<string, unknown> = {};
  if (updates.code !== undefined) {
    columns.code = updates.code;
  }
  if (updates.description !== undefined) {
    columns.description = updates.description;
  }
  if (updates.rank !== undefined) {
    columns.rank = updates.rank;
  }
  return columns;
}

let client: Client;

beforeEach(async () => {
  client = await createDb();
});

describe("R—07 · corregir deja rastro", () => {
  test("una corrección con motivo actualiza la fila y escribe la revisión", async () => {
    const { error } = await applyCorrection(
      client,
      { code: "J450", description: "Asma predominantemente alérgica" },
      "Se precisa el diagnóstico tras espirometría"
    );
    expect(error).toBeNull();

    const row = await currentDiagnosis(client);
    expect(row.code).toBe("J450");

    const revisiones = await storedRevisions(client);
    expect(revisiones).toHaveLength(1);
    expect(revisiones[0]?.changeReason).toContain("espirometría");
    expect(revisiones[0]?.payload.code).toBe("J450");
  });

  test("una corrección sin motivo no cambia nada en absoluto", async () => {
    const { error } = await applyCorrection(client, { code: "I10" }, null);
    expect(error).toBe("REASON_REQUIRED");

    // Ni la fila ni el historial: rechazar después de escribir sería peor que
    // no validar, porque dejaría el dato cambiado sin constancia de por qué.
    const row = await currentDiagnosis(client);
    expect(row.code).toBe("J45");
    expect(await storedRevisions(client)).toHaveLength(0);
  });

  test("reenviar el formulario sin cambios no ensucia el historial", async () => {
    const { error } = await applyCorrection(
      client,
      { code: "J45" },
      "Reviso el registro"
    );
    expect(error).toBe("NO_CHANGES");
    expect(await storedRevisions(client)).toHaveLength(0);
  });
});

describe("R—07 · la cadena guardada se verifica", () => {
  test("tres correcciones sucesivas dejan una cadena íntegra", async () => {
    await applyCorrection(client, { code: "J450" }, "Error de digitación");
    await applyCorrection(client, { rank: 2 }, "Cambia el orden de prioridad");
    await applyCorrection(
      client,
      { description: "Asma alérgica confirmada" },
      "Se confirma con resultado de laboratorio"
    );

    const revisiones = await storedRevisions(client);
    expect(revisiones).toHaveLength(3);
    expect(revisiones.map((r) => r.revisionNo)).toEqual([1, 2, 3]);
    expect(await verifyRevisionChain(revisiones)).toEqual([]);
  });

  test("editar una revisión pasada en la base de datos rompe la cadena", async () => {
    await applyCorrection(client, { code: "J450" }, "Error de digitación");
    await applyCorrection(client, { rank: 2 }, "Cambia el orden de prioridad");

    // Alguien con acceso a la base de datos reescribe el valor histórico.
    await client.execute({
      args: [JSON.stringify({ code: "I10" }), DIAGNOSIS_ID],
      sql: `UPDATE "clinical_record_revision" SET "payload_json" = ?
            WHERE "entity_id" = ? AND "revision_no" = 1`,
    });

    const problemas = await verifyRevisionChain(await storedRevisions(client));
    expect(problemas.some((p) => p.code === "HASH_MISMATCH")).toBe(true);
  });

  test("si la revisión no entra, la corrección tampoco queda", async () => {
    await applyCorrection(client, { code: "J450" }, "Error de digitación");

    // La misma pareja UPDATE + INSERT que ejecuta el router, con la revisión
    // condenada a fallar (repite el `id`). Lo que se comprueba es la propiedad
    // de la transacción, no la validación: si el lote no fuese atómico, el
    // diagnóstico quedaría corregido sin revisión que lo explique.
    const idRepetido = crypto.randomUUID();
    await client.execute({
      args: [idRepetido, DIAGNOSIS_ID],
      sql: `INSERT INTO "clinical_record_revision"
        ("id","entity_type","entity_id","patient_id","revision_no",
         "payload_json","hash_sha256","author_user_id","occurred_at")
        VALUES (?,'diagnosis',?,'pat-1',99,'{}','x','user-1',0)`,
    });

    await expect(
      client.batch(
        [
          {
            args: ["I10", DIAGNOSIS_ID],
            sql: 'UPDATE "diagnosis" SET "code" = ? WHERE "id" = ?',
          },
          {
            args: [idRepetido, DIAGNOSIS_ID],
            sql: `INSERT INTO "clinical_record_revision"
              ("id","entity_type","entity_id","patient_id","revision_no",
               "payload_json","hash_sha256","author_user_id","occurred_at")
              VALUES (?,'diagnosis',?,'pat-1',100,'{}','y','user-1',0)`,
          },
        ],
        "write"
      )
    ).rejects.toThrow();

    const row = await currentDiagnosis(client);
    expect(row.code).toBe("J450");
  });

  test("el número de revisión es único por registro", async () => {
    await applyCorrection(client, { code: "J450" }, "Error de digitación");

    // Insertar una segunda revisión 1 es justo lo que permitiría reescribir la
    // historia sin romper el encadenado.
    const duplicada = client.execute({
      args: [crypto.randomUUID(), DIAGNOSIS_ID],
      sql: `INSERT INTO "clinical_record_revision"
        ("id","entity_type","entity_id","patient_id","revision_no",
         "payload_json","hash_sha256","author_user_id","occurred_at")
        VALUES (?,'diagnosis',?,'pat-1',1,'{}','x','user-1',0)`,
    });

    expect(duplicada).rejects.toThrow();
  });
});
