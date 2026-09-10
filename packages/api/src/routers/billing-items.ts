import {
  billingItem,
  encounter,
  medicationOrder,
  payer,
  procedureRecord,
  serviceRequest,
} from "@ibt-his-platform/db/schema/clinical";
import type { AnyRouter } from "@orpc/server";
import { ORPCError } from "@orpc/server";
import { and, asc, count, eq } from "drizzle-orm";
import { z } from "zod";

import {
  type BillingServiceType,
  type ClinicalAct,
  describeReconciliation,
  reconcile,
  validateActLink,
} from "../billing/act-reconciliation";
import type { AuthenticatedContext } from "../context";
import { recordAuthorizationSuccess } from "../security/audit";
import {
  requireEncounterAccess,
  requireEncounterListScope,
} from "../security/authorize";
import { PERMISSIONS } from "../security/permissions";
import { permissionProcedure } from "../security/procedures";
import {
  PERU_CATALOG_CODES,
  validatePeruCode,
} from "../services/peru-catalog-validation";

const nonEmptyStringSchema = z.string().min(1);
const moneySchema = z.string().regex(/^\d+(\.\d{1,2})?$/, {
  message: "Use un valor decimal con máximo dos decimales",
});

const billingServiceTypeSchema = z.enum([
  "consulta",
  "procedimiento",
  "medicamento",
  "otro_servicio",
]);

const billingItemSchema = z.object({
  createdAt: z.date(),
  description: z.string().nullable(),
  encounterId: z.string(),
  id: z.string(),
  payerCode: z.string().nullable(),
  payerId: z.string(),
  payerName: z.string().nullable(),
  quantity: z.number(),
  serviceCode: z.string(),
  serviceId: z.string().nullable(),
  serviceType: billingServiceTypeSchema,
  totalValue: z.string(),
  unitValue: z.string(),
});

const createBillingItemSchema = z.object({
  description: z.string().min(1).nullable().optional(),
  encounterId: nonEmptyStringSchema,
  payerId: nonEmptyStringSchema,
  quantity: z.number().int().min(1).default(1),
  serviceCode: nonEmptyStringSchema,
  serviceId: z.string().min(1).nullable().optional(),
  serviceType: billingServiceTypeSchema,
  totalValue: moneySchema,
  unitValue: moneySchema,
});

const updateBillingItemSchema = createBillingItemSchema.extend({
  id: nonEmptyStringSchema,
});

const listBillingItemsSchema = z.object({
  encounterId: z.string().min(1).optional(),
  limit: z.number().int().min(1).max(100).default(50),
  offset: z.number().int().min(0).default(0),
  payerId: z.string().min(1).optional(),
  serviceType: billingServiceTypeSchema.optional(),
});

const deleteBillingItemSchema = z.object({
  id: nonEmptyStringSchema,
});

const listResponseSchema = z.object({
  items: z.array(billingItemSchema),
  limit: z.number(),
  offset: z.number(),
  total: z.number(),
});

function throwCreateError(recordName: string): never {
  throw new ORPCError("INTERNAL_SERVER_ERROR", {
    message: `Failed to create ${recordName}.`,
  });
}

function mapBillingRow(row: {
  billingItem: typeof billingItem.$inferSelect;
  payerCode: string | null;
  payerName: string | null;
}) {
  return {
    ...row.billingItem,
    payerCode: row.payerCode,
    payerName: row.payerName,
    serviceType: billingServiceTypeSchema.parse(row.billingItem.serviceType),
  };
}

/**
 * Que un acto sea una consulta, y no un procedimiento.
 *
 * El CPMS agrupa las consultas ambulatorias en el rango `992xx` —consulta de
 * paciente nuevo, continuador, prolongada, por nivel de atencion—. Antes esto
 * miraba el prefijo `890`, que es el de las consultas en **CUPS**: retirado el
 * catalogo colombiano, ninguna consulta peruana lo cumple y todas se habrian
 * facturado como procedimiento.
 *
 * Se compara por prefijo y no contra una lista cerrada porque el rango crece:
 * la RM que actualiza el CPMS anade codigos dentro de el, y una lista fija
 * clasificaria mal los nuevos sin fallar.
 */
