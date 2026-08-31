import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { createClient } from "@libsql/client";

/**
 * Marca migraciones como aplicadas sin ejecutarlas.
 *
 * Las tablas de agenda (`availability_schedule`, `availability_slot`,
 * `schedule_exception`) se crearon en su dia con `db:push`, que escribe en la
 * base pero no deja constancia en el historial. El resultado era que el
 * snapshot de drizzle no las conocia: al generar una migracion producia
 * `CREATE TABLE` de tablas que ya existian, y aplicarla contra un entorno real
 * habria fallado.
 *
 * Este script arregla ese desfase en un entorno que YA tiene las tablas: no
 * toca el esquema, solo registra el hash de las migraciones pendientes para que
 * el historial refleje la realidad. Un entorno nuevo no lo necesita — ahi las
 * migraciones se aplican normalmente con `db:migrate`.
 *
 * Uso:
 *   bun packages/db/src/baseline-migrations.ts            # muestra que haria
 *   bun packages/db/src/baseline-migrations.ts --apply    # lo registra
 *
 * PRECAUCION: ejecutarlo contra una base a la que de verdad le faltan esas
 * tablas dejaria el historial mintiendo. Por eso comprueba primero que existan
 * y se niega si no estan.
 */

const MIGRATIONS_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "migrations"
);

interface JournalEntry {
  tag: string;
  when: number;
}

function readJournal(): JournalEntry[] {
  const raw = readFileSync(
    join(MIGRATIONS_DIR, "meta", "_journal.json"),
    "utf8"
  );
  return (JSON.parse(raw) as { entries: JournalEntry[] }).entries;
}

/** Drizzle guarda el sha256 del contenido completo del archivo `.sql`. */
function hashOf(tag: string): string {
  const sql = readFileSync(join(MIGRATIONS_DIR, `${tag}.sql`), "utf8");
  return createHash("sha256").update(sql).digest("hex");
}

/** Tablas que este script da por ya creadas fuera del historial. */
const EXPECTED_TABLES = [
  "availability_schedule",
  "availability_slot",
  "schedule_exception",
  "appointment_waitlist",
];

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error("Falta DATABASE_URL.");
  }

  const apply = process.argv.includes("--apply");
  const db = createClient({ url, authToken: process.env.DATABASE_AUTH_TOKEN });

  const present = new Set(
    (
      await db.execute("select name from sqlite_master where type = 'table'")
    ).rows.map((row) => String(row.name))
  );

  const missing = EXPECTED_TABLES.filter((table) => !present.has(table));
  if (missing.length > 0) {
    throw new Error(
      `Esta base no tiene ${missing.join(", ")}. No es un entorno que necesite línea base: aplique las migraciones con «db:migrate».`
    );
  }

  await db.execute(
    "create table if not exists __drizzle_migrations (id integer primary key, hash text not null, created_at numeric)"
  );

  const applied = new Set(
    (await db.execute("select hash from __drizzle_migrations")).rows.map(
      (row) => String(row.hash)
    )
  );

  const pending = readJournal()
    .map((entry) => ({ ...entry, hash: hashOf(entry.tag) }))
    .filter((entry) => !applied.has(entry.hash));

  if (pending.length === 0) {
    process.stdout.write("El historial ya está al día. Nada que hacer.\n");
    return;
  }

  for (const entry of pending) {
    if (apply) {
      await db.execute({
        args: [entry.hash, entry.when],
        sql: "insert into __drizzle_migrations (hash, created_at) values (?, ?)",
      });
      process.stdout.write(`${entry.tag} → registrada sin ejecutar\n`);
    } else {
      process.stdout.write(`${entry.tag} → se registraría sin ejecutar\n`);
    }
  }

  if (!apply) {
    process.stdout.write("\nSimulación. Repita con --apply para registrar.\n");
  }
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    process.stderr.write(
      `[baseline-migrations] ${error instanceof Error ? error.message : String(error)}\n`
    );
    process.exit(1);
  });
}
