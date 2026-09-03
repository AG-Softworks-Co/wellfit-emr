import type { AnyRouter } from "@orpc/server";
import { ORPCError } from "@orpc/server";
import { payer } from "@wellfit-emr/db/schema/clinical";
import { ripsReferenceEntry } from "@wellfit-emr/db/schema/rips-reference";
import { and, asc, count, desc, eq, like, or } from "drizzle-orm";
import { z } from "zod";

import type { Db } from "../context";
import { recordAuditEventSafe } from "../security/audit";
import { PERMISSIONS } from "../security/permissions";
import {
  adminProcedure,
  anyPermissionProcedure,
  denyPatientPortalOnly,
} from "../security/procedures";
import {
  RIPS_TABLE_NAMES,
  validateRipsCode,
} from "../services/rips-validation";

/**
 * Lote 5 — mismo cierre que `facilities.ts` sin permisos nuevos: lectura en
 * unión `patients.read` + `admin.users.read`, escritura administrativa en
 * `admin.users.manage` (solo `security_admin`).
 */
const readPayerProcedure = anyPermissionProcedure([
  PERMISSIONS.PATIENTS_READ,
  PERMISSIONS.ADMIN_USERS_READ,
]).use(denyPatientPortalOnly());
const writePayerProcedure = adminProcedure(PERMISSIONS.ADMIN_USERS_MANAGE);

/**
 * El código del pagador es su código EAPB, y es lo que viaja en el RIPS. Si
 * aquí entra un código inventado, el error no aparece al crear el pagador
 * sino meses después, cuando el ministerio rechaza el archivo. Se valida
 * contra el catálogo oficial `CodigoEAPByNit` de SISPRO al escribir.
 *
 * Solo aplica a pagadores del sistema de salud: un particular o una póliza
 * internacional no tienen código EAPB y no deben bloquearse por esto.
 *
 * `payerType` se mantiene como `z.string()` a propósito (no enum cerrado):
 * la UI ofrece valores fuera del sistema de salud (`IPS`, `SOAT`,
 * `plan_complementario`, `otro`) y conviven mayúsculas/minúsculas (`EPS` vs
 * `eps`, seed con `prepaid`). Un enum cerrado los bloquearía; la puerta es el
 * `EAPB_PAYER_TYPES` de abajo, que decide si el código debe existir en SISPRO.
 */
const EAPB_PAYER_TYPES = new Set(["eps", "eapb", "arl", "ccf", "entidad"]);

async function assertPayerCodeIsValid(
  db: Db,
  input: { code: string; payerType: string }
): Promise<void> {
  if (!EAPB_PAYER_TYPES.has(input.payerType.toLowerCase())) {
    return;
  }

  try {
    await validateRipsCode(db, RIPS_TABLE_NAMES.eapb, input.code);
  } catch {
    throw new ORPCError("BAD_REQUEST", {
      message: `El código «${input.code}» no existe en el catálogo EAPB de SISPRO. Búsquelo con el selector o corrija el tipo de pagador si no es una entidad del sistema de salud. Si el código es correcto, sincronice los catálogos SISPRO (Catálogos › Sincronizar) antes de reintentar.`,
    });
  }
}

/**
 * Quita los comodines de LIKE del input del usuario (misma regla que
 * `patients.checkDuplicates`: SQLite LIKE no tiene carácter de escape por
 * defecto, así que escapar no funciona — se sanea).
 */
function stripLikeWildcards(value: string): string {
  return value.replace(/[%_\\]/g, "");
}

const nonEmptyStringSchema = z.string().min(1);

const payerSchema = z.object({
  code: z.string(),
  id: z.string(),
  name: z.string(),
  payerType: z.string(),
  status: z.string(),
});

const createPayerSchema = z.object({
  code: nonEmptyStringSchema,
  name: nonEmptyStringSchema,
  payerType: nonEmptyStringSchema,
  status: nonEmptyStringSchema.default("active"),
});

const listPayersSchema = z.object({
  limit: z.number().int().min(1).max(100).default(25),
  offset: z.number().int().min(0).default(0),
  search: z.string().min(1).optional(),
  sortDirection: z.enum(["asc", "desc"]).default("asc"),
  status: z.string().min(1).optional(),
});

const updatePayerSchema = z.object({
  code: nonEmptyStringSchema,
  id: nonEmptyStringSchema,
  name: nonEmptyStringSchema,
  payerType: nonEmptyStringSchema,
  status: nonEmptyStringSchema,
});

const getByIdSchema = z.object({
  id: nonEmptyStringSchema,
});

const deleteByIdSchema = z.object({
  id: nonEmptyStringSchema,
});

const listResponseSchema = z.object({
  items: z.array(payerSchema),
  limit: z.number(),
  offset: z.number(),
  total: z.number(),
});

function throwCreateError(recordName: string): never {
  throw new ORPCError("INTERNAL_SERVER_ERROR", {
    message: `Failed to create ${recordName}.`,
  });
}

const createPayerProcedure = writePayerProcedure
  .input(createPayerSchema)
  .output(payerSchema)
  .handler(async ({ context, input }) => {
    await assertPayerCodeIsValid(context.db, input);

    const [created] = await context.db
      .insert(payer)
      .values({
        ...input,
        id: crypto.randomUUID(),
      })
      .returning();

    if (!created) {
      throwCreateError("payer");
    }

    recordAuditEventSafe(context, {
      actionCode: "payers.payer_create",
      entityId: created.id,
      entityType: "payer",
      resultCode: "success",
    });

    return created;
  });

