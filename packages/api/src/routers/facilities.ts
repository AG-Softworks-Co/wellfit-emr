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
import {
  isKnownUpss,
  listServiceUnitKinds,
} from "../master-data/clinical-vocabularies";
import {
  isKnownProfessionalRegistry,
  isKnownUbigeo,
} from "../master-data/demographics";
import { getProfessionalTypeById } from "../master-data/role-profile";
import { PERMISSIONS } from "../security/permissions";
import { permissionProcedure } from "../security/procedures";

const nonEmptyStringSchema = z.string().min(1);
const optionalNullableStringSchema = z.string().min(1).nullable().optional();

const organizationSchema = z.object({
  createdAt: z.date(),
  id: z.string(),
  name: z.string(),
  status: z.string(),
  ruc: z.string().nullable(),
  updatedAt: z.date(),
});

const siteSchema = z.object({
  address: z.string().nullable(),
  createdAt: z.date(),
  id: z.string(),
  ipressCode: z.string().nullable(),
  ubigeoCode: z.string().nullable(),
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
  professionalType: z.string().nullable(),
  updatedAt: z.date(),
});

const createOrganizationSchema = z.object({
  name: nonEmptyStringSchema,
  status: nonEmptyStringSchema.default("active"),
  ruc: optionalNullableStringSchema,
});

const createSiteSchema = z.object({
  address: optionalNullableStringSchema,
  ipressCode: optionalNullableStringSchema,
  ubigeoCode: optionalNullableStringSchema,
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
  professionalType: optionalNullableStringSchema,
});

const updateOrganizationSchema = z.object({
  id: nonEmptyStringSchema,
  name: nonEmptyStringSchema.optional(),
  status: nonEmptyStringSchema.optional(),
  ruc: optionalNullableStringSchema,
});

