import { encounter, ihceBundle } from "@ibt-his-platform/db/schema/clinical";
import type { AnyRouter } from "@orpc/server";
import { ORPCError } from "@orpc/server";
import { and, asc, count, desc, eq } from "drizzle-orm";
import { z } from "zod";

import { recordAuthorizationSuccess } from "../security/audit";
import { requireEncounterAccess } from "../security/authorize";
import { requireMfaForPrivilegedAction } from "../security/mfa-policy";
import { PERMISSIONS } from "../security/permissions";
import { permissionProcedure } from "../security/procedures";

const nonEmptyStringSchema = z.string().min(1);
const optionalNullableStringSchema = z.string().min(1).nullable().optional();
const optionalDateSchema = z.coerce.date().nullable().optional();

const ihceBundleSchema = z.object({
  bundleJson: z.record(z.string(), z.any()),
  bundleType: z.string(),
  encounterId: z.string(),
  generatedAt: z.date(),
  id: z.string(),
  responseCode: z.string().nullable(),
  sentAt: z.date().nullable(),
  status: z.string(),
  vidaCode: z.string().nullable(),
});

const createIhceBundleSchema = z.object({
  bundleJson: z.record(z.string(), z.any()),
  bundleType: nonEmptyStringSchema,
  encounterId: nonEmptyStringSchema,
  generatedAt: z.coerce.date(),
  responseCode: optionalNullableStringSchema,
  sentAt: optionalDateSchema,
  status: nonEmptyStringSchema.default("generated"),
  vidaCode: optionalNullableStringSchema,
});

const listIhceBundlesSchema = z.object({
  encounterId: z.string().min(1).optional(),
  limit: z.number().int().min(1).max(100).default(25),
  offset: z.number().int().min(0).default(0),
  sortBy: z.enum(["generatedAt"]).default("generatedAt"),
  sortDirection: z.enum(["asc", "desc"]).default("desc"),
  status: z.string().min(1).optional(),
});

const listResponseSchema = z.object({
  items: z.array(ihceBundleSchema),
  limit: z.number(),
  offset: z.number(),
  total: z.number(),
});

function throwCreateError(recordName: string): never {
  throw new ORPCError("INTERNAL_SERVER_ERROR", {
    message: `Failed to create ${recordName}.`,
  });
}

const createIhceBundleProcedure = permissionProcedure(PERMISSIONS.IHCE_EXPORT)
  .input(createIhceBundleSchema)
  .output(ihceBundleSchema)
  .handler(async ({ context, input }) => {
    await requireMfaForPrivilegedAction(context, {
      permission: PERMISSIONS.IHCE_EXPORT,
    });
    await requireEncounterAccess(context, input.encounterId, "write");

    const [foundEncounter] = await context.db
      .select({
        encounterType: encounter.encounterType,
        patientId: encounter.patientId,
      })
      .from(encounter)
      .where(eq(encounter.id, input.encounterId))
      .limit(1);

    if (!foundEncounter) {
      throw new ORPCError("NOT_FOUND", {
        message: "Encounter not found.",
      });
    }

    if (foundEncounter.encounterType === "documentary") {
      throw new ORPCError("BAD_REQUEST", {
        message: "Los encuentros documentales no generan bundles IHCE/RDA.",
      });
    }

    const [created] = await context.db
      .insert(ihceBundle)
      .values({
        ...input,
        id: crypto.randomUUID(),
      })
      .returning();

    const bundle = created ?? throwCreateError("IHCE bundle");

    recordAuthorizationSuccess(context, PERMISSIONS.IHCE_EXPORT, {
      entityType: "ihce_bundle",
      entityId: bundle.id,
      patientId: foundEncounter.patientId,
      encounterId: input.encounterId,
    });

    return bundle;
  });

const listIhceBundlesProcedure = permissionProcedure(PERMISSIONS.IHCE_READ)
  .input(listIhceBundlesSchema)
  .output(listResponseSchema)
  .handler(async ({ context, input }) => {
    if (!input.encounterId) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Provide encounterId.",
      });
    }

    await requireEncounterAccess(context, input.encounterId, "read");

    const filters = [
      eq(ihceBundle.encounterId, input.encounterId),
      input.status ? eq(ihceBundle.status, input.status) : undefined,
    ].filter((filter) => filter !== undefined);

    const where = and(...filters);
    const orderBy =
      input.sortDirection === "asc"
        ? asc(ihceBundle.generatedAt)
        : desc(ihceBundle.generatedAt);

    const [items, totalRows] = await Promise.all([
      context.db
        .select()
        .from(ihceBundle)
        .where(where)
        .orderBy(orderBy)
        .limit(input.limit)
        .offset(input.offset),
      context.db.select({ value: count() }).from(ihceBundle).where(where),
    ]);

    const result = {
      items,
      limit: input.limit,
      offset: input.offset,
      total: totalRows.at(0)?.value ?? 0,
    };

    recordAuthorizationSuccess(context, PERMISSIONS.IHCE_READ, {
      entityType: "ihce_bundle",
      entityId: input.encounterId,
      encounterId: input.encounterId,
    });

    return result;
  });

const getByIdSchema = z.object({
  id: nonEmptyStringSchema,
});

const getIhceBundleProcedure = permissionProcedure(PERMISSIONS.IHCE_READ)
  .input(getByIdSchema)
  .output(ihceBundleSchema)
  .handler(async ({ context, input }) => {
    const [found] = await context.db
      .select()
      .from(ihceBundle)
      .where(eq(ihceBundle.id, input.id))
      .limit(1);

    if (!found) {
      throw new ORPCError("NOT_FOUND", {
        message: "IHCE bundle not found.",
      });
    }

    await requireEncounterAccess(context, found.encounterId, "read");

    const [scopedEncounter] = await context.db
      .select({ patientId: encounter.patientId })
      .from(encounter)
      .where(eq(encounter.id, found.encounterId))
      .limit(1);

    recordAuthorizationSuccess(context, PERMISSIONS.IHCE_READ, {
      entityType: "ihce_bundle",
      entityId: found.id,
      patientId: scopedEncounter?.patientId ?? null,
      encounterId: found.encounterId,
    });

    return found;
  });

const deleteIhceBundleProcedure = permissionProcedure(PERMISSIONS.IHCE_EXPORT)
  .input(getByIdSchema)
  .output(z.boolean())
  .handler(async ({ context, input }) => {
    const [existing] = await context.db
      .select()
      .from(ihceBundle)
      .where(eq(ihceBundle.id, input.id))
      .limit(1);
    if (!existing) {
      throw new ORPCError("NOT_FOUND", { message: "IHCE bundle not found." });
    }

    await requireEncounterAccess(context, existing.encounterId, "write");

    await context.db.delete(ihceBundle).where(eq(ihceBundle.id, input.id));

    recordAuthorizationSuccess(context, PERMISSIONS.IHCE_EXPORT, {
      entityType: "ihce_bundle",
      entityId: existing.id,
      encounterId: existing.encounterId,
    });

    return true;
  });

export interface IhceBundlesRouter extends Record<string, AnyRouter> {
  create: typeof createIhceBundleProcedure;
  delete: typeof deleteIhceBundleProcedure;
  get: typeof getIhceBundleProcedure;
  list: typeof listIhceBundlesProcedure;
}

export const ihceBundlesRouter: IhceBundlesRouter = {
  create: createIhceBundleProcedure,
  delete: deleteIhceBundleProcedure,
  get: getIhceBundleProcedure,
  list: listIhceBundlesProcedure,
};
