import {
  allergyIntolerance,
  diagnosis,
  observation,
  procedureRecord,
} from "@ibt-his-platform/db/schema/clinical";
import type { AnyRouter } from "@orpc/server";
import { ORPCError } from "@orpc/server";
import type { AnyColumn } from "drizzle-orm";
import { asc, desc, eq } from "drizzle-orm";
import { z } from "zod";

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
  RIPS_TABLE_NAMES,
  validateRipsCode,
} from "../services/rips-validation";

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

    const [createdDiagnosis] = await context.db
      .insert(diagnosis)
      .values({
        ...input,
        id: crypto.randomUUID(),
        ripsReferenceName,
      })
      .returning();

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
    const [createdAllergy] = await context.db
      .insert(allergyIntolerance)
      .values({
        ...input,
        id: crypto.randomUUID(),
      })
      .returning();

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
    const [createdObservation] = await context.db
      .insert(observation)
      .values({
        ...input,
        id: crypto.randomUUID(),
      })
      .returning();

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

    const [createdProcedure] = await context.db
      .insert(procedureRecord)
      .values({
        ...input,
        id: crypto.randomUUID(),
        ripsReferenceName: cupsEntry.name,
      })
      .returning();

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
    const { id, ...updates } = input;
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

    const [updated] = await context.db
      .update(diagnosis)
      .set({ ...updates, ripsReferenceName })
      .where(eq(diagnosis.id, id))
      .returning();
    return updated ?? throwCreateError("diagnosis");
  });

const updateAllergySchema = z.object({
  id: nonEmptyStringSchema,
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
    const { id, ...updates } = input;
    const [existing] = await context.db
      .select()
      .from(allergyIntolerance)
      .where(eq(allergyIntolerance.id, id))
      .limit(1);
    if (!existing) {
      throw new ORPCError("NOT_FOUND", { message: "Allergy not found." });
    }

    await requirePatientAccess(context, existing.patientId, "write");
    const [updated] = await context.db
      .update(allergyIntolerance)
      .set(updates)
      .where(eq(allergyIntolerance.id, id))
      .returning();
    return updated ?? throwCreateError("allergy");
  });

const updateObservationSchema = z.object({
  id: nonEmptyStringSchema,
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
    const { id, ...updates } = input;
    const [existing] = await context.db
      .select()
      .from(observation)
      .where(eq(observation.id, id))
      .limit(1);
    if (!existing) {
      throw new ORPCError("NOT_FOUND", { message: "Observation not found." });
    }

    await requireEncounterAccess(context, existing.encounterId, "write");
    const [updated] = await context.db
      .update(observation)
      .set(updates)
      .where(eq(observation.id, id))
      .returning();
    return updated ?? throwCreateError("observation");
  });

const updateProcedureSchema = z.object({
  id: nonEmptyStringSchema,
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
    const { id, ...updates } = input;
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

    const [updated] = await context.db
      .update(procedureRecord)
      .set({ ...updates, ripsReferenceName })
      .where(eq(procedureRecord.id, id))
      .returning();
    return updated ?? throwCreateError("procedure");
  });

export interface ClinicalRecordsRouter extends Record<string, AnyRouter> {
  createAllergy: typeof createAllergyProcedure;
  createDiagnosis: typeof createDiagnosisProcedure;
  createObservation: typeof createObservationProcedure;
  createProcedure: typeof createProcedureProcedure;
  listAllergies: typeof listAllergiesProcedure;
  listDiagnoses: typeof listDiagnosesProcedure;
  listObservations: typeof listObservationsProcedure;
  listProcedures: typeof listProceduresProcedure;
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
  listAllergies: listAllergiesProcedure,
  listDiagnoses: listDiagnosesProcedure,
  listObservations: listObservationsProcedure,
  listProcedures: listProceduresProcedure,
  updateAllergy: updateAllergyProcedure,
  updateDiagnosis: updateDiagnosisProcedure,
  updateObservation: updateObservationProcedure,
  updateProcedure: updateProcedureProcedure,
};
