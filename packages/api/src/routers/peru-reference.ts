/**
 * Los padrones peruanos, servidos.
 *
 * Sustituye a `rips-reference.ts`, que servía catálogos de SISPRO. La forma es
 * casi la misma —listar, buscar, resolver un código— y eso es deliberado: lo
 * que cambia es el país del dato, no cómo se consulta un padrón.
 *
 * Dos diferencias que sí importan:
 *
 * - **No hay `sync` que salga a la red.** Los padrones se cargan del fichero
 *   versionado con `bun run sync-peru-catalogs`. Un endpoint que dispara una
 *   descarga desde un portal del Estado convierte la disponibilidad de ese
 *   portal en disponibilidad del hospital.
 * - **Cada padrón dice quién lo firma.** `authority`, `legalBasis` y `status`
 *   viajan hasta la pantalla: quien elige un código merece saber si lo respalda
 *   una resolución ministerial o es un puente declarado.
 */

import {
  peruReferenceCatalog,
  peruReferenceEntry,
} from "@ibt-his-platform/db/schema/peru-reference";
import type { AnyRouter } from "@orpc/server";
import { ORPCError } from "@orpc/server";
import { and, asc, count, eq, inArray, like, or } from "drizzle-orm";
import { z } from "zod";

import {
  loadAllergenGroups,
  matchesAllergenSearch,
} from "../clinical/atc-allergen-groups";
import { protectedProcedure } from "../index";

const catalogSchema = z.object({
  authority: z.string(),
  code: z.string(),
  description: z.string().nullable(),
  entryCount: z.number(),
  lastLoadedAt: z.date().nullable(),
  legalBasis: z.string().nullable(),
  name: z.string(),
  sourceChecksum: z.string().nullable(),
  sourceFile: z.string().nullable(),
  sourceUrl: z.string().nullable(),
  status: z.string(),
  statusReason: z.string().nullable(),
});

const entrySchema = z.object({
  catalogCode: z.string(),
  code: z.string(),
  enabled: z.boolean(),
  extra: z.string().nullable(),
  level: z.string(),
  name: z.string(),
  parentCode: z.string().nullable(),
});

const listCatalogsProcedure = protectedProcedure
  .output(z.object({ catalogs: z.array(catalogSchema) }))
  .handler(async ({ context }) => {
    const rows = await context.db
      .select()
      .from(peruReferenceCatalog)
      .where(eq(peruReferenceCatalog.isActive, true))
      .orderBy(asc(peruReferenceCatalog.code));

    return {
      catalogs: rows.map((row) => ({
        authority: row.authority,
        code: row.code,
        description: row.description,
        entryCount: row.entryCount,
        lastLoadedAt: row.lastLoadedAt,
        legalBasis: row.legalBasis,
        name: row.name,
        sourceChecksum: row.sourceChecksum,
        sourceFile: row.sourceFile,
        sourceUrl: row.sourceUrl,
        status: row.status,
        statusReason: row.statusReason,
      })),
    };
  });

