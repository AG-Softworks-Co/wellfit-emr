import {
  consentRecord,
  dataDisclosureAuthorization,
} from "@ibt-his-platform/db/schema/clinical";
import type { AnyRouter } from "@orpc/server";
import { ORPCError } from "@orpc/server";
import { and, asc, count, desc, eq } from "drizzle-orm";
import { z } from "zod";

import { requirePatientAccess } from "../security/authorize";
import { PERMISSIONS } from "../security/permissions";
import {
  patientScopedProcedure,
  permissionProcedure,
} from "../security/procedures";

const nonEmptyStringSchema = z.string().min(1);
const optionalNullableStringSchema = z.string().min(1).nullable().optional();
const optionalDateSchema = z.coerce.date().nullable().optional();

const consentSchema = z.object({
  consentType: z.string(),
  decision: z.string(),
  documentVersionId: z.string().nullable(),
  encounterId: z.string().nullable(),
  expiresAt: z.date().nullable(),
  grantedByPersonName: z.string(),
  id: z.string(),
  patientId: z.string(),
  procedureCode: z.string().nullable(),
  representativeRelationship: z.string().nullable(),
  revokedAt: z.date().nullable(),
  signedAt: z.date(),
});

const createConsentSchema = z.object({
  consentType: nonEmptyStringSchema,
  decision: nonEmptyStringSchema,
  documentVersionId: optionalNullableStringSchema,
  encounterId: optionalNullableStringSchema,
  expiresAt: optionalDateSchema,
  grantedByPersonName: nonEmptyStringSchema,
  patientId: nonEmptyStringSchema,
  procedureCode: optionalNullableStringSchema,
  representativeRelationship: optionalNullableStringSchema,
  signedAt: z.coerce.date(),
});

const listConsentsSchema = z.object({
  encounterId: z.string().min(1).optional(),
  limit: z.number().int().min(1).max(100).default(25),
  offset: z.number().int().min(0).default(0),
  patientId: nonEmptyStringSchema,
  sortDirection: z.enum(["asc", "desc"]).default("desc"),
});

const revokeConsentSchema = z.object({
  id: nonEmptyStringSchema,
  revokedAt: z.coerce.date(),
});

const dataDisclosureSchema = z.object({
  expiresAt: z.date().nullable(),
  grantedAt: z.date(),
  id: z.string(),
  legalBasis: z.string(),
  patientId: z.string(),
  purposeCode: z.string(),
  revokedAt: z.date().nullable(),
  scopeJson: z.record(z.string(), z.any()),
  thirdPartyName: z.string(),
});

const createDataDisclosureSchema = z.object({
  expiresAt: optionalDateSchema,
  grantedAt: z.coerce.date(),
  legalBasis: nonEmptyStringSchema,
  patientId: nonEmptyStringSchema,
  purposeCode: nonEmptyStringSchema,
  scopeJson: z.record(z.string(), z.any()),
  thirdPartyName: nonEmptyStringSchema,
});

const listDataDisclosuresSchema = z.object({
  limit: z.number().int().min(1).max(100).default(25),
  offset: z.number().int().min(0).default(0),
  patientId: nonEmptyStringSchema,
  sortDirection: z.enum(["asc", "desc"]).default("desc"),
});

const revokeDataDisclosureSchema = z.object({
  id: nonEmptyStringSchema,
  revokedAt: z.coerce.date(),
});

const listConsentsResponseSchema = z.object({
  items: z.array(consentSchema),
  limit: z.number(),
  offset: z.number(),
  total: z.number(),
});

const listDataDisclosuresResponseSchema = z.object({
  items: z.array(dataDisclosureSchema),
  limit: z.number(),
  offset: z.number(),
  total: z.number(),
});

function throwCreateError(recordName: string): never {
  throw new ORPCError("INTERNAL_SERVER_ERROR", {
    message: `Failed to create ${recordName}.`,
  });
}

const createConsentProcedure = permissionProcedure(PERMISSIONS.PATIENTS_WRITE)
  .input(createConsentSchema)
  .use(
    patientScopedProcedure(
      PERMISSIONS.PATIENTS_WRITE,
      (input) => (input as z.infer<typeof createConsentSchema>).patientId
    )
  )
  .output(consentSchema)
  .handler(async ({ context, input }) => {
    const [created] = await context.db
      .insert(consentRecord)
      .values({
        ...input,
        id: crypto.randomUUID(),
      })
      .returning();

    return created ?? throwCreateError("consent record");
  });

