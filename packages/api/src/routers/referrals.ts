import {
  patient,
  practitioner,
  referral,
  site,
} from "@ibt-his-platform/db/schema/clinical";
import type { AnyRouter } from "@orpc/server";
import { ORPCError } from "@orpc/server";
import { and, count, desc, eq, inArray, or } from "drizzle-orm";
import { z } from "zod";

import {
  isReferralStatus,
  REFERRAL_PRIORITIES,
  REFERRAL_STATUSES,
  type ReferralStatus,
  referralStatusLabel,
  validateReferralRoute,
  validateReferralTransition,
} from "../clinical/referral-lifecycle";
import type { Context } from "../context";
import { recordAuditEventSafe } from "../security/audit";
import { requirePatientAccess, requireSiteAccess } from "../security/authorize";
import { PERMISSIONS } from "../security/permissions";
import { permissionProcedure } from "../security/procedures";

const idSchema = z.string().min(1);

const referralSchema = z.object({
  clinicalSummary: z.string(),
  counterReferralSummary: z.string().nullable(),
  counterReferredAt: z.date().nullable(),
  decisionAt: z.date().nullable(),
  decisionNote: z.string().nullable(),
  destinationSiteId: z.string(),
  destinationSiteName: z.string().nullable(),
  id: z.string(),
  originEncounterId: z.string().nullable(),
  originSiteId: z.string(),
  originSiteName: z.string().nullable(),
  patientId: z.string(),
  patientName: z.string().nullable(),
  priority: z.enum(REFERRAL_PRIORITIES),
  reasonText: z.string(),
  requestedAt: z.date(),
  requestedByName: z.string().nullable(),
  requestedSpecialtyCode: z.string().nullable(),
  resultingAppointmentId: z.string().nullable(),
  status: z.enum(REFERRAL_STATUSES),
  statusLabel: z.string(),
});

/**
 * Proyeccion compartida. La bandeja necesita nombres, no identificadores: una
 * lista de UUID no es una bandeja de trabajo.
 */
function referralSelection() {
  return {
    clinicalSummary: referral.clinicalSummary,
    counterReferralSummary: referral.counterReferralSummary,
    counterReferredAt: referral.counterReferredAt,
    decisionAt: referral.decisionAt,
    decisionNote: referral.decisionNote,
    destinationSiteId: referral.destinationSiteId,
    id: referral.id,
    originEncounterId: referral.originEncounterId,
    originSiteId: referral.originSiteId,
    patientFirstName: patient.firstName,
    patientId: referral.patientId,
    patientLastName: patient.lastName1,
    priority: referral.priority,
    reasonText: referral.reasonText,
    requestedAt: referral.requestedAt,
    requestedByName: practitioner.fullName,
    requestedSpecialtyCode: referral.requestedSpecialtyCode,
    resultingAppointmentId: referral.resultingAppointmentId,
    status: referral.status,
  };
}

type ReferralRow = Awaited<
  ReturnType<ReturnType<typeof buildReferralQuery>>
>[number];

function buildReferralQuery(context: Context) {
  return () =>
    context.db
      .select(referralSelection())
      .from(referral)
      .leftJoin(patient, eq(referral.patientId, patient.id))
      .leftJoin(practitioner, eq(referral.requestedBy, practitioner.id));
}

async function siteNames(
  context: Context,
  ids: string[]
): Promise<Map<string, string>> {
  if (ids.length === 0) {
    return new Map();
  }
  const rows = await context.db
    .select({ id: site.id, name: site.name })
    .from(site)
    .where(inArray(site.id, ids));
  return new Map(rows.map((row) => [row.id, row.name]));
}

