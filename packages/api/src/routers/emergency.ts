import {
  encounter,
  encounterLocation,
  location,
  patient,
  practitioner,
  serviceUnit,
  triageAssessment,
} from "@ibt-his-platform/db/schema/clinical";
import type { AnyRouter } from "@orpc/server";
import { ORPCError } from "@orpc/server";
import { and, count, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";

import {
  occupancy,
  queueEntryStatus,
  sortEmergencyQueue,
  TRIAGE_LEVELS,
  TRIAGE_PRIORITIES,
  triageLabel,
} from "../clinical/triage";
import type { Context } from "../context";
import { recordAuditEventSafe } from "../security/audit";
import {
  requireEncounterAccess,
  requireSiteAccess,
} from "../security/authorize";
import { PERMISSIONS } from "../security/permissions";
import { permissionProcedure } from "../security/procedures";

const idSchema = z.string().min(1);

/** Clasificacion vigente de un episodio: la mas reciente. */
async function currentAssessment(context: Context, encounterId: string) {
  const [row] = await context.db
    .select()
    .from(triageAssessment)
    .where(eq(triageAssessment.encounterId, encounterId))
    .orderBy(desc(triageAssessment.assessedAt))
    .limit(1);
  return row ?? null;
}

/**
 * Clasifica o reclasifica un episodio.
 *
 * Reclasificar no corrige la anterior: inserta una nueva. Un paciente que se
 * deteriora paso de III a I, y esa secuencia es justo lo que hay que poder
 * auditar despues.
 */
const assessTriageProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_WRITE
)
  .input(
    z.object({
      assessedBy: idSchema,
      encounterId: idSchema,
      priority: z.enum(TRIAGE_PRIORITIES),
      reasonText: z.string().min(1),
      vitalsNote: z.string().nullish(),
    })
  )
  .output(z.object({ id: z.string(), priority: z.string() }))
  .handler(async ({ context, input }) => {
    await requireEncounterAccess(context, input.encounterId, "write");

    const [target] = await context.db
      .select({ id: encounter.id, patientId: encounter.patientId })
      .from(encounter)
      .where(eq(encounter.id, input.encounterId))
      .limit(1);
    if (!target) {
      throw new ORPCError("NOT_FOUND", { message: "Episodio no encontrado." });
    }

    const [signedBy] = await context.db
      .select({ id: practitioner.id })
      .from(practitioner)
      .where(eq(practitioner.id, input.assessedBy))
      .limit(1);
    if (!signedBy) {
      throw new ORPCError("BAD_REQUEST", {
        message: "El profesional que clasifica no existe.",
      });
    }

    const id = crypto.randomUUID();
    await context.db.insert(triageAssessment).values({
      assessedAt: new Date(),
      assessedBy: input.assessedBy,
      createdBy: context.session.user.id,
      encounterId: input.encounterId,
      id,
      priority: input.priority,
      reasonText: input.reasonText,
      startedCareAt: null,
      vitalsNote: input.vitalsNote ?? null,
    });

    recordAuditEventSafe(context, {
      actionCode: "clinical.triage.assess",
      encounterId: input.encounterId,
      entityId: id,
      entityType: "triage_assessment",
      patientId: target.patientId,
      resultCode: "success",
    });

    return { id, priority: input.priority };
  });

/** Marca el inicio de la atencion medica: detiene el reloj de espera. */
const startCareProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_WRITE
)
  .input(z.object({ encounterId: idSchema }))
  .output(z.object({ startedCareAt: z.date() }))
  .handler(async ({ context, input }) => {
    await requireEncounterAccess(context, input.encounterId, "write");

    const current = await currentAssessment(context, input.encounterId);
    if (!current) {
      throw new ORPCError("CONFLICT", {
        message: "El episodio no está clasificado. Registre el triaje primero.",
      });
    }
    if (current.startedCareAt) {
      throw new ORPCError("CONFLICT", {
        message: "La atención de este paciente ya había comenzado.",
      });
    }

    const startedCareAt = new Date();
    await context.db
      .update(triageAssessment)
      .set({ startedCareAt })
      .where(eq(triageAssessment.id, current.id));

    recordAuditEventSafe(context, {
      actionCode: "clinical.triage.start_care",
      encounterId: input.encounterId,
      entityId: current.id,
      entityType: "triage_assessment",
      resultCode: "success",
    });

    return { startedCareAt };
  });

