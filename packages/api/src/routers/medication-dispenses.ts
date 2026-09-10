import {
  encounter,
  medicationDispense,
  medicationOrder,
  medicationReturn,
} from "@ibt-his-platform/db/schema/clinical";
import type { AnyRouter } from "@orpc/server";
import { ORPCError } from "@orpc/server";
import { and, desc, eq, gte, lte } from "drizzle-orm";
import { z } from "zod";
import {
  identifyProduct,
  isIdentificationError,
} from "../clinical/dispensed-product";
import {
  nextDispenseStatus,
  RETURN_DESTINATIONS,
  returnableQuantity,
  returnEffect,
  summarizeWaste,
  validateReturn,
} from "../clinical/medication-dispense";
import type { Context } from "../context";
import { listReturnReasons } from "../master-data/demographics";
import {
  isDataOrigin,
  isMissingCodeReason,
  medicationProductPolicy,
  missingCodeReasons,
  SISMED_MODES,
  selectableDataOrigins,
  sismedMode,
} from "../master-data/medication-product-policy";
import { recordAuditEventSafe } from "../security/audit";
import {
  requireActor,
  requireEncounterAccess,
  requireSiteAccess,
} from "../security/authorize";
import { PERMISSIONS } from "../security/permissions";
import { permissionProcedure } from "../security/procedures";

const idSchema = z.string().min(1);

/**
 * Quien entrega, y quien recibe la devolucion, sale del vinculo
 * usuario→profesional — no del cuerpo de la peticion.
 *
 * Aceptarlo del cliente era el mismo defecto que ya se corrigio en la agenda:
 * un identificador que decide quien eres convierte la firma de un acto en un
 * campo de formulario, y cualquiera podia imputar una dispensacion a otro
 * colega. Una entrega de medicamento sin responsable cierto no se puede
 * auditar, que es justo para lo que existe el registro.
 */
async function requireDispensingPractitioner(
  context: Context
): Promise<string> {
  const actor = await requireActor(context);
  if (!actor.practitionerId) {
    throw new ORPCError("FORBIDDEN", {
      message:
        "Su cuenta no está vinculada a un profesional: una dispensación sin responsable no se puede registrar.",
    });
  }
  return actor.practitionerId;
}

async function loadDispenseOrThrow(context: Context, id: string) {
  const [row] = await context.db
    .select()
    .from(medicationDispense)
    .where(eq(medicationDispense.id, id))
    .limit(1);
  if (!row) {
    throw new ORPCError("NOT_FOUND", {
      message: "Dispensación no encontrada.",
    });
  }
  return row;
}

/** Motivos de devolución que la UI puede ofrecer. */
/**
 * Qué se le pide hoy a farmacia sobre el producto que entrega.
 *
 * La pantalla no puede adivinar el peldaño de la escalera: si lo hardcodea,
 * subir la exigencia obliga a un despliegue de frontend y las dos mitades del
 * sistema pueden discrepar durante horas. Se pregunta.
 *
 * Devuelve también el porqué del modo. Quien vea que no se le pide el código
 * merece saber si es que no hace falta o que el padrón no está cargado — sin
 * eso, el hueco se lee como descuido.
 */
const productPolicyProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_READ
)
  .output(
    z.object({
      missingCodeReasons: z.array(
        z.object({
          code: z.string(),
          description: z.string(),
          displayName: z.string(),
        })
      ),
      mode: z.enum(SISMED_MODES),
      modeRationale: z.string(),
      origins: z.array(
        z.object({
          code: z.string(),
          description: z.string(),
          displayName: z.string(),
          isOfficial: z.boolean(),
        })
      ),
    })
  )
  .handler(() => {
    const policy = medicationProductPolicy();
    return {
      missingCodeReasons: missingCodeReasons().map((reason) => ({
        code: reason.code,
        description: reason.description,
        displayName: reason.display_name,
      })),
      mode: policy.sismed_validation_mode,
      modeRationale: policy.mode_rationale,
      // Solo los que admiten filas nuevas: ofrecer «Padron SISMED» cuando el
      // padron no esta cargado invitaria a marcar como oficial algo que se
      // tecleo a mano, que es la peor version del problema que este campo
      // existe para impedir.
      origins: selectableDataOrigins().map((origin) => ({
        code: origin.code,
        description: origin.description,
        displayName: origin.display_name,
        isOfficial: origin.is_official,
      })),
    };
  });

const listReturnReasonsProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_READ
)
  .output(
    z.object({
      reasons: z.array(
        z.object({
          code: z.string(),
          defaultDestination: z.enum(RETURN_DESTINATIONS),
          description: z.string(),
          displayName: z.string(),
          requiresNote: z.boolean(),
          wasteful: z.boolean(),
        })
      ),
    })
  )
  .handler(() => ({
    reasons: listReturnReasons().map((reason) => ({
      code: reason.code,
      defaultDestination: reason.default_destination,
      description: reason.description,
      displayName: reason.display_name,
      requiresNote: reason.requires_note,
      wasteful: reason.wasteful,
    })),
  }));

/**
 * Registra una dispensacion contra la orden y el episodio.
 *
 * El episodio se toma de la orden, no del input: anclar la dispensacion a otro
 * episodio del que la prescribio abriria justo la puerta que R—03 cierra.
 */
const dispenseProcedure = permissionProcedure(PERMISSIONS.PHARMACY_DISPENSE)
  .input(
    z.object({
      /** Código SISMED del producto entregado, si se pudo obtener. */
      codigoSismed: z.string().nullish(),
      expiresAt: z.coerce.date().nullish(),
      lotNumber: z.string().nullish(),
      medicationOrderId: idSchema,
      /**
       * De dónde salió la identificación del producto.
       *
       * Por defecto `CAPTURA_MANUAL`: lo normal hoy es que farmacia escriba el
       * nombre. Poner por defecto un origen oficial haría que un dato tecleado
       * se leyera como venido de un padrón, que es justo la confusión que este
       * campo existe para impedir.
       */
      origenDato: z.string().min(1).default("CAPTURA_MANUAL"),
      /** Nombre comercial de lo que se entregó. */
      productName: z.string().nullish(),
      quantity: z.number().int().positive(),
      /** Por qué se despacha sin código, cuando el modo lo exige. */
      sismedMissingReason: z.string().nullish(),
      unit: z.string().min(1),
      unitCostCents: z.number().int().min(0).default(0),
    })
  )
  .output(z.object({ encounterId: z.string(), id: z.string() }))
  .handler(async ({ context, input }) => {
    const [order] = await context.db
      .select({
        encounterId: medicationOrder.encounterId,
        encounterStatus: encounter.status,
        id: medicationOrder.id,
        patientId: medicationOrder.patientId,
      })
      .from(medicationOrder)
      .innerJoin(encounter, eq(medicationOrder.encounterId, encounter.id))
      .where(eq(medicationOrder.id, input.medicationOrderId))
      .limit(1);

    if (!order) {
      throw new ORPCError("NOT_FOUND", {
        message: "Prescripción no encontrada.",
      });
    }

    /*
      Lectura, no escritura, y no es un aflojamiento: lo que autoriza la entrega
      es `pharmacy.dispense`, no `encounters.write`. Pedir escritura de episodio
      obligaria a darle a farmacia permiso para corregir la atencion de otro
      —mucho mas de lo que su oficio necesita— mientras que este camino conserva
      intacto lo que de verdad protege esta llamada: el alcance por sede y por
      paciente, y la puerta cerrada al portal.
    */
    await requireEncounterAccess(context, order.encounterId, "read");

    // Dispensar sobre un episodio ya cerrado dataria la entrega fuera de la
    // atencion que la justifica. La devolucion si se permite despues del alta:
    // el paciente devuelve lo que no usara, y prohibirlo empujaria a no
    // registrarla.
    if (order.encounterStatus === "finished") {
      throw new ORPCError("CONFLICT", {
        message:
          "El episodio ya fue cerrado: no se puede dispensar sobre un alta registrada.",
      });
    }

    const dispensedBy = await requireDispensingPractitioner(context);

    /*
      La identificacion del producto se decide antes de escribir, y en ningun
      modo detiene la dispensacion: lo unico que puede rechazar es despachar
      sin codigo **y sin decir por que** cuando la exigencia esta en HARD — y
      eso se resuelve eligiendo un motivo de una lista, no consiguiendo el
      codigo. El medicamento sale siempre.
    */
    const identification = identifyProduct(
      {
        codigoSismed: input.codigoSismed ?? null,
        missingReason: input.sismedMissingReason ?? null,
        origenDato: input.origenDato,
      },
      {
        isKnownOrigin: isDataOrigin,
        isKnownReason: isMissingCodeReason,
        mode: sismedMode(),
      }
    );

    if (isIdentificationError(identification)) {
      throw new ORPCError("BAD_REQUEST", { message: identification.message });
    }

    const id = crypto.randomUUID();
    await context.db.insert(medicationDispense).values({
      codigoSismed: input.codigoSismed?.trim() || null,
      origenDato: input.origenDato,
      productName: input.productName ?? null,
      sismedMissingReason: identification.missingReason,
      createdBy: context.session.user.id,
      dispensedAt: new Date(),
      dispensedBy,
      encounterId: order.encounterId,
      expiresAt: input.expiresAt ?? null,
      id,
      lotNumber: input.lotNumber ?? null,
      medicationOrderId: order.id,
      quantity: input.quantity,
      returnedQuantity: 0,
      status: "dispensed",
      unit: input.unit,
      unitCostCents: input.unitCostCents,
    });

    recordAuditEventSafe(context, {
      actionCode: "clinical.medication.dispense",
      encounterId: order.encounterId,
      entityId: id,
      entityType: "medication_dispense",
      patientId: order.patientId,
      // Queda en el acta como quedo identificado el producto. Un hueco que no
      // deja huella no se puede contar, y lo que no se cuenta no se corrige.
      reasonCode: identification.status,
      resultCode: "success",
    });

    return { encounterId: order.encounterId, id };
  });