const listEntriesProcedure = protectedProcedure
  .input(
    z.object({
      catalogCode: z.string().min(1),
      /**
       * Sin nivel se devuelve el padrón entero mezclado, que casi nunca es lo
       * que quiere quien pregunta: un selector de distritos no quiere
       * departamentos, y un buscador de diagnósticos no quiere capítulos.
       *
       * Se aceptan **varios** porque un nivel solo no basta: en la CIE-10 un
       * diagnóstico puede codificarse como categoría de tres caracteres o como
       * subcategoría de cuatro, y quien busca «diabetes» necesita las dos.
       */
      levels: z.array(z.string().min(1)).min(1).optional(),
      limit: z.number().int().min(1).max(200).default(25),
      offset: z.number().int().min(0).default(0),
      /** Para bajar un nivel del árbol: los distritos de esta provincia. */
      parentCode: z.string().min(1).optional(),
      search: z.string().min(1).optional(),
    })
  )
  .output(
    z.object({
      entries: z.array(entrySchema),
      limit: z.number(),
      offset: z.number(),
      total: z.number(),
    })
  )
  .handler(async ({ context, input }) => {
    const [catalog] = await context.db
      .select({ id: peruReferenceCatalog.id })
      .from(peruReferenceCatalog)
      .where(eq(peruReferenceCatalog.code, input.catalogCode))
      .limit(1);

    if (!catalog) {
      throw new ORPCError("NOT_FOUND", {
        message: `El padrón «${input.catalogCode}» no está cargado. Ejecute «bun run sync-peru-catalogs».`,
      });
    }

    const conditions = [
      eq(peruReferenceEntry.catalogCode, input.catalogCode),
      eq(peruReferenceEntry.enabled, true),
    ];
    if (input.levels) {
      conditions.push(inArray(peruReferenceEntry.level, [...input.levels]));
    }
    if (input.parentCode) {
      conditions.push(eq(peruReferenceEntry.parentCode, input.parentCode));
    }
    if (input.search) {
      const search = or(
        like(peruReferenceEntry.code, `%${input.search}%`),
        like(peruReferenceEntry.name, `%${input.search}%`)
      );
      if (search) {
        conditions.push(search);
      }
    }

    const where = and(...conditions);

    const [totals, entries] = await Promise.all([
      context.db
        .select({ value: count() })
        .from(peruReferenceEntry)
        .where(where),
      context.db
        .select()
        .from(peruReferenceEntry)
        .where(where)
        .orderBy(asc(peruReferenceEntry.code))
        .limit(input.limit)
        .offset(input.offset),
    ]);

    return {
      entries: entries.map((row) => ({
        catalogCode: row.catalogCode,
        code: row.code,
        enabled: row.enabled,
        extra: row.extra,
        level: row.level,
        name: row.name,
        parentCode: row.parentCode,
      })),
      limit: input.limit,
      offset: input.offset,
      total: totals.at(0)?.value ?? 0,
    };
  });

const getEntryProcedure = protectedProcedure
  .input(z.object({ catalogCode: z.string().min(1), code: z.string().min(1) }))
  .output(entrySchema)
  .handler(async ({ context, input }) => {
    const [row] = await context.db
      .select()
      .from(peruReferenceEntry)
      .where(
        and(
          eq(peruReferenceEntry.catalogCode, input.catalogCode),
          eq(peruReferenceEntry.code, input.code)
        )
      )
      .limit(1);

    if (!row) {
      throw new ORPCError("NOT_FOUND", {
        message: `El código «${input.code}» no existe en el padrón «${input.catalogCode}».`,
      });
    }

    return {
      catalogCode: row.catalogCode,
      code: row.code,
      enabled: row.enabled,
      extra: row.extra,
      level: row.level,
      name: row.name,
      parentCode: row.parentCode,
    };
  });

/**
 * Catálogo de alérgenos farmacológicos para registrar una alergia.
 *
 * Se busca por sustancia —«penicilina»— y se guarda el subgrupo —`J01C`—, que
 * es el único código que después se puede comparar con el ATC del medicamento
 * prescrito.
 */
const listAllergenGroupsProcedure = protectedProcedure
  .input(
    z.object({
      limit: z.number().int().min(1).max(100).default(20),
      search: z.string().optional(),
    })
  )
  .output(
    z.object({
      groups: z.array(
        z.object({
          code: z.string(),
          label: z.string().nullable(),
          substanceCount: z.number(),
          substances: z.array(z.string()),
        })
      ),
      total: z.number(),
    })
  )
  .handler(async ({ context, input }) => {
    const groups = await loadAllergenGroups(
      context.db as unknown as Parameters<typeof loadAllergenGroups>[0]
    );
    const matched = input.search
      ? groups.filter((group) =>
          matchesAllergenSearch(group, input.search ?? "")
        )
      : groups;

    return { groups: matched.slice(0, input.limit), total: matched.length };
  });

export const peruReferenceRouter = {
  getEntry: getEntryProcedure,
  listAllergenGroups: listAllergenGroupsProcedure,
  listCatalogs: listCatalogsProcedure,
  listEntries: listEntriesProcedure,
} satisfies AnyRouter;
