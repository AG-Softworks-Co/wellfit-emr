import {
  appointment,
  clinicalDocument,
  consentRecord,
  diagnosticReport,
  ihceBundle,
  patient,
  patientCopyRequest,
  practitioner,
  ripsExport,
  serviceRequest,
  serviceUnit,
} from "@ibt-his-platform/db/schema/clinical";
import { ripsReferenceTable } from "@ibt-his-platform/db/schema/rips-reference";
import { availabilitySlot } from "@ibt-his-platform/db/schema/scheduling";
import type { AnyRouter } from "@orpc/server";
import { and, count, eq, gte, inArray, lt, ne } from "drizzle-orm";
import { z } from "zod";

import type { Db } from "../context";
import {
  buildClinicalTeam,
  buildHourly,
  buildMetrics,
  buildPatientFlow,
  buildSpecialtyOccupancy,
  buildUpcoming,
  type DashboardRow,
  dayBounds,
  healthFromFailures,
  pct,
  ripsSyncDetail,
  WAIT_THRESHOLD_MINUTES,
  waitMinutes,
} from "../dashboard/metrics";
import { PERMISSIONS } from "../security/permissions";
import {
  permissionProcedure,
  siteScopedProcedure,
} from "../security/procedures";

const idSchema = z.string().min(1);

/** Días de desfase para comparar contra el mismo día de la semana anterior. */
const PREVIOUS_PERIOD_MS = 7 * 86_400_000;

// ─── Esquemas de salida ─────────────────────────────────────────────────────

const severitySchema = z.enum(["critical", "high", "medium", "info"]);

const alertSchema = z.object({
  actionLabel: z.string(),
  actionRoute: z.string(),
  ageMinutes: z.number().nullable(),
  context: z.string(),
  count: z.number(),
  id: z.string(),
  kind: z.string(),
  severity: severitySchema,
  title: z.string(),
});

const summarySchema = z.object({
  alerts: z.array(alertSchema).nullable(),
  clinicalTeam: z.object({
    active: z.number(),
    members: z.array(
      z.object({
        delayMinutes: z.number().nullable(),
        practitionerId: z.string(),
        practitionerName: z.string().nullable(),
        serviceUnitName: z.string().nullable(),
        specialtyName: z.string().nullable(),
        startAt: z.date().nullable(),
        status: z.string(),
      })
    ),
    notStarted: z.number(),
    paused: z.number(),
    scheduled: z.number(),
  }),
  compliance: z
    .object({
      consents: z.object({
        pct: z.number(),
        pending: z.number(),
        total: z.number(),
      }),
      ihce: z.object({ failed: z.number(), status: z.string() }),
      rips: z.object({
        pct: z.number(),
        total: z.number(),
        withErrors: z.number(),
      }),
    })
    .nullable(),
  generatedAt: z.date(),
  hourly: z.array(
    z.object({
      completed: z.number(),
      hour: z.number(),
      inAttention: z.number(),
      scheduled: z.number(),
      waiting: z.number(),
    })
  ),
  metrics: z
    .object({
      appointments: z.object({
        confirmed: z.number(),
        previousTotal: z.number(),
        total: z.number(),
      }),
      completed: z.object({ count: z.number(), pctOfAgenda: z.number() }),
      inProgress: z.object({ activeUnits: z.number(), count: z.number() }),
      noShow: z.object({ count: z.number(), pct: z.number() }),
      occupancy: z.object({
        bookedSlots: z.number(),
        freeSlots: z.number(),
        pct: z.number(),
        totalSlots: z.number(),
      }),
      waiting: z.object({
        count: z.number(),
        overThreshold: z.number(),
        thresholdMinutes: z.number(),
      }),
    })
    .nullable(),
  patientFlow: z
    .object({
      arrived: z.number(),
      completed: z.number(),
      inAttention: z.number(),
      inRoom: z.number(),
      scheduled: z.number(),
    })
    .nullable(),
  services: z.array(
    z.object({
      checkedAt: z.date().nullable(),
      detail: z.string(),
      key: z.string(),
      label: z.string(),
      status: z.enum(["operational", "degraded", "down", "unknown"]),
    })
  ),
  specialtyOccupancy: z.array(
    z.object({
      booked: z.number(),
      freeSlots: z.number(),
      pct: z.number(),
      saturated: z.boolean(),
      specialtyCode: z.string().nullable(),
      specialtyName: z.string(),
      total: z.number(),
    })
  ),
  tasks: z
    .array(
      z.object({
        count: z.number(),
        dueLabel: z.string().nullable(),
        kind: z.string(),
        label: z.string(),
        owner: z.string().nullable(),
        route: z.string(),
        severity: severitySchema,
      })
    )
    .nullable(),
  upcoming: z
    .array(
      z.object({
        appointmentId: z.string(),
        patientName: z.string(),
        practitionerName: z.string().nullable(),
        scheduledAt: z.date(),
        specialtyName: z.string().nullable(),
        status: z.string(),
      })
    )
    .nullable(),
});

