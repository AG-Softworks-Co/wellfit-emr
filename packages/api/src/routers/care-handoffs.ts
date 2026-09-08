import {
  careHandoff,
  encounter,
  encounterLocation,
  practitioner,
  serviceUnit,
} from "@ibt-his-platform/db/schema/clinical";
import type { AnyRouter } from "@orpc/server";
import { ORPCError } from "@orpc/server";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";

import {
  assertAcceptable,
  assertDeliverable,
  HANDOFF_STALE_MINUTES,
  HandoffError,
  staleHandoffs,
} from "../clinical/care-handoff";
import type { Context } from "../context";
import { recordAuditEventSafe } from "../security/audit";
import {
  requireEncounterAccess,
  requireSiteAccess,
} from "../security/authorize";
import { PERMISSIONS } from "../security/permissions";
import { permissionProcedure } from "../security/procedures";

/*
  Traspaso de responsabilidad clinica entre servicios.

  El traslado mueve la cama; esto mueve la responsabilidad y lo que el que
  recibe necesita saber. Este router **no traslada ni cierra nada**: si alguna
  vez necesitara hacerlo, el modelo se rompio — es la misma frontera que
  protege R—02.
*/

const HANDOFF_ENTITY = "care_handoff";

const idSchema = z.string().min(1);

function toBadRequest(error: unknown): never {
  if (error instanceof HandoffError) {
    throw new ORPCError("BAD_REQUEST", { message: error.message });
  }
  throw error;
}

const handoffSchema = z.object({
  acceptedAt: z.date().nullable(),
  assessment: z.string(),
  background: z.string(),
  deliveredAt: z.date(),
  encounterId: z.string(),
  fromPractitionerId: z.string(),
  fromPractitionerName: z.string().nullable(),
  fromServiceUnitId: z.string(),
  fromServiceUnitName: z.string().nullable(),
  id: z.string(),
  recommendation: z.string().nullable(),
  situation: z.string(),
  status: z.string(),
  toPractitionerId: z.string().nullable(),
  toPractitionerName: z.string().nullable(),
  toServiceUnitId: z.string(),
  toServiceUnitName: z.string().nullable(),
  voidedReason: z.string().nullable(),
});

/** Lectura con los dos servicios y los dos profesionales ya resueltos. */
function selectHandoffs(context: Context) {
  const fromUnit = serviceUnit;
  return context.db
    .select({
      acceptedAt: careHandoff.acceptedAt,
      assessment: careHandoff.assessment,
      background: careHandoff.background,
      deliveredAt: careHandoff.deliveredAt,
      encounterId: careHandoff.encounterId,
      fromPractitionerId: careHandoff.fromPractitionerId,
      fromPractitionerName: practitioner.fullName,
      fromServiceUnitId: careHandoff.fromServiceUnitId,
      fromServiceUnitName: fromUnit.name,
      id: careHandoff.id,
      recommendation: careHandoff.recommendation,
      situation: careHandoff.situation,
      status: careHandoff.status,
      toPractitionerId: careHandoff.toPractitionerId,
      toServiceUnitId: careHandoff.toServiceUnitId,
      voidedReason: careHandoff.voidedReason,
    })
    .from(careHandoff)
    .leftJoin(practitioner, eq(practitioner.id, careHandoff.fromPractitionerId))
    .leftJoin(fromUnit, eq(fromUnit.id, careHandoff.fromServiceUnitId));
}

/**
 * Nombres de servicio y de quien recibe, resueltos aparte.
 *
 * Drizzle no deja unir dos veces la misma tabla en una sola consulta sin
 * alias, y aqui hacen falta dos servicios y dos profesionales. Resolverlos en
 * una segunda pasada es mas simple que mantener cuatro alias, y son dos
 * consultas por lista, no por fila.
 */
