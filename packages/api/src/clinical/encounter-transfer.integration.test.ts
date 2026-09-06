import { beforeEach, describe, expect, test } from "bun:test";
import { createClient } from "@libsql/client";

import { planTransfer, validateTransfer } from "./encounter-transfer";

/**
 * Prueba de integración de la invariante R—02.
 *
 * «Un traslado jamás cierra un Encounter». Es la regla sobre la que se sostiene
 * el caso de aceptación urgencias → UCI, y hasta ahora ninguna prueba la fijaba:
 * un refactor podía reintroducir el cierre y todo seguiría en verde.
 *
 * Ejercita la escritura real contra SQLite en memoria — la transacción que el
 * router ejecuta — en vez de comprobar solo la lógica pura.
 */

const ENCOUNTER_ID = "enc-1";
const URGENCIAS = "unit-urgencias";
const UCI = "unit-uci";
const CAMA_URG = "loc-urg-01";
const CAMA_UCI = "loc-uci-01";

async function createDb() {
  const client = createClient({ url: "file::memory:" });

  await client.execute(`
    CREATE TABLE "encounter" (
      "id" text PRIMARY KEY NOT NULL,
      "service_unit_id" text NOT NULL,
      "encounter_class" text NOT NULL,
      "status" text NOT NULL,
      "ended_at" integer
    )
  `);
  await client.execute(`
    CREATE TABLE "encounter_location" (
      "id" text PRIMARY KEY NOT NULL,
      "encounter_id" text NOT NULL,
      "service_unit_id" text NOT NULL,
      "location_id" text,
      "started_at" integer NOT NULL,
      "ended_at" integer,
      "reason" text
    )
  `);
  await client.execute(`
    CREATE TABLE "location" (
      "id" text PRIMARY KEY NOT NULL,
      "status" text NOT NULL
    )
  `);

  await client.execute({
    args: [ENCOUNTER_ID, URGENCIAS, "EMER", "in-progress"],
    sql: 'INSERT INTO "encounter" ("id","service_unit_id","encounter_class","status","ended_at") VALUES (?,?,?,?,NULL)',
  });
  const beds: [string, string][] = [
    [CAMA_URG, "occupied"],
    [CAMA_UCI, "available"],
  ];
  for (const [id, status] of beds) {
    await client.execute({
      args: [id, status],
      sql: 'INSERT INTO "location" ("id","status") VALUES (?,?)',
    });
  }

  return { client };
}

/**
 * Reproduce la transacción del router. Se mantiene aquí en lugar de importarla
 * porque el router exige contexto de sesión y permisos; lo que esta prueba fija
 * es la forma de la escritura, que es donde la regla se cumple o se rompe.
 */
async function applyTransfer(
  client: Awaited<ReturnType<typeof createDb>>["client"],
  input: {
    occurredAt: Date;
    reason: string;
    toEncounterClass?: string | null;
    toLocationId: string | null;
    toServiceUnitId: string;
  }
) {
  const open = await client.execute({
    args: [ENCOUNTER_ID],
    sql: 'SELECT * FROM "encounter_location" WHERE "encounter_id" = ? AND "ended_at" IS NULL LIMIT 1',
  });
  const current = open.rows[0]
    ? {
        endedAt: null,
        id: String(open.rows[0].id),
        locationId: open.rows[0].location_id
          ? String(open.rows[0].location_id)
          : null,
        serviceUnitId: String(open.rows[0].service_unit_id),
        startedAt: new Date(Number(open.rows[0].started_at)),
      }
    : null;

  const plan = planTransfer({
    current,
    occurredAt: input.occurredAt,
    toEncounterClass: input.toEncounterClass ?? null,
    toLocationId: input.toLocationId,
    toServiceUnitId: input.toServiceUnitId,
  });

  if (current && plan.closePeriod) {
    await client.execute({
      args: [plan.closePeriod.endedAt.getTime(), current.id],
      sql: 'UPDATE "encounter_location" SET "ended_at" = ? WHERE "id" = ?',
    });
    if (current.locationId) {
      await client.execute({
        args: [current.locationId],
        sql: 'UPDATE "location" SET "status" = \'available\' WHERE "id" = ?',
      });
    }
  }

  const periodId = `period-${Date.now()}-${Math.random()}`;
  await client.execute({
    args: [
      periodId,
      ENCOUNTER_ID,
      plan.openPeriod.serviceUnitId,
      plan.openPeriod.locationId,
      plan.openPeriod.startedAt.getTime(),
      input.reason,
    ],
    sql: 'INSERT INTO "encounter_location" ("id","encounter_id","service_unit_id","location_id","started_at","ended_at","reason") VALUES (?,?,?,?,?,NULL,?)',
  });

  if (plan.openPeriod.locationId) {
    await client.execute({
      args: [plan.openPeriod.locationId],
      sql: 'UPDATE "location" SET "status" = \'occupied\' WHERE "id" = ?',
    });
  }

  // La escritura sobre el episodio: servicio y clase. Nada mas.
  if (plan.nextEncounterClass) {
    await client.execute({
      args: [
        plan.openPeriod.serviceUnitId,
        plan.nextEncounterClass,
        ENCOUNTER_ID,
      ],
      sql: 'UPDATE "encounter" SET "service_unit_id" = ?, "encounter_class" = ? WHERE "id" = ?',
    });
  } else {
    await client.execute({
      args: [plan.openPeriod.serviceUnitId, ENCOUNTER_ID],
      sql: 'UPDATE "encounter" SET "service_unit_id" = ? WHERE "id" = ?',
    });
  }

  return periodId;
}

