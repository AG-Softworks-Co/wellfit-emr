import {
  encounter,
  encounterLocation,
  location,
  serviceUnit,
} from "@ibt-his-platform/db/schema/clinical";
import type { AnyRouter } from "@orpc/server";
import { ORPCError } from "@orpc/server";
import { and, asc, eq, isNull } from "drizzle-orm";
import { z } from "zod";

import {
  ENCOUNTER_CLASSES,
  encounterClassLabel,
  planTransfer,
  stayMinutesByUnit,
  validateTransfer,
} from "../clinical/encounter-transfer";
import type { Context, Db } from "../context";
import { recordAuditEventSafe } from "../security/audit";
import { requireEncounterAccess } from "../security/authorize";
import { PERMISSIONS } from "../security/permissions";
import { permissionProcedure } from "../security/procedures";

const idSchema = z.string().min(1);

const stayPeriodSchema = z.object({
  endedAt: z.date().nullable(),
  id: z.string(),
  locationCode: z.string().nullable(),
  locationId: z.string().nullable(),
  locationName: z.string().nullable(),
  minutes: z.number(),
  reason: z.string().nullable(),
  serviceUnitId: z.string(),
  serviceUnitName: z.string().nullable(),
  startedAt: z.date(),
});

async function loadOpenPeriod(context: Context, encounterId: string) {
  const [row] = await context.db
    .select()
    .from(encounterLocation)
    .where(
      and(
        eq(encounterLocation.encounterId, encounterId),
        isNull(encounterLocation.endedAt)
      )
    )
    .limit(1);
  return row ?? null;
}

async function loadEncounterOrThrow(context: Context, encounterId: string) {
  const [row] = await context.db
    .select({
      encounterClass: encounter.encounterClass,
      endedAt: encounter.endedAt,
      id: encounter.id,
      patientId: encounter.patientId,
      serviceUnitId: encounter.serviceUnitId,
      siteId: encounter.siteId,
      status: encounter.status,
    })
    .from(encounter)
    .where(eq(encounter.id, encounterId))
    .limit(1);

  if (!row) {
    throw new ORPCError("NOT_FOUND", { message: "Episodio no encontrado." });
  }
  return row;
}

/**
 * Linea de tiempo de ubicaciones del episodio, con minutos por tramo.
 *
 * Una sola consulta con sus joins: el checklist pide poder reconstruir el
 * recorrido sin N llamadas.
 */
const listEncounterLocationsProcedure = permissionProcedure(
  PERMISSIONS.ENCOUNTERS_READ
)
  .input(z.object({ encounterId: idSchema }))
  .output(
    z.object({
      currentPeriodId: z.string().nullable(),
      minutesByServiceUnit: z.array(
        z.object({ minutes: z.number(), serviceUnitId: z.string() })
      ),
      periods: z.array(stayPeriodSchema),
    })
  )
  .handler(async ({ context, input }) => {
    await requireEncounterAccess(context, input.encounterId, "read");

    const rows = await context.db
      .select({
        endedAt: encounterLocation.endedAt,
        id: encounterLocation.id,
        locationCode: location.code,
        locationId: encounterLocation.locationId,
        locationName: location.name,
        reason: encounterLocation.reason,
        serviceUnitId: encounterLocation.serviceUnitId,
        serviceUnitName: serviceUnit.name,
        startedAt: encounterLocation.startedAt,
      })
      .from(encounterLocation)
      .leftJoin(location, eq(encounterLocation.locationId, location.id))
      .leftJoin(
        serviceUnit,
        eq(encounterLocation.serviceUnitId, serviceUnit.id)
      )
      .where(eq(encounterLocation.encounterId, input.encounterId))
      .orderBy(asc(encounterLocation.startedAt));

    const now = new Date();
    const totals = stayMinutesByUnit(
      rows.map((row) => ({
        endedAt: row.endedAt,
        serviceUnitId: row.serviceUnitId,
      })),
      rows.map((row) => row.startedAt),
      now
    );

    const periods = rows.map((row) => ({
      ...row,
      minutes: Math.max(
        0,
        Math.round(
          ((row.endedAt ?? now).getTime() - row.startedAt.getTime()) / 60_000
        )
      ),
    }));

    return {
      currentPeriodId: periods.find((p) => p.endedAt === null)?.id ?? null,
      minutesByServiceUnit: [...totals].map(([serviceUnitId, minutes]) => ({
        minutes,
        serviceUnitId,
      })),
      periods,
    };
  });

/**
 * Previsualiza el traslado sin escribir nada.
 *
 * Mismo patron que la agenda con los cambios de parrilla: quien traslada ve el
 * efecto antes de confirmarlo, y el error llega antes que el fallo.
 */
