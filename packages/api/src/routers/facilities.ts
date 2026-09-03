import {
  organization,
  practitioner,
  serviceUnit,
  site,
} from "@ibt-his-platform/db/schema/clinical";
import type { AnyRouter } from "@orpc/server";
import { ORPCError } from "@orpc/server";
import { and, asc, count, desc, eq, like, or } from "drizzle-orm";
import { z } from "zod";

import { PERMISSIONS } from "../security/permissions";
import { permissionProcedure } from "../security/procedures";

const nonEmptyStringSchema = z.string().min(1);
const optionalNullableStringSchema = z.string().min(1).nullable().optional();

const organizationSchema = z.object({
  createdAt: z.date(),
  id: z.string(),
  name: z.string(),
  repsCode: z.string().nullable(),
  status: z.string(),
  taxId: z.string().nullable(),
  updatedAt: z.date(),
});

const siteSchema = z.object({
  address: z.string().nullable(),
  createdAt: z.date(),
  id: z.string(),
  municipalityCode: z.string().nullable(),
  name: z.string(),
  organizationId: z.string(),
  siteCode: z.string(),
  updatedAt: z.date(),
});

const serviceUnitSchema = z.object({
  careSetting: z.string(),
  createdAt: z.date(),
  id: z.string(),
  name: z.string(),
  serviceCode: z.string(),
  siteId: z.string(),
  updatedAt: z.date(),
});

const practitionerSchema = z.object({
  active: z.boolean(),
  createdAt: z.date(),
  documentNumber: z.string(),
  documentType: z.string(),
  fullName: z.string(),
  id: z.string(),
  professionalCollege: z.string().nullable(),
  professionalRegistryNumber: z.string().nullable(),
  updatedAt: z.date(),
});

const createOrganizationSchema = z.object({
  name: nonEmptyStringSchema,
  repsCode: optionalNullableStringSchema,
  status: nonEmptyStringSchema.default("active"),
  taxId: optionalNullableStringSchema,
});

const createSiteSchema = z.object({
  address: optionalNullableStringSchema,
  municipalityCode: optionalNullableStringSchema,
  name: nonEmptyStringSchema,
  organizationId: nonEmptyStringSchema,
  siteCode: nonEmptyStringSchema,
});

const createServiceUnitSchema = z.object({
  careSetting: nonEmptyStringSchema,
  name: nonEmptyStringSchema,
  serviceCode: nonEmptyStringSchema,
  siteId: nonEmptyStringSchema,
});

const createPractitionerSchema = z.object({
  active: z.boolean().default(true),
  documentNumber: nonEmptyStringSchema,
  documentType: nonEmptyStringSchema,
  fullName: nonEmptyStringSchema,
  professionalCollege: optionalNullableStringSchema,
  professionalRegistryNumber: optionalNullableStringSchema,
});

const updateOrganizationSchema = z.object({
  id: nonEmptyStringSchema,
  name: nonEmptyStringSchema.optional(),
  repsCode: optionalNullableStringSchema,
  status: nonEmptyStringSchema.optional(),
  taxId: optionalNullableStringSchema,
});

const updateSiteSchema = z.object({
  id: nonEmptyStringSchema,
  address: optionalNullableStringSchema,
  municipalityCode: optionalNullableStringSchema,
  name: nonEmptyStringSchema.optional(),
  organizationId: nonEmptyStringSchema.optional(),
  siteCode: nonEmptyStringSchema.optional(),
});

const updateServiceUnitSchema = z.object({
  id: nonEmptyStringSchema,
  careSetting: nonEmptyStringSchema.optional(),
  name: nonEmptyStringSchema.optional(),
  serviceCode: nonEmptyStringSchema.optional(),
  siteId: nonEmptyStringSchema.optional(),
});

const updatePractitionerSchema = z.object({
  id: nonEmptyStringSchema,
  active: z.boolean().optional(),
  documentNumber: nonEmptyStringSchema.optional(),
  documentType: nonEmptyStringSchema.optional(),
  fullName: nonEmptyStringSchema.optional(),
  professionalCollege: optionalNullableStringSchema,
  professionalRegistryNumber: optionalNullableStringSchema,
});