async function resolveNames(
  context: Context,
  unitIds: readonly string[],
  practitionerIds: readonly string[]
): Promise<{ practitioners: Map<string, string>; units: Map<string, string> }> {
  const uniqueUnits = [...new Set(unitIds)].filter(Boolean);
  const uniquePractitioners = [...new Set(practitionerIds)].filter(Boolean);

  const [units, people] = await Promise.all([
    uniqueUnits.length > 0
      ? context.db
          .select({ id: serviceUnit.id, name: serviceUnit.name })
          .from(serviceUnit)
          .where(inArray(serviceUnit.id, uniqueUnits))
      : Promise.resolve([]),
    uniquePractitioners.length > 0
      ? context.db
          .select({ id: practitioner.id, name: practitioner.fullName })
          .from(practitioner)
          .where(inArray(practitioner.id, uniquePractitioners))
      : Promise.resolve([]),
  ]);

  return {
    practitioners: new Map(people.map((row) => [row.id, row.name])),
    units: new Map(units.map((row) => [row.id, row.name])),
  };
}

/** Lo que sale de la consulta: todo menos los dos nombres del destino. */
type HandoffRow = Omit<
  z.infer<typeof handoffSchema>,
  "toPractitionerName" | "toServiceUnitName"
>;

async function decorate(
  context: Context,
  rows: readonly HandoffRow[]
): Promise<z.infer<typeof handoffSchema>[]> {
  const names = await resolveNames(
    context,
    rows.map((row) => row.toServiceUnitId),
    rows.flatMap((row) => (row.toPractitionerId ? [row.toPractitionerId] : []))
  );

  return rows.map((row) => ({
    ...row,
    toPractitionerName: row.toPractitionerId
      ? (names.practitioners.get(row.toPractitionerId) ?? null)
      : null,
    toServiceUnitName: names.units.get(row.toServiceUnitId) ?? null,
  }));
}

/**
 * Lo que hay antes de escribir el traspaso.
 *
 * No se rellena el SBAR: poner palabras en boca de quien entrega es lo que
 * convierte un traspaso en un formulario firmado sin leer. Se da el contexto
 * —de dónde sale, por qué ingresó— y lo escribe una persona.
 */
const prepareProcedure = permissionProcedure(PERMISSIONS.CLINICAL_RECORDS_WRITE)
  .input(z.object({ encounterId: idSchema }))
  .output(
    z.object({
      currentServiceUnitId: z.string().nullable(),
      currentServiceUnitName: z.string().nullable(),
      encounterClass: z.string(),
      patientId: z.string(),
      pendingHandoffId: z.string().nullable(),
      reasonForVisit: z.string(),
      startedAt: z.date(),
    })
  )
  .handler(async ({ context, input }) => {
    await requireEncounterAccess(context, input.encounterId, "write");

    const [row] = await context.db
      .select({
        encounterClass: encounter.encounterClass,
        patientId: encounter.patientId,
        reasonForVisit: encounter.reasonForVisit,
        startedAt: encounter.startedAt,
      })
      .from(encounter)
      .where(eq(encounter.id, input.encounterId))
      .limit(1);

    if (!row) {
      throw new ORPCError("NOT_FOUND", { message: "Episodio no encontrado." });
    }

    const [open] = await context.db
      .select({
        serviceUnitId: encounterLocation.serviceUnitId,
        serviceUnitName: serviceUnit.name,
      })
      .from(encounterLocation)
      .leftJoin(
        serviceUnit,
        eq(serviceUnit.id, encounterLocation.serviceUnitId)
      )
      .where(
        and(
          eq(encounterLocation.encounterId, input.encounterId),
          isNull(encounterLocation.endedAt)
        )
      )
      .limit(1);

    const [pending] = await context.db
      .select({ id: careHandoff.id })
      .from(careHandoff)
      .where(
        and(
          eq(careHandoff.encounterId, input.encounterId),
          eq(careHandoff.status, "pending")
        )
      )
      .limit(1);

    return {
      currentServiceUnitId: open?.serviceUnitId ?? null,
      currentServiceUnitName: open?.serviceUnitName ?? null,
      encounterClass: row.encounterClass,
      patientId: row.patientId,
      pendingHandoffId: pending?.id ?? null,
      reasonForVisit: row.reasonForVisit,
      startedAt: row.startedAt,
    };
  });