const CPMS_CONSULTATION_PREFIX = "992";

function isConsultationCode(code: string): boolean {
  return code.startsWith(CPMS_CONSULTATION_PREFIX);
}

/**
 * De los cuatro tipos de linea, solo dos llevan un codigo CPMS.
 *
 * `billing_item.service_code` NO significa lo mismo en todas las lineas, y esto
 * se comprobo contra la base antes de imponer nada:
 *
 *   procedimiento    37 filas · **todas** en CPMS
 *   otro_servicio    17 filas · todas en CPMS, pero «otro» no promete catalogo
 *   medicamento      20 filas · todas `000000`, que no es CPMS **ni ATC**
 *   consulta          0 filas
 *
 * Por eso la validacion se acota en vez de aplicarse al campo entero:
 *
 * - `procedimiento` y `consulta` SI son CPMS. El propio modulo ya lo daba por
 *   hecho con `CPMS_CONSULTATION_PREFIX`, que clasifica consultas por el rango
 *   `992xx` del catalogo peruano.
 *
 * - `medicamento` NO. Un medicamento no se codifica con un procedimiento, y
 *   **cual es su catalogo esta sin decidir**: no es ATC —el `000000` que hay no
 *   lo es— y el petitorio de DIGEMID no esta ingerido (GAP-MED-001). Exigirle
 *   CPMS seria obligar a codificar un farmaco con el codigo de un acto.
 *
 * - `otro_servicio` tampoco. Lo que hoy contiene son codigos CPMS, pero el tipo
 *   existe precisamente para lo que no encaja en los otros tres; cerrarlo sobre
 *   CPMS por lo que hay hoy en la base es deducir una regla de una muestra.
 *
 * Los dos huecos quedan declarados en GAP-BILL-001. Es lo que pedia la
 * instruccion: donde la semantica es inequivoca se valida, y donde no, se
 * documenta en vez de inventar.
 */
const CPMS_CODED_SERVICE_TYPES = new Set<BillingServiceType>([
  "consulta",
  "procedimiento",
]);

/**
 * Actos clinicos del episodio que pueden respaldar una linea de factura.
 *
 * Es la misma lista que ofrece la pantalla al elegir el origen. Se recalcula en
 * el servidor en vez de confiar en lo que envia el cliente: si la validacion
 * usara la lista del cliente, bastaria con enviar otra para saltarsela.
 */
async function encounterActs(
  context: AuthenticatedContext,
  encounterId: string
): Promise<ClinicalAct[]> {
  const [procedures, medications, requests] = await Promise.all([
    context.db
      .select({
        code: procedureRecord.procedureCode,
        description: procedureRecord.description,
        id: procedureRecord.id,
      })
      .from(procedureRecord)
      .where(eq(procedureRecord.encounterId, encounterId)),
    context.db
      .select({
        code: medicationOrder.atcCode,
        description: medicationOrder.genericName,
        id: medicationOrder.id,
      })
      .from(medicationOrder)
      .where(eq(medicationOrder.encounterId, encounterId)),
    context.db
      .select({
        code: serviceRequest.requestCode,
        description: serviceRequest.requestType,
        id: serviceRequest.id,
      })
      .from(serviceRequest)
      .where(eq(serviceRequest.encounterId, encounterId)),
  ]);

  const acts: ClinicalAct[] = procedures.map((row) => ({
    code: row.code,
    description: row.description,
    id: row.id,
    serviceType: (isConsultationCode(row.code)
      ? "consulta"
      : "procedimiento") as BillingServiceType,
  }));

  for (const row of medications) {
    // Sin codigo ATC no hay con que facturar el medicamento.
    if (row.code) {
      acts.push({
        code: row.code,
        description: row.description,
        id: row.id,
        serviceType: "medicamento",
      });
    }
  }

  for (const row of requests) {
    acts.push({
      code: row.code,
      description: row.description,
      id: row.id,
      serviceType: "otro_servicio",
    });
  }

  return acts;
}