const listFacilitiesSchema = z.object({
  limit: z.number().int().min(1).max(100).default(50),
  offset: z.number().int().min(0).default(0),
  search: z.string().min(1).optional(),
  sortDirection: z.enum(["asc", "desc"]).default("asc"),
});

const listSitesSchema = listFacilitiesSchema.extend({
  organizationId: z.string().min(1).optional(),
});

const listServiceUnitsSchema = listFacilitiesSchema.extend({
  siteId: z.string().min(1).optional(),
});

const listOrganizationsResponseSchema = z.object({
  limit: z.number(),
  offset: z.number(),
  organizations: z.array(organizationSchema),
  total: z.number(),
});

const listSitesResponseSchema = z.object({
  limit: z.number(),
  offset: z.number(),
  sites: z.array(siteSchema),
  total: z.number(),
});

const listServiceUnitsResponseSchema = z.object({
  limit: z.number(),
  offset: z.number(),
  serviceUnits: z.array(serviceUnitSchema),
  total: z.number(),
});

const listPractitionersResponseSchema = z.object({
  limit: z.number(),
  offset: z.number(),
  practitioners: z.array(practitionerSchema),
  total: z.number(),
});

function throwCreateError(recordName: string): never {
  throw new ORPCError("INTERNAL_SERVER_ERROR", {
    message: `Failed to create ${recordName}.`,
  });
}

const createOrganizationProcedure = permissionProcedure(
  PERMISSIONS.FACILITIES_WRITE
)
  .input(createOrganizationSchema)
  .output(organizationSchema)
  .handler(async ({ context, input }) => {
    const [createdOrganization] = await context.db
      .insert(organization)
      .values({
        ...input,
        id: crypto.randomUUID(),
      })
      .returning();

    return createdOrganization ?? throwCreateError("organization");
  });

const listOrganizationsProcedure = permissionProcedure(
  PERMISSIONS.FACILITIES_READ
)
  .input(listFacilitiesSchema)
  .output(listOrganizationsResponseSchema)
  .handler(async ({ context, input }) => {
    const where = input.search
      ? or(
          like(organization.name, `%${input.search}%`),
          like(organization.repsCode, `%${input.search}%`),
          like(organization.taxId, `%${input.search}%`)
        )
      : undefined;
    const orderBy =
      input.sortDirection === "asc"
        ? asc(organization.name)
        : desc(organization.name);
    const [organizations, totalRows] = await Promise.all([
      context.db
        .select()
        .from(organization)
        .where(where)
        .orderBy(orderBy)
        .limit(input.limit)
        .offset(input.offset),
      context.db.select({ value: count() }).from(organization).where(where),
    ]);

    return {
      limit: input.limit,
      offset: input.offset,
      organizations,
      total: totalRows.at(0)?.value ?? 0,
    };
  });

const createSiteProcedure = permissionProcedure(PERMISSIONS.FACILITIES_WRITE)
  .input(createSiteSchema)
  .output(siteSchema)
  .handler(async ({ context, input }) => {
    const [createdSite] = await context.db
      .insert(site)
      .values({
        ...input,
        id: crypto.randomUUID(),
      })
      .returning();

    return createdSite ?? throwCreateError("site");
  });

const listSitesProcedure = permissionProcedure(PERMISSIONS.FACILITIES_READ)
  .input(listSitesSchema)
  .output(listSitesResponseSchema)
  .handler(async ({ context, input }) => {
    const filters = [
      input.organizationId
        ? eq(site.organizationId, input.organizationId)
        : undefined,
      input.search
        ? or(
            like(site.name, `%${input.search}%`),
            like(site.siteCode, `%${input.search}%`),
            like(site.address, `%${input.search}%`),
            like(site.municipalityCode, `%${input.search}%`)
          )
        : undefined,
    ].filter((filter) => filter !== undefined);
    const where = filters.length > 0 ? and(...filters) : undefined;
    const orderBy =
      input.sortDirection === "asc" ? asc(site.name) : desc(site.name);
    const [sites, totalRows] = await Promise.all([
      context.db
        .select()
        .from(site)
        .where(where)
        .orderBy(orderBy)
        .limit(input.limit)
        .offset(input.offset),
      context.db.select({ value: count() }).from(site).where(where),
    ]);

    return {
      limit: input.limit,
      offset: input.offset,
      sites,
      total: totalRows.at(0)?.value ?? 0,
    };
  });

