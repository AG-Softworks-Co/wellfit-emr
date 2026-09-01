import type { AnyRouter } from "@orpc/server";
import { ORPCError } from "@orpc/server";
import { patient, patientContact } from "@wellfit-emr/db/schema/clinical";
import { and, asc, count, desc, eq, inArray, like, or } from "drizzle-orm";
import { z } from "zod";
import {
  ageAt,
  findDuplicates,
  maskPhone,
  normalizeDocument,
} from "../patients/duplicate-detection";
import { recordAuthorizationSuccess } from "../security/audit";
import { requirePatientListScope } from "../security/authorize";
import { patientInListScopeCondition } from "../security/patient-horizontal-scope";
import { PERMISSIONS } from "../security/permissions";
import {
  patientScopedProcedure,
  permissionProcedure,
} from "../security/procedures";
import { buildClinicalRecordIndex } from "../services/clinical-record-index";
import {
  RIPS_TABLE_NAMES,
  validateRipsCode,
} from "../services/rips-validation";

const nonEmptyStringSchema = z.string().min(1);
const optionalNullableStringSchema = z.string().min(1).nullable().optional();

const patientSchema = z.object({
  birthDate: z.date(),
  countryCode: z.string().nullable(),
  createdAt: z.date(),
  deceasedAt: z.date().nullable(),
  firstName: z.string(),
  genderIdentity: z.string().nullable(),
  id: z.string(),
  lastName1: z.string(),
  lastName2: z.string().nullable(),
  middleName: z.string().nullable(),
  municipalityCode: z.string().nullable(),
  primaryDocumentNumber: z.string(),
  primaryDocumentType: z.string(),
  sexAtBirth: z.string(),
  updatedAt: z.date(),
  zoneCode: z.string().nullable(),
});

const createPatientSchema = z.object({
  birthDate: z.coerce.date(),
  countryCode: optionalNullableStringSchema,
  deceasedAt: z.coerce.date().nullable().optional(),
  firstName: nonEmptyStringSchema,
  genderIdentity: optionalNullableStringSchema,
  lastName1: nonEmptyStringSchema,
  lastName2: optionalNullableStringSchema,
  middleName: optionalNullableStringSchema,
  municipalityCode: optionalNullableStringSchema,
  primaryDocumentNumber: nonEmptyStringSchema,
  primaryDocumentType: nonEmptyStringSchema,
  sexAtBirth: nonEmptyStringSchema,
  zoneCode: optionalNullableStringSchema,
});

const updatePatientSchema = createPatientSchema.partial().extend({
  id: nonEmptyStringSchema,
});

const getPatientSchema = z.object({
  id: nonEmptyStringSchema,
});

const listPatientsSchema = z.object({
  limit: z.number().int().min(1).max(100).default(25),
  offset: z.number().int().min(0).default(0),
  search: z.string().min(1).optional(),
  siteId: z.string().min(1).optional(),
  sortBy: z
    .enum(["createdAt", "birthDate", "firstName", "lastName1"])
    .default("createdAt"),
  sortDirection: z.enum(["asc", "desc"]).default("desc"),
});

const listPatientsResponseSchema = z.object({
  limit: z.number(),
  offset: z.number(),
  patients: z.array(patientSchema),
  total: z.number(),
});

const createPatientProcedure = permissionProcedure(PERMISSIONS.PATIENTS_WRITE)
  .input(createPatientSchema)
  .output(patientSchema)
  .handler(async ({ context, input }) => {
    await validateRipsCode(
      context.db,
      RIPS_TABLE_NAMES.tipoIdPisis,
      input.primaryDocumentType,
      { requireEnabled: true }
    );
    await validateRipsCode(
      context.db,
      RIPS_TABLE_NAMES.sexo,
      input.sexAtBirth,
      {
        requireEnabled: true,
      }
    );

    if (input.countryCode) {
      await validateRipsCode(
        context.db,
        RIPS_TABLE_NAMES.pais,
        input.countryCode,
        { requireEnabled: true }
      );
    }
    if (input.municipalityCode) {
      await validateRipsCode(
        context.db,
        RIPS_TABLE_NAMES.municipio,
        input.municipalityCode,
        { requireEnabled: true }
      );
    }
    if (input.zoneCode) {
      await validateRipsCode(
        context.db,
        RIPS_TABLE_NAMES.zona,
        input.zoneCode,
        {
          requireEnabled: true,
        }
      );
    }

    const [createdPatient] = await context.db
      .insert(patient)
      .values({
        ...input,
        id: crypto.randomUUID(),
      })
      .returning();

    if (!createdPatient) {
      throw new ORPCError("INTERNAL_SERVER_ERROR", {
        message: "Failed to create patient.",
      });
    }

    return createdPatient;
  });

