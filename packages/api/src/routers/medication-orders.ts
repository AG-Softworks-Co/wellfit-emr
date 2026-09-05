import {
  allergyIntolerance,
  encounter,
  medicationAdministration,
  medicationOrder,
} from "@ibt-his-platform/db/schema/clinical";
import type { AnyRouter } from "@orpc/server";
import { ORPCError } from "@orpc/server";
import { and, asc, count, desc, eq, inArray, type SQL } from "drizzle-orm";
import { z } from "zod";

import {
  type AllergyCheckResult,
  allergenName,
  checkAllergies,
  describeConflicts,
  validateAllergyOverride,
} from "../clinical/allergy-check";
import {
  checkInteractions,
  describeInteractionCheck,
  describeInteractions,
  requiresJustification,
  validateInteractionOverride,
} from "../clinical/interaction-check";
import { normalizeForComparison, uniqueBy } from "../clinical/text";
import {
  recordAuditEventSafe,
  recordAuthorizationSuccess,
} from "../security/audit";
import {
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
const optionalDateSchema = z.coerce.date().nullable().optional();

const medicationOrderSchema = z.object({
  allergyCheckDetail: z.string().nullable(),
  allergyCheckStatus: z.string(),
  allergyOverrideReason: z.string().nullable(),
  atcCode: z.string().nullable(),
  concentration: z.string(),
  diagnosisId: z.string().nullable(),
  dosageForm: z.string(),
  dose: z.string(),
  doseUnit: z.string().nullable(),
  durationText: z.string(),
  encounterId: z.string(),
  frequencyText: z.string(),
  genericName: z.string(),
  id: z.string(),
  indications: z.string().nullable(),
  interactionCheckDetail: z.string().nullable(),
  interactionCheckStatus: z.string(),
  interactionOverrideReason: z.string().nullable(),
  patientId: z.string(),
  prescriberId: z.string(),
  quantityTotal: z.string(),
  routeCode: z.string(),
  signedAt: z.date(),
  status: z.string(),
  validUntil: z.date().nullable(),
});

const createMedicationOrderSchema = z.object({
  /**
   * Justificacion clinica para prescribir pese a una alergia activa.
   *
   * Opcional en el esquema y obligatoria en el momento en que el cotejo
   * coincide: exigirla siempre obligaria a justificar las prescripciones que
   * no tienen nada que justificar, y eso convierte el campo en tramite.
   */
  allergyOverrideReason: optionalNullableStringSchema,
  atcCode: optionalNullableStringSchema,
  concentration: nonEmptyStringSchema,
  diagnosisId: optionalNullableStringSchema,
  dosageForm: nonEmptyStringSchema,
  dose: nonEmptyStringSchema,
  doseUnit: optionalNullableStringSchema,
  durationText: nonEmptyStringSchema,
  encounterId: nonEmptyStringSchema,
  frequencyText: nonEmptyStringSchema,
  genericName: nonEmptyStringSchema,
  indications: optionalNullableStringSchema,
  /** Justificacion clinica para prescribir pese a una interaccion alta. */
  interactionOverrideReason: optionalNullableStringSchema,
  patientId: nonEmptyStringSchema,
  prescriberId: nonEmptyStringSchema,
  quantityTotal: nonEmptyStringSchema,
  routeCode: nonEmptyStringSchema,
  signedAt: z.coerce.date(),
  status: nonEmptyStringSchema.default("active"),
  validUntil: optionalDateSchema,
});

const listMedicationOrdersSchema = z.object({
  encounterId: z.string().min(1).optional(),
  limit: z.number().int().min(1).max(100).default(25),
  offset: z.number().int().min(0).default(0),
  patientId: z.string().min(1).optional(),
  sortBy: z.enum(["signedAt"]).default("signedAt"),
  sortDirection: z.enum(["asc", "desc"]).default("desc"),
});

const medicationAdministrationSchema = z.object({
  administeredAt: z.date(),
  administeredBy: z.string(),
  doseAdministered: z.string().nullable(),
  id: z.string(),
  medicationOrderId: z.string(),
  reasonNotAdministered: z.string().nullable(),
  status: z.string(),
});

const createAdministrationSchema = z.object({
  administeredAt: z.coerce.date(),
  administeredBy: nonEmptyStringSchema,
  doseAdministered: optionalNullableStringSchema,
  medicationOrderId: nonEmptyStringSchema,
  reasonNotAdministered: optionalNullableStringSchema,
  status: nonEmptyStringSchema,
});

const getMedicationOrderSchema = z.object({
  id: nonEmptyStringSchema,
});

const listAdministrationsSchema = z.object({
  encounterId: z.string().min(1).optional(),
  limit: z.number().int().min(1).max(100).default(25),
  medicationOrderId: z.string().min(1).optional(),
  offset: z.number().int().min(0).default(0),
  sortDirection: z.enum(["asc", "desc"]).default("asc"),
});

const listMedicationOrdersResponseSchema = z.object({
  items: z.array(medicationOrderSchema),
  limit: z.number(),
  offset: z.number(),
  total: z.number(),
});

const listAdministrationsResponseSchema = z.object({
  items: z.array(medicationAdministrationSchema),
  limit: z.number(),
  offset: z.number(),
  total: z.number(),
});

function throwCreateError(recordName: string): never {
  throw new ORPCError("INTERNAL_SERVER_ERROR", {
    message: `Failed to create ${recordName}.`,
  });
}

const createMedicationOrderProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_WRITE
)
  .input(createMedicationOrderSchema)
  .use(
    encounterScopedProcedure(
      PERMISSIONS.CLINICAL_RECORDS_WRITE,
      (input) =>
        (input as z.infer<typeof createMedicationOrderSchema>).encounterId
    )
  )
  .output(medicationOrderSchema)
  .handler(async ({ context, input }) => {
    const { allergyOverrideReason, interactionOverrideReason, ...order } =
      input;

    const allergies = await context.db
      .select({
        codeSystem: allergyIntolerance.codeSystem,
        criticality: allergyIntolerance.criticality,
        id: allergyIntolerance.id,
        reactionText: allergyIntolerance.reactionText,
        status: allergyIntolerance.status,
        substanceCode: allergyIntolerance.substanceCode,
      })
      .from(allergyIntolerance)
      .where(eq(allergyIntolerance.patientId, order.patientId));

    const check = checkAllergies({ allergies, atcCode: order.atcCode });

    if (check.status === "conflict") {
      const detail = describeConflicts(check.conflicts);
      const overrideError = validateAllergyOverride(allergyOverrideReason);

      if (overrideError) {
        // El rechazo queda registrado igual que el acto: si no, la unica
        // huella de que se intento prescribir contra una alergia grave seria
        // que no hay huella.
        recordAuditEventSafe(context, {
          actionCode: "medication_order.allergy_conflict.denied",
          encounterId: order.encounterId,
          entityId: null,
          entityType: "medication_order",
          patientId: order.patientId,
          reasonCode: detail,
          resultCode: "denied",
        });

        throw new ORPCError("CONFLICT", {
          // La pantalla necesita saber cual de las dos comprobaciones frenó la
          // prescripcion para pedir la justificacion en el campo correcto.
          // Deducirlo del texto del mensaje ataria la pantalla a la redaccion.
          data: { check: "allergy" },
          message: `${order.genericName} pertenece a un grupo al que el paciente tiene alergia activa: ${detail}. ${overrideError.message}`,
        });
      }
    }

    // Las interacciones se cotejan contra la medicacion activa del paciente y
    // no la del episodio: una interaccion no deja de existir porque los dos
    // farmacos se prescribieran en atenciones distintas.
    const activeMedications = await context.db
      .select({
        atcCode: medicationOrder.atcCode,
        genericName: medicationOrder.genericName,
        id: medicationOrder.id,
      })
      .from(medicationOrder)
      .where(
        and(
          eq(medicationOrder.patientId, order.patientId),
          eq(medicationOrder.status, "active")
        )
      );

    const interactions = checkInteractions({
      activeMedications,
      atcCode: order.atcCode,
    });
    const interactionBlocks = requiresJustification(interactions);

    if (interactionBlocks) {
      const detail = describeInteractions(interactions.findings);
      const overrideError = validateInteractionOverride(
        interactionOverrideReason
      );

      if (overrideError) {
        recordAuditEventSafe(context, {
          actionCode: "medication_order.interaction_conflict.denied",
          encounterId: order.encounterId,
          entityId: null,
          entityType: "medication_order",
          patientId: order.patientId,
          reasonCode: detail,
          resultCode: "denied",
        });

        throw new ORPCError("CONFLICT", {
          data: { check: "interaction" },
          message: `${order.genericName} interacciona con la medicacion activa del paciente. ${detail} ${overrideError.message}`,
        });
      }
    }

    const [created] = await context.db
      .insert(medicationOrder)
      .values({
        ...order,
        allergyCheckDetail: describeCheck(check),
        allergyCheckStatus:
          check.status === "conflict" ? "overridden" : check.status,
        allergyOverrideReason:
          check.status === "conflict" ? (allergyOverrideReason ?? null) : null,
        id: crypto.randomUUID(),
        interactionCheckDetail: describeInteractionCheck(interactions),
        // `flagged` sin bloqueo es una interaccion moderada: consta que se vio,
        // no que alguien la autorizara. Solo las altas pasan por `overridden`.
        interactionCheckStatus: interactionBlocks
          ? "overridden"
          : interactions.status,
        interactionOverrideReason: interactionBlocks
          ? (interactionOverrideReason ?? null)
          : null,
      })
      .returning();

    const persisted = created ?? throwCreateError("medication order");

    if (check.status === "conflict") {
      // Quien autorizo, cuando, que medicamento, contra que alergia y con que
      // justificacion: los cinco datos que hacen falta para responder despues
      // por esta prescripcion.
      recordAuditEventSafe(context, {
        actionCode: "medication_order.allergy_conflict.overridden",
        encounterId: persisted.encounterId,
        entityId: persisted.id,
        entityType: "medication_order",
        patientId: persisted.patientId,
        reasonCode: `${persisted.genericName} (${persisted.atcCode ?? "sin ATC"}) pese a ${describeConflicts(check.conflicts)}. Justificacion: ${allergyOverrideReason?.trim() ?? ""}`,
        resultCode: "success",
      });
    }

    if (interactionBlocks) {
      recordAuditEventSafe(context, {
        actionCode: "medication_order.interaction_conflict.overridden",
        encounterId: persisted.encounterId,
        entityId: persisted.id,
        entityType: "medication_order",
        patientId: persisted.patientId,
        reasonCode: `${persisted.genericName} (${persisted.atcCode ?? "sin ATC"}) pese a ${describeInteractions(interactions.findings)} Justificacion: ${interactionOverrideReason?.trim() ?? ""}`,
        resultCode: "success",
      });
    }

    return persisted;
  });