const createServiceUnitProcedure = permissionProcedure(
  PERMISSIONS.FACILITIES_WRITE
)
  .input(createServiceUnitSchema)
  .output(serviceUnitSchema)
  .handler(async ({ context, input }) => {
    const [createdServiceUnit] = await context.db
      .insert(serviceUnit)
      .values({
        ...input,
        id: crypto.randomUUID(),
      })
      .returning();

    return createdServiceUnit ?? throwCreateError("service unit");
  });

const listServiceUnitsProcedure = permissionProcedure(
  PERMISSIONS.FACILITIES_READ
)
  .input(listServiceUnitsSchema)
  .output(listServiceUnitsResponseSchema)
  .handler(async ({ context, input }) => {
    const filters = [
      input.siteId ? eq(serviceUnit.siteId, input.siteId) : undefined,
      input.search
        ? or(
            like(serviceUnit.name, `%${input.search}%`),
            like(serviceUnit.serviceCode, `%${input.search}%`),
            like(serviceUnit.careSetting, `%${input.search}%`)
          )
        : undefined,
    ].filter((filter) => filter !== undefined);
    const where = filters.length > 0 ? and(...filters) : undefined;
    const orderBy =
      input.sortDirection === "asc"
        ? asc(serviceUnit.name)
        : desc(serviceUnit.name);
    const [serviceUnits, totalRows] = await Promise.all([
      context.db
        .select()
        .from(serviceUnit)
        .where(where)
        .orderBy(orderBy)
        .limit(input.limit)
        .offset(input.offset),
      context.db.select({ value: count() }).from(serviceUnit).where(where),
    ]);

    return {
      limit: input.limit,
      offset: input.offset,
      serviceUnits,
      total: totalRows.at(0)?.value ?? 0,
    };
  });

const createPractitionerProcedure = permissionProcedure(
  PERMISSIONS.FACILITIES_WRITE
)
  .input(createPractitionerSchema)
  .output(practitionerSchema)
  .handler(async ({ context, input }) => {
    const [createdPractitioner] = await context.db
      .insert(practitioner)
      .values({
        ...input,
        id: crypto.randomUUID(),
      })
      .returning();

    return createdPractitioner ?? throwCreateError("practitioner");
  });

const listPractitionersProcedure = permissionProcedure(
  PERMISSIONS.FACILITIES_READ
)
  .input(listFacilitiesSchema)
  .output(listPractitionersResponseSchema)
  .handler(async ({ context, input }) => {
    const where = input.search
      ? or(
          like(practitioner.fullName, `%${input.search}%`),
          like(practitioner.documentNumber, `%${input.search}%`),
          like(practitioner.professionalRegistryNumber, `%${input.search}%`)
        )
      : undefined;
    const orderBy =
      input.sortDirection === "asc"
        ? asc(practitioner.fullName)
        : desc(practitioner.fullName);
    const [practitioners, totalRows] = await Promise.all([
      context.db
        .select()
        .from(practitioner)
        .where(where)
        .orderBy(orderBy)
        .limit(input.limit)
        .offset(input.offset),
      context.db.select({ value: count() }).from(practitioner).where(where),
    ]);

    return {
      limit: input.limit,
      offset: input.offset,
      practitioners,
      total: totalRows.at(0)?.value ?? 0,
    };
  });

const updateOrganizationProcedure = permissionProcedure(
  PERMISSIONS.FACILITIES_WRITE
)
  .input(updateOrganizationSchema)
  .output(organizationSchema)
  .handler(async ({ context, input }) => {
    const { id, ...values } = input;
    const [updated] = await context.db
      .update(organization)
      .set(values)
      .where(eq(organization.id, id))
      .returning();

    if (!updated) {
      throw new ORPCError("NOT_FOUND", {
        message: "Organization not found.",
      });
    }

    return updated;
  });

