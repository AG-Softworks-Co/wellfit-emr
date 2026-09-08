import {
  appointment,
  coverage,
  encounter,
  encounterCoveragePeriod,
  encounterParticipant,
  patient,
  practitioner,
  serviceUnit,
  site,
} from "@ibt-his-platform/db/schema/clinical";
import type { AnyRouter } from "@orpc/server";
import { ORPCError } from "@orpc/server";
import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  gte,
  like,
  lte,
  min,
  or,
  sql,
} from "drizzle-orm";
import { z } from "zod";
import {
  type CoveragePeriod,
  currentCoveragePeriod,
  planCoverageChange,
  validateCoverageChange,
} from "../clinical/encounter-coverage";
import {
  ENCOUNTER_CLASSES,
  isEncounterClass,
} from "../clinical/encounter-transfer";
import type { Context, Db } from "../context";
import { canTransitionAppointment } from "../scheduling/appointment-lifecycle";
import {
  recordAuditEventSafe,
  recordAuthorizationSuccess,
} from "../security/audit";
import {
  requireEncounterAccess,
  requirePatientAccess,
  requireSiteOrPatientListScope,
} from "../security/authorize";
import { PERMISSIONS } from "../security/permissions";
import {
  encounterScopedProcedure,
  permissionProcedure,
  siteScopedProcedure,
} from "../security/procedures";
import { buildClinicalRecordIndex } from "../services/clinical-record-index";
import {
  RIPS_TABLE_NAMES,
  validateRipsCode,
} from "../services/rips-validation";

const nonEmptyStringSchema = z.string().min(1);
const optionalNullableStringSchema = z.string().min(1).nullable().optional();
const encounterTypeSchema = z.enum(["clinical", "documentary"]);

const encounterSchema = z.object({
  admissionSource: z.string().nullable(),
  careModality: z.string(),
  causeExternalCode: z.string().nullable(),
  condicionDestinoCode: z.string().nullable(),
  /** Financiador del episodio. Nulo mientras no se ha verificado. */
  coverageId: z.string().nullable(),
  createdAt: z.date(),
  encounterClass: z.string(),
  serviceGroupCode: z.string().nullable(),
  encounterType: encounterTypeSchema,
  endedAt: z.date().nullable(),
  finalidadConsultaCode: z.string().nullable(),
  id: z.string(),
  modalidadAtencionCode: z.string().nullable(),
  patientId: z.string(),
  reasonForVisit: z.string(),
  serviceUnitId: z.string(),
  siteId: z.string(),
  startedAt: z.date(),
  status: z.string(),
  updatedAt: z.date(),
  vidaCode: z.string().nullable(),
});

const createEncounterSchema = z.object({
  admissionSource: optionalNullableStringSchema,
  careModality: nonEmptyStringSchema,
  causeExternalCode: optionalNullableStringSchema,
  condicionDestinoCode: optionalNullableStringSchema,
  /**
   * Financiador, si ya se conoce al abrir.
   *
   * Opcional a proposito: un paciente que llega inconsciente a urgencias no
   * trae papeles, y exigirlo aqui impediria abrirle el episodio. Se exige al
   * cerrar, que es cuando ya se ha tenido toda la atencion para verificarlo y
   * cuando de verdad hace falta para reportar y facturar.
   */
  coverageId: optionalNullableStringSchema,
  encounterClass: nonEmptyStringSchema,
  serviceGroupCode: z.string().min(1).nullable().optional(),
  encounterType: encounterTypeSchema.default("clinical"),
  finalidadConsultaCode: optionalNullableStringSchema,
  modalidadAtencionCode: optionalNullableStringSchema,
  patientId: nonEmptyStringSchema,
  reasonForVisit: nonEmptyStringSchema,
  serviceUnitId: nonEmptyStringSchema,
  siteId: nonEmptyStringSchema,
  startedAt: z.coerce.date(),
  status: nonEmptyStringSchema.default("in-progress"),
  vidaCode: optionalNullableStringSchema,
});

const updateEncounterSchema = createEncounterSchema.partial().extend({
  id: nonEmptyStringSchema,
  endedAt: z.coerce.date().nullable().optional(),
});

const getEncounterSchema = z.object({
  id: nonEmptyStringSchema,
});

