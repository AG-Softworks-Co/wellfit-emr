import { db } from "@ibt-his-platform/db";

import { PERU_CATALOGS } from "./master-data/peru-catalogs";
import { loadAllPeruCatalogs } from "./services/peru-catalog-sync";

const PREFIX = "[peru-catalogs]";

function log(message: string) {
  console.log(`${PREFIX} ${message}`);
}

export async function runSyncPeruCatalogs(): Promise<void> {
  log(
    `Cargando ${PERU_CATALOGS.length} padrones desde resources/peru/ (sin red: los ficheros están versionados)…`
  );

  const results = await loadAllPeruCatalogs(db);

  for (const result of results) {
    const spec = PERU_CATALOGS.find((c) => c.code === result.code);
    const desglose = Object.entries(result.levels)
      .map(([level, count]) => `${count} ${level}`)
      .join(" · ");
    log(
      `${result.code} (${spec?.authority ?? "?"}): ${result.entries} entradas — ${desglose}`
    );
  }

  log("Hecho.");
}

if (import.meta.main) {
  runSyncPeruCatalogs().catch((error: unknown) => {
    console.error(
      `${PREFIX} ERROR:`,
      error instanceof Error ? error.message : String(error)
    );
    process.exit(1);
  });
}