/** Rechaza una linea cuyo vinculo con el acto sea falso (R—06). */
async function assertActLink(
  context: AuthenticatedContext,
  input: {
    encounterId: string;
    serviceCode: string;
    serviceId?: string | null;
    serviceType: BillingServiceType;
  }
): Promise<void> {
  if (!input.serviceId) {
    return;
  }
  const acts = await encounterActs(context, input.encounterId);
  const error = validateActLink(
    {
      serviceCode: input.serviceCode,
      serviceId: input.serviceId,
      serviceType: input.serviceType,
    },
    acts
  );
  if (error) {
    throw new ORPCError("BAD_REQUEST", { message: error.message });
  }
}

/**
 * Alcance de una escritura de facturacion.
 *
 * Se exige acceso de **lectura** al episodio, no de escritura. Adjuntar una
 * linea de factura no es escribir historia clinica: el alcance dice *que*
 * episodio se puede tocar —misma sede, mismo paciente autorizado—, y para eso
 * basta con poder verlo.
 *
 * Antes se exigia acceso de escritura, y eso hacia el permiso `billing.write`
 * inalcanzable: quien factura no tiene `patients.write` ni `encounters.write`, y
 * quien los tiene no tiene `billing.write`. Ningun rol real podia facturar; la
 * unica cuenta que lo lograba era la demo multirol del seed, y las filas de
 * facturacion del seed se escriben directas a la base, asi que nadie lo noto.
 * Lo encontro el recorrido E2E de R—06.
 */
async function requireBillingScope(
  context: AuthenticatedContext,
  encounterId: string
): Promise<void> {
  await requireEncounterAccess(context, encounterId, "read");
}

const createBillingItemProcedure = permissionProcedure(
  PERMISSIONS.BILLING_WRITE
)
  .input(createBillingItemSchema)
  .output(billingItemSchema)
  .handler(async ({ context, input }) => {
    await requireBillingScope(context, input.encounterId);

    const [foundEncounter] = await context.db
      .select({ encounterType: encounter.encounterType })
      .from(encounter)
      .where(eq(encounter.id, input.encounterId))
      .limit(1);

    if (!foundEncounter) {
      throw new ORPCError("NOT_FOUND", {
        message: "Encounter not found.",
      });
    }

    if (foundEncounter.encounterType === "documentary") {
      throw new ORPCError("BAD_REQUEST", {
        message:
          "Los encuentros documentales no pueden tener items de facturacion.",
      });
    }

    /*
      El codigo se comprueba contra el CPMS antes de escribir, y solo para los
      tipos que de verdad llevan un codigo CPMS.

      Sin esto, `000000` entraba como si fuera un procedimiento facturable: no
      existe en el catalogo del MINSA, no lo detecta ninguna barrera y llega a
      la factura como un acto que nadie presto.
    */
    if (CPMS_CODED_SERVICE_TYPES.has(input.serviceType)) {
      await validatePeruCode(
        context.db,
        PERU_CATALOG_CODES.cpms,
        input.serviceCode
      );
    }

    await assertActLink(context, {
      encounterId: input.encounterId,
      serviceCode: input.serviceCode,
      serviceId: input.serviceId,
      serviceType: input.serviceType,
    });

    const [created] = await context.db
      .insert(billingItem)
      .values({
        ...input,
        id: crypto.randomUUID(),
        description: input.description ?? null,
        serviceId: input.serviceId ?? null,
        createdAt: new Date(),
      })
      .returning();

    if (!created) {
      return throwCreateError("billing item");
    }

    const [found] = await context.db
      .select({
        billingItem,
        payerCode: payer.code,
        payerName: payer.name,
      })
      .from(billingItem)
      .leftJoin(payer, eq(billingItem.payerId, payer.id))
      .where(eq(billingItem.id, created.id))
      .limit(1);

    return found ? mapBillingRow(found) : throwCreateError("billing item");
  });

