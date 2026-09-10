/**
 * Carga los padrones peruanos en la base desde los ficheros versionados.
 *
 * Sustituye a `rips-sync.ts`, que descargaba de SISPRO en caliente. La
 * diferencia de fondo no es de dónde salen los datos sino **quién manda**: allí
 * mandaba lo que hubiera ese día en un servidor colombiano; aquí manda un
 * fichero que está en el repositorio, con el checksum de su original.
 *
 * Cada carga **reemplaza el padrón entero**. Un padrón no se parchea fila a
 * fila: si el INEI crea un distrito y suprime otro, mezclar la carga nueva con
 * la vieja deja vivo un distrito que ya no existe, y nadie se entera hasta que
 * alguien registra a un paciente en él.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { createDb } from "@ibt-his-platform/db";
import {
  peruReferenceCatalog,
  peruReferenceEntry,
} from "@ibt-his-platform/db/schema/peru-reference";
import { eq } from "drizzle-orm";

import {
  findOrphanEntries,
  PERU_CATALOGS,
  type PeruCatalogSpec,
  parsePeruCatalog,
} from "../master-data/peru-catalogs";

type Database = ReturnType<typeof createDb>;

const REPO_ROOT = join(import.meta.dir, "../../../..");

/** SQLite se atraganta con miles de filas en un solo `insert`. */
const CHUNK = 500;

export interface PeruCatalogLoadResult {
  code: string;
  entries: number;
  levels: Record<string, number>;
}

export function readPeruCatalogFile(spec: PeruCatalogSpec): string {
  return readFileSync(join(REPO_ROOT, spec.sourceFile), "utf8");
}

export async function loadPeruCatalog(
  db: Database,
  spec: PeruCatalogSpec
): Promise<PeruCatalogLoadResult> {
  const entries = parsePeruCatalog(spec, readPeruCatalogFile(spec));

  const orphans = findOrphanEntries(spec, entries);
  if (orphans.length > 0) {
    const muestra = orphans
      .slice(0, 5)
      .map((entry) => `${entry.code} (padre ${entry.parentCode ?? "ninguno"})`)
      .join(", ");
    throw new Error(
      `${spec.code}: ${orphans.length} entradas cuelgan de un padre que no existe (${muestra}). Un padrón a medias ofrece opciones que no llevan a ninguna parte.`
    );
  }

  const [existing] = await db
    .select({ id: peruReferenceCatalog.id })
    .from(peruReferenceCatalog)
    .where(eq(peruReferenceCatalog.code, spec.code))
    .limit(1);

  const now = new Date();
  const values = {
    authority: spec.authority,
    description: spec.description,
    entryCount: entries.length,
    isActive: true,
    lastLoadedAt: now,
    legalBasis: spec.legalBasis,
    name: spec.name,
    sourceChecksum: spec.sourceChecksum,
    sourceFile: spec.sourceFile,
    sourceUrl: spec.sourceUrl,
    status: spec.status,
    statusReason: spec.statusReason,
  };

  let catalogId = existing?.id;
  if (catalogId === undefined) {
    const [created] = await db
      .insert(peruReferenceCatalog)
      .values({ ...values, code: spec.code })
      .returning({ id: peruReferenceCatalog.id });
    catalogId = created?.id;
  } else {
    await db
      .update(peruReferenceCatalog)
      .set(values)
      .where(eq(peruReferenceCatalog.id, catalogId));
  }

  if (catalogId === undefined) {
    throw new Error(`${spec.code}: no se pudo crear el padrón.`);
  }

  // El padrón entero, no un parche. Ver la nota de cabecera.
  await db
    .delete(peruReferenceEntry)
    .where(eq(peruReferenceEntry.catalogCode, spec.code));

  for (let i = 0; i < entries.length; i += CHUNK) {
    await db.insert(peruReferenceEntry).values(
      entries.slice(i, i + CHUNK).map((entry) => ({
        catalogCode: spec.code,
        catalogId,
        code: entry.code,
        enabled: true,
        extra: entry.extra,
        level: entry.level,
        name: entry.name,
        parentCode: entry.parentCode,
      }))
    );
  }

  const levels: Record<string, number> = {};
  for (const level of spec.levels) {
    levels[level] = entries.filter((entry) => entry.level === level).length;
  }

  return { code: spec.code, entries: entries.length, levels };
}

export async function loadAllPeruCatalogs(
  db: Database
): Promise<PeruCatalogLoadResult[]> {
  const results: PeruCatalogLoadResult[] = [];
  for (const spec of PERU_CATALOGS) {
    results.push(await loadPeruCatalog(db, spec));
  }
  return results;
}