/**
 * Qué episodio ocupa ahora mismo una cama, si es que alguno.
 *
 * Se pregunta por el **tramo de estancia abierto**, no por `location.status`:
 * el estado de la cama es un espejo que se puede desincronizar —y de hecho se
 * desincronizaba— mientras que un tramo sin cerrar es el hecho. Preguntar al
 * espejo dejaría pasar justo el caso que esto viene a impedir.
 */
async function occupantOf(
  context: { db: Db },
  locationId: string | null | undefined
): Promise<string | null> {
  if (!locationId) {
    return null;
  }
  const [occupied] = await context.db
    .select({ encounterId: encounterLocation.encounterId })
    .from(encounterLocation)
    .where(
      and(
        eq(encounterLocation.locationId, locationId),
        isNull(encounterLocation.endedAt)
      )
    )
    .limit(1);
  return occupied?.encounterId ?? null;
}

const previewTransferProcedure = permissionProcedure(
  PERMISSIONS.ENCOUNTERS_READ
)
  .input(
    z.object({
      encounterId: idSchema,
      occurredAt: z.coerce.date().optional(),
      toEncounterClass: z.enum(ENCOUNTER_CLASSES).nullish(),
      toLocationId: idSchema.nullish(),
      toServiceUnitId: idSchema,
    })
  )
  .output(
    z.object({
      closesPeriod: z.boolean(),
      error: z.string().nullable(),
      nextClassLabel: z.string().nullable(),
      summary: z.string(),
    })
  )
  .handler(async ({ context, input }) => {
    await requireEncounterAccess(context, input.encounterId, "read");
    const existing = await loadEncounterOrThrow(context, input.encounterId);
    const current = await loadOpenPeriod(context, input.encounterId);
    const occurredAt = input.occurredAt ?? new Date();

    const error = validateTransfer({
      current: current
        ? {
            endedAt: current.endedAt,
            locationId: current.locationId,
            serviceUnitId: current.serviceUnitId,
            startedAt: current.startedAt,
          }
        : null,
      destinationOccupiedBy: await occupantOf(context, input.toLocationId),
      encounterEndedAt: existing.endedAt,
      encounterId: input.encounterId,
      encounterStatus: existing.status,
      occurredAt,
      toLocationId: input.toLocationId ?? null,
      toServiceUnitId: input.toServiceUnitId,
    });

    if (error) {
      return {
        closesPeriod: false,
        error: error.message,
        nextClassLabel: null,
        summary: "El traslado no se puede registrar.",
      };
    }

    const plan = planTransfer({
      current: current
        ? {
            endedAt: current.endedAt,
            locationId: current.locationId,
            serviceUnitId: current.serviceUnitId,
            startedAt: current.startedAt,
          }
        : null,
      occurredAt,
      toEncounterClass: input.toEncounterClass ?? null,
      toLocationId: input.toLocationId ?? null,
      toServiceUnitId: input.toServiceUnitId,
    });

    const parts = [
      plan.closePeriod
        ? "Se cierra el tramo actual y se abre uno nuevo"
        : "Se abre el primer tramo del episodio",
    ];
    if (plan.nextEncounterClass) {
      parts.push(
        `el episodio pasa a ${encounterClassLabel(plan.nextEncounterClass)}`
      );
    }
    parts.push("el episodio no se cierra");

    return {
      closesPeriod: plan.closePeriod !== null,
      error: null,
      nextClassLabel: plan.nextEncounterClass
        ? encounterClassLabel(plan.nextEncounterClass)
        : null,
      summary: `${parts.join(", ")}.`,
    };
  });

/**
 * Traslada el episodio.
 *
 * Todo ocurre en una transaccion: cerrar el tramo, abrir el siguiente,
 * actualizar servicio y clase, y liberar u ocupar la cama. **En ningun momento
 * se toca `encounter.ended_at` ni `encounter.status`** — esa es la regla R—02,
 * y aqui es donde se cumple o se rompe.
 */
