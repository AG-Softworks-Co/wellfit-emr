import {
  encounter,
  incapacityCertificate,
  patient,
} from "@ibt-his-platform/db/schema/clinical";
import type { AnyRouter } from "@orpc/server";
import { ORPCError } from "@orpc/server";
import { and, asc, count, desc, eq } from "drizzle-orm";
import { z } from "zod";
import {
  NO_PRACTITIONER_SCOPE_MESSAGE,
  patientOfPractitionerCondition,
} from "../clinical/my-patients";
import { patientFullName } from "../clinical/patient-name";
import { recordAuthorizationSuccess } from "../security/audit";
import {
  requireActor,
  requireEncounterAccess,
  requirePatientOrEncounterListScope,
} from "../security/authorize";
import { PERMISSIONS } from "../security/permissions";
import {
  encounterScopedProcedure,
  permissionProcedure,
} from "../security/procedures";

const nonEmptyStringSchema = z.string().min(1);
const optionalNullableStringSchema = z.string().min(1).nullable().optional();

const incapacityCertificateSchema = z.object({
  conceptText: z.string(),
  destinationEntity: z.string().nullable(),
  encounterId: z.string(),
  endDate: z.date(),
  id: z.string(),
  issuedAt: z.date(),
  issuedBy: z.string(),
  patientId: z.string(),
  signedAt: z.date(),
  startDate: z.date(),
});

const createIncapacityCertificateSchema = z.object({
  conceptText: nonEmptyStringSchema,
  destinationEntity: optionalNullableStringSchema,
  encounterId: nonEmptyStringSchema,
  endDate: z.coerce.date(),
  issuedAt: z.coerce.date(),
  issuedBy: nonEmptyStringSchema,
  patientId: nonEmptyStringSchema,
  signedAt: z.coerce.date(),
  startDate: z.coerce.date(),
});

const listIncapacityCertificatesSchema = z.object({
  encounterId: z.string().min(1).optional(),
  limit: z.number().int().min(1).max(100).default(25),
  offset: z.number().int().min(0).default(0),
  patientId: z.string().min(1).optional(),
  sortBy: z.enum(["issuedAt"]).default("issuedAt"),
  sortDirection: z.enum(["asc", "desc"]).default("desc"),
});

/**
 * La fila de la lista lleva **a quien**.
 *
 * Sin el nombre, la lista obliga a abrir una por una para saber de quien es
 * cada cosa — y en la pantalla salia el identificador crudo, que no dice nada
 * a quien lo lee. En el detalle no hace falta: ya se llego desde el paciente.
 */
const incapacityListRowSchema = incapacityCertificateSchema.extend({
  patientName: z.string().nullable(),
});

const listResponseSchema = z.object({
  items: z.array(incapacityListRowSchema),
  limit: z.number(),
  offset: z.number(),
  total: z.number(),
});

function throwCreateError(recordName: string): never {
  throw new ORPCError("INTERNAL_SERVER_ERROR", {
    message: `Failed to create ${recordName}.`,
  });
}

const createIncapacityCertificateProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_WRITE
)
  .input(createIncapacityCertificateSchema)
  .use(
    encounterScopedProcedure(
      PERMISSIONS.CLINICAL_RECORDS_WRITE,
      (input) =>
        (input as z.infer<typeof createIncapacityCertificateSchema>).encounterId
    )
  )
  .output(incapacityCertificateSchema)
  .handler(async ({ context, input }) => {
    const [foundEncounter] = await context.db
      .select({ patientId: encounter.patientId })
      .from(encounter)
      .where(eq(encounter.id, input.encounterId))
      .limit(1);

    if (!foundEncounter) {
      throw new ORPCError("NOT_FOUND", {
        message: "Encounter not found.",
      });
    }

    if (foundEncounter.patientId !== input.patientId) {
      throw new ORPCError("BAD_REQUEST", {
        message: "patientId does not match encounter.",
      });
    }

    const [created] = await context.db
      .insert(incapacityCertificate)
      .values({
        ...input,
        id: crypto.randomUUID(),
      })
      .returning();

    return created ?? throwCreateError("incapacity certificate");
  });

const listIncapacityCertificatesProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_READ
)
  .input(listIncapacityCertificatesSchema)
  .output(listResponseSchema)
  .handler(async ({ context, input }) => {
    /*
      Sin paciente ni atencion, la lista es la de **sus pacientes**.

      Antes esa combinacion era un error —«Provide patientId or encounterId»— y
      la pantalla se abria rota, aunque es el caso normal: quien entra por el
      menu no viene de ningun paciente. Ver `clinical/my-patients.ts`.
    */
    const actor = await requireActor(context);
    const unfiltered = !(input.patientId || input.encounterId);

    if (unfiltered) {
      if (!actor.practitionerId) {
        throw new ORPCError("BAD_REQUEST", {
          message: NO_PRACTITIONER_SCOPE_MESSAGE,
        });
      }
    } else {
      await requirePatientOrEncounterListScope(context, input, "read");
    }

    const filters = [
      input.patientId
        ? eq(incapacityCertificate.patientId, input.patientId)
        : undefined,
      input.encounterId
        ? eq(incapacityCertificate.encounterId, input.encounterId)
        : undefined,
      unfiltered && actor.practitionerId
        ? patientOfPractitionerCondition(
            context.db,
            actor.practitionerId,
            incapacityCertificate.patientId
          )
        : undefined,
    ].filter((filter) => filter !== undefined);

    const where = filters.length > 0 ? and(...filters) : undefined;
    const orderBy =
      input.sortDirection === "asc"
        ? asc(incapacityCertificate.issuedAt)
        : desc(incapacityCertificate.issuedAt);

    const [itemRows, totalRows] = await Promise.all([
      context.db
        .select({
          firstName: patient.firstName,
          lastName1: patient.lastName1,
          lastName2: patient.lastName2,
          middleName: patient.middleName,
          row: incapacityCertificate,
        })
        .from(incapacityCertificate)
        .leftJoin(patient, eq(patient.id, incapacityCertificate.patientId))
        .where(where)
        .orderBy(orderBy)
        .limit(input.limit)
        .offset(input.offset),
      context.db
        .select({ value: count() })
        .from(incapacityCertificate)
        .where(where),
    ]);

    const items = itemRows.map((entry) => ({
      ...entry.row,
      patientName: entry.firstName
        ? patientFullName({
            firstName: entry.firstName,
            lastName1: entry.lastName1 ?? "",
            lastName2: entry.lastName2,
            middleName: entry.middleName,
          })
        : null,
    }));

    const result = {
      items,
      limit: input.limit,
      offset: input.offset,
      total: totalRows.at(0)?.value ?? 0,
    };

    recordAuthorizationSuccess(context, PERMISSIONS.CLINICAL_RECORDS_READ, {
      entityType: "incapacity_certificate",
      entityId: input.encounterId ?? input.patientId ?? null,
      patientId: input.patientId ?? null,
      encounterId: input.encounterId ?? null,
    });

    return result;
  });

const getByIdSchema = z.object({
  id: nonEmptyStringSchema,
});

const getIncapacityCertificateProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_READ
)
  .input(getByIdSchema)
  .output(incapacityCertificateSchema)
  .handler(async ({ context, input }) => {
    const [found] = await context.db
      .select()
      .from(incapacityCertificate)
      .where(eq(incapacityCertificate.id, input.id))
      .limit(1);

    if (!found) {
      throw new ORPCError("NOT_FOUND", {
        message: "Incapacity certificate not found.",
      });
    }

    await requireEncounterAccess(context, found.encounterId, "read");

    recordAuthorizationSuccess(context, PERMISSIONS.CLINICAL_RECORDS_READ, {
      entityType: "incapacity_certificate",
      entityId: found.id,
      patientId: found.patientId,
      encounterId: found.encounterId,
    });

    return found;
  });

const deleteIncapacityCertificateProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_WRITE
)
  .input(getByIdSchema)
  .output(z.boolean())
  .handler(async ({ context, input }) => {
    const [existing] = await context.db
      .select()
      .from(incapacityCertificate)
      .where(eq(incapacityCertificate.id, input.id))
      .limit(1);
    if (!existing) {
      throw new ORPCError("NOT_FOUND", {
        message: "Incapacity certificate not found.",
      });
    }

    await requireEncounterAccess(context, existing.encounterId, "write");

    await context.db
      .delete(incapacityCertificate)
      .where(eq(incapacityCertificate.id, input.id));

    recordAuthorizationSuccess(context, PERMISSIONS.CLINICAL_RECORDS_WRITE, {
      entityType: "incapacity_certificate",
      entityId: existing.id,
      patientId: existing.patientId,
      encounterId: existing.encounterId,
    });

    return true;
  });

export interface IncapacityCertificatesRouter
  extends Record<string, AnyRouter> {
  create: typeof createIncapacityCertificateProcedure;
  delete: typeof deleteIncapacityCertificateProcedure;
  get: typeof getIncapacityCertificateProcedure;
  list: typeof listIncapacityCertificatesProcedure;
}

export const incapacityCertificatesRouter: IncapacityCertificatesRouter = {
  create: createIncapacityCertificateProcedure,
  delete: deleteIncapacityCertificateProcedure,
  get: getIncapacityCertificateProcedure,
  list: listIncapacityCertificatesProcedure,
};