// ─── Carga de datos ─────────────────────────────────────────────────────────

/** Carga cruda del día: citas, cupos y el mismo día de la semana anterior. */
async function loadDayData(db: Db, siteId: string, start: Date, end: Date) {
  const [appointmentRows, slotRows, previousRows] = await Promise.all([
    db
      .select({
        appointmentId: appointment.id,
        scheduledAt: appointment.scheduledAt,
        status: appointment.status,
        updatedAt: appointment.updatedAt,
        encounterId: appointment.encounterId,
        practitionerId: appointment.practitionerId,
        serviceUnitId: appointment.serviceUnitId,
        practitionerName: practitioner.fullName,
        serviceUnitName: serviceUnit.name,
        specialtyCode: availabilitySlot.specialtyCode,
        specialtyName: availabilitySlot.specialtyName,
        firstName: patient.firstName,
        middleName: patient.middleName,
        lastName1: patient.lastName1,
        lastName2: patient.lastName2,
      })
      .from(appointment)
      .leftJoin(patient, eq(patient.id, appointment.patientId))
      .leftJoin(practitioner, eq(practitioner.id, appointment.practitionerId))
      .leftJoin(serviceUnit, eq(serviceUnit.id, appointment.serviceUnitId))
      .leftJoin(
        availabilitySlot,
        eq(availabilitySlot.appointmentId, appointment.id)
      )
      .where(
        and(
          eq(appointment.siteId, siteId),
          gte(appointment.scheduledAt, start),
          lt(appointment.scheduledAt, end)
        )
      ),
    db
      .select({
        status: availabilitySlot.status,
        specialtyCode: availabilitySlot.specialtyCode,
        specialtyName: availabilitySlot.specialtyName,
        startAt: availabilitySlot.startAt,
        practitionerId: availabilitySlot.practitionerId,
        practitionerName: practitioner.fullName,
        serviceUnitName: serviceUnit.name,
      })
      .from(availabilitySlot)
      .leftJoin(
        practitioner,
        eq(practitioner.id, availabilitySlot.practitionerId)
      )
      .leftJoin(serviceUnit, eq(serviceUnit.id, availabilitySlot.serviceUnitId))
      .where(
        and(
          eq(availabilitySlot.siteId, siteId),
          gte(availabilitySlot.startAt, start),
          lt(availabilitySlot.startAt, end)
        )
      ),
    db
      .select({ value: count() })
      .from(appointment)
      .where(
        and(
          eq(appointment.siteId, siteId),
          gte(
            appointment.scheduledAt,
            new Date(start.getTime() - PREVIOUS_PERIOD_MS)
          ),
          lt(
            appointment.scheduledAt,
            new Date(end.getTime() - PREVIOUS_PERIOD_MS)
          )
        )
      ),
  ]);

  return { appointmentRows, previousRows, slotRows };
}

/**
 * Tareas administrativas. Las tablas documentales no llevan sede propia, así
 * que hoy el conteo es institucional; cuando la lleven, se acotará aquí.
 */
async function buildTasks(db: Db, permissions: ReadonlySet<string>) {
  if (!permissions.has(PERMISSIONS.CLINICAL_DOCUMENTS_READ)) {
    return null;
  }

  const [pendingDocs, pendingResults, copyRequests] = await Promise.all([
    db
      .select({ value: count() })
      .from(clinicalDocument)
      .where(eq(clinicalDocument.status, "draft")),
    db
      .select({ value: count() })
      .from(serviceRequest)
      .where(inArray(serviceRequest.status, ["active", "on-hold"])),
    db
      .select({ value: count() })
      .from(patientCopyRequest)
      .where(ne(patientCopyRequest.status, "Entregada")),
  ]);

  return [
    {
      kind: "clinical_documents",
      label: "Documentos por firmar",
      count: pendingDocs.at(0)?.value ?? 0,
      owner: null,
      dueLabel: null,
      severity: "high" as const,
      route: "/clinical-documents",
    },
    {
      kind: "service_requests",
      label: "Resultados por validar",
      count: pendingResults.at(0)?.value ?? 0,
      owner: null,
      dueLabel: null,
      severity: "medium" as const,
      route: "/service-requests",
    },
    {
      kind: "patient_requests",
      label: "Solicitudes del paciente",
      count: copyRequests.at(0)?.value ?? 0,
      owner: null,
      dueLabel: null,
      severity: "medium" as const,
      route: "/patient-requests",
    },
  ].filter((task) => task.count > 0);
}

