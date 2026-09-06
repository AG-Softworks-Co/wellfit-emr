import {
  allergyIntolerance,
  diagnosis,
  encounter,
  interconsultation,
  observation,
  procedureRecord,
} from "@ibt-his-platform/db/schema/clinical";
import type { AnyRouter } from "@orpc/server";
import { ORPCError } from "@orpc/server";
import type { AnyColumn } from "drizzle-orm";
import { asc, desc, eq } from "drizzle-orm";
import { z } from "zod";

import {
  allergyCodingState,
  defaultRecodeReason,
  suggestGroups,
  summarizeCoding,
} from "../clinical/allergy-coding";
import {
  changedFields,
  describeChange,
  isTransitionReason,
  type RecordEntityType,
  type RecordSnapshot,
  validateCorrection,
  verifyRevisionChain,
} from "../clinical/record-revision";
import type { AuthenticatedContext } from "../context";
import {
  requireEncounterAccess,
  requirePatientAccess,
} from "../security/authorize";
import { PERMISSIONS } from "../security/permissions";
import {
  encounterScopedProcedure,
  patientScopedProcedure,
  permissionProcedure,
} from "../security/procedures";
import {
  enqueueRevisionWrite,
  listRecordRevisions,
  type RevisionAuthor,
  recordCorrectionRevision,
  recordCreationRevision,
} from "../services/record-revisions";
import {
  RIPS_TABLE_NAMES,
  validateRipsCode,
} from "../services/rips-validation";
import { loadAllergenGroups } from "./rips-reference";

const nonEmptyStringSchema = z.string().min(1);
const optionalNullableStringSchema = z.string().min(1).nullable().optional();

const diagnosisSchema = z.object({
  certainty: z.string().nullable(),
  code: z.string(),
  codeSystem: z.string(),
  description: z.string(),
  diagnosisType: z.string(),
  documentVersionId: z.string().nullable(),
  encounterId: z.string(),
  id: z.string(),
  onsetAt: z.date().nullable(),
  rank: z.number().nullable(),
  ripsReferenceName: z.string().nullable(),
});

const allergySchema = z.object({
  codeSystem: z.string(),
  criticality: z.string().nullable(),
  id: z.string(),
  patientId: z.string(),
  reactionText: z.string().nullable(),
  recordedAt: z.date(),
  recordedBy: z.string(),
  status: z.string(),
  substanceCode: z.string(),
});

const observationSchema = z.object({
  code: z.string().nullable(),
  codeSystem: z.string().nullable(),
  documentVersionId: z.string().nullable(),
  encounterId: z.string(),
  id: z.string(),
  observationType: z.string(),
  observedAt: z.date(),
  patientId: z.string(),
  status: z.string(),
  valueNum: z.number().nullable(),
  valueText: z.string().nullable(),
  valueUnit: z.string().nullable(),
});

const procedureSchema = z.object({
  cupsCode: z.string(),
  description: z.string(),
  encounterId: z.string(),
  id: z.string(),
  patientId: z.string(),
  performedAt: z.date().nullable(),
  performerId: z.string().nullable(),
  ripsReferenceName: z.string().nullable(),
  status: z.string(),
});

const createDiagnosisSchema = z.object({
  certainty: optionalNullableStringSchema,
  code: nonEmptyStringSchema,
  codeSystem: nonEmptyStringSchema,
  description: nonEmptyStringSchema,
  diagnosisType: nonEmptyStringSchema,
  documentVersionId: optionalNullableStringSchema,
  encounterId: nonEmptyStringSchema,
  onsetAt: z.coerce.date().nullable().optional(),
  rank: z.number().int().nullable().optional(),
});

const createAllergySchema = z.object({
  codeSystem: nonEmptyStringSchema,
  criticality: optionalNullableStringSchema,
  patientId: nonEmptyStringSchema,
  reactionText: optionalNullableStringSchema,
  recordedAt: z.coerce.date(),
  recordedBy: nonEmptyStringSchema,
  status: nonEmptyStringSchema,
  substanceCode: nonEmptyStringSchema,
});

const createObservationSchema = z.object({
  code: optionalNullableStringSchema,
  codeSystem: optionalNullableStringSchema,
  documentVersionId: optionalNullableStringSchema,
  encounterId: nonEmptyStringSchema,
  observationType: nonEmptyStringSchema,
  observedAt: z.coerce.date(),
  patientId: nonEmptyStringSchema,
  status: nonEmptyStringSchema,
  valueNum: z.number().nullable().optional(),
  valueText: optionalNullableStringSchema,
  valueUnit: optionalNullableStringSchema,
});