const getPatientProcedure = permissionProcedure(PERMISSIONS.PATIENTS_READ)
  .input(getPatientSchema)
  .use(
    patientScopedProcedure(
      PERMISSIONS.PATIENTS_READ,
      (input) => (input as z.infer<typeof getPatientSchema>).id
    )
  )
  .output(patientSchema)
  .handler(async ({ context, input }) => {
    const [foundPatient] = await context.db
      .select()
      .from(patient)
      .where(eq(patient.id, input.id))
      .limit(1);

    if (!foundPatient) {
      throw new ORPCError("NOT_FOUND", {
        message: "Patient not found.",
      });
    }

    return foundPatient;
  });

const listPatientsProcedure = permissionProcedure(PERMISSIONS.PATIENTS_READ)
  .input(listPatientsSchema)
  .output(listPatientsResponseSchema)
  .handler(async ({ context, input }) => {
    const listScope = await requirePatientListScope(context, {
      siteId: input.siteId,
    });
    const scopeCondition = patientInListScopeCondition(context.db, listScope);

    const searchCondition = input.search
      ? or(
          like(patient.primaryDocumentNumber, `%${input.search}%`),
          like(patient.firstName, `%${input.search}%`),
          like(patient.lastName1, `%${input.search}%`),
          like(patient.lastName2, `%${input.search}%`)
        )
      : undefined;

    const where =
      scopeCondition && searchCondition
        ? and(scopeCondition, searchCondition)
        : (scopeCondition ?? searchCondition);
    const sortColumn = patient[input.sortBy];
    const orderBy =
      input.sortDirection === "asc" ? asc(sortColumn) : desc(sortColumn);

    const [patients, totalRows] = await Promise.all([
      context.db
        .select()
        .from(patient)
        .where(where)
        .orderBy(orderBy)
        .limit(input.limit)
        .offset(input.offset),
      context.db.select({ value: count() }).from(patient).where(where),
    ]);

    const result = {
      limit: input.limit,
      offset: input.offset,
      patients,
      total: totalRows.at(0)?.value ?? 0,
    };

    recordAuthorizationSuccess(context, PERMISSIONS.PATIENTS_READ, {
      entityType: "patient",
      entityId: input.siteId ?? listScope.organizationId ?? null,
      patientId: null,
      encounterId: null,
    });

    return result;
  });

const deletePatientSchema = z.object({
  id: nonEmptyStringSchema,
});

const deletePatientProcedure = permissionProcedure(PERMISSIONS.PATIENTS_WRITE)
  .input(deletePatientSchema)
  .use(
    patientScopedProcedure(
      PERMISSIONS.PATIENTS_WRITE,
      (input) => (input as z.infer<typeof deletePatientSchema>).id
    )
  )
  .output(z.boolean())
  .handler(async ({ context, input }) => {
    const [existing] = await context.db
      .select()
      .from(patient)
      .where(eq(patient.id, input.id))
      .limit(1);

    if (!existing) {
      throw new ORPCError("NOT_FOUND", {
        message: "Patient not found.",
      });
    }

    await context.db.delete(patient).where(eq(patient.id, input.id));
    return true;
  });

