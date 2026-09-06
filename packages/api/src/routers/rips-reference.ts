import {
  ripsReferenceEntry,
  ripsReferenceTable,
} from "@ibt-his-platform/db/schema/rips-reference";
import type { AnyRouter } from "@orpc/server";
import { ORPCError } from "@orpc/server";
import { and, asc, count, desc, eq, like, or, sql } from "drizzle-orm";
import { z } from "zod";

import {
  ALLERGEN_GROUPS_QUERY,
  type AllergenGroup,
  matchesAllergenSearch,
  toAllergenGroups,
} from "../clinical/atc-allergen-groups";
import type { Db } from "../context";
import { protectedProcedure } from "../index";
import { PERMISSIONS } from "../security/permissions";
import { permissionProcedure } from "../security/procedures";
import {
  fetchSisproTableState,
  syncRipsReferenceTables,
  syncSingleTable,
} from "../services/rips-sync";

const tableSchema = z.object({
  id: z.number(),
  name: z.string(),
  description: z.string().nullable(),
  sisproDbName: z.string().nullable(),
  sisproUrl: z.string(),
  sisproLastUpdate: z.date().nullable(),
  lastSyncedAt: z.date().nullable(),
  entryCount: z.number(),
  isActive: z.boolean(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

const entrySchema = z.object({
  id: z.number(),
  tableId: z.number(),
  tableName: z.string(),
  code: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  enabled: z.boolean(),
  extraData: z.record(z.string(), z.string()).nullable(),
  sourceId: z.number().nullable(),
  sourceUpdatedAt: z.date().nullable(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

const listTablesSchema = z.object({
  limit: z.number().int().min(1).max(100).default(25),
  offset: z.number().int().min(0).default(0),
  search: z.string().min(1).optional(),
  onlyActive: z.boolean().default(true),
  sortBy: z.enum(["name", "lastSyncedAt", "entryCount"]).default("name"),
  sortDirection: z.enum(["asc", "desc"]).default("asc"),
});

const listTablesResponseSchema = z.object({
  limit: z.number(),
  offset: z.number(),
  tables: z.array(tableSchema),
  total: z.number(),
});

const listEntriesSchema = z.object({
  tableName: z.string().min(1),
  limit: z.number().int().min(1).max(500).default(50),
  offset: z.number().int().min(0).default(0),
  search: z.string().min(1).optional(),
  onlyEnabled: z.boolean().default(true),
  sortBy: z.enum(["code", "name"]).default("code"),
  sortDirection: z.enum(["asc", "desc"]).default("asc"),
});

const listEntriesResponseSchema = z.object({
  limit: z.number(),
  offset: z.number(),
  entries: z.array(entrySchema),
  total: z.number(),
});

const syncTableSchema = z.object({
  tableName: z.string().min(1),
});

const syncResultSchema = z.object({
  tableName: z.string(),
  inserted: z.number(),
  updated: z.number(),
});

const syncAllResultSchema = z.object({
  synced: z.number(),
  errors: z.array(z.string()),
});

const syncStatusSchema = z.object({
  totalTables: z.number(),
  syncedTables: z.number(),
  pendingTables: z.number(),
  lastSync: z.date().nullable(),
  needsSync: z.boolean(),
  status: z.enum(["ok", "pending", "error"]),
  message: z.string(),
});

const getEntrySchema = z.object({
  tableName: z.string().min(1),
  code: z.string().min(1),
});

const listTablesProcedure = protectedProcedure
  .input(listTablesSchema)
  .output(listTablesResponseSchema)
  .handler(async ({ context, input }) => {
    const whereConditions: ReturnType<typeof eq>[] = [];

    if (input.onlyActive) {
      whereConditions.push(eq(ripsReferenceTable.isActive, true));
    }

    if (input.search) {
      whereConditions.push(like(ripsReferenceTable.name, `%${input.search}%`));
    }

    const whereClause =
      whereConditions.length > 0 ? and(...whereConditions) : undefined;

    const orderBy =
      input.sortDirection === "asc"
        ? asc(ripsReferenceTable[input.sortBy])
        : desc(ripsReferenceTable[input.sortBy]);

    const [totalResult, tables] = await Promise.all([
      context.db
        .select({ count: count() })
        .from(ripsReferenceTable)
        .where(whereClause),
      context.db
        .select()
        .from(ripsReferenceTable)
        .where(whereClause)
        .orderBy(orderBy)
        .limit(input.limit)
        .offset(input.offset),
    ]);

    return {
      limit: input.limit,
      offset: input.offset,
      tables,
      total: totalResult[0]?.count ?? 0,
    };
  });

const listEntriesProcedure = protectedProcedure
  .input(listEntriesSchema)
  .output(listEntriesResponseSchema)
  .handler(async ({ context, input }) => {
    const table = await context.db
      .select()
      .from(ripsReferenceTable)
      .where(eq(ripsReferenceTable.name, input.tableName))
      .limit(1);

    const [foundTable] = table;
    if (!foundTable) {
      throw new ORPCError("NOT_FOUND", {
        message: `Reference table '${input.tableName}' not found.`,
      });
    }

    const tableId = foundTable.id;
    const whereConditions = [eq(ripsReferenceEntry.tableId, tableId)];

    if (input.onlyEnabled) {
      whereConditions.push(eq(ripsReferenceEntry.enabled, true));
    }

    if (input.search) {
      const searchCondition = or(
        like(ripsReferenceEntry.code, `%${input.search}%`),
        like(ripsReferenceEntry.name, `%${input.search}%`)
      );

      if (searchCondition) {
        whereConditions.push(searchCondition);
      }
    }

    const whereClause = and(...whereConditions);

    const orderBy =
      input.sortDirection === "asc"
        ? asc(ripsReferenceEntry[input.sortBy])
        : desc(ripsReferenceEntry[input.sortBy]);

    const [totalResult, entries] = await Promise.all([
      context.db
        .select({ count: count() })
        .from(ripsReferenceEntry)
        .where(whereClause),
      context.db
        .select()
        .from(ripsReferenceEntry)
        .where(whereClause)
        .orderBy(orderBy)
        .limit(input.limit)
        .offset(input.offset),
    ]);

    return {
      limit: input.limit,
      offset: input.offset,
      entries,
      total: totalResult[0]?.count ?? 0,
    };
  });

const getEntryProcedure = protectedProcedure
  .input(getEntrySchema)
  .output(entrySchema)
  .handler(async ({ context, input }) => {
    const [entry] = await context.db
      .select()
      .from(ripsReferenceEntry)
      .where(
        and(
          eq(ripsReferenceEntry.tableName, input.tableName),
          eq(ripsReferenceEntry.code, input.code)
        )
      )
      .limit(1);

    if (!entry) {
      throw new ORPCError("NOT_FOUND", {
        message: `Entry '${input.code}' not found in table '${input.tableName}'.`,
      });
    }

    return entry;
  });

const syncTableProcedure = permissionProcedure(PERMISSIONS.RIPS_SYNC)
  .input(syncTableSchema)
  .output(syncResultSchema)
  .handler(async ({ context, input }) => {
    const states = await fetchSisproTableState();
    const state = states.find((s) => s.nombre === input.tableName);

    if (!state) {
      throw new ORPCError("NOT_FOUND", {
        message: `Table '${input.tableName}' not found in SISPRO.`,
      });
    }

    const { inserted, updated } = await syncSingleTable(context.db, state);

    // El catalogo de alergenos se deriva del de medicamentos: si este cambia y
    // aquel no se recalcula, el formulario seguiria ofreciendo los grupos de
    // la sincronizacion anterior.
    invalidateAllergenGroupCache();

    return { tableName: input.tableName, inserted, updated };
  });

const syncAllProcedure = permissionProcedure(PERMISSIONS.RIPS_SYNC)
  .input(z.void().optional())
  .output(syncAllResultSchema)
  .handler(async ({ context }) => {
    const result = await syncRipsReferenceTables(context.db);
    invalidateAllergenGroupCache();
    return result;
  });

const syncStatusProcedure = protectedProcedure
  .input(z.void().optional())
  .output(syncStatusSchema)
  .handler(async ({ context }) => {
    const tables = await context.db
      .select()
      .from(ripsReferenceTable)
      .where(eq(ripsReferenceTable.isActive, true));

    const totalTables = tables.length;
    const syncedTables = tables.filter((t) => t.lastSyncedAt !== null).length;
    const pendingTables = totalTables - syncedTables;

    const lastSync =
      tables
        .filter((t) => t.lastSyncedAt !== null)
        .map((t) => t.lastSyncedAt as Date)
        .sort((a, b) => b.getTime() - a.getTime())[0] ?? null;

    if (totalTables === 0) {
      return {
        totalTables: 0,
        syncedTables: 0,
        pendingTables: 0,
        lastSync: null,
        needsSync: true,
        status: "pending" as const,
        message: "No hay tablas RIPS configuradas",
      };
    }

    if (pendingTables > 0) {
      return {
        totalTables,
        syncedTables,
        pendingTables,
        lastSync,
        needsSync: true,
        status: "pending" as const,
        message: `${pendingTables} tabla(s) pendiente(s) de sincronización`,
      };
    }

    return {
      totalTables,
      syncedTables,
      pendingTables: 0,
      lastSync,
      needsSync: false,
      status: "ok" as const,
      message: `Todas las tablas sincronizadas (${syncedTables}/${totalTables})`,
    };
  });

const allergenGroupSchema = z.object({
  code: z.string(),
  label: z.string().nullable(),
  medicationCount: z.number(),
  substances: z.array(z.string()),
});

const listAllergenGroupsSchema = z.object({
  limit: z.number().int().min(1).max(100).default(25),
  search: z.string().min(1).optional(),
});

const listAllergenGroupsResponseSchema = z.object({
  groups: z.array(allergenGroupSchema),
  total: z.number(),
});

/**
 * Los 234 subgrupos ATC salen de agregar 165.873 filas y extraer un campo JSON
 * de cada una: setecientos milisegundos, y el buscador del formulario pregunta
 * a cada tecla. Se agrega una vez por proceso y se filtra en memoria.
 *
 * La cache no caduca sola: el catalogo de medicamentos se sincroniza desde
 * fuera y esa sincronizacion es la que debe invalidarla, no un temporizador que
 * acierte por casualidad.
 */
let allergenGroupCache: AllergenGroup[] | null = null;

export function invalidateAllergenGroupCache(): void {
  allergenGroupCache = null;
}

/**
 * Se exporta porque la recodificacion de alergias necesita el mismo catalogo.
 *
 * Reconstruirlo alli daria dos agregaciones distintas del mismo dato y, sobre
 * todo, dos caches que podrian discrepar: la pantalla propondria un grupo que
 * el cotejo no reconoce.
 */
export async function loadAllergenGroups(
  db: Parameters<typeof buildAllergenGroups>[0]
): Promise<AllergenGroup[]> {
  if (!allergenGroupCache) {
    allergenGroupCache = await buildAllergenGroups(db);
  }
  return allergenGroupCache;
}

/**
 * El tipo minimo que hace falta para agregar el catalogo.
 *
 * `Pick` sobre el cliente real en vez de una firma escrita a mano: la escrita a
 * mano aceptaba `unknown` y dejaba de encajar con el cliente de verdad en cuanto
 * otro router intentaba pasarlo.
 */
type AllergenGroupReader = Pick<Db, "run">;

async function buildAllergenGroups(
  db: AllergenGroupReader
): Promise<AllergenGroup[]> {
  const result = (await db.run(sql.raw(ALLERGEN_GROUPS_QUERY))) as {
    rows: Record<string, unknown>[];
  };
  return toAllergenGroups(result.rows);
}

/**
 * Catalogo de alergenos farmacologicos para registrar una alergia.
 *
 * Se busca por sustancia —«penicilina»— y se guarda el subgrupo —`J01C`—, que
 * es el unico codigo que despues se puede comparar con el ATC del medicamento
 * prescrito.
 */
const listAllergenGroupsProcedure = protectedProcedure
  .input(listAllergenGroupsSchema)
  .output(listAllergenGroupsResponseSchema)
  .handler(async ({ context, input }) => {
    const groups = await loadAllergenGroups(
      context.db as unknown as Parameters<typeof buildAllergenGroups>[0]
    );
    const matched = input.search
      ? groups.filter((group) =>
          matchesAllergenSearch(group, input.search ?? "")
        )
      : groups;

    return {
      groups: matched.slice(0, input.limit),
      total: matched.length,
    };
  });

export const ripsReferenceRouter = {
  listAllergenGroups: listAllergenGroupsProcedure,
  listTables: listTablesProcedure,
  listEntries: listEntriesProcedure,
  getEntry: getEntryProcedure,
  syncTable: syncTableProcedure,
  syncAll: syncAllProcedure,
  syncStatus: syncStatusProcedure,
} satisfies AnyRouter;