const listConsentsProcedure = permissionProcedure(PERMISSIONS.PATIENTS_READ)
  .input(listConsentsSchema)
  .use(
    patientScopedProcedure(
      PERMISSIONS.PATIENTS_READ,
      (input) => (input as z.infer<typeof listConsentsSchema>).patientId
    )
  )
  .output(listConsentsResponseSchema)
  .handler(async ({ context, input }) => {
    const filters = [
      eq(consentRecord.patientId, input.patientId),
      input.encounterId
        ? eq(consentRecord.encounterId, input.encounterId)
        : undefined,
    ].filter((f) => f !== undefined);

    const where = filters.length > 0 ? and(...filters) : undefined;
    const orderBy =
      input.sortDirection === "asc"
        ? asc(consentRecord.signedAt)
        : desc(consentRecord.signedAt);

    const [items, totalRows] = await Promise.all([
      context.db
        .select()
        .from(consentRecord)
        .where(where)
        .orderBy(orderBy)
        .limit(input.limit)
        .offset(input.offset),
      context.db.select({ value: count() }).from(consentRecord).where(where),
    ]);

    return {
      items,
      limit: input.limit,
      offset: input.offset,
      total: totalRows.at(0)?.value ?? 0,
    };
  });

const revokeConsentProcedure = permissionProcedure(PERMISSIONS.PATIENTS_WRITE)
  .input(revokeConsentSchema)
  .output(consentSchema)
  .handler(async ({ context, input }) => {
    const [existing] = await context.db
      .select()
      .from(consentRecord)
      .where(eq(consentRecord.id, input.id))
      .limit(1);

    if (!existing) {
      throw new ORPCError("NOT_FOUND", {
        message: "Consent record not found.",
      });
    }

    await requirePatientAccess(context, existing.patientId, "write");

    const [updated] = await context.db
      .update(consentRecord)
      .set({ revokedAt: input.revokedAt })
      .where(eq(consentRecord.id, input.id))
      .returning();

    return updated ?? throwCreateError("consent record");
  });

const createDataDisclosureProcedure = permissionProcedure(
  PERMISSIONS.PATIENTS_WRITE
)
  .input(createDataDisclosureSchema)
  .use(
    patientScopedProcedure(
      PERMISSIONS.PATIENTS_WRITE,
      (input) => (input as z.infer<typeof createDataDisclosureSchema>).patientId
    )
  )
  .output(dataDisclosureSchema)
  .handler(async ({ context, input }) => {
    const [created] = await context.db
      .insert(dataDisclosureAuthorization)
      .values({
        ...input,
        id: crypto.randomUUID(),
      })
      .returning();

    return created ?? throwCreateError("data disclosure authorization");
  });

const listDataDisclosuresProcedure = permissionProcedure(
  PERMISSIONS.PATIENTS_READ
)
  .input(listDataDisclosuresSchema)
  .use(
    patientScopedProcedure(
      PERMISSIONS.PATIENTS_READ,
      (input) => (input as z.infer<typeof listDataDisclosuresSchema>).patientId
    )
  )
  .output(listDataDisclosuresResponseSchema)
  .handler(async ({ context, input }) => {
    const where = eq(dataDisclosureAuthorization.patientId, input.patientId);
    const orderBy =
      input.sortDirection === "asc"
        ? asc(dataDisclosureAuthorization.grantedAt)
        : desc(dataDisclosureAuthorization.grantedAt);

    const [items, totalRows] = await Promise.all([
      context.db
        .select()
        .from(dataDisclosureAuthorization)
        .where(where)
        .orderBy(orderBy)
        .limit(input.limit)
        .offset(input.offset),
      context.db
        .select({ value: count() })
        .from(dataDisclosureAuthorization)
        .where(where),
    ]);

    return {
      items,
      limit: input.limit,
      offset: input.offset,
      total: totalRows.at(0)?.value ?? 0,
    };
  });