/**
 * Devuelve medicamento dispensado.
 *
 * Toda la regla R—03 se aplica antes de escribir: el motivo debe existir en el
 * catalogo —que no admite causal administrativa—, la nota es obligatoria donde
 * el motivo la exige, y la cantidad no puede superar lo que queda por devolver.
 */
const returnDispenseProcedure = permissionProcedure(
  PERMISSIONS.PHARMACY_DISPENSE
)
  .input(
    z.object({
      destination: z.enum(RETURN_DESTINATIONS).nullish(),
      dispenseId: idSchema,
      note: z.string().nullish(),
      quantity: z.number().int().positive(),
      reasonCode: idSchema,
    })
  )
  .output(
    z.object({
      id: z.string(),
      status: z.string(),
      wastedCents: z.number(),
    })
  )
  .handler(async ({ context, input }) => {
    const dispense = await loadDispenseOrThrow(context, input.dispenseId);
    // Misma razon que en la entrega: la autoridad es `pharmacy.dispense`; lo
    // que se comprueba aqui es el alcance, no un permiso de escritura clinica.
    await requireEncounterAccess(context, dispense.encounterId, "read");

    const reasons = listReturnReasons();
    const reason = reasons.find((item) => item.code === input.reasonCode);
    // El destino por defecto lo fija el catálogo: destruir o reintegrar no es
    // una preferencia de quien registra.
    const destination =
      input.destination ?? reason?.default_destination ?? "restock";

    const state = {
      dispensedQuantity: dispense.quantity,
      returnedQuantity: dispense.returnedQuantity,
      unitCostCents: dispense.unitCostCents,
    };

    const error = validateReturn(
      {
        destination,
        note: input.note ?? null,
        quantity: input.quantity,
        reasonCode: input.reasonCode,
      },
      state,
      reasons
    );
    if (error) {
      throw new ORPCError("BAD_REQUEST", { message: error.message });
    }

    const returnedBy = await requireDispensingPractitioner(context);

    const effect = returnEffect(
      {
        destination,
        note: input.note ?? null,
        quantity: input.quantity,
        reasonCode: input.reasonCode,
      },
      state
    );
    const status = nextDispenseStatus(state, input.quantity);
    const id = crypto.randomUUID();

    await context.db.transaction(async (tx) => {
      await tx.insert(medicationReturn).values({
        createdBy: context.session.user.id,
        destination,
        dispenseId: dispense.id,
        id,
        quantity: input.quantity,
        reasonCode: input.reasonCode,
        reasonNote: input.note ?? null,
        returnedAt: new Date(),
        returnedBy,
        wastedCents: effect.wastedCents,
      });

      await tx
        .update(medicationDispense)
        .set({
          returnedQuantity: dispense.returnedQuantity + input.quantity,
          status,
        })
        .where(eq(medicationDispense.id, dispense.id));
    });

    recordAuditEventSafe(context, {
      actionCode: "clinical.medication.return",
      encounterId: dispense.encounterId,
      entityId: id,
      entityType: "medication_return",
      reasonCode: input.reasonCode,
      resultCode: "success",
    });

    return { id, status, wastedCents: effect.wastedCents };
  });

