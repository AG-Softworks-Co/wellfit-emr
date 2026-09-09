import {
  allergyIntolerance,
  encounter,
  medicationAdministration,
  medicationOrder,
  patient,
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
import {
  checkMaxDose,
  describeExcess,
  describeMaxDoseCheck,
  requiresJustification as maxDoseRequiresJustification,
  validateMaxDoseOverride,
} from "../clinical/max-dose-check";
import { patientFullName } from "../clinical/patient-name";
import { normalizeForComparison, uniqueBy } from "../clinical/text";
import {
  recordAuditEventSafe,
  recordAuthorizationSuccess,
} from "../security/audit";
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
  doseAmount: z.number().nullable(),
  doseAmountUnit: z.string().nullable(),
  dosesPerDay: z.number().nullable(),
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
  maxDoseCheckDetail: z.string().nullable(),
  maxDoseCheckStatus: z.string(),
  maxDoseOverrideReason: z.string().nullable(),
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
  /**
   * Posologia estructurada. Opcional a proposito: ver el comentario del esquema
   * de base de datos. Sin ella el cotejo de dosis maxima no afirma nada.
   */
  doseAmount: z.number().positive().nullable().optional(),
  doseAmountUnit: optionalNullableStringSchema,
  dosesPerDay: z.number().int().positive().nullable().optional(),
  doseUnit: optionalNullableStringSchema,
  durationText: nonEmptyStringSchema,
  encounterId: nonEmptyStringSchema,
  frequencyText: nonEmptyStringSchema,
  genericName: nonEmptyStringSchema,
  indications: optionalNullableStringSchema,
  /** Justificacion clinica para prescribir pese a una interaccion alta. */
  interactionOverrideReason: optionalNullableStringSchema,
  /** Justificacion clinica para prescribir por encima del techo diario. */
  maxDoseOverrideReason: optionalNullableStringSchema,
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

/**
 * La fila de la lista lleva **a quien** se le receto.
 *
 * Sin el nombre, una lista de prescripciones es una lista de farmacos sin
 * destinatario: quien la mira tiene que abrir una por una para saber de quien
 * es cada una. En el detalle no hace falta —ya se llego desde el paciente—,
 * por eso se añade aqui y no en `medicationOrderSchema`.
 */
const medicationOrderListRowSchema = medicationOrderSchema.extend({
  patientName: z.string().nullable(),
});

const listMedicationOrdersResponseSchema = z.object({
  items: z.array(medicationOrderListRowSchema),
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

/**
 * La ceremonia comun de las tres barreras clinicas.
 *
 * Alergia, interaccion y dosis maxima hacen exactamente lo mismo cuando frenan
 * una prescripcion: dejan acta del intento, y rechazan explicando el hecho
 * clinico y que hace falta para sostenerlo. Escrita tres veces, la tercera
 * copia se desviaba de las otras dos en detalles que importan —un `data.check`
 * distinto, un acta que no se registraba—, asi que esta una sola vez.
 *
 * No hace nada si la justificacion es valida: el que decide si la barrera se
 * levanta es quien prescribe, no esta funcion.
 */
function enforceBarrier(params: {
  check: "allergy" | "interaction" | "maxDose";
  context: Parameters<typeof recordAuditEventSafe>[0];
  deniedActionCode: string;
  detail: string;
  encounterId: string;
  overrideError: { message: string } | null;
  patientId: string;
  summary: string;
}): void {
  if (!params.overrideError) {
    return;
  }

  // El rechazo queda registrado igual que el acto: si no, la unica huella de
  // que se intento prescribir contra un aviso grave seria que no hay huella.
  recordAuditEventSafe(params.context, {
    actionCode: params.deniedActionCode,
    encounterId: params.encounterId,
    entityId: null,
    entityType: "medication_order",
    patientId: params.patientId,
    reasonCode: params.detail,
    resultCode: "denied",
  });

  throw new ORPCError("CONFLICT", {
    // La pantalla necesita saber cual de las tres comprobaciones freno la
    // prescripcion para pedir la justificacion en el campo correcto. Deducirlo
    // del texto del mensaje ataria la pantalla a la redaccion.
    data: { check: params.check },
    message: `${params.summary}: ${params.detail} ${params.overrideError.message}`,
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
    const {
      allergyOverrideReason,
      interactionOverrideReason,
      maxDoseOverrideReason,
      ...order
    } = input;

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
      enforceBarrier({
        check: "allergy",
        context,
        deniedActionCode: "medication_order.allergy_conflict.denied",
        detail: describeConflicts(check.conflicts),
        encounterId: order.encounterId,
        overrideError: validateAllergyOverride(allergyOverrideReason),
        patientId: order.patientId,
        summary: `${order.genericName} pertenece a un grupo al que el paciente tiene alergia activa`,
      });
    }

    // Las interacciones se cotejan contra la medicacion activa del paciente y
    // no la del episodio: una interaccion no deja de existir porque los dos
    // farmacos se prescribieran en atenciones distintas.
    const activeMedications = await context.db
      .select({
        // La posologia estructurada viaja en la misma consulta: el cotejo de
        // dosis maxima necesita sumar lo que ya aportan las recetas activas de
        // la misma sustancia, y pedirlo aparte seria una segunda vuelta a la
        // misma tabla por las mismas filas.
        amount: medicationOrder.doseAmount,
        atcCode: medicationOrder.atcCode,
        genericName: medicationOrder.genericName,
        id: medicationOrder.id,
        perDay: medicationOrder.dosesPerDay,
        unit: medicationOrder.doseAmountUnit,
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
      enforceBarrier({
        check: "interaction",
        context,
        deniedActionCode: "medication_order.interaction_conflict.denied",
        detail: describeInteractions(interactions.findings),
        encounterId: order.encounterId,
        overrideError: validateInteractionOverride(interactionOverrideReason),
        patientId: order.patientId,
        summary: `${order.genericName} interacciona con la medicacion activa del paciente`,
      });
    }

    /*
      La dosis maxima se coteja contra la edad del paciente porque los techos
      del catalogo son de adulto. Sin la edad, o con un menor, el cotejo se
      declara no comprobable en vez de comparar contra un numero que no le
      corresponde: aplicarle a un nino el techo de un adulto convertiria una
      sobredosis real en un «clear», que es exactamente el modo de fallo que
      estas barreras existen para evitar.
    */
    const [patientRow] = await context.db
      .select({ birthDate: patient.birthDate })
      .from(patient)
      .where(eq(patient.id, order.patientId))
      .limit(1);

    const maxDose = checkMaxDose({
      activeMedications,
      atcCode: order.atcCode,
      dose: {
        amount: order.doseAmount,
        perDay: order.dosesPerDay,
        unit: order.doseAmountUnit,
      },
      patientAgeYears: ageInYears(patientRow?.birthDate ?? null),
    });
    const maxDoseBlocks = maxDoseRequiresJustification(maxDose);

    if (maxDoseBlocks) {
      enforceBarrier({
        check: "maxDose",
        context,
        deniedActionCode: "medication_order.max_dose_exceeded.denied",
        detail: describeExcess(maxDose),
        encounterId: order.encounterId,
        overrideError: validateMaxDoseOverride(maxDoseOverrideReason),
        patientId: order.patientId,
        summary: `${order.genericName} supera la dosis diaria maxima`,
      });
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
        maxDoseCheckDetail: describeMaxDoseCheck(maxDose),
        maxDoseCheckStatus: maxDoseBlocks ? "overridden" : maxDose.status,
        maxDoseOverrideReason: maxDoseBlocks
          ? (maxDoseOverrideReason ?? null)
          : null,
      })
      .returning();

    const persisted = created ?? throwCreateError("medication order");

    /*
      Quien autorizo, cuando, que medicamento, contra que aviso y con que
      justificacion: los cinco datos que hacen falta para responder despues por
      esta prescripcion. Se recorren las tres barreras juntas porque una que se
      levantara sin dejar acta seria indistinguible de una que nunca salto.
    */
    const overrides: {
      actionCode: string;
      blocked: boolean;
      detail: string;
      reason: string | null | undefined;
    }[] = [
      {
        actionCode: "medication_order.allergy_conflict.overridden",
        blocked: check.status === "conflict",
        detail: describeConflicts(check.conflicts),
        reason: allergyOverrideReason,
      },
      {
        actionCode: "medication_order.interaction_conflict.overridden",
        blocked: interactionBlocks,
        detail: describeInteractions(interactions.findings),
        reason: interactionOverrideReason,
      },
      {
        actionCode: "medication_order.max_dose_exceeded.overridden",
        blocked: maxDoseBlocks,
        detail: describeExcess(maxDose),
        reason: maxDoseOverrideReason,
      },
    ];

    for (const override of overrides.filter((item) => item.blocked)) {
      recordAuditEventSafe(context, {
        actionCode: override.actionCode,
        encounterId: persisted.encounterId,
        entityId: persisted.id,
        entityType: "medication_order",
        patientId: persisted.patientId,
        reasonCode: `${persisted.genericName} (${persisted.atcCode ?? "sin ATC"}) pese a ${override.detail} Justificacion: ${override.reason?.trim() ?? ""}`,
        resultCode: "success",
      });
    }

    return persisted;
  });

/** Años cumplidos, o `null` si no consta la fecha de nacimiento. */
function ageInYears(birthDate: Date | null): number | null {
  if (!birthDate) {
    return null;
  }
  const now = new Date();
  let age = now.getFullYear() - birthDate.getFullYear();
  const monthDiff = now.getMonth() - birthDate.getMonth();
  if (
    monthDiff < 0 ||
    (monthDiff === 0 && now.getDate() < birthDate.getDate())
  ) {
    age -= 1;
  }
  return age < 0 ? null : age;
}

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
    /*
      Sin paciente ni atencion, la lista es **la de quien pregunta**.

      Antes esa combinacion era simplemente un error —«Provide patientId or
      encounterId»— y la pantalla de Prescripciones se abria rota: pedia un
      filtro para enseñar algo, y quien entraba por el menu no venia de ningun
      paciente. La barrera era correcta en lo que evitaba —un volcado de
      recetas de toda la institucion— y equivocada en lo que impedia.

      Acotar por prescriptor no es un volcado: son los actos del propio
      profesional, que es justo lo que un medico espera ver al abrir «mis
      prescripciones». Quien no esta ligado a ningun profesional no tiene «lo
      suyo» que enseñar, y para ese sigue haciendo falta decir de quien.
    */
    const actor = await requireActor(context);
    const mine = !(input.patientId || input.encounterId);

    if (mine) {
      if (!actor.practitionerId) {
        throw new ORPCError("BAD_REQUEST", {
          message:
            "Indique el paciente o la atención: esta cuenta no está vinculada a un profesional, así que no tiene prescripciones propias.",
        });
      }
    } else {
      await requirePatientOrEncounterListScope(context, input, "read");
    }

    const filters = [
      input.patientId
        ? eq(medicationOrder.patientId, input.patientId)
        : undefined,
      input.encounterId
        ? eq(medicationOrder.encounterId, input.encounterId)
        : undefined,
      mine && actor.practitionerId
        ? eq(medicationOrder.prescriberId, actor.practitionerId)
        : undefined,
    ].filter((filter) => filter !== undefined);

    const where = filters.length > 0 ? and(...filters) : undefined;
    const orderBy =
      input.sortDirection === "asc"
        ? asc(medicationOrder.signedAt)
        : desc(medicationOrder.signedAt);

    const [rows, totalRows] = await Promise.all([
      context.db
        .select({
          firstName: patient.firstName,
          lastName1: patient.lastName1,
          lastName2: patient.lastName2,
          middleName: patient.middleName,
          order: medicationOrder,
        })
        .from(medicationOrder)
        .leftJoin(patient, eq(patient.id, medicationOrder.patientId))
        .where(where)
        .orderBy(orderBy)
        .limit(input.limit)
        .offset(input.offset),
      context.db.select({ value: count() }).from(medicationOrder).where(where),
    ]);

    const items = rows.map((row) => ({
      ...row.order,
      patientName: row.firstName
        ? patientFullName({
            firstName: row.firstName,
            lastName1: row.lastName1 ?? "",
            lastName2: row.lastName2,
            middleName: row.middleName,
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