/**
 * Cola de emergencia de una sede.
 *
 * Ordenada por prioridad y luego por llegada, con el objetivo de atencion ya
 * calculado: la pantalla debe decir a quien ver **ya**, no solo quien lleva mas
 * tiempo esperando.
 */
const emergencyQueueProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_READ
)
  .input(z.object({ siteId: idSchema }))
  .output(
    z.object({
      breachedCount: z.number(),
      entries: z.array(
        z.object({
          assessedAt: z.date(),
          breached: z.boolean(),
          encounterId: z.string(),
          id: z.string(),
          overdueMinutes: z.number(),
          patientName: z.string().nullable(),
          priority: z.string(),
          priorityLabel: z.string(),
          reasonText: z.string(),
          startedCareAt: z.date().nullable(),
          targetMinutes: z.number().nullable(),
          waitedMinutes: z.number(),
        })
      ),
      waitingCount: z.number(),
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
        assessedAt: triageAssessment.assessedAt,
        encounterId: triageAssessment.encounterId,
        id: triageAssessment.id,
        patientFirstName: patient.firstName,
        patientLastName: patient.lastName1,
        priority: triageAssessment.priority,
        reasonText: triageAssessment.reasonText,
        startedCareAt: triageAssessment.startedCareAt,
      })
      .from(triageAssessment)
      .innerJoin(encounter, eq(triageAssessment.encounterId, encounter.id))
      .leftJoin(patient, eq(encounter.patientId, patient.id))
      .where(
        and(eq(encounter.siteId, input.siteId), isNull(encounter.endedAt))
      );

    const now = new Date();
    const ordered = sortEmergencyQueue(
      rows.map((row) => ({
        ...row,
        assessedAt: row.assessedAt,
        priority: row.priority,
        startedCareAt: row.startedCareAt,
      }))
    );

    const entries = ordered.map((row) => {
      const status = queueEntryStatus(
        {
          assessedAt: row.assessedAt,
          priority: row.priority,
          startedCareAt: row.startedCareAt,
        },
        now
      );
      return {
        assessedAt: row.assessedAt,
        breached: status.breached,
        encounterId: row.encounterId,
        id: row.id,
        overdueMinutes: status.overdueMinutes,
        patientName:
          [row.patientFirstName, row.patientLastName]
            .filter(Boolean)
            .join(" ") || null,
        priority: row.priority,
        priorityLabel: triageLabel(row.priority),
        reasonText: row.reasonText,
        startedCareAt: row.startedCareAt,
        targetMinutes:
          TRIAGE_LEVELS[row.priority as keyof typeof TRIAGE_LEVELS]
            ?.targetMinutes ?? null,
        waitedMinutes: status.waitedMinutes,
      };
    });

    return {
      breachedCount: entries.filter((entry) => entry.breached).length,
      entries,
      waitingCount: entries.filter((entry) => entry.startedCareAt === null)
        .length,
    };
  });

/**
 * Censo por servicio: quien esta ingresado ahora y en que cama.
 *
 * Se construye desde los tramos de ubicacion abiertos, no desde el episodio: es
 * el historial el que sabe donde esta el paciente en este momento.
 */