function toReferralOutput(
  row: ReferralRow,
  names: Map<string, string>
): z.infer<typeof referralSchema> {
  const status = isReferralStatus(row.status)
    ? row.status
    : ("enviada" as ReferralStatus);

  return {
    clinicalSummary: row.clinicalSummary,
    counterReferralSummary: row.counterReferralSummary,
    counterReferredAt: row.counterReferredAt,
    decisionAt: row.decisionAt,
    decisionNote: row.decisionNote,
    destinationSiteId: row.destinationSiteId,
    destinationSiteName: names.get(row.destinationSiteId) ?? null,
    id: row.id,
    originEncounterId: row.originEncounterId,
    originSiteId: row.originSiteId,
    originSiteName: names.get(row.originSiteId) ?? null,
    patientId: row.patientId,
    patientName:
      [row.patientFirstName, row.patientLastName].filter(Boolean).join(" ") ||
      null,
    priority: row.priority as z.infer<typeof referralSchema>["priority"],
    reasonText: row.reasonText,
    requestedAt: row.requestedAt,
    requestedByName: row.requestedByName,
    requestedSpecialtyCode: row.requestedSpecialtyCode,
    resultingAppointmentId: row.resultingAppointmentId,
    status,
    statusLabel: referralStatusLabel(status),
  };
}

async function loadReferralOrThrow(context: Context, id: string) {
  const [row] = await context.db
    .select()
    .from(referral)
    .where(eq(referral.id, id))
    .limit(1);

  if (!row) {
    throw new ORPCError("NOT_FOUND", { message: "Referencia no encontrada." });
  }
  return row;
}

/** Practitioner vinculado al usuario, para firmar decisiones clinicas. */
async function resolveActingPractitioner(
  context: Context,
  practitionerId?: string
): Promise<string | null> {
  if (!practitionerId) {
    return null;
  }
  const [found] = await context.db
    .select({ id: practitioner.id })
    .from(practitioner)
    .where(eq(practitioner.id, practitionerId))
    .limit(1);
  if (!found) {
    throw new ORPCError("BAD_REQUEST", {
      message: "El profesional indicado no existe.",
    });
  }
  return found.id;
}

const createReferralProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_WRITE
)
  .input(
    z.object({
      clinicalSummary: z.string().min(1),
      destinationServiceUnitId: idSchema.nullish(),
      destinationSiteId: idSchema,
      originEncounterId: idSchema.nullish(),
      originSiteId: idSchema,
      patientId: idSchema,
      priority: z.enum(REFERRAL_PRIORITIES).default("programada"),
      reasonText: z.string().min(1),
      requestedBy: idSchema,
      requestedSpecialtyCode: z.string().nullish(),
    })
  )
  .output(referralSchema)
  .handler(async ({ context, input }) => {
    const routeError = validateReferralRoute({
      destinationSiteId: input.destinationSiteId,
      originSiteId: input.originSiteId,
    });
    if (routeError) {
      throw new ORPCError("BAD_REQUEST", { message: routeError.message });
    }

    // Quien refiere debe poder escribir en la sede de origen y acceder al
    // paciente. El destino no se comprueba: referir a una sede donde no se
    // trabaja es justamente el caso de uso.
    await requireSiteAccess(
      context,
      input.originSiteId,
      PERMISSIONS.CLINICAL_RECORDS_WRITE
    );
    await requirePatientAccess(context, input.patientId, "read");
    await resolveActingPractitioner(context, input.requestedBy);

    const id = crypto.randomUUID();
    await context.db.insert(referral).values({
      clinicalSummary: input.clinicalSummary,
      createdBy: context.session.user.id,
      destinationServiceUnitId: input.destinationServiceUnitId ?? null,
      destinationSiteId: input.destinationSiteId,
      id,
      originEncounterId: input.originEncounterId ?? null,
      originSiteId: input.originSiteId,
      patientId: input.patientId,
      priority: input.priority,
      reasonText: input.reasonText,
      requestedAt: new Date(),
      requestedBy: input.requestedBy,
      requestedSpecialtyCode: input.requestedSpecialtyCode ?? null,
      status: "enviada",
    });

    recordAuditEventSafe(context, {
      actionCode: "clinical.referral.create",
      encounterId: input.originEncounterId ?? null,
      entityId: id,
      entityType: "referral",
      patientId: input.patientId,
      resultCode: "success",
    });

    const [created] = await buildReferralQuery(context)().where(
      eq(referral.id, id)
    );
    if (!created) {
      throw new ORPCError("INTERNAL_SERVER_ERROR", {
        message: "No se pudo leer la referencia recién creada.",
      });
    }
    const names = await siteNames(context, [
      created.originSiteId,
      created.destinationSiteId,
    ]);
    return toReferralOutput(created, names);
  });

const listReferralsProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_READ
)
  .input(
    z.object({
      /** `incoming`: lo que la sede debe responder. `outgoing`: lo que envió. */
      direction: z.enum(["incoming", "outgoing", "all"]).default("incoming"),
      limit: z.number().int().min(1).max(100).default(25),
      offset: z.number().int().min(0).default(0),
      onlyOpen: z.boolean().default(false),
      patientId: idSchema.optional(),
      siteId: idSchema,
      status: z.enum(REFERRAL_STATUSES).optional(),
    })
  )
  .output(
    z.object({
      items: z.array(referralSchema),
      limit: z.number(),
      offset: z.number(),
      total: z.number(),
    })
  )
  .handler(async ({ context, input }) => {
    await requireSiteAccess(
      context,
      input.siteId,
      PERMISSIONS.CLINICAL_RECORDS_READ
    );
    if (input.patientId) {
      await requirePatientAccess(context, input.patientId, "read");
    }

    const directionFilter = (() => {
      if (input.direction === "incoming") {
        return eq(referral.destinationSiteId, input.siteId);
      }
      if (input.direction === "outgoing") {
        return eq(referral.originSiteId, input.siteId);
      }
      return or(
        eq(referral.destinationSiteId, input.siteId),
        eq(referral.originSiteId, input.siteId)
      );
    })();

    const openStatuses: ReferralStatus[] = ["enviada", "aceptada", "atendida"];
    const filters = [
      directionFilter,
      input.status ? eq(referral.status, input.status) : undefined,
      input.onlyOpen ? inArray(referral.status, openStatuses) : undefined,
      input.patientId ? eq(referral.patientId, input.patientId) : undefined,
    ].filter((filter) => filter !== undefined);

    const where = and(...filters);

    const rows = await buildReferralQuery(context)()
      .where(where)
      .orderBy(desc(referral.requestedAt))
      .limit(input.limit)
      .offset(input.offset);

    const [totals] = await context.db
      .select({ value: count() })
      .from(referral)
      .where(where);

    const names = await siteNames(context, [
      ...new Set(
        rows.flatMap((row) => [row.originSiteId, row.destinationSiteId])
      ),
    ]);

    recordAuditEventSafe(context, {
      actionCode: PERMISSIONS.CLINICAL_RECORDS_READ,
      entityId: input.siteId,
      entityType: "referral",
      patientId: input.patientId ?? null,
      resultCode: "success",
    });

    return {
      items: rows.map((row) => toReferralOutput(row, names)),
      limit: input.limit,
      offset: input.offset,
      total: totals?.value ?? 0,
    };
  });

const getReferralProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_READ
)
  .input(z.object({ id: idSchema }))
  .output(referralSchema)
  .handler(async ({ context, input }) => {
    const existing = await loadReferralOrThrow(context, input.id);
    await requirePatientAccess(context, existing.patientId, "read");

    const [row] = await buildReferralQuery(context)().where(
      eq(referral.id, input.id)
    );
    if (!row) {
      throw new ORPCError("NOT_FOUND", {
        message: "Referencia no encontrada.",
      });
    }
    const names = await siteNames(context, [
      row.originSiteId,
      row.destinationSiteId,
    ]);
    return toReferralOutput(row, names);
  });

/**
 * Decision de la sede destino: aceptar, rechazar o marcar atendida.
 *
 * La transicion se valida contra la maquina de estados pura antes de escribir,
 * y quien decide debe tener acceso a la sede que corresponde: el destino
 * acepta y atiende; el origen anula lo que envio.
 */
const setReferralStatusProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_WRITE
)
  .input(
    z.object({
      decisionBy: idSchema.nullish(),
      id: idSchema,
      note: z.string().nullish(),
      status: z.enum(REFERRAL_STATUSES),
    })
  )
  .output(referralSchema)
  .handler(async ({ context, input }) => {
    const existing = await loadReferralOrThrow(context, input.id);
    const from = isReferralStatus(existing.status)
      ? existing.status
      : ("enviada" as ReferralStatus);

    const transitionError = validateReferralTransition({
      from,
      to: input.status,
    });
    if (transitionError) {
      throw new ORPCError("CONFLICT", { message: transitionError.message });
    }

    // Anular es del emisor; aceptar, rechazar y atender son del receptor.
    const decidingSiteId =
      input.status === "anulada"
        ? existing.originSiteId
        : existing.destinationSiteId;
    await requireSiteAccess(
      context,
      decidingSiteId,
      PERMISSIONS.CLINICAL_RECORDS_WRITE
    );
    await requirePatientAccess(context, existing.patientId, "read");

    const decisionBy = await resolveActingPractitioner(
      context,
      input.decisionBy ?? undefined
    );

    await context.db
      .update(referral)
      .set({
        decisionAt: new Date(),
        decisionBy: decisionBy ?? existing.decisionBy,
        decisionNote: input.note ?? existing.decisionNote,
        status: input.status,
      })
      .where(eq(referral.id, input.id));

    recordAuditEventSafe(context, {
      actionCode: `clinical.referral.${input.status}`,
      entityId: input.id,
      entityType: "referral",
      patientId: existing.patientId,
      resultCode: "success",
    });

    const [row] = await buildReferralQuery(context)().where(
      eq(referral.id, input.id)
    );
    if (!row) {
      throw new ORPCError("NOT_FOUND", {
        message: "Referencia no encontrada.",
      });
    }
    const names = await siteNames(context, [
      row.originSiteId,
      row.destinationSiteId,
    ]);
    return toReferralOutput(row, names);
  });

/**
 * Contrarreferencia: la respuesta clinica que vuelve a quien refirio.
 *
 * Es lo que cierra el circuito. Exige resumen porque una contrarreferencia sin
 * contenido no informa a nadie — solo cambia un estado.
 */
const counterReferProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_WRITE
)
  .input(
    z.object({
      counterReferredBy: idSchema.nullish(),
      id: idSchema,
      summary: z.string().min(1),
    })
  )
  .output(referralSchema)
  .handler(async ({ context, input }) => {
    const existing = await loadReferralOrThrow(context, input.id);
    const from = isReferralStatus(existing.status)
      ? existing.status
      : ("enviada" as ReferralStatus);

    const transitionError = validateReferralTransition({
      from,
      to: "contrarreferida",
    });
    if (transitionError) {
      throw new ORPCError("CONFLICT", { message: transitionError.message });
    }

    await requireSiteAccess(
      context,
      existing.destinationSiteId,
      PERMISSIONS.CLINICAL_RECORDS_WRITE
    );
    await requirePatientAccess(context, existing.patientId, "read");

    const counterReferredBy = await resolveActingPractitioner(
      context,
      input.counterReferredBy ?? undefined
    );

    await context.db
      .update(referral)
      .set({
        counterReferralSummary: input.summary,
        counterReferredAt: new Date(),
        counterReferredBy,
        status: "contrarreferida",
      })
      .where(eq(referral.id, input.id));

    recordAuditEventSafe(context, {
      actionCode: "clinical.referral.contrarreferida",
      entityId: input.id,
      entityType: "referral",
      patientId: existing.patientId,
      resultCode: "success",
    });

    const [row] = await buildReferralQuery(context)().where(
      eq(referral.id, input.id)
    );
    if (!row) {
      throw new ORPCError("NOT_FOUND", {
        message: "Referencia no encontrada.",
      });
    }
    const names = await siteNames(context, [
      row.originSiteId,
      row.destinationSiteId,
    ]);
    return toReferralOutput(row, names);
  });

export interface ReferralsRouter extends Record<string, AnyRouter> {
  counterRefer: typeof counterReferProcedure;
  create: typeof createReferralProcedure;
  get: typeof getReferralProcedure;
  list: typeof listReferralsProcedure;
  setStatus: typeof setReferralStatusProcedure;
}

export const referralsRouter: ReferralsRouter = {
  counterRefer: counterReferProcedure,
  create: createReferralProcedure,
  get: getReferralProcedure,
  list: listReferralsProcedure,
  setStatus: setReferralStatusProcedure,
};