const deliverProcedure = permissionProcedure(PERMISSIONS.CLINICAL_RECORDS_WRITE)
  .input(
    z.object({
      assessment: z.string(),
      background: z.string(),
      encounterId: idSchema,
      fromServiceUnitId: idSchema,
      recommendation: z.string().optional(),
      situation: z.string(),
      toServiceUnitId: idSchema,
    })
  )
  .output(z.object({ deliveredAt: z.date(), id: z.string() }))
  .handler(async ({ context, input }) => {
    await requireEncounterAccess(context, input.encounterId, "write");

    /*
      Quien entrega es el profesional del usuario, no un campo del formulario.
      Dejarlo elegir permitiría firmar un traspaso a nombre de otro.
    */
    const fromPractitionerId = context.actor.practitionerId;

    try {
      assertDeliverable({
        content: {
          assessment: input.assessment,
          background: input.background,
          recommendation: input.recommendation ?? "",
          situation: input.situation,
        },
        fromPractitionerId,
        fromServiceUnitId: input.fromServiceUnitId,
        toServiceUnitId: input.toServiceUnitId,
      });
    } catch (error) {
      toBadRequest(error);
    }

    const [open] = await context.db
      .select({ id: careHandoff.id })
      .from(careHandoff)
      .where(
        and(
          eq(careHandoff.encounterId, input.encounterId),
          eq(careHandoff.status, "pending")
        )
      )
      .limit(1);

    if (open) {
      throw new ORPCError("CONFLICT", {
        message:
          "Este episodio ya tiene un traspaso pendiente de aceptar. Anúlelo o espere a que lo reciban.",
      });
    }

    const id = crypto.randomUUID();
    const deliveredAt = new Date();

    await context.db.insert(careHandoff).values({
      assessment: input.assessment.trim(),
      background: input.background.trim(),
      deliveredAt,
      deliveredBy: context.session.user.id,
      encounterId: input.encounterId,
      fromPractitionerId: fromPractitionerId ?? "",
      fromServiceUnitId: input.fromServiceUnitId,
      id,
      recommendation: input.recommendation?.trim() || null,
      situation: input.situation.trim(),
      status: "pending",
      toServiceUnitId: input.toServiceUnitId,
    });

    recordAuditEventSafe(context, {
      actionCode: "clinical.handoff.deliver",
      entityId: id,
      entityType: HANDOFF_ENTITY,
      resultCode: "success",
    });

    return { deliveredAt, id };
  });

const acceptProcedure = permissionProcedure(PERMISSIONS.CLINICAL_RECORDS_WRITE)
  .input(z.object({ id: idSchema }))
  .output(z.object({ acceptedAt: z.date(), id: z.string() }))
  .handler(async ({ context, input }) => {
    const [existing] = await context.db
      .select()
      .from(careHandoff)
      .where(eq(careHandoff.id, input.id))
      .limit(1);

    if (!existing) {
      throw new ORPCError("NOT_FOUND", { message: "Traspaso no encontrado." });
    }

    await requireEncounterAccess(context, existing.encounterId, "write");

    const acceptingPractitionerId = context.actor.practitionerId;
    if (!acceptingPractitionerId) {
      throw new ORPCError("FORBIDDEN", {
        message:
          "Solo un profesional puede aceptar un traspaso: es quien asume la responsabilidad.",
      });
    }

    try {
      assertAcceptable(existing, acceptingPractitionerId);
    } catch (error) {
      toBadRequest(error);
    }

    const acceptedAt = new Date();
    await context.db
      .update(careHandoff)
      .set({
        acceptedAt,
        acceptedBy: context.session.user.id,
        status: "accepted",
        toPractitionerId: acceptingPractitionerId,
      })
      .where(eq(careHandoff.id, input.id));

    recordAuditEventSafe(context, {
      actionCode: "clinical.handoff.accept",
      entityId: input.id,
      entityType: HANDOFF_ENTITY,
      resultCode: "success",
    });

    return { acceptedAt, id: input.id };
  });

