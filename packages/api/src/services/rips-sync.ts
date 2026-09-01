import {
  ripsReferenceEntry,
  ripsReferenceTable,
} from "@ibt-his-platform/db/schema/rips-reference";
import { count, eq } from "drizzle-orm";
import type { Db } from "../context";

const SISPRO_STATE_URL =
  "https://fevrips.sispro.gov.co/fevrips-api/api/SincronizacionDatos/GetEstado";

// Required by RVC01 preflight validation but missing from the GetEstado feed;
// SISPRO serves it at the same TablasReferencia endpoint.
const SISPRO_EXTRA_TABLES: SisproTableState[] = [
  {
    nombre: "TipoIdPISIS",
    dbNombreTablaSISPRO: "TipoIdPISIS",
    dbNombreTabla: "Rips.REFs_TipoIdPISIS",
    urlTablaSISPRO:
      "https://fevrips.sispro.gov.co/externalsync-queryapi/TablasReferencia/TipoIdPISIS",
    fechaActualizacion: "2021-05-29T20:41:35.757-05:00",
    id: 901,
    estadoEntidad: true,
  },
  {
    nombre: "ModalidadAtencion",
    dbNombreTablaSISPRO: "ModalidadAtencion",
    dbNombreTabla: "Rips.REFs_ModalidadAtencion",
    urlTablaSISPRO:
      "https://fevrips.sispro.gov.co/externalsync-queryapi/TablasReferencia/ModalidadAtencion",
    fechaActualizacion: "2022-06-16T16:04:43.92-05:00",
    id: 902,
    estadoEntidad: true,
  },
];

interface SisproTableState {
  dbNombreTabla: string;
  dbNombreTablaSISPRO: string;
  estadoEntidad: boolean;
  fechaActualizacion: string;
  id: number;
  nombre: string;
  urlTablaSISPRO: string;
}

interface SisproTableRecord {
  Codigo: string;
  CreationDateTime: string;
  Descripcion: string;
  Extra_I?: string;
  Extra_II?: string;
  Extra_III?: string;
  Extra_IV?: string;
  Extra_IX?: string;
  Extra_V?: string;
  Extra_VI?: string;
  Extra_VII?: string;
  Extra_VIII?: string;
  Extra_X?: string;
  Habilitado: boolean;
  ID: number;
  LastUpdateDateTime: string;
  Nombre: string;
  Valor?: string | null;
}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url, {
    headers: {
      Accept: "application/json",
    },
  });

  if (!response.ok) {
    throw new Error(
      `HTTP ${response.status}: ${response.statusText} fetching ${url}`
    );
  }

  return response.json() as Promise<T>;
}

export function fetchSisproTableState(): Promise<SisproTableState[]> {
  return fetchJson<SisproTableState[]>(SISPRO_STATE_URL);
}

export function fetchSisproTableData(
  url: string
): Promise<SisproTableRecord[]> {
  return fetchJson<SisproTableRecord[]>(url);
}

function extractExtras(
  record: SisproTableRecord
): Record<string, string> | undefined {
  const extras: Record<string, string> = {};
  const extraKeys = [
    "Extra_I",
    "Extra_II",
    "Extra_III",
    "Extra_IV",
    "Extra_V",
    "Extra_VI",
    "Extra_VII",
    "Extra_VIII",
    "Extra_IX",
    "Extra_X",
  ] as const;

  let hasExtras = false;
  for (const key of extraKeys) {
    const value = record[key];
    if (value !== undefined && value !== null && value !== "") {
      extras[key] = value;
      hasExtras = true;
    }
  }

  return hasExtras ? extras : undefined;
}

export async function syncRipsReferenceTables(
  db: Db
): Promise<{ synced: number; errors: string[] }> {
  const errors: string[] = [];
  let synced = 0;

  const states = [...(await fetchSisproTableState()), ...SISPRO_EXTRA_TABLES];

  for (const state of states) {
    try {
      await syncSingleTable(db, state);
      synced++;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push(`Failed to sync ${state.nombre}: ${message}`);
    }
  }

  return { synced, errors };
}