const listEncountersSchema = z.object({
  /** Rango de `startedAt`, para el filtro de fecha del listado. */
  from: z.coerce.date().optional(),
  limit: z.number().int().min(1).max(100).default(25),
  offset: z.number().int().min(0).default(0),
  encounterType: encounterTypeSchema.optional(),
  patientId: z.string().min(1).optional(),
  practitionerId: z.string().min(1).optional(),
  search: z.string().min(1).optional(),
  serviceUnitId: z.string().min(1).optional(),
  siteId: z.string().min(1).optional(),
  sortBy: z.enum(["createdAt", "startedAt", "updatedAt"]).default("startedAt"),
  sortDirection: z.enum(["asc", "desc"]).default("desc"),
  status: z.string().min(1).optional(),
  to: z.coerce.date().optional(),
});

/**
 * Fila del listado: el episodio con lo que hace falta para leerlo de un vistazo.
 *
 * El listado devolvia la fila cruda del episodio, asi que la pantalla solo podia
 * mostrar identificadores o pedir cada nombre por separado. Se resuelve en la
 * consulta —una union, no N peticiones— porque quien mira una lista de
 * atenciones necesita saber de quien es cada una sin abrirlas.
 */
const encounterRowSchema = encounterSchema.extend({
  patientBirthDate: z.date().nullable(),
  patientDocumentNumber: z.string().nullable(),
  patientDocumentType: z.string().nullable(),
  patientName: z.string().nullable(),
  patientSexAtBirth: z.string().nullable(),
  practitionerName: z.string().nullable(),
  /**
   * Unidad donde ocurre la atencion.
   *
   * La maqueta pedia la «especialidad» del profesional bajo su nombre, pero el
   * modelo no la guarda: `practitioner` no tiene especialidad y `practitioner_role`
   * solo tiene rol. Se muestra el servicio, que es el dato real y describe lo
   * mismo operativamente; inventar un campo vacio habria dado una columna que
   * nunca se llena.
   */
  serviceUnitName: z.string().nullable(),
  siteName: z.string().nullable(),
});

const closeEncounterSchema = z.object({
  endedAt: z.coerce.date(),
  id: nonEmptyStringSchema,
  status: nonEmptyStringSchema.default("finished"),
});

const deleteEncounterSchema = z.object({
  id: nonEmptyStringSchema,
});

const listEncountersResponseSchema = z.object({
  encounters: z.array(encounterRowSchema),
  limit: z.number(),
  offset: z.number(),
  total: z.number(),
});

async function validateEncounterRipsFields(
  db: Parameters<typeof validateRipsCode>[0],
  input: Partial<z.infer<typeof createEncounterSchema>>
) {
  // La clase es FHIR y el grupo de servicio es RIPS: cada uno se comprueba
  // contra lo suyo. Validar la clase contra el catalogo RIPS —como se hacia—
  // obligaba a escribir «01» en el campo que el traslado y el censo leen como
  // nivel de atencion.
  if (input.encounterClass && !isEncounterClass(input.encounterClass)) {
    throw new ORPCError("BAD_REQUEST", {
      message: `Clase de atención no válida: use ${ENCOUNTER_CLASSES.join(", ")}.`,
    });
  }
  if (input.serviceGroupCode) {
    await validateRipsCode(
      db,
      RIPS_TABLE_NAMES.grupoServicios,
      input.serviceGroupCode,
      {
        requireEnabled: true,
      }
    );
  }
  if (input.careModality) {
    await validateRipsCode(
      db,
      RIPS_TABLE_NAMES.modalidadAtencion,
      input.careModality,
      { requireEnabled: true }
    );
  }
  if (input.admissionSource) {
    await validateRipsCode(
      db,
      RIPS_TABLE_NAMES.viaIngreso,
      input.admissionSource,
      {
        requireEnabled: true,
      }
    );
  }
  if (input.causeExternalCode) {
    await validateRipsCode(
      db,
      RIPS_TABLE_NAMES.causaExterna,
      input.causeExternalCode,
      { requireEnabled: true }
    );
  }
  if (input.finalidadConsultaCode) {
    await validateRipsCode(
      db,
      RIPS_TABLE_NAMES.finalidadConsulta,
      input.finalidadConsultaCode,
      { requireEnabled: true }
    );
  }
  if (input.condicionDestinoCode) {
    await validateRipsCode(
      db,
      RIPS_TABLE_NAMES.condicionDestino,
      input.condicionDestinoCode,
      { requireEnabled: true }
    );
  }
  if (input.modalidadAtencionCode) {
    await validateRipsCode(
      db,
      RIPS_TABLE_NAMES.modalidadAtencion,
      input.modalidadAtencionCode,
      { requireEnabled: true }
    );
  }
}