const updateSiteProcedure = permissionProcedure(PERMISSIONS.FACILITIES_WRITE)
  .input(updateSiteSchema)
  .output(siteSchema)
  .handler(async ({ context, input }) => {
    const { id, ...values } = input;
    const [updated] = await context.db
      .update(site)
      .set(values)
      .where(eq(site.id, id))
      .returning();

    if (!updated) {
      throw new ORPCError("NOT_FOUND", {
        message: "Site not found.",
      });
    }

    return updated;
  });

const updateServiceUnitProcedure = permissionProcedure(
  PERMISSIONS.FACILITIES_WRITE
)
  .input(updateServiceUnitSchema)
  .output(serviceUnitSchema)
  .handler(async ({ context, input }) => {
    const { id, ...values } = input;
    const [updated] = await context.db
      .update(serviceUnit)
      .set(values)
      .where(eq(serviceUnit.id, id))
      .returning();

    if (!updated) {
      throw new ORPCError("NOT_FOUND", {
        message: "Service unit not found.",
      });
    }

    return updated;
  });

const updatePractitionerProcedure = permissionProcedure(
  PERMISSIONS.FACILITIES_WRITE
)
  .input(updatePractitionerSchema)
  .output(practitionerSchema)
  .handler(async ({ context, input }) => {
    const { id, ...values } = input;
    const [updated] = await context.db
      .update(practitioner)
      .set(values)
      .where(eq(practitioner.id, id))
      .returning();

    if (!updated) {
      throw new ORPCError("NOT_FOUND", {
        message: "Practitioner not found.",
      });
    }

    return updated;
  });

const getByIdSchema = z.object({
  id: nonEmptyStringSchema,
});

const getOrganizationProcedure = permissionProcedure(
  PERMISSIONS.FACILITIES_READ
)
  .input(getByIdSchema)
  .output(organizationSchema)
  .handler(async ({ context, input }) => {
    const [found] = await context.db
      .select()
      .from(organization)
      .where(eq(organization.id, input.id))
      .limit(1);

    if (!found) {
      throw new ORPCError("NOT_FOUND", {
        message: "Organization not found.",
      });
    }

    return found;
  });

const getSiteProcedure = permissionProcedure(PERMISSIONS.FACILITIES_READ)
  .input(getByIdSchema)
  .output(siteSchema)
  .handler(async ({ context, input }) => {
    const [found] = await context.db
      .select()
      .from(site)
      .where(eq(site.id, input.id))
      .limit(1);

    if (!found) {
      throw new ORPCError("NOT_FOUND", {
        message: "Site not found.",
      });
    }

    return found;
  });

const getServiceUnitProcedure = permissionProcedure(PERMISSIONS.FACILITIES_READ)
  .input(getByIdSchema)
  .output(serviceUnitSchema)
  .handler(async ({ context, input }) => {
    const [found] = await context.db
      .select()
      .from(serviceUnit)
      .where(eq(serviceUnit.id, input.id))
      .limit(1);

    if (!found) {
      throw new ORPCError("NOT_FOUND", {
        message: "Service unit not found.",
      });
    }

    return found;
  });

const getPractitionerProcedure = permissionProcedure(
  PERMISSIONS.FACILITIES_READ
)
  .input(getByIdSchema)
  .output(practitionerSchema)
  .handler(async ({ context, input }) => {
    const [found] = await context.db
      .select()
      .from(practitioner)
      .where(eq(practitioner.id, input.id))
      .limit(1);

    if (!found) {
      throw new ORPCError("NOT_FOUND", {
        message: "Practitioner not found.",
      });
    }

    return found;
  });

const deleteOrganizationProcedure = permissionProcedure(
  PERMISSIONS.FACILITIES_WRITE
)
  .input(getByIdSchema)
  .output(z.boolean())
  .handler(async ({ context, input }) => {
    const [existing] = await context.db
      .select()
      .from(organization)
      .where(eq(organization.id, input.id))
      .limit(1);
    if (!existing) {
      throw new ORPCError("NOT_FOUND", { message: "Organization not found." });
    }
    await context.db.delete(organization).where(eq(organization.id, input.id));
    return true;
  });

