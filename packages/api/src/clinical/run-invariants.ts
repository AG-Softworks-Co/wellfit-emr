/**
 * Ejecuta las invariantes de dominio contra una base y decide el código de
 * salida.
 *
 *     cd packages/api && bun run invariants
 *     DATABASE_URL=file:/ruta/a/copia.db bun run invariants
 *
 * Se invoca contra **cualquier** base a propósito: una copia de producción, un
 * volcado que llega con un reporte de soporte, la base de un entorno de
 * pruebas. Por eso las comprobaciones son SQL y no consultas del ORM — no hace
 * falta levantar la aplicación para preguntarle a una base si contiene un
 * estado imposible.
 *
 * Sale con código distinto de cero si hay violaciones **sin declarar**, para que
 * sirva de puerta en CI y no solo de informe que alguien tiene que leer con
 * atención.
 */

import { db } from "@ibt-his-platform/db";
import { sql } from "drizzle-orm";
import {
  classifyViolations,
  DOMAIN_INVARIANTS,
  hasUnacknowledged,
  type InvariantResult,
  type InvariantViolation,
} from "./domain-invariants";

async function loadExceptions(): Promise<
  { entityId: string; invariantId: string; reason: string }[]
> {
  const result = (await db.run(
    sql.raw("SELECT invariant_id, entity_id, reason FROM compliance_exception")
  )) as { rows: Record<string, unknown>[] };

  return result.rows.map((row) => ({
    entityId: String(row.entity_id ?? ""),
    invariantId: String(row.invariant_id ?? ""),
    reason: String(row.reason ?? ""),
  }));
}

async function runOne(
  invariant: (typeof DOMAIN_INVARIANTS)[number],
  exceptions: { entityId: string; invariantId: string; reason: string }[]
): Promise<InvariantResult> {
  const result = (await db.run(sql.raw(invariant.sql))) as {
    rows: Record<string, unknown>[];
  };

  const violations: InvariantViolation[] = result.rows.map((row) => ({
    detail: String(row.detail ?? ""),
    entityId: String(row.entity_id ?? ""),
  }));

  return classifyViolations(invariant, violations, exceptions);
}

function report(results: InvariantResult[]): void {
  for (const result of results) {
    const { acknowledged, invariant, unacknowledged } = result;

    if (unacknowledged.length === 0 && acknowledged.length === 0) {
      process.stdout.write(`  ok    ${invariant.title}\n`);
      continue;
    }

    if (unacknowledged.length > 0) {
      process.stdout.write(
        ` ROTA   ${invariant.title} — ${unacknowledged.length} sin declarar\n`
      );
      process.stdout.write(`        ${invariant.why}\n`);
      for (const violation of unacknowledged.slice(0, 5)) {
        process.stdout.write(
          `        · ${violation.entityId} ${violation.detail}\n`
        );
      }
      if (unacknowledged.length > 5) {
        process.stdout.write(
          `        · … y ${unacknowledged.length - 5} más\n`
        );
      }
    }

    if (acknowledged.length > 0) {
      process.stdout.write(
        `  ok    ${invariant.title} — ${acknowledged.length} declarada(s): ${acknowledged[0]?.reason}\n`
      );
    }
  }
}

const exceptions = await loadExceptions();
const results: InvariantResult[] = [];

for (const invariant of DOMAIN_INVARIANTS) {
  results.push(await runOne(invariant, exceptions));
}

report(results);

const broken = results.filter(
  (result) => result.unacknowledged.length > 0
).length;
const declared = results.reduce(
  (total, result) => total + result.acknowledged.length,
  0
);

process.stdout.write(
  broken === 0
    ? `\nEl modelo se sostiene: ${DOMAIN_INVARIANTS.length} invariantes, ${declared} incumplimiento(s) declarado(s).\n`
    : `\n${broken} invariante(s) rota(s) sin declarar. Hay un camino de código que rompió el modelo.\n`
);

process.exit(hasUnacknowledged(results) ? 1 : 0);