const createEncounterProcedure = permissionProcedure(
  PERMISSIONS.ENCOUNTERS_WRITE
)
  .input(createEncounterSchema)
  .use(
    siteScopedProcedure(
      PERMISSIONS.ENCOUNTERS_WRITE,
      (input) => (input as z.infer<typeof createEncounterSchema>).siteId
    )
  )
  .output(encounterSchema)
  .handler(async ({ context, input }) => {
    await requirePatientAccess(context, input.patientId, "write");

    if (input.encounterType === "clinical") {
      await validateEncounterRipsFields(context.db, input);
    }

    /*
      Si viene cobertura, se valida antes de escribir nada. Asignar la poliza de
      otro paciente no es un error de tecleo cualquiera: facturaria esta
      atencion contra un tercero.
    */
    if (input.coverageId) {
      await assertCoverageAssignable(context, {
        coverageId: input.coverageId,
        encounterEndedAt: null,
        occurredAt: input.startedAt,
        patientId: input.patientId,
        previous: null,
        reason: null,
      });
    }

    const [createdEncounter] = await context.db
      .insert(encounter)
      .values({
        ...input,
        id: crypto.randomUUID(),
      })
      .returning();

    if (!createdEncounter) {
      throw new ORPCError("INTERNAL_SERVER_ERROR", {
        message: "Failed to create encounter.",
      });
    }

    // El primer tramo se abre con el episodio: la columna dice la cobertura de
    // ahora, la tabla dice por donde ha pasado, y las dos tienen que nacer
    // juntas o la segunda empieza mintiendo.
    if (input.coverageId) {
      await context.db.insert(encounterCoveragePeriod).values({
        coverageId: input.coverageId,
        encounterId: createdEncounter.id,
        id: crypto.randomUUID(),
        recordedBy: context.session.user.id,
        startedAt: createdEncounter.startedAt,
      });
    }

    return createdEncounter;
  });

const setCoverageSchema = z.object({
  coverageId: nonEmptyStringSchema,
  encounterId: nonEmptyStringSchema,
  occurredAt: z.coerce.date().optional(),
  /**
   * Por que cambia el financiador.
   *
   * El esquema acepta la cadena vacia a proposito: si la exigencia viviera
   * aqui, el rechazo llegaria como «Input validation failed» y quien lo lee no
   * sabria que le falta. Ademas solo hace falta a partir del segundo tramo —
   * completar lo que faltaba no es corregir— y eso el esquema no lo sabe.
   */
  reason: z.string().default(""),
});

/**
 * Asigna o cambia el financiador del episodio.
 *
 * Es una operacion propia y no un campo de `update` porque tiene reglas
 * propias: valida vigencia, pertenencia al paciente, y deja tramo. Escondida
 * dentro de una actualizacion generica, cambiar de financiador seria
 * indistinguible de corregir un codigo de finalidad.
 */