const createProcedureSchema = z.object({
  cupsCode: nonEmptyStringSchema,
  description: nonEmptyStringSchema,
  encounterId: nonEmptyStringSchema,
  patientId: nonEmptyStringSchema,
  performedAt: z.coerce.date().nullable().optional(),
  performerId: optionalNullableStringSchema,
  status: nonEmptyStringSchema,
});

const encounterListSchema = z.object({
  encounterId: nonEmptyStringSchema,
  sortDirection: z.enum(["asc", "desc"]).default("asc"),
});

const patientListSchema = z.object({
  patientId: nonEmptyStringSchema,
  sortDirection: z.enum(["asc", "desc"]).default("desc"),
});

function orderByDirection(column: AnyColumn, direction: "asc" | "desc") {
  return direction === "asc" ? asc(column) : desc(column);
}

function throwCreateError(recordName: string): never {
  throw new ORPCError("INTERNAL_SERVER_ERROR", {
    message: `Failed to create ${recordName}.`,
  });
}

/**
 * Autor del cambio: el usuario siempre, el profesional cuando se conoce.
 *
 * El usuario identifica a quien opero el sistema; el profesional, a quien
 * responde clinicamente. No son lo mismo y la historia necesita ambos.
 */
function revisionAuthor(context: AuthenticatedContext): RevisionAuthor {
  return {
    practitionerId: context.actor?.practitionerId ?? null,
    userId: context.session.user.id,
  };
}

/** Paciente del episodio: `diagnosis` no lo guarda, y la revision lo exige. */
async function patientIdOfEncounter(
  context: AuthenticatedContext,
  encounterId: string
): Promise<string> {
  const [row] = await context.db
    .select({ patientId: encounter.patientId })
    .from(encounter)
    .where(eq(encounter.id, encounterId))
    .limit(1);
  if (!row) {
    throw new ORPCError("NOT_FOUND", { message: "Episodio no encontrado." });
  }
  return row.patientId;
}

/** Campos clinicos que se versionan de cada registro. */
function diagnosisSnapshot(row: {
  certainty: string | null;
  code: string;
  codeSystem: string;
  description: string;
  diagnosisType: string;
  onsetAt: Date | null;
  rank: number | null;
}): RecordSnapshot {
  return {
    certainty: row.certainty,
    code: row.code,
    codeSystem: row.codeSystem,
    description: row.description,
    diagnosisType: row.diagnosisType,
    onsetAt: row.onsetAt ? row.onsetAt.toISOString() : null,
    rank: row.rank,
  };
}

function observationSnapshot(row: {
  code: string | null;
  codeSystem: string | null;
  observationType: string;
  status: string;
  valueNum: number | null;
  valueText: string | null;
  valueUnit: string | null;
}): RecordSnapshot {
  return {
    code: row.code,
    codeSystem: row.codeSystem,
    observationType: row.observationType,
    status: row.status,
    valueNum: row.valueNum,
    valueText: row.valueText,
    valueUnit: row.valueUnit,
  };
}

function procedureSnapshot(row: {
  cupsCode: string;
  description: string;
  performedAt: Date | null;
  performerId: string | null;
  status: string;
}): RecordSnapshot {
  return {
    cupsCode: row.cupsCode,
    description: row.description,
    performedAt: row.performedAt ? row.performedAt.toISOString() : null,
    performerId: row.performerId,
    status: row.status,
  };
}

function allergySnapshotOf(row: {
  codeSystem: string;
  criticality: string | null;
  reactionText: string | null;
  status: string;
  substanceCode: string;
}): RecordSnapshot {
  return {
    codeSystem: row.codeSystem,
    criticality: row.criticality,
    reactionText: row.reactionText,
    status: row.status,
    substanceCode: row.substanceCode,
  };
}

/**
 * Comprueba la correccion **antes** de tocar la fila.
 *
 * Validar despues del UPDATE obligaria a deshacerlo con un rollback, y el error
 * que llegaria a quien corrige seria el del rollback y no el motivo real.
 */
