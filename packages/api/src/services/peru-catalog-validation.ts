/**
 * Comprobar que un código existe en su padrón, antes de escribirlo.
 *
 * Sustituye a `rips-validation.ts`, que cotejaba contra los catálogos de
 * SISPRO. El mecanismo es el mismo y el cambio es de fondo: antes un
 * diagnóstico se validaba contra la CIE-10 **colombiana** y un procedimiento
 * contra CUPS, que no rige en Perú. Ahora contra los padrones del MINSA.
 *
 * **Por qué se valida al escribir y no al exportar.** Un código mal escrito que
 * solo se descubre al generar un informe aparece meses después, lejos de quien
 * lo escribió y sin el paciente delante. Aquí falla en el acto, con el nombre
 * del padrón y el código que no existe.
 */

import { peruReferenceEntry } from "@ibt-his-platform/db/schema/peru-reference";
import { ORPCError } from "@orpc/server";
import { and, eq } from "drizzle-orm";

import type { Db } from "../context";
import { getPeruCatalog } from "../master-data/peru-catalogs";

/** Los padrones a los que apunta el dominio, por su nombre en el dominio. */
export const PERU_CATALOG_CODES = {
  atc: "ATC",
  cie10: "CIE10",
  /** Procedimientos: CPMS del MINSA, no CUPS. */
  cpms: "CPMS",
  pais: "PAIS",
  ubigeo: "UBIGEO",
} as const;

export interface PeruCodeValidationResult {
  code: string;
  enabled: boolean;
  extra: string | null;
  level: string;
  name: string;
}

function describeCatalog(catalogCode: string): string {
  const spec = getPeruCatalog(catalogCode);
  if (!spec) {
    return catalogCode;
  }
  return `${spec.name} (${spec.authority})`;
}

export async function validatePeruCode(
  db: Db,
  catalogCode: string,
  code: string,
  options: { requireEnabled?: boolean } = {}
): Promise<PeruCodeValidationResult> {
  const [entry] = await db
    .select({
      code: peruReferenceEntry.code,
      enabled: peruReferenceEntry.enabled,
      extra: peruReferenceEntry.extra,
      level: peruReferenceEntry.level,
      name: peruReferenceEntry.name,
    })
    .from(peruReferenceEntry)
    .where(
      and(
        eq(peruReferenceEntry.catalogCode, catalogCode),
        eq(peruReferenceEntry.code, code)
      )
    )
    .limit(1);

  /*
   * Un codigo mal escrito es un error del usuario, no una averia: si se lanza
   * un `Error` pelado, oRPC lo convierte en 500 «Internal server error» y quien
   * escribe el diagnostico no llega a enterarse de que el problema era el
   * codigo. Con `BAD_REQUEST` el mensaje llega intacto a la pantalla.
   */
  if (!entry) {
    throw new ORPCError("BAD_REQUEST", {
      message: `Código inválido: «${code}» no existe en ${describeCatalog(catalogCode)}.`,
    });
  }

  if (options.requireEnabled && !entry.enabled) {
    throw new ORPCError("BAD_REQUEST", {
      message: `Código dado de baja: «${code}» existe en ${describeCatalog(catalogCode)} pero ya no está vigente.`,
    });
  }

  return entry;
}

export async function resolvePeruName(
  db: Db,
  catalogCode: string,
  code: string
): Promise<string | null> {
  const [entry] = await db
    .select({ name: peruReferenceEntry.name })
    .from(peruReferenceEntry)
    .where(
      and(
        eq(peruReferenceEntry.catalogCode, catalogCode),
        eq(peruReferenceEntry.code, code)
      )
    )
    .limit(1);

  return entry?.name ?? null;
}
