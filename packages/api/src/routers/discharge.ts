import {
  diagnosis,
  encounter,
  encounterLocation,
  encounterParticipant,
  location,
  medicationDispense,
  practitioner,
  referral,
} from "@ibt-his-platform/db/schema/clinical";
import type { AnyRouter } from "@orpc/server";
import { ORPCError } from "@orpc/server";
import { and, count, eq, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import {
  dischargeWarnings,
  planDischarge,
  stayDurationMinutes,
  validateDischarge,
} from "../clinical/discharge";
import { assertCoverageBeforeClosing } from "../clinical/encounter-coverage";
import type { Context } from "../context";
import { listDischargeDestinations } from "../master-data/demographics";
import { recordAuditEventSafe } from "../security/audit";
import { requireEncounterAccess } from "../security/authorize";
import { PERMISSIONS } from "../security/permissions";
import { permissionProcedure } from "../security/procedures";

const idSchema = z.string().min(1);

async function loadEncounterOrThrow(context: Context, id: string) {
  const [row] = await context.db
    .select({
      coverageId: encounter.coverageId,
      endedAt: encounter.endedAt,
      id: encounter.id,
      patientId: encounter.patientId,
      startedAt: encounter.startedAt,
      status: encounter.status,
    })
    .from(encounter)
    .where(eq(encounter.id, id))
    .limit(1);
  if (!row) {
    throw new ORPCError("NOT_FOUND", { message: "Episodio no encontrado." });
  }
  return row;
}

/** Contexto que las validaciones necesitan: ubicación, referencia, farmacia. */
async function dischargeSnapshot(context: Context, encounterId: string) {
  const [openLocation] = await context.db
    .select({
      id: encounterLocation.id,
      locationId: encounterLocation.locationId,
    })
    .from(encounterLocation)
    .where(
      and(
        eq(encounterLocation.encounterId, encounterId),
        isNull(encounterLocation.endedAt)
      )
    )
    .limit(1);

  const [referralCount] = await context.db
    .select({ value: count() })
    .from(referral)
    .where(eq(referral.originEncounterId, encounterId));

  const [principalDiagnoses] = await context.db
    .select({ value: count() })
    .from(diagnosis)
    .where(and(eq(diagnosis.encounterId, encounterId), eq(diagnosis.rank, 1)));

  const [openDispenses] = await context.db
    .select({ value: count() })
    .from(medicationDispense)
    .where(
      and(
        eq(medicationDispense.encounterId, encounterId),
        ne(medicationDispense.status, "returned"),
        sql`${medicationDispense.returnedQuantity} < ${medicationDispense.quantity}`
      )
    );

  return {
    principalDiagnoses: principalDiagnoses?.value ?? 0,
    hasReferral: (referralCount?.value ?? 0) > 0,
    openDispenses: openDispenses?.value ?? 0,
    openLocation: openLocation ?? null,
  };
}

const listDestinationsProcedure = permissionProcedure(
  PERMISSIONS.ENCOUNTERS_READ
)
  .output(
    z.object({
      destinations: z.array(
        z.object({
          code: z.string(),
          defaultForAmbulatory: z.boolean(),
          description: z.string(),
          displayName: z.string(),
          isDeath: z.boolean(),
          requiresNote: z.boolean(),
          requiresReferral: z.boolean(),
        })
      ),
    })
  )
  .handler(() => ({
    destinations: listDischargeDestinations().map((item) => ({
      code: item.code,
      defaultForAmbulatory: item.default_for_ambulatory,
      description: item.description,
      displayName: item.display_name,
      isDeath: item.is_death,
      requiresNote: item.requires_note,
      requiresReferral: item.requires_referral,
    })),
  }));

/** Previsualiza el alta: qué cierra, qué libera y qué conviene revisar antes. */
const previewDischargeProcedure = permissionProcedure(
  PERMISSIONS.ENCOUNTERS_READ
)
  .input(
    z.object({
      destinationCode: idSchema,
      encounterId: idSchema,
      note: z.string().nullish(),
    })
  )
  .output(
    z.object({
      error: z.string().nullable(),
      summary: z.string(),
      warnings: z.array(z.string()),
    })
  )
  .handler(async ({ context, input }) => {
    await requireEncounterAccess(context, input.encounterId, "read");
    const existing = await loadEncounterOrThrow(context, input.encounterId);
    const snapshot = await dischargeSnapshot(context, input.encounterId);
    const destinations = listDischargeDestinations();

    const request = {
      destinationCode: input.destinationCode,
      hasOpenReferral: snapshot.hasReferral,
      note: input.note ?? null,
      occurredAt: new Date(),
    };
    const dischargeContext = {
      encounterEndedAt: existing.endedAt,
      encounterStartedAt: existing.startedAt,
      encounterStatus: existing.status,
      openDispenses: snapshot.openDispenses,
      principalDiagnoses: snapshot.principalDiagnoses,
    };

    const error = validateDischarge(request, dischargeContext, destinations);
    const warnings = dischargeWarnings(dischargeContext).map(
      (warning) => warning.message
    );

    if (error) {
      return {
        error: error.message,
        summary: "El alta no puede registrarse.",
        warnings,
      };
    }

    const plan = planDischarge(
      request,
      {
        hasBed: Boolean(snapshot.openLocation?.locationId),
        hasOpenLocation: snapshot.openLocation !== null,
      },
      destinations
    );

    return { error: null, summary: plan.summary, warnings };
  });

/**
 * Da de alta el episodio.
 *
 * Una transaccion: cierra el tramo de ubicacion, libera la cama y cierra el
 * episodio. **Aqui si se toca `ended_at` y `status`** — es la unica operacion
 * que debe hacerlo, y por eso esta separada del traslado.
 */
const dischargeProcedure = permissionProcedure(PERMISSIONS.ENCOUNTERS_WRITE)
  .input(
    z.object({
      destinationCode: idSchema,
      dischargedBy: idSchema.nullish(),
      encounterId: idSchema,
      note: z.string().nullish(),
      occurredAt: z.coerce.date().optional(),
    })
  )
  .output(
    z.object({
      dischargedAt: z.date(),
      freedBed: z.boolean(),
      stayMinutes: z.number(),
    })
  )
  .handler(async ({ context, input }) => {
    await requireEncounterAccess(context, input.encounterId, "write");
    const existing = await loadEncounterOrThrow(context, input.encounterId);
    const snapshot = await dischargeSnapshot(context, input.encounterId);
    const destinations = listDischargeDestinations();
    const occurredAt = input.occurredAt ?? new Date();

    const error = validateDischarge(
      {
        destinationCode: input.destinationCode,
        hasOpenReferral: snapshot.hasReferral,
        note: input.note ?? null,
        occurredAt,
      },
      {
        encounterEndedAt: existing.endedAt,
        encounterStartedAt: existing.startedAt,
        encounterStatus: existing.status,
        openDispenses: snapshot.openDispenses,
        principalDiagnoses: snapshot.principalDiagnoses,
      },
      destinations
    );
    if (error) {
      throw new ORPCError("CONFLICT", { message: error.message });
    }

    /*
      Aqui si es obligatoria la cobertura, y este es el sitio. Al abrir el
      episodio puede no conocerse —un paciente inconsciente no trae papeles— y
      exigirla ahi impediria atenderlo. Al cerrar ya se ha tenido toda la
      atencion para verificarla, y sin ella el episodio no se puede reportar a
      SUSALUD ni facturar: se quedaria en un limbo que nadie revisa.
    */
    const coverageError = assertCoverageBeforeClosing(existing.coverageId);
    if (coverageError) {
      throw new ORPCError("CONFLICT", { message: coverageError.message });
    }

    if (input.dischargedBy) {
      const [signer] = await context.db
        .select({ id: practitioner.id })
        .from(practitioner)
        .where(eq(practitioner.id, input.dischargedBy))
        .limit(1);
      if (!signer) {
        throw new ORPCError("BAD_REQUEST", {
          message: "El profesional que da el alta no existe.",
        });
      }
    }

    const bedId = snapshot.openLocation?.locationId ?? null;

    await context.db.transaction(async (tx) => {
      if (snapshot.openLocation) {
        await tx
          .update(encounterLocation)
          .set({ endedAt: occurredAt })
          .where(eq(encounterLocation.id, snapshot.openLocation.id));
      }
      if (bedId) {
        await tx
          .update(location)
          .set({ status: "available" })
          .where(eq(location.id, bedId));
      }
      /*
        Las participaciones abiertas se cierran con el episodio. No hacerlo
        dejaba a los profesionales figurando como responsables de una atencion
        terminada: la carga asistencial y la responsabilidad quedaban mal
        atribuidas para siempre, y el reporte de participacion contaria activos
        a quienes ya no lo son.

        Lo encontro la comprobacion de invariantes: 24 participaciones abiertas
        en episodios cerrados, ninguna de ellas producto de un error de uso.
      */
      await tx
        .update(encounterParticipant)
        .set({ endedAt: occurredAt })
        .where(
          and(
            eq(encounterParticipant.encounterId, input.encounterId),
            isNull(encounterParticipant.endedAt)
          )
        );

      await tx
        .update(encounter)
        .set({
          dischargeDestination: input.destinationCode,
          dischargeNote: input.note ?? null,
          dischargedBy: input.dischargedBy ?? null,
          endedAt: occurredAt,
          status: "finished",
        })
        .where(eq(encounter.id, input.encounterId));
    });

    recordAuditEventSafe(context, {
      actionCode: "clinical.encounter.discharge",
      encounterId: input.encounterId,
      entityId: input.encounterId,
      entityType: "encounter",
      patientId: existing.patientId,
      reasonCode: input.destinationCode,
      resultCode: "success",
    });

    return {
      dischargedAt: occurredAt,
      freedBed: bedId !== null,
      stayMinutes: stayDurationMinutes(existing.startedAt, occurredAt),
    };
  });

export interface DischargeRouter extends Record<string, AnyRouter> {
  discharge: typeof dischargeProcedure;
  listDestinations: typeof listDestinationsProcedure;
  preview: typeof previewDischargeProcedure;
}

export const dischargeRouter: DischargeRouter = {
  discharge: dischargeProcedure,
  listDestinations: listDestinationsProcedure,
  preview: previewDischargeProcedure,
};