/** Dispensaciones de un episodio, con lo que queda por devolver. */
const listByEncounterProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_READ
)
  .input(z.object({ encounterId: idSchema }))
  .output(
    z.object({
      dispenses: z.array(
        z.object({
          codigoSismed: z.string().nullable(),
          dispensedAt: z.date(),
          id: z.string(),
          lotNumber: z.string().nullable(),
          /** De dónde salió la identificación del producto. Nunca vacío. */
          origenDato: z.string(),
          productName: z.string().nullable(),
          quantity: z.number(),
          returnableQuantity: z.number(),
          returnedQuantity: z.number(),
          status: z.string(),
          unit: z.string(),
          unitCostCents: z.number(),
        })
      ),
    })
  )
  .handler(async ({ context, input }) => {
    await requireEncounterAccess(context, input.encounterId, "read");

    const rows = await context.db
      .select()
      .from(medicationDispense)
      .where(eq(medicationDispense.encounterId, input.encounterId))
      .orderBy(desc(medicationDispense.dispensedAt));

    return {
      dispenses: rows.map((row) => ({
        codigoSismed: row.codigoSismed,
        dispensedAt: row.dispensedAt,
        id: row.id,
        lotNumber: row.lotNumber,
        origenDato: row.origenDato,
        productName: row.productName,
        quantity: row.quantity,
        returnableQuantity: returnableQuantity({
          dispensedQuantity: row.quantity,
          returnedQuantity: row.returnedQuantity,
          unitCostCents: row.unitCostCents,
        }),
        returnedQuantity: row.returnedQuantity,
        status: row.status,
        unit: row.unit,
        unitCostCents: row.unitCostCents,
      })),
    };
  });

/**
 * Reporte de desperdicio del periodo.
 *
 * Es el KPI principal del proyecto expresado en soles. Separa lo reintegrado de
 * lo destruido porque contar un reintegro como perdida inflaria la cifra y
 * ocultaria el problema real.
 */
const wasteReportProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_READ
)
  .input(
    z.object({
      from: z.coerce.date(),
      siteId: idSchema,
      to: z.coerce.date(),
    })
  )
  .output(
    z.object({
      byReason: z.array(
        z.object({
          cents: z.number(),
          reasonCode: z.string(),
          units: z.number(),
        })
      ),
      restockedUnits: z.number(),
      totalWastedCents: z.number(),
      totalWastedUnits: z.number(),
    })
  )
  .handler(async ({ context, input }) => {
    await requireSiteAccess(
      context,
      input.siteId,
      PERMISSIONS.CLINICAL_RECORDS_READ
    );

    const rows = await context.db
      .select({
        destination: medicationReturn.destination,
        quantity: medicationReturn.quantity,
        reasonCode: medicationReturn.reasonCode,
        unitCostCents: medicationDispense.unitCostCents,
      })
      .from(medicationReturn)
      .innerJoin(
        medicationDispense,
        eq(medicationReturn.dispenseId, medicationDispense.id)
      )
      .where(
        and(
          gte(medicationReturn.returnedAt, input.from),
          lte(medicationReturn.returnedAt, input.to)
        )
      );

    return summarizeWaste(
      rows.map((row) => ({
        destination: row.destination === "destroy" ? "destroy" : "restock",
        reasonCode: row.reasonCode,
        unitCostCents: row.unitCostCents,
        units: row.quantity,
      }))
    );
  });

export interface MedicationDispensesRouter extends Record<string, AnyRouter> {
  dispense: typeof dispenseProcedure;
  listByEncounter: typeof listByEncounterProcedure;
  listReturnReasons: typeof listReturnReasonsProcedure;
  productPolicy: typeof productPolicyProcedure;
  returnDispense: typeof returnDispenseProcedure;
  wasteReport: typeof wasteReportProcedure;
}

export const medicationDispensesRouter: MedicationDispensesRouter = {
  dispense: dispenseProcedure,
  listByEncounter: listByEncounterProcedure,
  listReturnReasons: listReturnReasonsProcedure,
  productPolicy: productPolicyProcedure,
  returnDispense: returnDispenseProcedure,
  wasteReport: wasteReportProcedure,
};