const setCoverageProcedure = permissionProcedure(PERMISSIONS.ENCOUNTERS_WRITE)
  .input(setCoverageSchema)
  .use(
    encounterScopedProcedure(
      PERMISSIONS.ENCOUNTERS_WRITE,
      (input) => (input as z.infer<typeof setCoverageSchema>).encounterId
    )
  )
  .output(
    z.object({
      coverageId: z.string(),
      encounterId: z.string(),
      previousCoverageId: z.string().nullable(),
    })
  )
  .handler(async ({ context, input }) => {
    const [existing] = await context.db
      .select({
        endedAt: encounter.endedAt,
        patientId: encounter.patientId,
        startedAt: encounter.startedAt,
        status: encounter.status,
      })
      .from(encounter)
      .where(eq(encounter.id, input.encounterId))
      .limit(1);

    if (!existing) {
      throw new ORPCError("NOT_FOUND", { message: "Encounter not found." });
    }

    const periods = await context.db
      .select({
        coverageId: encounterCoveragePeriod.coverageId,
        endedAt: encounterCoveragePeriod.endedAt,
        id: encounterCoveragePeriod.id,
        startedAt: encounterCoveragePeriod.startedAt,
      })
      .from(encounterCoveragePeriod)
      .where(eq(encounterCoveragePeriod.encounterId, input.encounterId));

    const open = currentCoveragePeriod(periods as CoveragePeriod[]) as
      | (CoveragePeriod & { id: string })
      | null;
    const occurredAt = input.occurredAt ?? new Date();

    await assertCoverageAssignable(context, {
      coverageId: input.coverageId,
      encounterEndedAt: existing.endedAt,
      occurredAt,
      patientId: existing.patientId,
      previous: open,
      reason: input.reason,
    });

    const plan = planCoverageChange({
      coverageId: input.coverageId,
      occurredAt,
      previous: open,
    });

    await context.db.transaction(async (tx) => {
      if (plan.closePeriod) {
        await tx
          .update(encounterCoveragePeriod)
          .set({ endedAt: plan.closePeriod.endedAt })
          .where(eq(encounterCoveragePeriod.id, plan.closePeriod.periodId));
      }

      await tx.insert(encounterCoveragePeriod).values({
        coverageId: plan.openPeriod.coverageId,
        encounterId: input.encounterId,
        id: crypto.randomUUID(),
        reason: input.reason.trim() || null,
        recordedBy: context.session.user.id,
        startedAt: plan.openPeriod.startedAt,
      });

      await tx
        .update(encounter)
        .set({ coverageId: input.coverageId })
        .where(eq(encounter.id, input.encounterId));
    });

    recordAuditEventSafe(context, {
      actionCode: open
        ? "clinical.encounter.coverage.changed"
        : "clinical.encounter.coverage.assigned",
      encounterId: input.encounterId,
      entityId: input.coverageId,
      entityType: "encounter_coverage_period",
      patientId: existing.patientId,
      reasonCode: input.reason.trim() || null,
      resultCode: "success",
    });

    return {
      coverageId: input.coverageId,
      encounterId: input.encounterId,
      previousCoverageId: open?.coverageId ?? null,
    };
  });

/** Carga la cobertura, la valida y traduce el error del dominio a la API. */
async function assertCoverageAssignable(
  context: Parameters<typeof recordAuditEventSafe>[0] & { db: Db },
  params: {
    coverageId: string;
    encounterEndedAt: Date | null;
    occurredAt: Date;
    patientId: string;
    previous: CoveragePeriod | null;
    reason: string | null;
  }
): Promise<void> {
  const [row] = await context.db
    .select({
      effectiveFrom: coverage.effectiveFrom,
      effectiveTo: coverage.effectiveTo,
      id: coverage.id,
      patientId: coverage.patientId,
    })
    .from(coverage)
    .where(eq(coverage.id, params.coverageId))
    .limit(1);

  const error = validateCoverageChange({
    coverage: row ?? null,
    encounterEndedAt: params.encounterEndedAt,
    encounterPatientId: params.patientId,
    occurredAt: params.occurredAt,
    previous: params.previous,
    reason: params.reason,
  });

  if (!error) {
    return;
  }

  // `NOT_FOUND` para lo que no existe; el resto es un conflicto con el estado
  // actual, no una peticion malformada.
  throw new ORPCError(
    error.code === "COVERAGE_NOT_FOUND" ? "NOT_FOUND" : "CONFLICT",
    { message: error.message }
  );
}

const getEncounterProcedure = permissionProcedure(PERMISSIONS.ENCOUNTERS_READ)
  .input(getEncounterSchema)
  .use(
    encounterScopedProcedure(
      PERMISSIONS.ENCOUNTERS_READ,
      (input) => (input as z.infer<typeof getEncounterSchema>).id
    )
  )
  .output(encounterSchema)
  .handler(async ({ context, input }) => {
    const [foundEncounter] = await context.db
      .select()
      .from(encounter)
      .where(eq(encounter.id, input.id))
      .limit(1);

    if (!foundEncounter) {
      throw new ORPCError("NOT_FOUND", {
        message: "Encounter not found.",
      });
    }

    return foundEncounter;
  });