export async function syncSingleTable(
  db: Db,
  state: SisproTableState
): Promise<{ inserted: number; updated: number }> {
  const existingTable = await db
    .select()
    .from(ripsReferenceTable)
    .where(eq(ripsReferenceTable.name, state.nombre))
    .limit(1);

  const sisproLastUpdate = new Date(state.fechaActualizacion);

  let tableId: number;
  if (existingTable.length === 0) {
    const [created] = await db
      .insert(ripsReferenceTable)
      .values({
        id: state.id,
        name: state.nombre,
        description: state.dbNombreTabla,
        sisproDbName: state.dbNombreTablaSISPRO,
        sisproUrl: state.urlTablaSISPRO,
        sisproLastUpdate,
        isActive: state.estadoEntidad,
      })
      .returning();
    if (!created) {
      throw new Error("Failed to create reference table record");
    }
    tableId = created.id;
  } else {
    const [foundTable] = existingTable;
    if (!foundTable) {
      throw new Error("Failed to find existing reference table");
    }
    tableId = foundTable.id;
    await db
      .update(ripsReferenceTable)
      .set({
        sisproLastUpdate,
        sisproUrl: state.urlTablaSISPRO,
        isActive: state.estadoEntidad,
        updatedAt: new Date(),
      })
      .where(eq(ripsReferenceTable.id, tableId));
  }

  const records = await fetchSisproTableData(state.urlTablaSISPRO);
  let inserted = 0;
  let updated = 0;
  const existingEntries = await db
    .select()
    .from(ripsReferenceEntry)
    .where(eq(ripsReferenceEntry.tableId, tableId));
  const existingEntryByCode = new Map(
    existingEntries.map((entry) => [entry.code, entry] as const)
  );
  const entriesToInsert: (typeof ripsReferenceEntry.$inferInsert)[] = [];

  for (const record of records) {
    const sourceUpdatedAt = new Date(record.LastUpdateDateTime);
    const extraData = extractExtras(record);
    const existingEntry = existingEntryByCode.get(record.Codigo);

    if (existingEntry) {
      const needsUpdate =
        existingEntry.sourceUpdatedAt?.getTime() !==
          sourceUpdatedAt.getTime() ||
        existingEntry.name !== record.Nombre ||
        existingEntry.enabled !== record.Habilitado;

      if (needsUpdate) {
        await db
          .update(ripsReferenceEntry)
          .set({
            name: record.Nombre,
            description: record.Descripcion || null,
            enabled: record.Habilitado,
            extraData,
            sourceId: record.ID,
            sourceUpdatedAt,
            updatedAt: new Date(),
          })
          .where(eq(ripsReferenceEntry.id, existingEntry.id));
        updated++;
      }
    } else {
      entriesToInsert.push({
        tableId,
        tableName: state.nombre,
        code: record.Codigo,
        name: record.Nombre,
        description: record.Descripcion || null,
        enabled: record.Habilitado,
        extraData,
        sourceId: record.ID,
        sourceUpdatedAt,
      });
      inserted++;
    }
  }

  const insertBatchSize = 200;
  for (
    let offset = 0;
    offset < entriesToInsert.length;
    offset += insertBatchSize
  ) {
    await db
      .insert(ripsReferenceEntry)
      .values(entriesToInsert.slice(offset, offset + insertBatchSize));
  }

  await db
    .update(ripsReferenceTable)
    .set({
      lastSyncedAt: new Date(),
      entryCount: await db
        .select({ count: count() })
        .from(ripsReferenceEntry)
        .where(eq(ripsReferenceEntry.tableId, tableId))
        .then((r: { count: number }[]) => r[0]?.count ?? 0),
      updatedAt: new Date(),
    })
    .where(eq(ripsReferenceTable.id, tableId));

  return { inserted, updated };
}