/**
 * Deja por escrito lo que el cotejo comprobo, o lo que no pudo comprobar.
 *
 * Un `clear` sin detalle es una afirmacion —«se comparo y no hay coincidencia»—
 * y por eso los otros dos casos tienen que decir en que consistio la duda.
 */
function describeCheck(check: AllergyCheckResult): string | null {
  if (check.status === "conflict") {
    return describeConflicts(check.conflicts);
  }
  if (check.status === "unverifiable") {
    const withoutAtc = check.unverifiable.some(
      (item) => item.reason === "prescription-without-atc"
    );
    // Una misma alergia registrada dos veces no son dos avisos: se nombra una
    // vez, igual que en el cotejo de interacciones.
    const pending = uniqueBy(
      check.unverifiable.map((item) => allergenName(item.substanceCode)),
      normalizeForComparison
    ).join("; ");
    return withoutAtc
      ? `No se pudo comprobar: el medicamento se prescribio sin codigo ATC. Alergias activas sin cotejar: ${pending}.`
      : `No se pudo comprobar: alergias registradas sin codificar: ${pending}.`;
  }
  return null;
}

const getMedicationOrderProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_READ
)
  .input(getMedicationOrderSchema)
  .output(medicationOrderSchema)
  .handler(async ({ context, input }) => {
    const [found] = await context.db
      .select()
      .from(medicationOrder)
      .where(eq(medicationOrder.id, input.id))
      .limit(1);

    if (!found) {
      throw new ORPCError("NOT_FOUND", {
        message: "Medication order not found.",
      });
    }

    await requireEncounterAccess(context, found.encounterId, "read");

    recordAuthorizationSuccess(context, PERMISSIONS.CLINICAL_RECORDS_READ, {
      entityType: "medication_order",
      entityId: found.id,
      patientId: found.patientId,
      encounterId: found.encounterId,
    });

    return found;
  });

const listMedicationOrdersProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_READ
)
  .input(listMedicationOrdersSchema)
  .output(listMedicationOrdersResponseSchema)
  .handler(async ({ context, input }) => {
    await requirePatientOrEncounterListScope(context, input, "read");

    const filters = [
      input.patientId
        ? eq(medicationOrder.patientId, input.patientId)
        : undefined,
      input.encounterId
        ? eq(medicationOrder.encounterId, input.encounterId)
        : undefined,
    ].filter((filter) => filter !== undefined);

    const where = filters.length > 0 ? and(...filters) : undefined;
    const orderBy =
      input.sortDirection === "asc"
        ? asc(medicationOrder.signedAt)
        : desc(medicationOrder.signedAt);

    const [items, totalRows] = await Promise.all([
      context.db
        .select()
        .from(medicationOrder)
        .where(where)
        .orderBy(orderBy)
        .limit(input.limit)
        .offset(input.offset),
      context.db.select({ value: count() }).from(medicationOrder).where(where),
    ]);

    const result = {
      items,
      limit: input.limit,
      offset: input.offset,
      total: totalRows.at(0)?.value ?? 0,
    };

    recordAuthorizationSuccess(context, PERMISSIONS.CLINICAL_RECORDS_READ, {
      entityType: "medication_order",
      entityId: input.encounterId ?? input.patientId ?? null,
      patientId: input.patientId ?? null,
      encounterId: input.encounterId ?? null,
    });

    return result;
  });

const createAdministrationProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_WRITE
)
  .input(createAdministrationSchema)
  .output(medicationAdministrationSchema)
  .handler(async ({ context, input }) => {
    const [order] = await context.db
      .select({
        encounterId: medicationOrder.encounterId,
        encounterStatus: encounter.status,
        patientId: medicationOrder.patientId,
      })
      .from(medicationOrder)
      .innerJoin(encounter, eq(medicationOrder.encounterId, encounter.id))
      .where(eq(medicationOrder.id, input.medicationOrderId))
      .limit(1);

    if (!order) {
      throw new ORPCError("NOT_FOUND", {
        message: "Medication order not found.",
      });
    }

    await requireEncounterAccess(context, order.encounterId, "write");

    // Administrar sobre un episodio cerrado describe un acto que, segun la
    // propia historia, ocurrio despues de que el paciente se fuera. Dispensar
    // ya estaba impedido; que administrar no lo estuviera dejaba abierta la
    // mitad mas grave de las dos.
    if (order.encounterStatus === "finished") {
      throw new ORPCError("CONFLICT", {
        message:
          "El episodio ya fue cerrado: no se puede registrar una administracion posterior al alta.",
      });
    }

    const [created] = await context.db
      .insert(medicationAdministration)
      .values({
        ...input,
        id: crypto.randomUUID(),
      })
      .returning();

    const administration =
      created ?? throwCreateError("medication administration");

    recordAuthorizationSuccess(context, PERMISSIONS.CLINICAL_RECORDS_WRITE, {
      entityType: "medication_administration",
      entityId: administration.id,
      patientId: order.patientId,
      encounterId: order.encounterId,
    });

    return administration;
  });

const listAdministrationsProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_READ
)
  .input(listAdministrationsSchema)
  .output(listAdministrationsResponseSchema)
  .handler(async ({ context, input }) => {
    let auditEncounterId: string | null = null;
    let auditPatientId: string | null = null;

    if (input.medicationOrderId) {
      const [order] = await context.db
        .select({
          encounterId: medicationOrder.encounterId,
          patientId: medicationOrder.patientId,
        })
        .from(medicationOrder)
        .where(eq(medicationOrder.id, input.medicationOrderId))
        .limit(1);

      if (!order) {
        throw new ORPCError("NOT_FOUND", {
          message: "Medication order not found.",
        });
      }

      await requireEncounterAccess(context, order.encounterId, "read");
      auditEncounterId = order.encounterId;
      auditPatientId = order.patientId;
    } else if (input.encounterId) {
      await requireEncounterAccess(context, input.encounterId, "read");
      auditEncounterId = input.encounterId;
    } else {
      throw new ORPCError("BAD_REQUEST", {
        message: "Provide either medicationOrderId or encounterId.",
      });
    }

    let where: SQL<unknown>;
    if (input.medicationOrderId) {
      where = eq(
        medicationAdministration.medicationOrderId,
        input.medicationOrderId
      );
    } else if (input.encounterId) {
      const orderIds = await context.db
        .select({ id: medicationOrder.id })
        .from(medicationOrder)
        .where(eq(medicationOrder.encounterId, input.encounterId));
      const ids = orderIds.map((o) => o.id);
      if (ids.length === 0) {
        return {
          items: [],
          limit: input.limit,
          offset: input.offset,
          total: 0,
        };
      }
      where = inArray(medicationAdministration.medicationOrderId, ids);
    } else {
      throw new ORPCError("INTERNAL_SERVER_ERROR", {
        message: "Unexpected list administrations scope.",
      });
    }

    const orderBy =
      input.sortDirection === "asc"
        ? asc(medicationAdministration.administeredAt)
        : desc(medicationAdministration.administeredAt);

    const [items, totalRows] = await Promise.all([
      context.db
        .select()
        .from(medicationAdministration)
        .where(where)
        .orderBy(orderBy)
        .limit(input.limit)
        .offset(input.offset),
      context.db
        .select({ value: count() })
        .from(medicationAdministration)
        .where(where),
    ]);

    const result = {
      items,
      limit: input.limit,
      offset: input.offset,
      total: totalRows.at(0)?.value ?? 0,
    };

    recordAuthorizationSuccess(context, PERMISSIONS.CLINICAL_RECORDS_READ, {
      entityType: "medication_administration",
      entityId: input.medicationOrderId ?? auditEncounterId,
      patientId: auditPatientId,
      encounterId: auditEncounterId,
    });

    return result;
  });

