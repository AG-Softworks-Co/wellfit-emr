import { payer } from "@ibt-his-platform/db/schema/clinical";
import type { AnyRouter } from "@orpc/server";
import { ORPCError } from "@orpc/server";
import { and, asc, count, desc, eq, like, or } from "drizzle-orm";
import { z } from "zod";

import {
  isKnownFinancingScheme,
  listFinancingSchemes,
} from "../master-data/demographics";
import { PERMISSIONS } from "../security/permissions";
import { permissionProcedure } from "../security/procedures";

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
 * El financiador se comprueba contra el catalogo peruano de financiamiento.
 *
 * Antes se validaba contra **EAPB de SISPRO**, que es el registro colombiano de
 * aseguradoras: un HIS peruano exigia que su EPS existiera en el padron de otro
 * pais. Ahora se coteja contra los esquemas declarados —SIS, EsSalud, EPS,
 * FF.AA., particular— que es lo que de verdad financia una atencion en Peru.
 *
 * **Lo que falta y se declara:** el padron oficial de IAFAS de SUSALUD, con el
 * codigo de cada aseguradora. Sin el no se puede exigir un codigo institucional,
 * asi que se comprueba el **esquema** y no la entidad. Ver GAP-FIN-001.
 */
function assertPayerCodeIsValid(input: {
  code: string;
  payerType: string;
}): void {
  // Un particular o una poliza internacional no pertenecen a ningun esquema
  // del sistema de salud y no deben bloquearse por esto.
  if (input.payerType.toLowerCase() === "out_of_pocket") {
    return;
  }

  if (isKnownFinancingScheme(input.code)) {
    return;
  }

  throw new ORPCError("BAD_REQUEST", {
    message: `El código «${input.code}» no es un esquema de financiamiento declarado. Los declarados son ${listFinancingSchemes()
      .map((scheme) => scheme.code)
      .join(
        ", "
      )}. El padrón de IAFAS de SUSALUD, que permitiría exigir el código de cada aseguradora, sigue pendiente (GAP-FIN-001).`,
  });
}

const createPayerProcedure = permissionProcedure(PERMISSIONS.FACILITIES_WRITE)
  .input(createPayerSchema)
  .output(payerSchema)
  .handler(async ({ context, input }) => {
    assertPayerCodeIsValid(input);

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
    assertPayerCodeIsValid(values);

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

const searchFinancingSchema = z.object({
  limit: z.number().int().min(1).max(50).default(20),
  search: z.string().min(2),
});

const financingOptionSchema = z.object({
  code: z.string(),
  financier: z.string(),
  name: z.string(),
});

/**
 * Ofrece los esquemas de financiamiento peruanos para elegir en vez de teclear.
 *
 * Sustituye a la busqueda en el catalogo EAPB de SISPRO. La lista es corta a
 * proposito —son esquemas, no aseguradoras— porque el padron de IAFAS que
 * enumeraria a cada EPS por su codigo no esta disponible (GAP-FIN-001).
 */
const searchFinancingProcedure = permissionProcedure(
  PERMISSIONS.FACILITIES_READ
)
  .input(searchFinancingSchema)
  .output(z.object({ items: z.array(financingOptionSchema) }))
  .handler(({ input }) => {
    const term = input.search.trim().toUpperCase();
    const items = listFinancingSchemes()
      .filter(
        (scheme) =>
          scheme.code.toUpperCase().includes(term) ||
          scheme.display_name.toUpperCase().includes(term)
      )
      .slice(0, input.limit)
      .map((scheme) => ({
        code: scheme.code,
        financier: scheme.financier,
        name: scheme.display_name,
      }));

    return { items };
  });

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
  searchFinancing: typeof searchFinancingProcedure;
  update: typeof updatePayerProcedure;
}

export const payersRouter: PayersRouter = {
  create: createPayerProcedure,
  delete: deletePayerProcedure,
  get: getPayerProcedure,
  list: listPayersProcedure,
  searchFinancing: searchFinancingProcedure,
  update: updatePayerProcedure,
};