const listEncountersProcedure = permissionProcedure(PERMISSIONS.ENCOUNTERS_READ)
  .input(listEncountersSchema)
  .output(listEncountersResponseSchema)
  .handler(async ({ context, input }) => {
    await requireSiteOrPatientListScope(context, input, "read");

    const filters = [
      input.encounterType
        ? eq(encounter.encounterType, input.encounterType)
        : undefined,
      input.patientId ? eq(encounter.patientId, input.patientId) : undefined,
      input.siteId ? eq(encounter.siteId, input.siteId) : undefined,
      input.serviceUnitId
        ? eq(encounter.serviceUnitId, input.serviceUnitId)
        : undefined,
      input.status ? eq(encounter.status, input.status) : undefined,
      input.from ? gte(encounter.startedAt, input.from) : undefined,
      input.to ? lte(encounter.startedAt, input.to) : undefined,
      // La busqueda incluye al paciente: quien busca «Herrera» busca a una
      // persona, no un motivo de consulta que la mencione.
      input.search
        ? or(
            like(encounter.reasonForVisit, `%${input.search}%`),
            like(encounter.vidaCode, `%${input.search}%`),
            like(patient.firstName, `%${input.search}%`),
            like(patient.lastName1, `%${input.search}%`),
            like(patient.primaryDocumentNumber, `%${input.search}%`)
          )
        : undefined,
      input.practitionerId
        ? exists(
            context.db
              .select({ one: sql`1` })
              .from(encounterParticipant)
              .where(
                and(
                  eq(encounterParticipant.encounterId, encounter.id),
                  eq(encounterParticipant.practitionerId, input.practitionerId)
                )
              )
          )
        : undefined,
    ].filter((filter) => filter !== undefined);
    const where = filters.length > 0 ? and(...filters) : undefined;
    const sortColumn = encounter[input.sortBy];
    const orderBy =
      input.sortDirection === "asc" ? asc(sortColumn) : desc(sortColumn);

    // El profesional responsable sale de `encounter_participant`; se toma el
    // primero por fecha para no multiplicar filas cuando hay varios.
    const responsible = context.db
      .select({
        encounterId: encounterParticipant.encounterId,
        practitionerId: min(encounterParticipant.practitionerId).as(
          "practitioner_id"
        ),
      })
      .from(encounterParticipant)
      .groupBy(encounterParticipant.encounterId)
      .as("responsible");

    const [encounters, totalRows] = await Promise.all([
      context.db
        .select({
          careModality: encounter.careModality,
          causeExternalCode: encounter.causeExternalCode,
          condicionDestinoCode: encounter.condicionDestinoCode,
          coverageId: encounter.coverageId,
          createdAt: encounter.createdAt,
          admissionSource: encounter.admissionSource,
          encounterClass: encounter.encounterClass,
          encounterType: encounter.encounterType,
          endedAt: encounter.endedAt,
          finalidadConsultaCode: encounter.finalidadConsultaCode,
          id: encounter.id,
          modalidadAtencionCode: encounter.modalidadAtencionCode,
          patientBirthDate: patient.birthDate,
          patientDocumentNumber: patient.primaryDocumentNumber,
          patientDocumentType: patient.primaryDocumentType,
          patientId: encounter.patientId,
          patientName: sql<
            string | null
          >`${patient.firstName} || ' ' || ${patient.lastName1}`,
          patientSexAtBirth: patient.sexAtBirth,
          practitionerName: practitioner.fullName,
          reasonForVisit: encounter.reasonForVisit,
          serviceGroupCode: encounter.serviceGroupCode,
          serviceUnitId: encounter.serviceUnitId,
          serviceUnitName: serviceUnit.name,
          siteId: encounter.siteId,
          siteName: site.name,
          startedAt: encounter.startedAt,
          status: encounter.status,
          updatedAt: encounter.updatedAt,
          vidaCode: encounter.vidaCode,
        })
        .from(encounter)
        .leftJoin(patient, eq(encounter.patientId, patient.id))
        .leftJoin(site, eq(encounter.siteId, site.id))
        .leftJoin(serviceUnit, eq(encounter.serviceUnitId, serviceUnit.id))
        .leftJoin(responsible, eq(responsible.encounterId, encounter.id))
        .leftJoin(practitioner, eq(responsible.practitionerId, practitioner.id))
        .where(where)
        .orderBy(orderBy)
        .limit(input.limit)
        .offset(input.offset),
      context.db
        .select({ value: count() })
        .from(encounter)
        .leftJoin(patient, eq(encounter.patientId, patient.id))
        .where(where),
    ]);

    const result = {
      encounters,
      limit: input.limit,
      offset: input.offset,
      total: totalRows.at(0)?.value ?? 0,
    };

    recordAuthorizationSuccess(context, PERMISSIONS.ENCOUNTERS_READ, {
      entityType: "encounter",
      entityId: input.siteId ?? input.patientId ?? null,
      patientId: input.patientId ?? null,
      encounterId: null,
    });

    return result;
  });