const revokeDataDisclosureProcedure = permissionProcedure(
  PERMISSIONS.PATIENTS_WRITE
)
  .input(revokeDataDisclosureSchema)
  .output(dataDisclosureSchema)
  .handler(async ({ context, input }) => {
    const [existing] = await context.db
      .select()
      .from(dataDisclosureAuthorization)
      .where(eq(dataDisclosureAuthorization.id, input.id))
      .limit(1);

    if (!existing) {
      throw new ORPCError("NOT_FOUND", {
        message: "Data disclosure authorization not found.",
      });
    }

    await requirePatientAccess(context, existing.patientId, "write");

    const [updated] = await context.db
      .update(dataDisclosureAuthorization)
      .set({ revokedAt: input.revokedAt })
      .where(eq(dataDisclosureAuthorization.id, input.id))
      .returning();

    return updated ?? throwCreateError("data disclosure authorization");
  });

const deleteByIdSchema = z.object({
  id: nonEmptyStringSchema,
});

const getConsentProcedure = permissionProcedure(PERMISSIONS.PATIENTS_READ)
  .input(deleteByIdSchema)
  .output(consentSchema)
  .handler(async ({ context, input }) => {
    const [found] = await context.db
      .select()
      .from(consentRecord)
      .where(eq(consentRecord.id, input.id))
      .limit(1);
    if (!found) {
      throw new ORPCError("NOT_FOUND", {
        message: "Consent record not found.",
      });
    }

    await requirePatientAccess(context, found.patientId, "read");

    return found;
  });

const getDataDisclosureProcedure = permissionProcedure(
  PERMISSIONS.PATIENTS_READ
)
  .input(deleteByIdSchema)
  .output(dataDisclosureSchema)
  .handler(async ({ context, input }) => {
    const [found] = await context.db
      .select()
      .from(dataDisclosureAuthorization)
      .where(eq(dataDisclosureAuthorization.id, input.id))
      .limit(1);
    if (!found) {
      throw new ORPCError("NOT_FOUND", {
        message: "Data disclosure authorization not found.",
      });
    }

    await requirePatientAccess(context, found.patientId, "read");

    return found;
  });

const deleteConsentProcedure = permissionProcedure(PERMISSIONS.PATIENTS_WRITE)
  .input(deleteByIdSchema)
  .output(z.boolean())
  .handler(async ({ context, input }) => {
    const [existing] = await context.db
      .select()
      .from(consentRecord)
      .where(eq(consentRecord.id, input.id))
      .limit(1);
    if (!existing) {
      throw new ORPCError("NOT_FOUND", {
        message: "Consent record not found.",
      });
    }

    await requirePatientAccess(context, existing.patientId, "write");

    await context.db
      .delete(consentRecord)
      .where(eq(consentRecord.id, input.id));
    return true;
  });

const deleteDataDisclosureProcedure = permissionProcedure(
  PERMISSIONS.PATIENTS_WRITE
)
  .input(deleteByIdSchema)
  .output(z.boolean())
  .handler(async ({ context, input }) => {
    const [existing] = await context.db
      .select()
      .from(dataDisclosureAuthorization)
      .where(eq(dataDisclosureAuthorization.id, input.id))
      .limit(1);
    if (!existing) {
      throw new ORPCError("NOT_FOUND", {
        message: "Data disclosure authorization not found.",
      });
    }

    await requirePatientAccess(context, existing.patientId, "write");

    await context.db
      .delete(dataDisclosureAuthorization)
      .where(eq(dataDisclosureAuthorization.id, input.id));
    return true;
  });

export interface ConsentsRouter extends Record<string, AnyRouter> {
  createConsent: typeof createConsentProcedure;
  createDataDisclosure: typeof createDataDisclosureProcedure;
  deleteConsent: typeof deleteConsentProcedure;
  deleteDataDisclosure: typeof deleteDataDisclosureProcedure;
  getConsent: typeof getConsentProcedure;
  getDataDisclosure: typeof getDataDisclosureProcedure;
  listConsents: typeof listConsentsProcedure;
  listDataDisclosures: typeof listDataDisclosuresProcedure;
  revokeConsent: typeof revokeConsentProcedure;
  revokeDataDisclosure: typeof revokeDataDisclosureProcedure;
}

export const consentsRouter: ConsentsRouter = {
  createConsent: createConsentProcedure,
  createDataDisclosure: createDataDisclosureProcedure,
  deleteConsent: deleteConsentProcedure,
  deleteDataDisclosure: deleteDataDisclosureProcedure,
  getConsent: getConsentProcedure,
  getDataDisclosure: getDataDisclosureProcedure,
  listConsents: listConsentsProcedure,
  listDataDisclosures: listDataDisclosuresProcedure,
  revokeConsent: revokeConsentProcedure,
  revokeDataDisclosure: revokeDataDisclosureProcedure,
};