function assertCorrectable(
  before: RecordSnapshot,
  after: RecordSnapshot,
  changeReason: string
): void {
  const error = validateCorrection(changeReason, changedFields(before, after));
  if (error) {
    throw new ORPCError("BAD_REQUEST", { message: error.message });
  }
}

/**
 * Transaccion serializada para escrituras con historial.
 *
 * Misma firma que `db.transaction`, pero en cola: ver `enqueueRevisionWrite`.
 */
type Transaction = Parameters<
  Parameters<AuthenticatedContext["db"]["transaction"]>[0]
>[0];

function serializedTransaction<T>(
  db: AuthenticatedContext["db"],
  handler: (tx: Transaction) => Promise<T>
): Promise<T> {
  return enqueueRevisionWrite(
    () => db.transaction(handler as never) as Promise<T>
  );
}

const createDiagnosisProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_WRITE
)
  .input(createDiagnosisSchema)
  .use(
    encounterScopedProcedure(
      PERMISSIONS.CLINICAL_RECORDS_WRITE,
      (input) => (input as z.infer<typeof createDiagnosisSchema>).encounterId
    )
  )
  .output(diagnosisSchema)
  .handler(async ({ context, input }) => {
    await validateRipsCode(
      context.db,
      RIPS_TABLE_NAMES.tipoDiagnosticoPrincipal,
      input.diagnosisType,
      { requireEnabled: true }
    );

    let ripsReferenceName: string | null = null;
    if (input.codeSystem.toUpperCase() === "CIE10") {
      const cieEntry = await validateRipsCode(
        context.db,
        RIPS_TABLE_NAMES.cie10,
        input.code,
        { requireEnabled: true }
      );
      ripsReferenceName = cieEntry.name;
    }

    const patientId = await patientIdOfEncounter(context, input.encounterId);
    const author = revisionAuthor(context);

    const createdDiagnosis = await serializedTransaction(
      context.db,
      async (tx) => {
        const [row] = await tx
          .insert(diagnosis)
          .values({
            ...input,
            id: crypto.randomUUID(),
            ripsReferenceName,
          })
          .returning();
        if (!row) {
          return null;
        }
        // La revision 1 fija el valor original: sin ella, la historia empezaria
        // en la primera correccion y no se sabria que se registro al principio.
        await recordCreationRevision(tx, {
          author,
          payload: diagnosisSnapshot(row),
          target: {
            encounterId: row.encounterId,
            entityId: row.id,
            entityType: "diagnosis",
            patientId,
          },
        });
        return row;
      }
    );

    return createdDiagnosis ?? throwCreateError("diagnosis");
  });

const listDiagnosesProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_READ
)
  .input(encounterListSchema)
  .use(
    encounterScopedProcedure(
      PERMISSIONS.CLINICAL_RECORDS_READ,
      (input) => (input as z.infer<typeof encounterListSchema>).encounterId
    )
  )
  .output(z.array(diagnosisSchema))
  .handler(({ context, input }) =>
    context.db
      .select()
      .from(diagnosis)
      .where(eq(diagnosis.encounterId, input.encounterId))
      .orderBy(orderByDirection(diagnosis.rank, input.sortDirection))
  );

const createAllergyProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_WRITE
)
  .input(createAllergySchema)
  .use(
    patientScopedProcedure(
      PERMISSIONS.CLINICAL_RECORDS_WRITE,
      (input) => (input as z.infer<typeof createAllergySchema>).patientId
    )
  )
  .output(allergySchema)
  .handler(async ({ context, input }) => {
    const author = revisionAuthor(context);
    const createdAllergy = await serializedTransaction(
      context.db,
      async (tx) => {
        const [row] = await tx
          .insert(allergyIntolerance)
          .values({
            ...input,
            id: crypto.randomUUID(),
          })
          .returning();
        if (!row) {
          return null;
        }
        await recordCreationRevision(tx, {
          author,
          payload: allergySnapshotOf(row),
          target: {
            encounterId: null,
            entityId: row.id,
            entityType: "allergy_intolerance",
            patientId: row.patientId,
          },
        });
        return row;
      }
    );

    return createdAllergy ?? throwCreateError("allergy");
  });

const listAllergiesProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_READ
)
  .input(patientListSchema)
  .use(
    patientScopedProcedure(
      PERMISSIONS.CLINICAL_RECORDS_READ,
      (input) => (input as z.infer<typeof patientListSchema>).patientId
    )
  )
  .output(z.array(allergySchema))
  .handler(({ context, input }) =>
    context.db
      .select()
      .from(allergyIntolerance)
      .where(eq(allergyIntolerance.patientId, input.patientId))
      .orderBy(
        orderByDirection(allergyIntolerance.recordedAt, input.sortDirection)
      )
  );