const voidProcedure = permissionProcedure(PERMISSIONS.CLINICAL_RECORDS_WRITE)
  .input(z.object({ id: idSchema, reason: z.string().min(1) }))
  .output(z.object({ id: z.string() }))
  .handler(async ({ context, input }) => {
    const [existing] = await context.db
      .select()
      .from(careHandoff)
      .where(eq(careHandoff.id, input.id))
      .limit(1);

    if (!existing) {
      throw new ORPCError("NOT_FOUND", { message: "Traspaso no encontrado." });
    }

    await requireEncounterAccess(context, existing.encounterId, "write");

    /*
      Un traspaso aceptado no se anula: ya cambió de manos y quien lo recibió
      actuó sobre él. Borrar ese rastro es lo contrario de lo que hace un
      registro clínico.
    */
    if (existing.status !== "pending") {
      throw new ORPCError("BAD_REQUEST", {
        message:
          existing.status === "accepted"
            ? "Un traspaso ya aceptado no se anula: entregue uno nuevo si la información cambió."
            : "Este traspaso ya fue anulado.",
      });
    }

    await context.db
      .update(careHandoff)
      .set({ status: "voided", voidedReason: input.reason.trim() })
      .where(eq(careHandoff.id, input.id));

    recordAuditEventSafe(context, {
      actionCode: "clinical.handoff.void",
      entityId: input.id,
      entityType: HANDOFF_ENTITY,
      resultCode: "success",
    });

    return { id: input.id };
  });

const listForEncounterProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_READ
)
  .input(z.object({ encounterId: idSchema }))
  .output(z.object({ handoffs: z.array(handoffSchema) }))
  .handler(async ({ context, input }) => {
    await requireEncounterAccess(context, input.encounterId, "read");

    const rows = await selectHandoffs(context)
      .where(eq(careHandoff.encounterId, input.encounterId))
      .orderBy(desc(careHandoff.deliveredAt));

    return { handoffs: await decorate(context, rows) };
  });

/**
 * Lo que una unidad tiene pendiente de recibir.
 *
 * Es la pantalla que hace que el traspaso sirva de algo: sin bandeja, un
 * traspaso entregado es un texto que nadie sabe que existe.
 */
const inboxProcedure = permissionProcedure(PERMISSIONS.CLINICAL_RECORDS_READ)
  .input(z.object({ serviceUnitId: idSchema, siteId: idSchema }))
  .output(
    z.object({
      handoffs: z.array(handoffSchema),
      staleCount: z.number(),
      staleMinutes: z.number(),
    })
  )
  .handler(async ({ context, input }) => {
    await requireSiteAccess(
      context,
      input.siteId,
      PERMISSIONS.CLINICAL_RECORDS_READ
    );

    const rows = await selectHandoffs(context)
      .where(
        and(
          eq(careHandoff.toServiceUnitId, input.serviceUnitId),
          eq(careHandoff.status, "pending")
        )
      )
      .orderBy(asc(careHandoff.deliveredAt));

    const stale = staleHandoffs(
      rows.map((row) => ({ deliveredAt: row.deliveredAt, id: row.id }))
    );

    return {
      handoffs: await decorate(context, rows),
      staleCount: stale.length,
      staleMinutes: HANDOFF_STALE_MINUTES,
    };
  });

export interface CareHandoffsRouter extends Record<string, AnyRouter> {
  accept: typeof acceptProcedure;
  deliver: typeof deliverProcedure;
  inbox: typeof inboxProcedure;
  listForEncounter: typeof listForEncounterProcedure;
  prepare: typeof prepareProcedure;
  voidHandoff: typeof voidProcedure;
}

export const careHandoffsRouter: CareHandoffsRouter = {
  accept: acceptProcedure,
  deliver: deliverProcedure,
  inbox: inboxProcedure,
  listForEncounter: listForEncounterProcedure,
  prepare: prepareProcedure,
  voidHandoff: voidProcedure,
};