const updateSiteSchema = z.object({
  id: nonEmptyStringSchema,
  address: optionalNullableStringSchema,
  ipressCode: optionalNullableStringSchema,
  ubigeoCode: optionalNullableStringSchema,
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
  professionalType: optionalNullableStringSchema,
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
    assertValidRuc(input.ruc);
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
          like(organization.ruc, `%${input.search}%`)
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

/** RENIPRESS usa ocho digitos. Solo la forma: el padron no esta disponible. */
const IPRESS_CODE_PATTERN = /^\d{8}$/;

/** Once digitos con prefijo de contribuyente: 10, 15 y 17 persona natural, 20 juridica. */
const RUC_PATTERN = /^(10|15|17|20)\d{9}$/;

/**
 * Lo que se puede comprobar de una sede, y lo que no.
 *
 * El UBIGEO si: hay padron del INEI cargado, asi que un distrito inventado se
 * rechaza aqui igual que se rechaza en el registro del paciente. Antes esta
 * columna no se validaba en absoluto: la sede admitia cualquier cosa mientras
 * el paciente no.
 *
 * El codigo IPRESS no. RENIPRESS no se ha podido obtener (GAP-SUS-002: los tres
 * hosts de SUSALUD agotan el tiempo de espera), asi que aqui solo se comprueba
 * la forma
 * —ocho digitos— y se deja constancia de que la existencia no se comprobo. Una
 * validacion de forma que aparente ser de contenido seria peor que ninguna.
 */
function assertValidSiteCodes(data: {
  ipressCode?: string | null;
  ubigeoCode?: string | null;
}): void {
  if (data.ubigeoCode && !isKnownUbigeo(data.ubigeoCode)) {
    throw new ORPCError("BAD_REQUEST", {
      message: `Ubicacion UBIGEO no reconocida: ${data.ubigeoCode}.`,
    });
  }
  if (data.ipressCode && !IPRESS_CODE_PATTERN.test(data.ipressCode)) {
    throw new ORPCError("BAD_REQUEST", {
      message: `Codigo IPRESS mal formado: ${data.ipressCode}. RENIPRESS usa ocho digitos.`,
    });
  }
}

/**
 * El RUC son once digitos y empieza por 10, 15, 17 o 20.
 *
 * No se comprueba el digito verificador todavia, ni que el RUC exista: no hay
 * padron de SUNAT ingerido contra el que cruzarlo (GAP-SUS-003), asi que un RUC
 * bien formado que no pertenece a nadie pasa igual. Se valida la forma, que es lo que atrapa el NIT
 * colombiano de nueve digitos que sembraba el seed.
 */
function assertValidRuc(ruc?: string | null): void {
  if (ruc && !RUC_PATTERN.test(ruc)) {
    throw new ORPCError("BAD_REQUEST", {
      message: `RUC mal formado: ${ruc}. Son once digitos y empiezan por 10, 15, 17 o 20.`,
    });
  }
}

/**
 * La UPSS de una unidad asistencial, contra el vocabulario declarado.
 *
 * Esta validacion no existia: `service_code` aceptaba cualquier cadena, y por
 * eso la siembra pudo escribir `CON-EXT`, `URG-24H` e `IMG-DX` —abreviaturas de
 * nadie— durante toda la vida del proyecto. Que el desplegable ofreciera los
 * codigos correctos no era barrera alguna: quien llama a la API no pasa por el
 * desplegable.
 */
function assertValidUpss(serviceCode: string): void {
  if (!isKnownUpss(serviceCode)) {
    throw new ORPCError("BAD_REQUEST", {
      message: `UPSS no reconocida: «${serviceCode}». Las declaradas en clinical-vocabularies.v0.yaml son ${listServiceUnitKinds()
        .map((entry) => entry.code)
        .join(", ")}.`,
    });
  }
}

/**
 * La profesion, y el colegio que le corresponde.
 *
 * Dos comprobaciones que son la misma: la profesion determina el colegio de
 * forma univoca —un enfermero se colegia en el CEP, no en el CMP— asi que un
 * par incoherente es un dato malo aunque las dos mitades existan por separado.
 * La siembra sembraba a la enfermera, la psicologa y la nutricionista con
 * `CMP`, y nadie lo veia porque no habia nada que mirara las dos cosas juntas.
 */
function assertValidProfessional(data: {
  professionalCollege?: string | null;
  professionalType?: string | null;
}): void {
  const profession = data.professionalType
    ? getProfessionalTypeById(data.professionalType)
    : undefined;

  if (data.professionalType && !profession) {
    throw new ORPCError("BAD_REQUEST", {
      message: `Profesion no reconocida: «${data.professionalType}». Las declaradas estan en professional-types.v0.yaml.`,
    });
  }

  if (
    data.professionalCollege &&
    !isKnownProfessionalRegistry(data.professionalCollege)
  ) {
    throw new ORPCError("BAD_REQUEST", {
      message: `Colegio profesional no reconocido: «${data.professionalCollege}».`,
    });
  }

  const expectedCollege = profession?.professional_college;
  if (
    expectedCollege &&
    data.professionalCollege &&
    data.professionalCollege !== expectedCollege
  ) {
    throw new ORPCError("BAD_REQUEST", {
      message: `La profesion «${data.professionalType}» se colegia en ${expectedCollege}, no en ${data.professionalCollege}.`,
    });
  }
}

const createSiteProcedure = permissionProcedure(PERMISSIONS.FACILITIES_WRITE)
  .input(createSiteSchema)
  .output(siteSchema)
  .handler(async ({ context, input }) => {
    assertValidSiteCodes(input);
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
            like(site.ubigeoCode, `%${input.search}%`),
            like(site.ipressCode, `%${input.search}%`)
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
    assertValidUpss(input.serviceCode);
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
    assertValidProfessional(input);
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
    assertValidRuc(input.ruc);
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
    assertValidSiteCodes(input);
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
    if (input.serviceCode !== undefined) {
      assertValidUpss(input.serviceCode);
    }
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
    assertValidProfessional(input);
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