const updateBillingItemProcedure = permissionProcedure(
  PERMISSIONS.BILLING_WRITE
)
  .input(updateBillingItemSchema)
  .output(billingItemSchema)
  .handler(async ({ context, input }) => {
    const { id, ...values } = input;
    const [existing] = await context.db
      .select({ encounterId: billingItem.encounterId })
      .from(billingItem)
      .where(eq(billingItem.id, id))
      .limit(1);

    if (!existing) {
      throw new ORPCError("NOT_FOUND", {
        message: "Billing item not found.",
      });
    }

    await requireBillingScope(context, existing.encounterId);
    if (values.encounterId !== existing.encounterId) {
      await requireBillingScope(context, values.encounterId);
    }

    const [foundEncounter] = await context.db
      .select({
        encounterType: encounter.encounterType,
        patientId: encounter.patientId,
      })
      .from(encounter)
      .where(eq(encounter.id, values.encounterId))
      .limit(1);

    if (!foundEncounter) {
      throw new ORPCError("NOT_FOUND", {
        message: "Encounter not found.",
      });
    }

    if (foundEncounter.encounterType === "documentary") {
      throw new ORPCError("BAD_REQUEST", {
        message:
          "Los encuentros documentales no pueden tener items de facturacion.",
      });
    }

    await assertActLink(context, {
      encounterId: values.encounterId,
      serviceCode: values.serviceCode,
      serviceId: values.serviceId,
      serviceType: values.serviceType,
    });

    const [updated] = await context.db
      .update(billingItem)
      .set({
        ...values,
        description: values.description ?? null,
        serviceId: values.serviceId ?? null,
      })
      .where(eq(billingItem.id, id))
      .returning();

    if (!updated) {
      throw new ORPCError("NOT_FOUND", {
        message: "Billing item not found.",
      });
    }

    const [found] = await context.db
      .select({
        billingItem,
        payerCode: payer.code,
        payerName: payer.name,
      })
      .from(billingItem)
      .leftJoin(payer, eq(billingItem.payerId, payer.id))
      .where(eq(billingItem.id, updated.id))
      .limit(1);

    const mapped = found
      ? mapBillingRow(found)
      : throwCreateError("billing item");

    recordAuthorizationSuccess(context, PERMISSIONS.BILLING_WRITE, {
      entityType: "billing_item",
      entityId: mapped.id,
      patientId: foundEncounter.patientId,
      encounterId: mapped.encounterId,
    });

    return mapped;
  });

const listBillingItemsProcedure = permissionProcedure(PERMISSIONS.BILLING_READ)
  .input(listBillingItemsSchema)
  .output(listResponseSchema)
  .handler(async ({ context, input }) => {
    await requireEncounterListScope(context, input.encounterId, "read");

    const filters = [
      input.encounterId
        ? eq(billingItem.encounterId, input.encounterId)
        : undefined,
      input.payerId ? eq(billingItem.payerId, input.payerId) : undefined,
      input.serviceType
        ? eq(billingItem.serviceType, input.serviceType)
        : undefined,
    ].filter((filter) => filter !== undefined);

    const where = filters.length > 0 ? and(...filters) : undefined;

    const [rows, totalRows] = await Promise.all([
      context.db
        .select({
          billingItem,
          payerCode: payer.code,
          payerName: payer.name,
        })
        .from(billingItem)
        .leftJoin(payer, eq(billingItem.payerId, payer.id))
        .where(where)
        .orderBy(asc(billingItem.createdAt))
        .limit(input.limit)
        .offset(input.offset),
      context.db.select({ value: count() }).from(billingItem).where(where),
    ]);

    const result = {
      items: rows.map(mapBillingRow),
      limit: input.limit,
      offset: input.offset,
      total: totalRows.at(0)?.value ?? 0,
    };

    recordAuthorizationSuccess(context, PERMISSIONS.BILLING_READ, {
      entityType: "billing_item",
      entityId: input.encounterId ?? input.payerId ?? null,
      encounterId: input.encounterId ?? null,
    });

    return result;
  });