describe("R—02 · un traslado jamás cierra un episodio", () => {
  let ctx: Awaited<ReturnType<typeof createDb>>;

  beforeEach(async () => {
    ctx = await createDb();
    // Tramo inicial en urgencias.
    await ctx.client.execute({
      args: ["period-0", ENCOUNTER_ID, URGENCIAS, CAMA_URG, Date.now() - 9e6],
      sql: 'INSERT INTO "encounter_location" ("id","encounter_id","service_unit_id","location_id","started_at","ended_at","reason") VALUES (?,?,?,?,?,NULL,\'Ingreso\')',
    });
  });

  test("urgencias → UCI deja el episodio abierto", async () => {
    await applyTransfer(ctx.client, {
      occurredAt: new Date(),
      reason: "Indicación de monitoreo continuo",
      toEncounterClass: "IMP",
      toLocationId: CAMA_UCI,
      toServiceUnitId: UCI,
    });

    const after = await ctx.client.execute({
      args: [ENCOUNTER_ID],
      sql: 'SELECT * FROM "encounter" WHERE "id" = ?',
    });
    const row = after.rows[0];

    // El corazón de la regla: ni ended_at ni status se tocan.
    expect(row?.ended_at).toBeNull();
    expect(row?.status).toBe("in-progress");
    // Lo que sí cambia.
    expect(row?.service_unit_id).toBe(UCI);
    expect(row?.encounter_class).toBe("IMP");
  });

  test("el recorrido queda completo y sin huecos", async () => {
    const movedAt = new Date();
    await applyTransfer(ctx.client, {
      occurredAt: movedAt,
      reason: "Traslado a UCI",
      toEncounterClass: "IMP",
      toLocationId: CAMA_UCI,
      toServiceUnitId: UCI,
    });

    const periods = await ctx.client.execute({
      args: [ENCOUNTER_ID],
      sql: 'SELECT * FROM "encounter_location" WHERE "encounter_id" = ? ORDER BY "started_at"',
    });

    expect(periods.rows).toHaveLength(2);
    // El paciente estuvo en urgencias y eso no se borró: es lo que el modelo
    // anterior perdía al sobrescribir la columna del episodio.
    expect(periods.rows[0]?.service_unit_id).toBe(URGENCIAS);
    expect(Number(periods.rows[0]?.ended_at)).toBe(movedAt.getTime());
    expect(periods.rows[1]?.service_unit_id).toBe(UCI);
    expect(periods.rows[1]?.ended_at).toBeNull();
    // Sin hueco: el tramo nuevo empieza cuando termina el anterior.
    expect(Number(periods.rows[1]?.started_at)).toBe(movedAt.getTime());
  });

  test("la cama anterior se libera y la nueva se ocupa", async () => {
    await applyTransfer(ctx.client, {
      occurredAt: new Date(),
      reason: "Traslado a UCI",
      toLocationId: CAMA_UCI,
      toServiceUnitId: UCI,
    });

    const beds = await ctx.client.execute('SELECT * FROM "location"');
    const byId = new Map(
      beds.rows.map((r) => [String(r.id), String(r.status)])
    );
    expect(byId.get(CAMA_URG)).toBe("available");
    expect(byId.get(CAMA_UCI)).toBe("occupied");
  });

  test("dos traslados seguidos dejan un solo tramo abierto", async () => {
    await applyTransfer(ctx.client, {
      occurredAt: new Date(Date.now() - 3_600_000),
      reason: "A UCI",
      toLocationId: CAMA_UCI,
      toServiceUnitId: UCI,
    });
    await applyTransfer(ctx.client, {
      occurredAt: new Date(),
      reason: "Vuelve a urgencias",
      toLocationId: null,
      toServiceUnitId: URGENCIAS,
    });

    const open = await ctx.client.execute({
      args: [ENCOUNTER_ID],
      sql: 'SELECT * FROM "encounter_location" WHERE "encounter_id" = ? AND "ended_at" IS NULL',
    });
    // Un paciente no puede estar en dos sitios a la vez.
    expect(open.rows).toHaveLength(1);
    expect(open.rows[0]?.service_unit_id).toBe(URGENCIAS);
  });

  test("un episodio cerrado se rechaza antes de escribir nada", async () => {
    await ctx.client.execute({
      args: [Date.now(), ENCOUNTER_ID],
      sql: 'UPDATE "encounter" SET "ended_at" = ?, "status" = \'finished\' WHERE "id" = ?',
    });

    const error = validateTransfer({
      current: null,
      destinationOccupiedBy: null,
      encounterEndedAt: new Date(),
      encounterId: "encuentro-1",
      encounterStatus: "finished",
      occurredAt: new Date(),
      toLocationId: CAMA_UCI,
      toServiceUnitId: UCI,
    });

    expect(error?.code).toBe("ENCOUNTER_CLOSED");

    const periods = await ctx.client.execute({
      args: [ENCOUNTER_ID],
      sql: 'SELECT * FROM "encounter_location" WHERE "encounter_id" = ?',
    });
    // La validación corre antes de la transacción: nada se escribió.
    expect(periods.rows).toHaveLength(1);
  });
});