const updatePatientProcedure = permissionProcedure(PERMISSIONS.PATIENTS_WRITE)
  .input(updatePatientSchema)
  .use(
    patientScopedProcedure(
      PERMISSIONS.PATIENTS_WRITE,
      (input) => (input as z.infer<typeof updatePatientSchema>).id
    )
  )
  .output(patientSchema)
  .handler(async ({ context, input }) => {
    const { id, ...data } = input;
    const hasUpdates = Object.keys(data).length > 0;

    if (!hasUpdates) {
      throw new ORPCError("BAD_REQUEST", {
        message: "No patient fields were provided to update.",
      });
    }

    if (data.primaryDocumentType) {
      await validateRipsCode(
        context.db,
        RIPS_TABLE_NAMES.tipoIdPisis,
        data.primaryDocumentType,
        { requireEnabled: true }
      );
    }
    if (data.sexAtBirth) {
      await validateRipsCode(
        context.db,
        RIPS_TABLE_NAMES.sexo,
        data.sexAtBirth,
        { requireEnabled: true }
      );
    }
    if (data.countryCode) {
      await validateRipsCode(
        context.db,
        RIPS_TABLE_NAMES.pais,
        data.countryCode,
        { requireEnabled: true }
      );
    }
    if (data.municipalityCode) {
      await validateRipsCode(
        context.db,
        RIPS_TABLE_NAMES.municipio,
        data.municipalityCode,
        { requireEnabled: true }
      );
    }
    if (data.zoneCode) {
      await validateRipsCode(context.db, RIPS_TABLE_NAMES.zona, data.zoneCode, {
        requireEnabled: true,
      });
    }

    const [updatedPatient] = await context.db
      .update(patient)
      .set(data)
      .where(eq(patient.id, id))
      .returning();

    if (!updatedPatient) {
      throw new ORPCError("NOT_FOUND", {
        message: "Patient not found.",
      });
    }

    return updatedPatient;
  });

const getClinicalRecordIndexSchema = z.object({
  dateFrom: z.coerce.date().optional(),
  dateTo: z.coerce.date().optional(),
  entityTypes: z.array(z.string()).optional(),
  id: nonEmptyStringSchema,
});

const clinicalRecordIndexEntrySchema = z.object({
  chronologyDate: z.date(),
  entityId: z.string(),
  entityType: z.string(),
  hashSha256: z.string().nullable(),
  metadata: z.record(z.string(), z.any()),
  status: z.string(),
  title: z.string(),
  versionNo: z.number().nullable(),
  versionId: z.string().nullable(),
});

const clinicalRecordIndexSchema = z.object({
  entries: z.array(clinicalRecordIndexEntrySchema),
  patient: patientSchema,
  totalCount: z.number(),
});

const getClinicalRecordIndexProcedure = permissionProcedure(
  PERMISSIONS.PATIENTS_READ
)
  .input(getClinicalRecordIndexSchema)
  .use(
    patientScopedProcedure(
      PERMISSIONS.PATIENTS_READ,
      (input) => (input as z.infer<typeof getClinicalRecordIndexSchema>).id
    )
  )
  .output(clinicalRecordIndexSchema)
  .handler(async ({ context, input }) => {
    const result = await buildClinicalRecordIndex({
      db: context.db,
      patientId: input.id,
      dateFrom: input.dateFrom,
      dateTo: input.dateTo,
      entityTypes: input.entityTypes,
    });

    return result;
  });

// ─── Verificación de duplicados ─────────────────────────────────────────────

const duplicateMatchSchema = z.object({
  ageYears: z.number(),
  birthDate: z.date(),
  fullName: z.string(),
  id: z.string(),
  kind: z.enum(["exact_document", "possible"]),
  maskedPhone: z.string().nullable(),
  primaryDocumentNumber: z.string(),
  primaryDocumentType: z.string(),
  status: z.string(),
});

/**
 * Quita los comodines de LIKE del input del usuario. SQLite LIKE no tiene
 * carácter de escape por defecto (Drizzle no emite la cláusula ESCAPE), así
 * que escapar no funciona: se sanea. El LIKE es solo prefiltro — la
 * clasificación final la hace la lógica pura con igualdad exacta.
 */
function stripLikeWildcards(value: string): string {
  return value.replace(/[%_\\]/g, "");
}

/**
 * Busca coincidencias antes de crear el paciente. La tabla tiene índice único
 * sobre (tipo, número) de documento, así que sin esta consulta el usuario solo
 * descubriría el choque al enviar el formulario. Devuelve además coincidencias
 * «posibles» por nombre + fecha de nacimiento, que el índice no detecta.
 */