const allergyCodingReviewSchema = z.object({
  patientId: nonEmptyStringSchema,
});

const allergyCodingReviewResponseSchema = z.object({
  allergies: z.array(
    z.object({
      codeSystem: z.string(),
      criticality: z.string().nullable(),
      id: z.string(),
      reactionText: z.string().nullable(),
      state: z.enum(["checkable", "non-drug", "uncoded", "inactive"]),
      status: z.string(),
      substanceCode: z.string(),
      suggestions: z.array(
        z.object({
          code: z.string(),
          /** Motivo redactado para la revisión encadenada de esta recodificación. */
          defaultReason: z.string(),
          label: z.string().nullable(),
          matchedSubstance: z.string().nullable(),
          reason: z.string(),
        })
      ),
    })
  ),
  summary: z.object({
    checkable: z.number(),
    nonDrug: z.number(),
    uncoded: z.number(),
  }),
});

/**
 * Qué alergias del paciente se pueden cotejar al prescribir, y cuáles no.
 *
 * R—08 dejó constancia honesta de lo que no se comprueba, pero dejar constancia
 * no lo corrige: una alergia en texto libre —o codificada contra CIE-10, que
 * pasa— sigue apareciendo en la cabecera con su criticidad alta y sigue sin
 * poder frenar una receta. Esta consulta es la que hace visible ese hueco y
 * ofrece el camino para cerrarlo.
 *
 * **Propone, no decide.** Las sugerencias salen de parecidos de texto contra el
 * catálogo de alérgenos; recodificar es un acto clínico y lo confirma una
 * persona, por `updateAllergy`, que exige motivo y deja revisión encadenada. Un
 * alérgeno mal codificado es peor que uno sin codificar: el segundo se declara
 * no comprobado, el primero bloquea el fármaco que no es y deja pasar el que sí.
 */
const allergyCodingReviewProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_READ
)
  .input(allergyCodingReviewSchema)
  .use(
    patientScopedProcedure(
      PERMISSIONS.CLINICAL_RECORDS_READ,
      (input) => (input as z.infer<typeof allergyCodingReviewSchema>).patientId
    )
  )
  .output(allergyCodingReviewResponseSchema)
  .handler(async ({ context, input }) => {
    const rows = await context.db
      .select()
      .from(allergyIntolerance)
      .where(eq(allergyIntolerance.patientId, input.patientId))
      .orderBy(desc(allergyIntolerance.recordedAt));

    // El catalogo se carga una vez, no una por alergia: son 234 grupos con sus
    // sustancias, y agregarlo por fila convertiria una pantalla en una espera.
    const groups = await loadAllergenGroups(context.db);

    return {
      allergies: rows.map((allergy) => {
        const state = allergyCodingState(allergy);
        const needsCoding = state === "uncoded";
        return {
          codeSystem: allergy.codeSystem,
          criticality: allergy.criticality,
          id: allergy.id,
          reactionText: allergy.reactionText,
          state,
          status: allergy.status,
          substanceCode: allergy.substanceCode,
          // El motivo viaja con cada propuesta y no con la alergia: cada grupo
          // produce un motivo distinto, y armarlo en la pantalla dejaria la
          // redaccion de un dato de historia clinica en dos sitios.
          suggestions: needsCoding
            ? suggestGroups(allergy.substanceCode, groups).map(
                (suggestion) => ({
                  ...suggestion,
                  defaultReason: defaultRecodeReason(
                    allergy.substanceCode,
                    allergy.codeSystem,
                    suggestion.code
                  ),
                })
              )
            : [],
        };
      }),
      summary: summarizeCoding(rows),
    };
  });

const createObservationProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_WRITE
)
  .input(createObservationSchema)
  .use(
    encounterScopedProcedure(
      PERMISSIONS.CLINICAL_RECORDS_WRITE,
      (input) => (input as z.infer<typeof createObservationSchema>).encounterId
    )
  )
  .output(observationSchema)
  .handler(async ({ context, input }) => {
    const author = revisionAuthor(context);
    const createdObservation = await serializedTransaction(
      context.db,
      async (tx) => {
        const [row] = await tx
          .insert(observation)
          .values({
            ...input,
            id: crypto.randomUUID(),
          })
          .returning();
        if (!row) {
          return null;
        }
        await recordCreationRevision(tx, {
          author,
          payload: observationSnapshot(row),
          target: {
            encounterId: row.encounterId,
            entityId: row.id,
            entityType: "observation",
            patientId: row.patientId,
          },
        });
        return row;
      }
    );

    return createdObservation ?? throwCreateError("observation");
  });

const listObservationsProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_READ
)
  .input(encounterListSchema)
  .use(
    encounterScopedProcedure(
      PERMISSIONS.CLINICAL_RECORDS_READ,
      (input) => (input as z.infer<typeof encounterListSchema>).encounterId
    )
  )
  .output(z.array(observationSchema))
  .handler(({ context, input }) =>
    context.db
      .select()
      .from(observation)
      .where(eq(observation.encounterId, input.encounterId))
      .orderBy(orderByDirection(observation.observedAt, input.sortDirection))
  );

const createProcedureProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_WRITE
)
  .input(createProcedureSchema)
  .use(
    encounterScopedProcedure(
      PERMISSIONS.CLINICAL_RECORDS_WRITE,
      (input) => (input as z.infer<typeof createProcedureSchema>).encounterId
    )
  )
  .output(procedureSchema)
  .handler(async ({ context, input }) => {
    const cupsEntry = await validateRipsCode(
      context.db,
      RIPS_TABLE_NAMES.cups,
      input.cupsCode,
      { requireEnabled: true }
    );

    const author = revisionAuthor(context);
    const createdProcedure = await serializedTransaction(
      context.db,
      async (tx) => {
        const [row] = await tx
          .insert(procedureRecord)
          .values({
            ...input,
            id: crypto.randomUUID(),
            ripsReferenceName: cupsEntry.name,
          })
          .returning();
        if (!row) {
          return null;
        }
        await recordCreationRevision(tx, {
          author,
          payload: procedureSnapshot(row),
          target: {
            encounterId: row.encounterId,
            entityId: row.id,
            entityType: "procedure_record",
            patientId: row.patientId,
          },
        });
        return row;
      }
    );

    return createdProcedure ?? throwCreateError("procedure");
  });

const listProceduresProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_READ
)
  .input(encounterListSchema)
  .use(
    encounterScopedProcedure(
      PERMISSIONS.CLINICAL_RECORDS_READ,
      (input) => (input as z.infer<typeof encounterListSchema>).encounterId
    )
  )
  .output(z.array(procedureSchema))
  .handler(({ context, input }) =>
    context.db
      .select()
      .from(procedureRecord)
      .where(eq(procedureRecord.encounterId, input.encounterId))
      .orderBy(
        orderByDirection(procedureRecord.performedAt, input.sortDirection)
      )
  );

const updateDiagnosisSchema = z.object({
  id: nonEmptyStringSchema,
  /**
   * Obligatorio: corregir una historia clinica sin decir por que no es corregir.
   *
   * El esquema acepta la cadena vacia a proposito. Si la exigencia viviera aqui,
   * el rechazo llegaria como «Input validation failed» y quien corrige no sabria
   * que le falta; `validateCorrection` la comprueba y explica.
   */
  changeReason: z.string(),
  certainty: optionalNullableStringSchema,
  code: nonEmptyStringSchema,
  codeSystem: nonEmptyStringSchema,
  description: nonEmptyStringSchema,
  diagnosisType: nonEmptyStringSchema,
  onsetAt: z.coerce.date().nullable().optional(),
  rank: z.number().int().nullable().optional(),
});

const updateDiagnosisProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_WRITE
)
  .input(updateDiagnosisSchema)
  .output(diagnosisSchema)
  .handler(async ({ context, input }) => {
    const { changeReason, id, ...updates } = input;
    const [existing] = await context.db
      .select()
      .from(diagnosis)
      .where(eq(diagnosis.id, id))
      .limit(1);
    if (!existing) {
      throw new ORPCError("NOT_FOUND", { message: "Diagnosis not found." });
    }

    await requireEncounterAccess(context, existing.encounterId, "write");

    let ripsReferenceName: string | null = existing.ripsReferenceName;
    if (
      updates.codeSystem.toUpperCase() === "CIE10" &&
      updates.code !== existing.code
    ) {
      const cieEntry = await validateRipsCode(
        context.db,
        RIPS_TABLE_NAMES.cie10,
        updates.code,
        { requireEnabled: true }
      );
      ripsReferenceName = cieEntry.name;
    }

    const patientId = await patientIdOfEncounter(context, existing.encounterId);

    const before = diagnosisSnapshot(existing);
    const after = diagnosisSnapshot({ ...existing, ...updates });
    assertCorrectable(before, after, changeReason);

    const updated = await serializedTransaction(context.db, async (tx) => {
      const [row] = await tx
        .update(diagnosis)
        .set({ ...updates, ripsReferenceName })
        .where(eq(diagnosis.id, id))
        .returning();
      if (!row) {
        return null;
      }
      await recordCorrectionRevision(tx, {
        author: revisionAuthor(context),
        before,
        changeReason,
        payload: diagnosisSnapshot(row),
        target: {
          encounterId: row.encounterId,
          entityId: row.id,
          entityType: "diagnosis",
          patientId,
        },
      });
      return row;
    });

    return updated ?? throwCreateError("diagnosis");
  });

const updateAllergySchema = z.object({
  id: nonEmptyStringSchema,
  /**
   * Obligatorio: corregir una historia clinica sin decir por que no es corregir.
   *
   * El esquema acepta la cadena vacia a proposito. Si la exigencia viviera aqui,
   * el rechazo llegaria como «Input validation failed» y quien corrige no sabria
   * que le falta; `validateCorrection` la comprueba y explica.
   */
  changeReason: z.string(),
  codeSystem: nonEmptyStringSchema,
  criticality: optionalNullableStringSchema,
  reactionText: optionalNullableStringSchema,
  status: nonEmptyStringSchema,
  substanceCode: nonEmptyStringSchema,
});

const updateAllergyProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_WRITE
)
  .input(updateAllergySchema)
  .output(allergySchema)
  .handler(async ({ context, input }) => {
    const { changeReason, id, ...updates } = input;
    const [existing] = await context.db
      .select()
      .from(allergyIntolerance)
      .where(eq(allergyIntolerance.id, id))
      .limit(1);
    if (!existing) {
      throw new ORPCError("NOT_FOUND", { message: "Allergy not found." });
    }

    await requirePatientAccess(context, existing.patientId, "write");

    const before = allergySnapshotOf(existing);
    const after = allergySnapshotOf({ ...existing, ...updates });
    assertCorrectable(before, after, changeReason);

    const updated = await serializedTransaction(context.db, async (tx) => {
      const [row] = await tx
        .update(allergyIntolerance)
        .set(updates)
        .where(eq(allergyIntolerance.id, id))
        .returning();
      if (!row) {
        return null;
      }
      await recordCorrectionRevision(tx, {
        author: revisionAuthor(context),
        before,
        changeReason,
        payload: allergySnapshotOf(row),
        target: {
          encounterId: null,
          entityId: row.id,
          entityType: "allergy_intolerance",
          patientId: row.patientId,
        },
      });
      return row;
    });

    return updated ?? throwCreateError("allergy");
  });

const updateObservationSchema = z.object({
  id: nonEmptyStringSchema,
  /**
   * Obligatorio: corregir una historia clinica sin decir por que no es corregir.
   *
   * El esquema acepta la cadena vacia a proposito. Si la exigencia viviera aqui,
   * el rechazo llegaria como «Input validation failed» y quien corrige no sabria
   * que le falta; `validateCorrection` la comprueba y explica.
   */
  changeReason: z.string(),
  code: optionalNullableStringSchema,
  codeSystem: optionalNullableStringSchema,
  observationType: nonEmptyStringSchema,
  status: nonEmptyStringSchema,
  valueNum: z.number().nullable().optional(),
  valueText: optionalNullableStringSchema,
  valueUnit: optionalNullableStringSchema,
});

const updateObservationProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_WRITE
)
  .input(updateObservationSchema)
  .output(observationSchema)
  .handler(async ({ context, input }) => {
    const { changeReason, id, ...updates } = input;
    const [existing] = await context.db
      .select()
      .from(observation)
      .where(eq(observation.id, id))
      .limit(1);
    if (!existing) {
      throw new ORPCError("NOT_FOUND", { message: "Observation not found." });
    }

    await requireEncounterAccess(context, existing.encounterId, "write");

    const before = observationSnapshot(existing);
    const after = observationSnapshot({ ...existing, ...updates });
    assertCorrectable(before, after, changeReason);

    const updated = await serializedTransaction(context.db, async (tx) => {
      const [row] = await tx
        .update(observation)
        .set(updates)
        .where(eq(observation.id, id))
        .returning();
      if (!row) {
        return null;
      }
      await recordCorrectionRevision(tx, {
        author: revisionAuthor(context),
        before,
        changeReason,
        payload: observationSnapshot(row),
        target: {
          encounterId: row.encounterId,
          entityId: row.id,
          entityType: "observation",
          patientId: row.patientId,
        },
      });
      return row;
    });

    return updated ?? throwCreateError("observation");
  });

const updateProcedureSchema = z.object({
  id: nonEmptyStringSchema,
  /**
   * Obligatorio: corregir una historia clinica sin decir por que no es corregir.
   *
   * El esquema acepta la cadena vacia a proposito. Si la exigencia viviera aqui,
   * el rechazo llegaria como «Input validation failed» y quien corrige no sabria
   * que le falta; `validateCorrection` la comprueba y explica.
   */
  changeReason: z.string(),
  cupsCode: nonEmptyStringSchema,
  description: nonEmptyStringSchema,
  performedAt: z.coerce.date().nullable().optional(),
  performerId: optionalNullableStringSchema,
  status: nonEmptyStringSchema,
});

const updateProcedureProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_WRITE
)
  .input(updateProcedureSchema)
  .output(procedureSchema)
  .handler(async ({ context, input }) => {
    const { changeReason, id, ...updates } = input;
    const [existing] = await context.db
      .select()
      .from(procedureRecord)
      .where(eq(procedureRecord.id, id))
      .limit(1);
    if (!existing) {
      throw new ORPCError("NOT_FOUND", { message: "Procedure not found." });
    }

    await requireEncounterAccess(context, existing.encounterId, "write");

    let ripsReferenceName: string | null = existing.ripsReferenceName;
    if (updates.cupsCode !== existing.cupsCode) {
      const cupsEntry = await validateRipsCode(
        context.db,
        RIPS_TABLE_NAMES.cups,
        updates.cupsCode,
        { requireEnabled: true }
      );
      ripsReferenceName = cupsEntry.name;
    }

    const before = procedureSnapshot(existing);
    const after = procedureSnapshot({ ...existing, ...updates });
    assertCorrectable(before, after, changeReason);

    const updated = await serializedTransaction(context.db, async (tx) => {
      const [row] = await tx
        .update(procedureRecord)
        .set({ ...updates, ripsReferenceName })
        .where(eq(procedureRecord.id, id))
        .returning();
      if (!row) {
        return null;
      }
      await recordCorrectionRevision(tx, {
        author: revisionAuthor(context),
        before,
        changeReason,
        payload: procedureSnapshot(row),
        target: {
          encounterId: row.encounterId,
          entityId: row.id,
          entityType: "procedure_record",
          patientId: row.patientId,
        },
      });
      return row;
    });

    return updated ?? throwCreateError("procedure");
  });

const RECORD_ENTITY_VALUES = [
  "diagnosis",
  "observation",
  "procedure_record",
  "allergy_intolerance",
  "interconsultation",
] as const;

/** Localiza el registro y comprueba que quien pregunta puede verlo. */
async function authorizeRecordRead(
  context: AuthenticatedContext,
  entityType: RecordEntityType,
  entityId: string
): Promise<void> {
  if (entityType === "allergy_intolerance") {
    const [row] = await context.db
      .select({ patientId: allergyIntolerance.patientId })
      .from(allergyIntolerance)
      .where(eq(allergyIntolerance.id, entityId))
      .limit(1);
    if (!row) {
      throw new ORPCError("NOT_FOUND", { message: "Registro no encontrado." });
    }
    await requirePatientAccess(context, row.patientId, "read");
    return;
  }

  const TABLES = {
    diagnosis,
    interconsultation,
    observation,
    procedure_record: procedureRecord,
  } as const;
  const table = TABLES[entityType];

  const [row] = await context.db
    .select({ encounterId: table.encounterId })
    .from(table)
    .where(eq(table.id, entityId))
    .limit(1);
  if (!row) {
    throw new ORPCError("NOT_FOUND", { message: "Registro no encontrado." });
  }
  await requireEncounterAccess(context, row.encounterId, "read");
}

