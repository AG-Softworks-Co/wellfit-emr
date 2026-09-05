import {
  appointment,
  clinicalDocument,
  encounter,
  medicationOrder,
  notification,
  patient,
  patientContact,
  referral,
} from "@ibt-his-platform/db/schema/clinical";
import type { AnyRouter } from "@orpc/server";
import { ORPCError } from "@orpc/server";
import { and, asc, count, desc, eq, inArray, like, or } from "drizzle-orm";
import { z } from "zod";
import type { Context } from "../context";
import {
  isKnownResidenceZone,
  isKnownSex,
  isKnownUbigeo,
  listUbigeoDepartments,
  listUbigeoDistricts,
  listUbigeoProvinces,
  ubigeoIngestionStatus,
} from "../master-data/demographics";
import {
  isKnownDocumentType,
  validateDocumentNumber,
} from "../master-data/document-types";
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

/** Los municipios del feed SISPRO vienen en mayúsculas: «MEDELLÍN» → «Medellín». */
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

/**
 * Identidad del paciente contra el catalogo canonico peruano (PER-ID-001).
 *
 * Sustituye la validacion contra `TipoIdPISIS` de SISPRO Colombia: un HIS
 * peruano no puede aceptar «cedula de ciudadania» ni rechazar un DNI. Valida
 * ademas el numero segun las reglas que el catalogo declara — solo esas, sin
 * inventar formatos para documentos extranjeros.
 */
/**
 * Demografia del paciente contra los catalogos canonicos peruanos.
 *
 * Sustituye la validacion contra `Sexo`, `ZonaVersion2` y `Municipio` de SISPRO
 * Colombia. `Pais` se mantiene en SISPRO porque su tabla es la lista de paises
 * y no es especifica de Colombia.
 */
function assertValidPatientDemographics(data: {
  municipalityCode?: string | null;
  sexAtBirth?: string | null;
  zoneCode?: string | null;
}): void {
  if (data.sexAtBirth && !isKnownSex(data.sexAtBirth)) {
    throw new ORPCError("BAD_REQUEST", {
      message: `Sexo no reconocido: ${data.sexAtBirth}.`,
    });
  }
  if (data.zoneCode && !isKnownResidenceZone(data.zoneCode)) {
    throw new ORPCError("BAD_REQUEST", {
      message: `Zona de residencia no reconocida: ${data.zoneCode}.`,
    });
  }
  if (data.municipalityCode && !isKnownUbigeo(data.municipalityCode)) {
    throw new ORPCError("BAD_REQUEST", {
      message: `Ubicacion UBIGEO no reconocida: ${data.municipalityCode}.`,
    });
  }
}

function assertValidPatientDocument(
  documentType: string,
  documentNumber?: string
): void {
  if (!isKnownDocumentType(documentType)) {
    throw new ORPCError("BAD_REQUEST", {
      message: `Tipo de documento no reconocido: ${documentType}.`,
    });
  }

  if (documentNumber === undefined) {
    return;
  }

  const issue = validateDocumentNumber(documentType, documentNumber);
  if (issue) {
    throw new ORPCError("BAD_REQUEST", { message: issue.message });
  }
}