const getPayerProcedure = readPayerProcedure
  .input(getByIdSchema)
  .output(payerSchema)
  .handler(async ({ context, input }) => {
    const [found] = await context.db
      .select()
      .from(payer)
      .where(eq(payer.id, input.id))
      .limit(1);

    if (!found) {
      throw new ORPCError("NOT_FOUND", {
        message: "Payer not found.",
      });
    }

    return found;
  });

const listPayersProcedure = readPayerProcedure
  .input(listPayersSchema)
  .output(listResponseSchema)
  .handler(async ({ context, input }) => {
    const filters = [
      input.status ? eq(payer.status, input.status) : undefined,
      input.search
        ? or(
            like(payer.name, `%${input.search}%`),
            like(payer.code, `%${input.search}%`),
            like(payer.payerType, `%${input.search}%`)
          )
        : undefined,
    ].filter((filter) => filter !== undefined);

    const where = filters.length > 0 ? and(...filters) : undefined;
    const orderBy =
      input.sortDirection === "asc" ? asc(payer.name) : desc(payer.name);

    const [items, totalRows] = await Promise.all([
      context.db
        .select()
        .from(payer)
        .where(where)
        .orderBy(orderBy)
        .limit(input.limit)
        .offset(input.offset),
      context.db.select({ value: count() }).from(payer).where(where),
    ]);

    return {
      items,
      limit: input.limit,
      offset: input.offset,
      total: totalRows.at(0)?.value ?? 0,
    };
  });

const updatePayerProcedure = writePayerProcedure
  .input(updatePayerSchema)
  .output(payerSchema)
  .handler(async ({ context, input }) => {
    const { id, ...values } = input;
    await assertPayerCodeIsValid(context.db, values);

    const [updated] = await context.db
      .update(payer)
      .set(values)
      .where(eq(payer.id, id))
      .returning();

    if (!updated) {
      throw new ORPCError("NOT_FOUND", {
        message: "Payer not found.",
      });
    }

    recordAuditEventSafe(context, {
      actionCode: "payers.payer_update",
      entityId: updated.id,
      entityType: "payer",
      resultCode: "success",
    });

    return updated;
  });

const searchEapbSchema = z.object({
  limit: z.number().int().min(1).max(50).default(20),
  search: z.string().min(2).max(100),
});

const eapbOptionSchema = z.object({
  code: z.string(),
  name: z.string(),
  nit: z.string().nullable(),
});

/**
 * Busca en el catálogo EAPB de SISPRO por código o razón social, para elegir
 * la entidad en vez de teclear el código de memoria (origen de los rechazos
 * del RIPS). Solo lectura del catálogo de referencia: sin PHI.
 */
const searchEapbProcedure = readPayerProcedure
  .input(searchEapbSchema)
  .output(z.object({ items: z.array(eapbOptionSchema) }))
  .handler(async ({ context, input }) => {
    const cleaned = stripLikeWildcards(input.search.trim()).toUpperCase();
    if (!cleaned) {
      return { items: [] };
    }
    const term = `%${cleaned}%`;

    const rows = await context.db
      .select({
        code: ripsReferenceEntry.code,
        extraData: ripsReferenceEntry.extraData,
        name: ripsReferenceEntry.name,
      })
      .from(ripsReferenceEntry)
      .where(
        and(
          eq(ripsReferenceEntry.tableName, RIPS_TABLE_NAMES.eapb),
          eq(ripsReferenceEntry.enabled, true),
          or(
            like(ripsReferenceEntry.code, term),
            like(ripsReferenceEntry.name, term)
          )
        )
      )
      .orderBy(asc(ripsReferenceEntry.code))
      .limit(input.limit);

    return {
      items: rows.map((row) => ({
        code: row.code,
        name: row.name,
        nit: readEapbNit(row.extraData),
      })),
    };
  });

/** El NIT viaja en `Extra_V` («NIT-DV») dentro del `extra_data` de SISPRO. */
function readEapbNit(extraData: unknown): string | null {
  if (!extraData || typeof extraData !== "object") {
    return null;
  }
  const value = (extraData as Record<string, unknown>).Extra_V;
  return typeof value === "string" && value.length > 0 ? value : null;
}

const deletePayerProcedure = writePayerProcedure
  .input(deleteByIdSchema)
  .output(z.boolean())
  .handler(async ({ context, input }) => {
    const [existing] = await context.db
      .select()
      .from(payer)
      .where(eq(payer.id, input.id))
      .limit(1);
    if (!existing) {
      throw new ORPCError("NOT_FOUND", {
        message: "Payer not found.",
      });
    }
    await context.db.delete(payer).where(eq(payer.id, input.id));

    recordAuditEventSafe(context, {
      actionCode: "payers.payer_delete",
      entityId: input.id,
      entityType: "payer",
      resultCode: "success",
    });

    return true;
  });

export interface PayersRouter extends Record<string, AnyRouter> {
  create: typeof createPayerProcedure;
  delete: typeof deletePayerProcedure;
  get: typeof getPayerProcedure;
  list: typeof listPayersProcedure;
  searchEapb: typeof searchEapbProcedure;
  update: typeof updatePayerProcedure;
}

export const payersRouter: PayersRouter = {
  create: createPayerProcedure,
  delete: deletePayerProcedure,
  get: getPayerProcedure,
  list: listPayersProcedure,
  searchEapb: searchEapbProcedure,
  update: updatePayerProcedure,
};