const updateEncounterProcedure = permissionProcedure(
  PERMISSIONS.ENCOUNTERS_WRITE
)
  .input(updateEncounterSchema)
  .use(
    encounterScopedProcedure(
      PERMISSIONS.ENCOUNTERS_WRITE,
      (input) => (input as z.infer<typeof updateEncounterSchema>).id
    )
  )
  .output(encounterSchema)
  .handler(async ({ context, input }) => {
    const { id, ...data } = input;

    if (Object.keys(data).length === 0) {
      throw new ORPCError("BAD_REQUEST", {
        message: "No encounter fields were provided to update.",
      });
    }

    const [existingEncounter] = await context.db
      .select({ encounterType: encounter.encounterType })
      .from(encounter)
      .where(eq(encounter.id, id))
      .limit(1);

    if (!existingEncounter) {
      throw new ORPCError("NOT_FOUND", {
        message: "Encounter not found.",
      });
    }

    const nextEncounterType =
      data.encounterType ?? existingEncounter.encounterType;
    if (nextEncounterType === "clinical") {
      await validateEncounterRipsFields(context.db, data);
    }

    const [updatedEncounter] = await context.db
      .update(encounter)
      .set(data)
      .where(eq(encounter.id, id))
      .returning();

    if (!updatedEncounter) {
      throw new ORPCError("NOT_FOUND", {
        message: "Encounter not found.",
      });
    }

    return updatedEncounter;
  });

/**
 * Cerrar la atencion cierra tambien la cita que la origino.
 *
 * Sin esto la cita se quedaba «en sala» para siempre y alguien tenia que
 * marcarla «atendida» a mano en la agenda: el contador de atendidas del panel
 * dependia de disciplina manual, no del sistema. Solo avanza si la maquina de
 * estados lo permite (`arrived` -> `completed`), asi una cita ya cancelada o
 * marcada como inasistencia no se pisa. El fallo al cerrar la cita no tumba el
 * cierre clinico, que es el acto importante y ya quedo guardado.
 */
async function completeAppointmentForEncounter(
  context: Context,
  closedEncounter: { id: string; patientId: string }
): Promise<void> {
  const [linked] = await context.db
    .select({ id: appointment.id, status: appointment.status })
    .from(appointment)
    .where(eq(appointment.encounterId, closedEncounter.id))
    .limit(1);

  if (!(linked && canTransitionAppointment(linked.status, "completed"))) {
    return;
  }

  await context.db
    .update(appointment)
    .set({ status: "completed" })
    .where(eq(appointment.id, linked.id));

  recordAuditEventSafe(context, {
    actionCode: "scheduling.appointment.complete",
    entityType: "appointment",
    entityId: linked.id,
    patientId: closedEncounter.patientId,
    resultCode: "success",
  });
}

const closeEncounterProcedure = permissionProcedure(
  PERMISSIONS.ENCOUNTERS_WRITE
)
  .input(closeEncounterSchema)
  .use(
    encounterScopedProcedure(
      PERMISSIONS.ENCOUNTERS_WRITE,
      (input) => (input as z.infer<typeof closeEncounterSchema>).id
    )
  )
  .output(encounterSchema)
  .handler(async ({ context, input }) => {
    const [closedEncounter] = await context.db
      .update(encounter)
      .set({
        endedAt: input.endedAt,
        status: input.status,
      })
      .where(eq(encounter.id, input.id))
      .returning();

    if (!closedEncounter) {
      throw new ORPCError("NOT_FOUND", {
        message: "Encounter not found.",
      });
    }

    await completeAppointmentForEncounter(context, closedEncounter);

    return closedEncounter;
  });