async function buildCompliance(db: Db, permissions: ReadonlySet<string>) {
  if (!permissions.has(PERMISSIONS.RIPS_READ)) {
    return null;
  }

  const [ripsRows, consentRows, ihceRows] = await Promise.all([
    db.select({ status: ripsExport.status }).from(ripsExport),
    db.select({ revokedAt: consentRecord.revokedAt }).from(consentRecord),
    db.select({ status: ihceBundle.status }).from(ihceBundle),
  ]);

  const ripsTotal = ripsRows.length;
  const ripsErrors = ripsRows.filter(
    (row) => row.status === "error" || row.status === "rejected"
  ).length;
  const consentsTotal = consentRows.length;
  const consentsRevoked = consentRows.filter(
    (row) => row.revokedAt !== null
  ).length;
  const ihceFailed = ihceRows.filter((row) => row.status === "error").length;

  return {
    rips: {
      total: ripsTotal,
      withErrors: ripsErrors,
      pct: pct(ripsTotal - ripsErrors, ripsTotal),
    },
    consents: {
      total: consentsTotal,
      pending: consentsRevoked,
      pct: pct(consentsTotal - consentsRevoked, consentsTotal),
    },
    ihce: {
      status: healthFromFailures(ihceRows.length, ihceFailed),
      failed: ihceFailed,
    },
  };
}

/** Alertas derivadas de la propia agenda del día. */
function agendaAlerts(rows: readonly DashboardRow[], now: Date) {
  const alerts: z.infer<typeof alertSchema>[] = [];

  const delayed = rows.filter(
    (row) =>
      row.status === "arrived" && waitMinutes(row, now) > WAIT_THRESHOLD_MINUTES
  );
  if (delayed.length > 0) {
    alerts.push({
      id: "waiting-over-threshold",
      kind: "waiting",
      severity: "critical",
      title: `${delayed.length} paciente(s) superan ${WAIT_THRESHOLD_MINUTES} min de espera`,
      context: "Pacientes en sala que requieren atención",
      count: delayed.length,
      ageMinutes: Math.max(...delayed.map((row) => waitMinutes(row, now))),
      actionLabel: "Ver pacientes",
      actionRoute: "/agenda/admision",
    });
  }

  const unassigned = rows.filter(
    (row) =>
      row.practitionerId === null &&
      (row.status === "scheduled" || row.status === "confirmed")
  );
  if (unassigned.length > 0) {
    alerts.push({
      id: "appointments-without-practitioner",
      kind: "unassigned",
      severity: "high",
      title: `${unassigned.length} cita(s) sin profesional asignado`,
      context: "Requieren asignación para confirmar la cita",
      count: unassigned.length,
      ageMinutes: null,
      actionLabel: "Asignar",
      actionRoute: "/appointments",
    });
  }

  return alerts;
}

const SEVERITY_ORDER: Record<z.infer<typeof severitySchema>, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  info: 3,
};

async function buildAlerts(
  db: Db,
  permissions: ReadonlySet<string>,
  rows: readonly DashboardRow[],
  now: Date
) {
  if (!permissions.has(PERMISSIONS.PATIENTS_READ)) {
    return null;
  }

  const alerts = agendaAlerts(rows, now);

  if (permissions.has(PERMISSIONS.RIPS_READ)) {
    const [ripsErrors] = await db
      .select({ value: count() })
      .from(ripsExport)
      .where(inArray(ripsExport.status, ["error", "rejected"]));
    const value = ripsErrors?.value ?? 0;
    if (value > 0) {
      alerts.push({
        id: "rips-errors",
        kind: "rips",
        severity: "high",
        title: `${value} export(es) RIPS con error`,
        context: "Requieren revisión antes de reenviar",
        count: value,
        ageMinutes: null,
        actionLabel: "Revisar",
        actionRoute: "/rips-exports",
      });
    }
  }

  if (permissions.has(PERMISSIONS.CLINICAL_DOCUMENTS_READ)) {
    const [pendingReports] = await db
      .select({ value: count() })
      .from(diagnosticReport)
      .where(eq(diagnosticReport.status, "preliminary"));
    const value = pendingReports?.value ?? 0;
    if (value > 0) {
      alerts.push({
        id: "reports-pending",
        kind: "results",
        severity: "medium",
        title: `${value} resultado(s) sin confirmar lectura`,
        context: "Requiere confirmación de lectura",
        count: value,
        ageMinutes: null,
        actionLabel: "Consultar",
        actionRoute: "/service-requests",
      });
    }
  }

  return alerts.sort(
    (a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]
  );
}

