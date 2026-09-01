import { payer } from "@ibt-his-platform/db/schema/clinical";
import { ripsReferenceEntry } from "@ibt-his-platform/db/schema/rips-reference";
import type { AnyRouter } from "@orpc/server";
import { ORPCError } from "@orpc/server";
import { and, asc, count, desc, eq, like, or } from "drizzle-orm";
import { z } from "zod";

import { PERMISSIONS } from "../security/permissions";
import { permissionProcedure } from "../security/procedures";
import {
  RIPS_TABLE_NAMES,
  validateRipsCode,
} from "../services/rips-validation";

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

/**
 * El codigo del pagador es su codigo EAPB, y es lo que viaja en el RIPS. Si
 * aqui entra un codigo inventado, el error no aparece al crear el pagador sino
 * meses despues, cuando el ministerio rechaza el archivo. Se valida contra el
 * catalogo oficial de SISPRO en el momento de escribirlo.
 *
 * Solo aplica a pagadores del sistema de salud: un particular o una poliza
 * internacional no tienen codigo EAPB y no deben bloquearse por esto.
 */
const EAPB_PAYER_TYPES = new Set(["eps", "eapb", "arl", "ccf", "entidad"]);

async function assertPayerCodeIsValid(
  db: Parameters<typeof validateRipsCode>[0],
  input: { code: string; payerType: string }
): Promise<void> {
  if (!EAPB_PAYER_TYPES.has(input.payerType.toLowerCase())) {
    return;
  }

  try {
    await validateRipsCode(db, RIPS_TABLE_NAMES.eapb, input.code);
  } catch {
    throw new ORPCError("BAD_REQUEST", {
      message: `El código «${input.code}» no existe en el catálogo EAPB de SISPRO. Búsquelo con el selector o corrija el tipo de pagador si no es una entidad del sistema de salud.`,
    });
  }
}

const createPayerProcedure = permissionProcedure(PERMISSIONS.FACILITIES_WRITE)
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

    return created ?? throwCreateError("payer");
  });

const getPayerProcedure = permissionProcedure(PERMISSIONS.FACILITIES_READ)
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

const listPayersProcedure = permissionProcedure(PERMISSIONS.FACILITIES_READ)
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

const updatePayerProcedure = permissionProcedure(PERMISSIONS.FACILITIES_WRITE)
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

    return updated;
  });

const searchEapbSchema = z.object({
  limit: z.number().int().min(1).max(50).default(20),
  search: z.string().min(2),
});

const eapbOptionSchema = z.object({
  code: z.string(),
  name: z.string(),
  nit: z.string().nullable(),
});

/**
 * Busca en el catalogo EAPB de SISPRO por codigo o razon social. Sirve para
 * que el usuario elija la entidad en vez de teclear el codigo de memoria, que
 * es de donde salen los rechazos del RIPS.
 */
const searchEapbProcedure = permissionProcedure(PERMISSIONS.FACILITIES_READ)
  .input(searchEapbSchema)
  .output(z.object({ items: z.array(eapbOptionSchema) }))
  .handler(async ({ context, input }) => {
    const term = `%${input.search.trim().toUpperCase()}%`;

    const rows = await context.db
      .select({
        code: ripsReferenceEntry.code,
        name: ripsReferenceEntry.name,
        extraData: ripsReferenceEntry.extraData,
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
        nit: readNit(row.extraData),
      })),
    };
  });

/** El NIT viaja en `Extra_V` («NIT-DV») dentro del `extra_data` de SISPRO. */
function readNit(extraData: unknown): string | null {
  if (!extraData || typeof extraData !== "object") {
    return null;
  }
  const value = (extraData as Record<string, unknown>).Extra_V;
  return typeof value === "string" && value.length > 0 ? value : null;
}

const deletePayerProcedure = permissionProcedure(PERMISSIONS.FACILITIES_WRITE)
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