const transferEncounterProcedure = permissionProcedure(
  PERMISSIONS.ENCOUNTERS_WRITE
)
  .input(
    z.object({
      encounterId: idSchema,
      occurredAt: z.coerce.date().optional(),
      reason: z.string().min(1),
      toEncounterClass: z.enum(ENCOUNTER_CLASSES).nullish(),
      toLocationId: idSchema.nullish(),
      toServiceUnitId: idSchema,
    })
  )
  .output(
    z.object({
      encounterClass: z.string(),
      periodId: z.string(),
      previousPeriodId: z.string().nullable(),
    })
  )
  .handler(async ({ context, input }) => {
    await requireEncounterAccess(context, input.encounterId, "write");
    const existing = await loadEncounterOrThrow(context, input.encounterId);
    const current = await loadOpenPeriod(context, input.encounterId);
    const occurredAt = input.occurredAt ?? new Date();

    const currentPeriod = current
      ? {
          endedAt: current.endedAt,
          locationId: current.locationId,
          serviceUnitId: current.serviceUnitId,
          startedAt: current.startedAt,
        }
      : null;

    const error = validateTransfer({
      current: currentPeriod,
      destinationOccupiedBy: await occupantOf(context, input.toLocationId),
      encounterEndedAt: existing.endedAt,
      encounterId: input.encounterId,
      encounterStatus: existing.status,
      occurredAt,
      toLocationId: input.toLocationId ?? null,
      toServiceUnitId: input.toServiceUnitId,
    });
    if (error) {
      throw new ORPCError("CONFLICT", { message: error.message });
    }

    const plan = planTransfer({
      current: currentPeriod,
      occurredAt,
      toEncounterClass: input.toEncounterClass ?? null,
      toLocationId: input.toLocationId ?? null,
      toServiceUnitId: input.toServiceUnitId,
    });

    const periodId = crypto.randomUUID();

    await context.db.transaction(async (tx) => {
      if (current && plan.closePeriod) {
        await tx
          .update(encounterLocation)
          .set({ endedAt: plan.closePeriod.endedAt })
          .where(eq(encounterLocation.id, current.id));

        if (current.locationId) {
          await tx
            .update(location)
            .set({ status: "available" })
            .where(eq(location.id, current.locationId));
        }
      }

      await tx.insert(encounterLocation).values({
        encounterId: input.encounterId,
        endedAt: null,
        id: periodId,
        locationId: plan.openPeriod.locationId,
        reason: input.reason,
        recordedBy: context.session.user.id,
        serviceUnitId: plan.openPeriod.serviceUnitId,
        startedAt: plan.openPeriod.startedAt,
      });

      if (plan.openPeriod.locationId) {
        await tx
          .update(location)
          .set({ status: "occupied" })
          .where(eq(location.id, plan.openPeriod.locationId));
      }

      // El episodio cambia de servicio y, si corresponde, de clase. Nunca de
      // estado: un traslado no cierra un episodio.
      await tx
        .update(encounter)
        .set({
          encounterClass: plan.nextEncounterClass ?? existing.encounterClass,
          serviceUnitId: plan.openPeriod.serviceUnitId,
        })
        .where(eq(encounter.id, input.encounterId));
    });

    recordAuditEventSafe(context, {
      actionCode: "clinical.encounter.transfer",
      encounterId: input.encounterId,
      entityId: periodId,
      entityType: "encounter_location",
      patientId: existing.patientId,
      resultCode: "success",
    });

    return {
      encounterClass: plan.nextEncounterClass ?? existing.encounterClass,
      periodId,
      previousPeriodId: current?.id ?? null,
    };
  });

/** Camas y salas disponibles para recibir al paciente. */
const listLocationsProcedure = permissionProcedure(PERMISSIONS.ENCOUNTERS_READ)
  .input(
    z.object({
      onlyAvailable: z.boolean().default(false),
      serviceUnitId: idSchema.optional(),
      siteId: idSchema,
    })
  )
  .output(
    z.object({
      locations: z.array(
        z.object({
          code: z.string(),
          id: z.string(),
          kind: z.string(),
          name: z.string(),
          serviceUnitId: z.string().nullable(),
          status: z.string(),
        })
      ),
    })
  )
  .handler(async ({ context, input }) => {
    const filters = [
      eq(location.siteId, input.siteId),
      eq(location.active, true),
    ];
    if (input.serviceUnitId) {
      filters.push(eq(location.serviceUnitId, input.serviceUnitId));
    }
    if (input.onlyAvailable) {
      filters.push(eq(location.status, "available"));
    }

    const rows = await context.db
      .select({
        code: location.code,
        id: location.id,
        kind: location.kind,
        name: location.name,
        serviceUnitId: location.serviceUnitId,
        status: location.status,
      })
      .from(location)
      .where(and(...filters))
      .orderBy(asc(location.code));

    return { locations: rows };
  });

export interface EncounterLocationsRouter extends Record<string, AnyRouter> {
  list: typeof listEncounterLocationsProcedure;
  listLocations: typeof listLocationsProcedure;
  previewTransfer: typeof previewTransferProcedure;
  transfer: typeof transferEncounterProcedure;
}

export const encounterLocationsRouter: EncounterLocationsRouter = {
  list: listEncounterLocationsProcedure,
  listLocations: listLocationsProcedure,
  previewTransfer: previewTransferProcedure,
  transfer: transferEncounterProcedure,
};