const deleteBillingItemProcedure = permissionProcedure(
  PERMISSIONS.BILLING_WRITE
)
  .input(deleteBillingItemSchema)
  .output(z.boolean())
  .handler(async ({ context, input }) => {
    const [existing] = await context.db
      .select()
      .from(billingItem)
      .where(eq(billingItem.id, input.id))
      .limit(1);

    if (!existing) {
      throw new ORPCError("NOT_FOUND", {
        message: "Billing item not found.",
      });
    }

    await requireBillingScope(context, existing.encounterId);

    await context.db.delete(billingItem).where(eq(billingItem.id, input.id));

    recordAuthorizationSuccess(context, PERMISSIONS.BILLING_WRITE, {
      entityType: "billing_item",
      entityId: existing.id,
      encounterId: existing.encounterId,
    });

    return true;
  });

/**
 * Concilia los actos del episodio con sus lineas de factura (R—06).
 *
 * Responde las dos preguntas que el modelo dejaba sin respuesta: que se
 * registro y nadie cobro —dinero que la institucion pierde sin enterarse— y que
 * se cobro sin respaldo en la historia.
 */
const reconcileProcedure = permissionProcedure(PERMISSIONS.BILLING_READ)
  .input(z.object({ encounterId: nonEmptyStringSchema }))
  .output(
    z.object({
      duplicates: z.array(
        z.object({
          actId: z.string(),
          itemIds: z.array(z.string()),
          message: z.string(),
        })
      ),
      isClean: z.boolean(),
      summary: z.string(),
      unbilledActs: z.array(
        z.object({
          code: z.string(),
          description: z.string(),
          id: z.string(),
          message: z.string(),
          serviceType: z.string(),
        })
      ),
      unbackedItems: z.array(
        z.object({
          itemId: z.string(),
          message: z.string(),
          serviceCode: z.string(),
        })
      ),
    })
  )
  .handler(async ({ context, input }) => {
    await requireEncounterAccess(context, input.encounterId, "read");

    const [acts, items] = await Promise.all([
      encounterActs(context, input.encounterId),
      context.db
        .select({
          id: billingItem.id,
          quantity: billingItem.quantity,
          serviceCode: billingItem.serviceCode,
          serviceId: billingItem.serviceId,
          serviceType: billingItem.serviceType,
        })
        .from(billingItem)
        .where(eq(billingItem.encounterId, input.encounterId)),
    ]);

    const report = reconcile(
      acts,
      items.map((item) => ({
        id: item.id,
        quantity: item.quantity,
        serviceCode: item.serviceCode,
        serviceId: item.serviceId,
        serviceType: item.serviceType as BillingServiceType,
      }))
    );

    return {
      duplicates: report.duplicates.map((entry) => ({
        actId: entry.act.id,
        itemIds: entry.itemIds,
        message: entry.message,
      })),
      isClean: report.isClean,
      summary: describeReconciliation(report),
      unbackedItems: report.unbackedItems,
      unbilledActs: report.unbilledActs.map((entry) => ({
        code: entry.act.code,
        description: entry.act.description,
        id: entry.act.id,
        message: entry.message,
        serviceType: entry.act.serviceType,
      })),
    };
  });

export interface BillingItemsRouter extends Record<string, AnyRouter> {
  create: typeof createBillingItemProcedure;
  delete: typeof deleteBillingItemProcedure;
  list: typeof listBillingItemsProcedure;
  reconcile: typeof reconcileProcedure;
  update: typeof updateBillingItemProcedure;
}

export const billingItemsRouter: BillingItemsRouter = {
  create: createBillingItemProcedure,
  delete: deleteBillingItemProcedure,
  list: listBillingItemsProcedure,
  reconcile: reconcileProcedure,
  update: updateBillingItemProcedure,
};