/**
 * Estado técnico real. Solo se afirma «operativo» sobre algo comprobado: la
 * base responde porque estas consultas devolvieron datos, y RIPS reporta su
 * última sincronización. Lo que no se puede comprobar queda «desconocido».
 */
async function buildServices(db: Db) {
  const tables = await db
    .select({
      lastSyncedAt: ripsReferenceTable.lastSyncedAt,
      isActive: ripsReferenceTable.isActive,
    })
    .from(ripsReferenceTable);

  const active = tables.filter((row) => row.isActive);
  const synced = active.filter((row) => row.lastSyncedAt !== null);
  const lastSync = synced
    .map((row) => row.lastSyncedAt as Date)
    .sort((a, b) => b.getTime() - a.getTime())
    .at(0);
  const pending = active.length - synced.length;
  const checkedAt = new Date();

  return [
    {
      key: "api",
      label: "API",
      status: "operational" as const,
      checkedAt,
      detail: "Respondiendo a esta consulta",
    },
    {
      key: "database",
      label: "Base de datos",
      status: "operational" as const,
      checkedAt,
      detail: "Conectada",
    },
    {
      key: "rips",
      label: "RIPS (catálogos SISPRO — Colombia)",
      status: healthFromFailures(active.length, pending),
      checkedAt: lastSync ?? null,
      detail: ripsSyncDetail(active.length, pending, synced.length),
    },
    {
      key: "fhir",
      label: "FHIR / IHCE",
      // No existe comprobación de salud del servicio FHIR en el repositorio:
      // se informa como desconocido en vez de simular que está operativo.
      status: "unknown" as const,
      checkedAt: null,
      detail: "Sin comprobación de salud disponible en el sistema",
    },
  ];
}

// ─── Procedimiento ──────────────────────────────────────────────────────────

/**
 * Tablero operativo del Dashboard. Un solo agregado por sede y fecha en vez de
 * una petición por widget. Cada bloque se devuelve `null` cuando el actor no
 * tiene el permiso correspondiente, para que la UI oculte el widget en lugar
 * de mostrar un error de acceso.
 */
const operationalSummaryProcedure = permissionProcedure(
  PERMISSIONS.SCHEDULING_READ
)
  .input(z.object({ siteId: idSchema, date: z.coerce.date() }))
  .use(
    siteScopedProcedure(
      PERMISSIONS.SCHEDULING_READ,
      (input) => (input as { siteId: string }).siteId
    )
  )
  .output(summarySchema)
  .handler(async ({ context, input }) => {
    const now = new Date();
    const { start, end } = dayBounds(input.date);
    const permissions = context.actor.permissions;
    const canSeePhi = permissions.has(PERMISSIONS.PATIENTS_READ);

    const { appointmentRows, slotRows, previousRows } = await loadDayData(
      context.db,
      input.siteId,
      start,
      end
    );

    const rows: DashboardRow[] = appointmentRows;
    const slotCounts = {
      available: slotRows.filter((slot) => slot.status === "available").length,
      booked: slotRows.filter((slot) => slot.status === "booked").length,
      blocked: slotRows.filter((slot) => slot.status === "blocked").length,
    };

    const [tasks, compliance, alerts, services] = await Promise.all([
      buildTasks(context.db, permissions),
      buildCompliance(context.db, permissions),
      buildAlerts(context.db, permissions, rows, now),
      buildServices(context.db),
    ]);

    return {
      generatedAt: now,
      metrics: canSeePhi
        ? buildMetrics(rows, previousRows.at(0)?.value ?? 0, slotCounts, now)
        : null,
      hourly: buildHourly(rows),
      patientFlow: canSeePhi ? buildPatientFlow(rows) : null,
      upcoming: canSeePhi ? buildUpcoming(appointmentRows, now) : null,
      specialtyOccupancy: buildSpecialtyOccupancy(slotRows),
      clinicalTeam: buildClinicalTeam(rows, slotRows, now),
      alerts,
      tasks,
      compliance,
      services,
    };
  });

export interface DashboardRouter extends Record<string, AnyRouter> {
  operationalSummary: typeof operationalSummaryProcedure;
}

export const dashboardRouter: DashboardRouter = {
  operationalSummary: operationalSummaryProcedure,
};