const deleteByIdSchema = z.object({
  id: nonEmptyStringSchema,
});

const deleteMedicationOrderProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_WRITE
)
  .input(deleteByIdSchema)
  .output(z.boolean())
  .handler(async ({ context, input }) => {
    const [existing] = await context.db
      .select()
      .from(medicationOrder)
      .where(eq(medicationOrder.id, input.id))
      .limit(1);
    if (!existing) {
      throw new ORPCError("NOT_FOUND", {
        message: "Medication order not found.",
      });
    }

    await requireEncounterAccess(context, existing.encounterId, "write");

    await context.db
      .delete(medicationOrder)
      .where(eq(medicationOrder.id, input.id));

    recordAuthorizationSuccess(context, PERMISSIONS.CLINICAL_RECORDS_WRITE, {
      entityType: "medication_order",
      entityId: existing.id,
      patientId: existing.patientId,
      encounterId: existing.encounterId,
    });

    return true;
  });

const deleteAdministrationProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_WRITE
)
  .input(deleteByIdSchema)
  .output(z.boolean())
  .handler(async ({ context, input }) => {
    const [existing] = await context.db
      .select()
      .from(medicationAdministration)
      .where(eq(medicationAdministration.id, input.id))
      .limit(1);
    if (!existing) {
      throw new ORPCError("NOT_FOUND", {
        message: "Administration not found.",
      });
    }

    const [order] = await context.db
      .select({
        encounterId: medicationOrder.encounterId,
        patientId: medicationOrder.patientId,
      })
      .from(medicationOrder)
      .where(eq(medicationOrder.id, existing.medicationOrderId))
      .limit(1);

    if (!order) {
      throw new ORPCError("NOT_FOUND", {
        message: "Medication order not found.",
      });
    }

    await requireEncounterAccess(context, order.encounterId, "write");

    await context.db
      .delete(medicationAdministration)
      .where(eq(medicationAdministration.id, input.id));

    recordAuthorizationSuccess(context, PERMISSIONS.CLINICAL_RECORDS_WRITE, {
      entityType: "medication_administration",
      entityId: existing.id,
      patientId: order.patientId,
      encounterId: order.encounterId,
    });

    return true;
  });

export interface MedicationOrdersRouter extends Record<string, AnyRouter> {
  create: typeof createMedicationOrderProcedure;
  createAdministration: typeof createAdministrationProcedure;
  delete: typeof deleteMedicationOrderProcedure;
  deleteAdministration: typeof deleteAdministrationProcedure;
  get: typeof getMedicationOrderProcedure;
  list: typeof listMedicationOrdersProcedure;
  listAdministrations: typeof listAdministrationsProcedure;
}

export const medicationOrdersRouter: MedicationOrdersRouter = {
  create: createMedicationOrderProcedure,
  createAdministration: createAdministrationProcedure,
  delete: deleteMedicationOrderProcedure,
  deleteAdministration: deleteAdministrationProcedure,
  get: getMedicationOrderProcedure,
  list: listMedicationOrdersProcedure,
  listAdministrations: listAdministrationsProcedure,
};