const censusProcedure = permissionProcedure(PERMISSIONS.CLINICAL_RECORDS_READ)
  .input(z.object({ siteId: idSchema }))
  .output(
    z.object({
      units: z.array(
        z.object({
          available: z.number(),
          capacity: z.number(),
          occupied: z.number(),
          patients: z.array(
            z.object({
              bedCode: z.string().nullable(),
              encounterClass: z.string(),
              encounterId: z.string(),
              patientName: z.string().nullable(),
              since: z.date(),
              stayMinutes: z.number(),
            })
          ),
          ratio: z.number(),
          serviceUnitId: z.string(),
          serviceUnitName: z.string(),
        })
      ),
    })
  )
  .handler(async ({ context, input }) => {
    await requireSiteAccess(
      context,
      input.siteId,
      PERMISSIONS.CLINICAL_RECORDS_READ
    );

    const units = await context.db
      .select({ id: serviceUnit.id, name: serviceUnit.name })
      .from(serviceUnit)
      .where(eq(serviceUnit.siteId, input.siteId));

    const capacities = await context.db
      .select({ serviceUnitId: location.serviceUnitId, total: count() })
      .from(location)
      .where(and(eq(location.siteId, input.siteId), eq(location.active, true)))
      .groupBy(location.serviceUnitId);
    const capacityByUnit = new Map(
      capacities.map((row) => [row.serviceUnitId ?? "", row.total])
    );

    const stays = await context.db
      .select({
        bedCode: location.code,
        encounterClass: encounter.encounterClass,
        encounterId: encounterLocation.encounterId,
        patientFirstName: patient.firstName,
        patientLastName: patient.lastName1,
        serviceUnitId: encounterLocation.serviceUnitId,
        startedAt: encounterLocation.startedAt,
      })
      .from(encounterLocation)
      .innerJoin(encounter, eq(encounterLocation.encounterId, encounter.id))
      .leftJoin(patient, eq(encounter.patientId, patient.id))
      .leftJoin(location, eq(encounterLocation.locationId, location.id))
      .where(
        and(
          isNull(encounterLocation.endedAt),
          eq(encounter.siteId, input.siteId),
          isNull(encounter.endedAt)
        )
      );

    const now = Date.now();
    const byUnit = new Map<string, typeof stays>();
    for (const stay of stays) {
      const list = byUnit.get(stay.serviceUnitId) ?? [];
      list.push(stay);
      byUnit.set(stay.serviceUnitId, list);
    }

    return {
      units: units.map((unit) => {
        const patients = byUnit.get(unit.id) ?? [];
        const stats = occupancy({
          capacity: capacityByUnit.get(unit.id) ?? 0,
          occupied: patients.length,
        });
        return {
          available: stats.available,
          capacity: stats.capacity,
          occupied: stats.occupied,
          patients: patients.map((stay) => ({
            bedCode: stay.bedCode,
            encounterClass: stay.encounterClass,
            encounterId: stay.encounterId,
            patientName:
              [stay.patientFirstName, stay.patientLastName]
                .filter(Boolean)
                .join(" ") || null,
            since: stay.startedAt,
            stayMinutes: Math.max(
              0,
              Math.round((now - stay.startedAt.getTime()) / 60_000)
            ),
          })),
          ratio: stats.ratio,
          serviceUnitId: unit.id,
          serviceUnitName: unit.name,
        };
      }),
    };
  });

/**
 * Historial de clasificaciones de un episodio.
 *
 * Devuelve la secuencia completa, no solo la vigente: reclasificar inserta una
 * nueva evaluacion, y esa progresion (III → I en un deterioro) es lo que hay
 * que poder leer despues.
 */
const triageHistoryProcedure = permissionProcedure(
  PERMISSIONS.CLINICAL_RECORDS_READ
)
  .input(z.object({ encounterId: idSchema }))
  .output(
    z.object({
      assessments: z.array(
        z.object({
          assessedAt: z.date(),
          assessedByName: z.string().nullable(),
          id: z.string(),
          priority: z.string(),
          priorityLabel: z.string(),
          reasonText: z.string(),
          startedCareAt: z.date().nullable(),
          targetMinutes: z.number().nullable(),
          vitalsNote: z.string().nullable(),
        })
      ),
    })
  )
  .handler(async ({ context, input }) => {
    await requireEncounterAccess(context, input.encounterId, "read");

    const rows = await context.db
      .select({
        assessedAt: triageAssessment.assessedAt,
        assessedByName: practitioner.fullName,
        id: triageAssessment.id,
        priority: triageAssessment.priority,
        reasonText: triageAssessment.reasonText,
        startedCareAt: triageAssessment.startedCareAt,
        vitalsNote: triageAssessment.vitalsNote,
      })
      .from(triageAssessment)
      .leftJoin(practitioner, eq(triageAssessment.assessedBy, practitioner.id))
      .where(eq(triageAssessment.encounterId, input.encounterId))
      .orderBy(desc(triageAssessment.assessedAt));

    return {
      assessments: rows.map((row) => ({
        ...row,
        priorityLabel: triageLabel(row.priority),
        targetMinutes:
          TRIAGE_LEVELS[row.priority as keyof typeof TRIAGE_LEVELS]
            ?.targetMinutes ?? null,
      })),
    };
  });

export interface EmergencyRouter extends Record<string, AnyRouter> {
  assessTriage: typeof assessTriageProcedure;
  census: typeof censusProcedure;
  history: typeof triageHistoryProcedure;
  queue: typeof emergencyQueueProcedure;
  startCare: typeof startCareProcedure;
}

export const emergencyRouter: EmergencyRouter = {
  assessTriage: assessTriageProcedure,
  census: censusProcedure,
  history: triageHistoryProcedure,
  queue: emergencyQueueProcedure,
  startCare: startCareProcedure,
};