const createPatientProcedure = permissionProcedure(PERMISSIONS.PATIENTS_WRITE)
  .input(createPatientSchema)
  .output(patientSchema)
  .handler(async ({ context, input }) => {
    assertValidPatientDocument(
      input.primaryDocumentType,
      input.primaryDocumentNumber
    );
    assertValidPatientDemographics(input);

    if (input.countryCode) {
      await validateRipsCode(
        context.db,
        RIPS_TABLE_NAMES.pais,
        input.countryCode,
        { requireEnabled: true }
      );
    }

    /*
      El documento es unico en la base, y hasta aqui el choque salia como error
      interno: quien lo veia leia «algo se rompio» cuando lo que pasaba es que
      esa persona ya estaba registrada. La pantalla de alta hace su propia
      comprobacion de duplicados, pero la pantalla no es la barrera —el mismo
      endpoint lo llama la importacion, el asistente y cualquier integracion—.
    */
    const [duplicate] = await context.db
      .select({ id: patient.id })
      .from(patient)
      .where(
        and(
          eq(patient.primaryDocumentType, input.primaryDocumentType),
          eq(patient.primaryDocumentNumber, input.primaryDocumentNumber)
        )
      )
      .limit(1);

    if (duplicate) {
      throw new ORPCError("CONFLICT", {
        message: `Ya existe un paciente con ${input.primaryDocumentType} ${input.primaryDocumentNumber}. Abra su ficha en vez de crear una segunda: dos historias para la misma persona reparten sus antecedentes entre las dos.`,
      });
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

/**
 * Impide borrar a un paciente que ya tiene historia clínica.
 *
 * R—07 dice que el registro clínico es inmutable y auditable; borrar a la
 * persona se lleva por delante todo lo que se escribió sobre ella, que es la
 * forma más completa de mutarlo. Un paciente creado por error y sin ningún acto
 * clínico sí se retira: ahí no hay historia que preservar, solo una ficha mal
 * tecleada.
 *
 * Antes de esto el borrado no distinguía: o destruía la historia en silencio, o
 * —cuando la clave ajena lo frenaba— devolvía un error interno que no explicaba
 * nada. Ninguna de las dos cosas es una respuesta.
 */
async function assertNoClinicalHistory(
  db: Context["db"],
  patientId: string
): Promise<void> {
  const checks: { label: string; rows: { id: string }[] }[] = [
    {
      label: "atenciones",
      rows: await db
        .select({ id: encounter.id })
        .from(encounter)
        .where(eq(encounter.patientId, patientId))
        .limit(1),
    },
    {
      label: "documentos clínicos",
      rows: await db
        .select({ id: clinicalDocument.id })
        .from(clinicalDocument)
        .where(eq(clinicalDocument.patientId, patientId))
        .limit(1),
    },
    {
      label: "prescripciones",
      rows: await db
        .select({ id: medicationOrder.id })
        .from(medicationOrder)
        .where(eq(medicationOrder.patientId, patientId))
        .limit(1),
    },
    {
      label: "referencias",
      rows: await db
        .select({ id: referral.id })
        .from(referral)
        .where(eq(referral.patientId, patientId))
        .limit(1),
    },
  ];

  const found = checks.filter((check) => check.rows.length > 0);
  if (found.length === 0) {
    return;
  }

  throw new ORPCError("CONFLICT", {
    message: `Este paciente tiene ${found.map((check) => check.label).join(", ")} registradas y no puede borrarse: la historia clínica se conserva aunque la ficha se haya creado por error. Si los datos de identidad son incorrectos, corríjalos; si la ficha está duplicada, únala en vez de borrarla.`,
  });
}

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

    await assertNoClinicalHistory(context.db, input.id);

    /*
      Lo administrativo si se retira con el paciente. Una cita no es un registro
      clinico —es justo lo que dice R—01, que la cita no guarda datos clinicos—,
      asi que borrar a quien se creo por error con un documento mal tecleado no
      destruye nada que haya que conservar. Antes esto no se hacia y la clave
      ajena reventaba en la cara del usuario con un error interno.
    */
    await context.db
      .delete(notification)
      .where(eq(notification.patientId, input.id));
    await context.db
      .delete(appointment)
      .where(eq(appointment.patientId, input.id));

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
      assertValidPatientDocument(
        data.primaryDocumentType,
        data.primaryDocumentNumber
      );
    }
    assertValidPatientDemographics(data);
    if (data.countryCode) {
      await validateRipsCode(
        context.db,
        RIPS_TABLE_NAMES.pais,
        data.countryCode,
        { requireEnabled: true }
      );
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
 * Busca coincidencias antes de crear el paciente. La tabla tiene índice único
 * sobre (tipo, número) de documento, así que sin esta consulta el usuario solo
 * descubriría el choque al enviar el formulario. Devuelve además coincidencias
 * «posibles» por nombre + fecha de nacimiento, que el índice no detecta.
 */
const checkDuplicatesProcedure = permissionProcedure(PERMISSIONS.PATIENTS_READ)
  .input(
    z.object({
      primaryDocumentType: nonEmptyStringSchema,
      primaryDocumentNumber: nonEmptyStringSchema,
      firstName: z.string().default(""),
      lastName1: z.string().default(""),
      birthDate: z.coerce.date().nullable().optional(),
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

    // Se acotan los candidatos en SQL y se clasifican con la lógica pura:
    // mismo documento, o mismo nombre y apellido (que luego se cruza con la
    // fecha de nacimiento).
    const candidates = await context.db
      .select()
      .from(patient)
      .where(
        or(
          and(
            eq(patient.primaryDocumentType, input.primaryDocumentType),
            eq(patient.primaryDocumentNumber, input.primaryDocumentNumber)
          ),
          input.firstName && input.lastName1
            ? and(
                like(patient.firstName, input.firstName),
                like(patient.lastName1, input.lastName1)
              )
            : undefined
        )
      )
      .limit(25);

    const found = findDuplicates(
      {
        primaryDocumentType: input.primaryDocumentType,
        primaryDocumentNumber: normalizedDocument,
        firstName: input.firstName,
        lastName1: input.lastName1,
        birthDate: input.birthDate ?? null,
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
        id: match.candidate.id,
        kind: match.kind,
        fullName: [
          match.candidate.firstName,
          match.candidate.middleName,
          match.candidate.lastName1,
          match.candidate.lastName2,
        ]
          .filter(Boolean)
          .join(" "),
        primaryDocumentType: match.candidate.primaryDocumentType,
        primaryDocumentNumber: match.candidate.primaryDocumentNumber,
        birthDate: match.candidate.birthDate,
        ageYears: ageAt(match.candidate.birthDate, now),
        maskedPhone: maskPhone(phoneByPatient.get(match.candidate.id) ?? null),
        status: "Activo",
      })),
    };
  });

// ─── Catálogo geográfico ────────────────────────────────────────────────────

/**
 * Departamentos y municipios en una sola consulta, para que el formulario no
 * pida 1.124 municipios y luego los agrupe en el navegador. El feed SISPRO
 * publica el municipio con el código del departamento en `Extra_I`, pero no el
 * nombre del departamento: ese viene de `COLOMBIA_DEPARTMENTS` (DIVIPOLA DANE).
 */
const geographyProcedure = permissionProcedure(PERMISSIONS.PATIENTS_READ)
  .input(z.object({ departmentCode: z.string().min(1).optional() }))
  .output(
    z.object({
      departments: z.array(z.object({ code: z.string(), name: z.string() })),
      municipalities: z.array(
        z.object({
          code: z.string(),
          departmentCode: z.string(),
          name: z.string(),
        })
      ),
      /** Nivel geografico mas fino que el catalogo resuelve hoy. */
      resolvableLevel: z.enum(["department", "province", "district"]),
    })
  )
  .handler(({ input }) => {
    // Geografia peruana desde el catalogo UBIGEO, no desde la tabla `Municipio`
    // de SISPRO: sus 1.124 municipios son colombianos y no existen en Peru.
    //
    // `municipalities` conserva el nombre del contrato para no romper a los
    // consumidores; lo que devuelve son distritos UBIGEO. Mientras el padron
    // INEI no este ingerido (GAP-GEO-001) la lista viene vacia a proposito: un
    // selector vacio es honesto, uno con distritos inventados manda al paciente
    // a un lugar que no existe.
    const status = ubigeoIngestionStatus();
    const departments = listUbigeoDepartments().map((department) => ({
      code: department.code,
      name: department.name,
    }));

    const provinceCodes = new Set(
      listUbigeoProvinces(input.departmentCode).map((province) => province.code)
    );
    const municipalities = listUbigeoDistricts()
      .filter(
        (district) =>
          !input.departmentCode || provinceCodes.has(district.province_code)
      )
      .map((district) => ({
        code: district.code,
        departmentCode: district.code.slice(0, 2),
        name: district.name,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));

    return {
      departments,
      municipalities,
      resolvableLevel: status.resolvableLevel,
    };
  });

export interface PatientsRouter extends Record<string, AnyRouter> {
  checkDuplicates: typeof checkDuplicatesProcedure;
  create: typeof createPatientProcedure;
  delete: typeof deletePatientProcedure;
  geography: typeof geographyProcedure;
  get: typeof getPatientProcedure;
  getClinicalRecordIndex: typeof getClinicalRecordIndexProcedure;
  list: typeof listPatientsProcedure;
  update: typeof updatePatientProcedure;
}

export const patientsRouter: PatientsRouter = {
  checkDuplicates: checkDuplicatesProcedure,
  create: createPatientProcedure,
  geography: geographyProcedure,
  delete: deletePatientProcedure,
  get: getPatientProcedure,
  getClinicalRecordIndex: getClinicalRecordIndexProcedure,
  list: listPatientsProcedure,
  update: updatePatientProcedure,
};