const deleteEncounterProcedure = permissionProcedure(
  PERMISSIONS.ENCOUNTERS_WRITE
)
  .input(deleteEncounterSchema)
  .use(
    encounterScopedProcedure(
      PERMISSIONS.ENCOUNTERS_WRITE,
      (input) => (input as z.infer<typeof deleteEncounterSchema>).id
    )
  )
  .output(z.boolean())
  .handler(async ({ context, input }) => {
    const [existing] = await context.db
      .select()
      .from(encounter)
      .where(eq(encounter.id, input.id))
      .limit(1);

    if (!existing) {
      throw new ORPCError("NOT_FOUND", {
        message: "Encounter not found.",
      });
    }

    await context.db.delete(encounter).where(eq(encounter.id, input.id));
    return true;
  });

/**
 * Cronologia de un episodio.
 *
 * El indice clinico existia solo por paciente, asi que para saber que paso en
 * una atencion concreta habia que leer la historia entera y filtrar a ojo. Aqui
 * se acota al episodio y **se dice cuanto queda fuera**: una cronologia que se
 * limita en silencio parece la historia completa, y quien la lea daria por
 * inexistente lo que solo esta en otro episodio.
 */
const encounterTimelineProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_READ
)
  .input(
    z.object({
      dateFrom: z.coerce.date().optional(),
      dateTo: z.coerce.date().optional(),
      encounterId: z.string().min(1),
      entityTypes: z.array(z.string()).optional(),
    })
  )
  .output(
    z.object({
      entries: z.array(
        z.object({
          chronologyDate: z.date(),
          entityId: z.string(),
          entityType: z.string(),
          metadata: z.record(z.string(), z.unknown()),
          status: z.string(),
          title: z.string(),
          versionNo: z.number().nullable(),
        })
      ),
      totalCount: z.number(),
      /** Registros del paciente que pertenecen a otros episodios o a ninguno. */
      unlinkedCount: z.number(),
    })
  )
  .handler(async ({ context, input }) => {
    await requireEncounterAccess(context, input.encounterId, "read");

    const [row] = await context.db
      .select({ patientId: encounter.patientId })
      .from(encounter)
      .where(eq(encounter.id, input.encounterId))
      .limit(1);
    if (!row) {
      throw new ORPCError("NOT_FOUND", { message: "Episodio no encontrado." });
    }

    const index = await buildClinicalRecordIndex({
      dateFrom: input.dateFrom,
      dateTo: input.dateTo,
      db: context.db,
      encounterId: input.encounterId,
      entityTypes: input.entityTypes,
      patientId: row.patientId,
    });

    return {
      entries: index.entries.map((entry) => ({
        chronologyDate: entry.chronologyDate,
        entityId: entry.entityId,
        entityType: entry.entityType,
        metadata: entry.metadata,
        status: entry.status,
        title: entry.title,
        versionNo: entry.versionNo,
      })),
      totalCount: index.totalCount,
      unlinkedCount: index.unlinkedCount ?? 0,
    };
  });

export interface EncountersRouter extends Record<string, AnyRouter> {
  close: typeof closeEncounterProcedure;
  create: typeof createEncounterProcedure;
  delete: typeof deleteEncounterProcedure;
  get: typeof getEncounterProcedure;
  list: typeof listEncountersProcedure;
  setCoverage: typeof setCoverageProcedure;
  timeline: typeof encounterTimelineProcedure;
  update: typeof updateEncounterProcedure;
}

export const encountersRouter: EncountersRouter = {
  close: closeEncounterProcedure,
  create: createEncounterProcedure,
  setCoverage: setCoverageProcedure,
  delete: deleteEncounterProcedure,
  get: getEncounterProcedure,
  list: listEncountersProcedure,
  timeline: encounterTimelineProcedure,
  update: updateEncounterProcedure,
};