/** Resume una revision segun lo que fue: creacion, transicion o correccion. */
function describeRevision(
  changeReason: string | null,
  changedFieldList: string[]
): string {
  if (!changeReason) {
    return "Registro creado";
  }
  if (isTransitionReason(changeReason)) {
    return changeReason;
  }
  return describeChange(changedFieldList);
}

/**
 * Historial de un registro clinico, con la verificacion de su cadena.
 *
 * Devuelve tambien los problemas de integridad: una pantalla que muestre el
 * historial sin decir si la cadena esta intacta daria una falsa sensacion de
 * garantia, que es peor que no mostrarlo.
 */
const recordHistoryProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_READ
)
  .input(
    z.object({
      entityId: nonEmptyStringSchema,
      entityType: z.enum(RECORD_ENTITY_VALUES),
    })
  )
  .output(
    z.object({
      chainIntact: z.boolean(),
      problems: z.array(
        z.object({
          code: z.string(),
          message: z.string(),
          revisionNo: z.number(),
        })
      ),
      revisions: z.array(
        z.object({
          authorPractitionerId: z.string().nullable(),
          authorUserId: z.string(),
          changedFields: z.array(z.string()),
          changeReason: z.string().nullable(),
          changeSummary: z.string(),
          hashSha256: z.string(),
          id: z.string(),
          occurredAt: z.date(),
          payload: z.record(z.string(), z.unknown()),
          revisionNo: z.number(),
        })
      ),
    })
  )
  .handler(async ({ context, input }) => {
    await authorizeRecordRead(context, input.entityType, input.entityId);

    const revisions = await listRecordRevisions(context.db, {
      entityId: input.entityId,
      entityType: input.entityType,
    });
    const problems = await verifyRevisionChain(revisions);

    return {
      chainIntact: problems.length === 0,
      problems,
      revisions: revisions.map((revision) => ({
        authorPractitionerId: revision.authorPractitionerId,
        authorUserId: revision.authorUserId,
        changedFields: revision.changedFieldList,
        changeReason: revision.changeReason,
        // Se decide por el motivo, no por el numero: un registro anterior al
        // versionado abre su cadena con una correccion, y esa revision 1 no es
        // una creacion aunque lo parezca por el numero. Una transicion de flujo
        // tampoco es una correccion, y su propio motivo ya la describe.
        changeSummary: describeRevision(
          revision.changeReason,
          revision.changedFieldList
        ),
        hashSha256: revision.hashSha256,
        id: revision.id,
        occurredAt: revision.occurredAt,
        payload: revision.payload as Record<string, unknown>,
        revisionNo: revision.revisionNo,
      })),
    };
  });

export interface ClinicalRecordsRouter extends Record<string, AnyRouter> {
  allergyCodingReview: typeof allergyCodingReviewProcedure;
  createAllergy: typeof createAllergyProcedure;
  createDiagnosis: typeof createDiagnosisProcedure;
  createObservation: typeof createObservationProcedure;
  createProcedure: typeof createProcedureProcedure;
  listAllergies: typeof listAllergiesProcedure;
  listDiagnoses: typeof listDiagnosesProcedure;
  listObservations: typeof listObservationsProcedure;
  listProcedures: typeof listProceduresProcedure;
  recordHistory: typeof recordHistoryProcedure;
  updateAllergy: typeof updateAllergyProcedure;
  updateDiagnosis: typeof updateDiagnosisProcedure;
  updateObservation: typeof updateObservationProcedure;
  updateProcedure: typeof updateProcedureProcedure;
}

export const clinicalRecordsRouter: ClinicalRecordsRouter = {
  createAllergy: createAllergyProcedure,
  createDiagnosis: createDiagnosisProcedure,
  createObservation: createObservationProcedure,
  createProcedure: createProcedureProcedure,
  allergyCodingReview: allergyCodingReviewProcedure,
  listAllergies: listAllergiesProcedure,
  listDiagnoses: listDiagnosesProcedure,
  listObservations: listObservationsProcedure,
  listProcedures: listProceduresProcedure,
  recordHistory: recordHistoryProcedure,
  updateAllergy: updateAllergyProcedure,
  updateDiagnosis: updateDiagnosisProcedure,
  updateObservation: updateObservationProcedure,
  updateProcedure: updateProcedureProcedure,
};