const checkDuplicatesProcedure = permissionProcedure(PERMISSIONS.PATIENTS_READ)
  .input(
    z.object({
      birthDate: z.coerce.date().nullable().optional(),
      firstName: z.string().default(""),
      lastName1: z.string().default(""),
      primaryDocumentNumber: nonEmptyStringSchema,
      primaryDocumentType: nonEmptyStringSchema,
    })
  )
  .output(
    z.object({
      hasExactMatch: z.boolean(),
      matches: z.array(duplicateMatchSchema),
    })
  )
  .handler(async ({ context, input }) => {
    const normalizedDocument = normalizeDocument(input.primaryDocumentNumber);
    // Saneado único: el nombre sin comodines alimenta tanto el prefiltro LIKE
    // como la clasificación pura (que compara igualdad exacta normalizada).
    const firstNameForMatch = stripLikeWildcards(input.firstName);
    const lastNameForMatch = stripLikeWildcards(input.lastName1);

    // Alcance horizontal: el endpoint revela nombre, documento y fecha de
    // nacimiento — sin esta condición sería un oráculo de enumeración
    // cross-sede para cualquier actor con patients.read.
    const listScope = await requirePatientListScope(context, {});
    const scopeCondition = patientInListScopeCondition(context.db, listScope);

    // La coincidencia exacta se consulta aparte: sin ORDER BY, una ventana de
    // limit(25) podría dejarla fuera en organizaciones con muchos homónimos.
    // Se busca además por el documento normalizado, para atrapar la variante
    // guardada con puntos/guiones que el índice único (crudo) dejaría pasar.
    const exactRows = await context.db
      .select()
      .from(patient)
      .where(
        and(
          scopeCondition,
          eq(patient.primaryDocumentType, input.primaryDocumentType),
          or(
            eq(patient.primaryDocumentNumber, input.primaryDocumentNumber),
            like(patient.primaryDocumentNumber, normalizedDocument)
          )
        )
      )
      .limit(5);

    // Coincidencias «posibles» por nombre: mismo nombre y apellido, que luego
    // se cruza con la fecha de nacimiento en la lógica pura.
    const nameRows =
      input.firstName && input.lastName1
        ? await context.db
            .select()
            .from(patient)
            .where(
              and(
                scopeCondition,
                like(patient.firstName, `%${firstNameForMatch}%`),
                like(patient.lastName1, `%${lastNameForMatch}%`)
              )
            )
            .limit(25)
        : [];

    const seenIds = new Set(exactRows.map((row) => row.id));
    const candidates = [
      ...exactRows,
      ...nameRows.filter((row) => !seenIds.has(row.id)),
    ];

    // Los candidatos son filas completas de patient: el estado se deriva ahí.
    const statusByPatient = new Map(
      candidates.map((row) => [row.id, row.deceasedAt ? "Fallecido" : "Activo"])
    );

    const found = findDuplicates(
      {
        birthDate: input.birthDate ?? null,
        firstName: firstNameForMatch,
        lastName1: lastNameForMatch,
        primaryDocumentNumber: normalizedDocument,
        primaryDocumentType: input.primaryDocumentType,
      },
      candidates
    );

    const now = new Date();
    const contacts = found.length
      ? await context.db
          .select({
            patientId: patientContact.patientId,
            phone: patientContact.phone,
          })
          .from(patientContact)
          .where(
            inArray(
              patientContact.patientId,
              found.map((match) => match.candidate.id)
            )
          )
      : [];
    const phoneByPatient = new Map(
      contacts.map((row) => [row.patientId, row.phone])
    );

    return {
      hasExactMatch: found.some((match) => match.kind === "exact_document"),
      matches: found.map((match) => ({
        ageYears: ageAt(match.candidate.birthDate, now),
        birthDate: match.candidate.birthDate,
        fullName: [
          match.candidate.firstName,
          match.candidate.middleName,
          match.candidate.lastName1,
          match.candidate.lastName2,
        ]
          .filter(Boolean)
          .join(" "),
        id: match.candidate.id,
        kind: match.kind,
        maskedPhone: maskPhone(phoneByPatient.get(match.candidate.id) ?? null),
        primaryDocumentNumber: match.candidate.primaryDocumentNumber,
        primaryDocumentType: match.candidate.primaryDocumentType,
        status: statusByPatient.get(match.candidate.id) ?? "Activo",
      })),
    };
  });

export interface PatientsRouter extends Record<string, AnyRouter> {
  checkDuplicates: typeof checkDuplicatesProcedure;
  create: typeof createPatientProcedure;
  delete: typeof deletePatientProcedure;
  get: typeof getPatientProcedure;
  getClinicalRecordIndex: typeof getClinicalRecordIndexProcedure;
  list: typeof listPatientsProcedure;
  update: typeof updatePatientProcedure;
}

export const patientsRouter: PatientsRouter = {
  checkDuplicates: checkDuplicatesProcedure,
  create: createPatientProcedure,
  delete: deletePatientProcedure,
  get: getPatientProcedure,
  getClinicalRecordIndex: getClinicalRecordIndexProcedure,
  list: listPatientsProcedure,
  update: updatePatientProcedure,
};