const deleteSiteProcedure = permissionProcedure(PERMISSIONS.FACILITIES_WRITE)
  .input(getByIdSchema)
  .output(z.boolean())
  .handler(async ({ context, input }) => {
    const [existing] = await context.db
      .select()
      .from(site)
      .where(eq(site.id, input.id))
      .limit(1);
    if (!existing) {
      throw new ORPCError("NOT_FOUND", { message: "Site not found." });
    }
    await context.db.delete(site).where(eq(site.id, input.id));
    return true;
  });

const deleteServiceUnitProcedure = permissionProcedure(
  PERMISSIONS.FACILITIES_WRITE
)
  .input(getByIdSchema)
  .output(z.boolean())
  .handler(async ({ context, input }) => {
    const [existing] = await context.db
      .select()
      .from(serviceUnit)
      .where(eq(serviceUnit.id, input.id))
      .limit(1);
    if (!existing) {
      throw new ORPCError("NOT_FOUND", { message: "Service unit not found." });
    }
    await context.db.delete(serviceUnit).where(eq(serviceUnit.id, input.id));
    return true;
  });

const deletePractitionerProcedure = permissionProcedure(
  PERMISSIONS.FACILITIES_WRITE
)
  .input(getByIdSchema)
  .output(z.boolean())
  .handler(async ({ context, input }) => {
    const [existing] = await context.db
      .select()
      .from(practitioner)
      .where(eq(practitioner.id, input.id))
      .limit(1);
    if (!existing) {
      throw new ORPCError("NOT_FOUND", { message: "Practitioner not found." });
    }
    await context.db.delete(practitioner).where(eq(practitioner.id, input.id));
    return true;
  });

export interface FacilitiesRouter extends Record<string, AnyRouter> {
  createOrganization: typeof createOrganizationProcedure;
  createPractitioner: typeof createPractitionerProcedure;
  createServiceUnit: typeof createServiceUnitProcedure;
  createSite: typeof createSiteProcedure;
  deleteOrganization: typeof deleteOrganizationProcedure;
  deletePractitioner: typeof deletePractitionerProcedure;
  deleteServiceUnit: typeof deleteServiceUnitProcedure;
  deleteSite: typeof deleteSiteProcedure;
  getOrganization: typeof getOrganizationProcedure;
  getPractitioner: typeof getPractitionerProcedure;
  getServiceUnit: typeof getServiceUnitProcedure;
  getSite: typeof getSiteProcedure;
  listOrganizations: typeof listOrganizationsProcedure;
  listPractitioners: typeof listPractitionersProcedure;
  listServiceUnits: typeof listServiceUnitsProcedure;
  listSites: typeof listSitesProcedure;
  updateOrganization: typeof updateOrganizationProcedure;
  updatePractitioner: typeof updatePractitionerProcedure;
  updateServiceUnit: typeof updateServiceUnitProcedure;
  updateSite: typeof updateSiteProcedure;
}

export const facilitiesRouter: FacilitiesRouter = {
  createOrganization: createOrganizationProcedure,
  createPractitioner: createPractitionerProcedure,
  createServiceUnit: createServiceUnitProcedure,
  createSite: createSiteProcedure,
  deleteOrganization: deleteOrganizationProcedure,
  deletePractitioner: deletePractitionerProcedure,
  deleteServiceUnit: deleteServiceUnitProcedure,
  deleteSite: deleteSiteProcedure,
  getOrganization: getOrganizationProcedure,
  getPractitioner: getPractitionerProcedure,
  getServiceUnit: getServiceUnitProcedure,
  getSite: getSiteProcedure,
  listOrganizations: listOrganizationsProcedure,
  listPractitioners: listPractitionersProcedure,
  listServiceUnits: listServiceUnitsProcedure,
  listSites: listSitesProcedure,
  updateOrganization: updateOrganizationProcedure,
  updatePractitioner: updatePractitionerProcedure,
  updateServiceUnit: updateServiceUnitProcedure,
  updateSite: updateSiteProcedure,
};
