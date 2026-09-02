import {
  appointmentWaitlist,
  patient,
  practitioner,
} from "@wellfit-emr/db/schema/clinical";
import { and, asc, eq, inArray, type SQL } from "drizzle-orm";
import { z } from "zod";

import type { RbacDatabase } from "../security/rbac-sync";
import {
  type WaitlistEntry,
  type WaitlistPriority,
  waitedDays,
} from "./waitlist";

/** Estados vivos: siguen esperando una cita. */
export const OPEN_WAITLIST_STATUSES = ["waiting", "offered"] as const;

/**
 * Tope de candidatos devueltos al liberar un cupo: quien llama es una persona
 * del mostrador, no un algoritmo — más de cinco nombres ya no se leen.
 */
export const MAX_RELEASE_CANDIDATES = 5;

export interface WaitlistEntryRow {
  createdAt: Date;
  earliestDate: string | null;
  id: string;
  latestDate: string | null;
  modality: string;
  notes: string | null;
  offeredAt: Date | null;
  patientDocument: string | null;
  patientFirstName: string | null;
  patientId: string;
  patientLastName: string | null;
  practitionerId: string | null;
  practitionerName: string | null;
  priority: string;
  reason: string;
  requestedAt: Date;
  resolutionReason: string | null;
  resolvedAt: Date | null;
  resultingAppointmentId: string | null;
  serviceUnitId: string | null;
  siteId: string;
  specialtyCode: string | null;
  specialtyName: string | null;
  status: string;
}

/** Fila lista para la respuesta: nombre compuesto y espera calculada al leer. */
export interface WaitlistEntryDisplay
  extends Omit<
    WaitlistEntryRow,
    "patientFirstName" | "patientLastName" | "priority"
  > {
  patientName: string;
  priority: WaitlistPriority;
  waitedDays: number;
}

/** Filtros del lector único: los comparte el listado y el gate de cancelación. */
export interface WaitlistListFilter {
  id?: string;
  onlyOpen?: boolean;
  priority?: string;
  siteId?: string;
  specialtyCode?: string;
}

/**
 * Filas de la lista de espera ya listas para la respuesta: una sola consulta
 * con joins a paciente y profesional (nombre + documento), espera calculada
 * al leer. Lector único: lo usan el router `waitlist.list` y el gate de
 * cancelación de citas (antes había dos lectores casi idénticos).
 */
export async function loadWaitlistEntries(
  db: Pick<RbacDatabase, "select">,
  filter: WaitlistListFilter
): Promise<WaitlistEntryRow[]> {
  const conditions: SQL[] = [];
  if (filter.id) {
    conditions.push(eq(appointmentWaitlist.id, filter.id));
  }
  if (filter.siteId) {
    conditions.push(eq(appointmentWaitlist.siteId, filter.siteId));
  }
  if (filter.specialtyCode) {
    conditions.push(
      eq(appointmentWaitlist.specialtyCode, filter.specialtyCode)
    );
  }
  if (filter.priority) {
    conditions.push(eq(appointmentWaitlist.priority, filter.priority));
  }
  if (filter.onlyOpen) {
    conditions.push(
      inArray(appointmentWaitlist.status, [...OPEN_WAITLIST_STATUSES])
    );
  }

  const rows = await db
    .select({
      createdAt: appointmentWaitlist.createdAt,
      earliestDate: appointmentWaitlist.earliestDate,
      id: appointmentWaitlist.id,
      latestDate: appointmentWaitlist.latestDate,
      modality: appointmentWaitlist.modality,
      notes: appointmentWaitlist.notes,
      offeredAt: appointmentWaitlist.offeredAt,
      patientDocument: patient.primaryDocumentNumber,
      patientFirstName: patient.firstName,
      patientId: appointmentWaitlist.patientId,
      patientLastName: patient.lastName1,
      practitionerId: appointmentWaitlist.practitionerId,
      practitionerName: practitioner.fullName,
      priority: appointmentWaitlist.priority,
      reason: appointmentWaitlist.reason,
      requestedAt: appointmentWaitlist.requestedAt,
      resolvedAt: appointmentWaitlist.resolvedAt,
      resolutionReason: appointmentWaitlist.resolutionReason,
      resultingAppointmentId: appointmentWaitlist.resultingAppointmentId,
      serviceUnitId: appointmentWaitlist.serviceUnitId,
      siteId: appointmentWaitlist.siteId,
      specialtyCode: appointmentWaitlist.specialtyCode,
      specialtyName: appointmentWaitlist.specialtyName,
      status: appointmentWaitlist.status,
    })
    .from(appointmentWaitlist)
    .leftJoin(patient, eq(appointmentWaitlist.patientId, patient.id))
    .leftJoin(
      practitioner,
      eq(appointmentWaitlist.practitionerId, practitioner.id)
    )
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(asc(appointmentWaitlist.requestedAt));

  return rows as WaitlistEntryRow[];
}

export function waitlistDisplayName(row: {
  patientFirstName: string | null;
  patientLastName: string | null;
}): string {
  return (
    [row.patientFirstName, row.patientLastName].filter(Boolean).join(" ") ||
    "Paciente"
  );
}

export function rowToWaitlistEntry(
  row: WaitlistEntryRow | WaitlistEntryDisplay
): WaitlistEntry {
  return {
    earliestDate: row.earliestDate,
    id: row.id,
    latestDate: row.latestDate,
    modality: row.modality,
    patientName:
      "patientName" in row && typeof row.patientName === "string"
        ? row.patientName
        : waitlistDisplayName(
            row as Pick<
              WaitlistEntryRow,
              "patientFirstName" | "patientLastName"
            >
          ),
    practitionerId: row.practitionerId,
    priority: row.priority as WaitlistPriority,
    requestedAt: row.requestedAt,
    siteId: row.siteId,
    specialtyCode: row.specialtyCode,
  };
}

export function toWaitlistEntryDisplay(
  row: WaitlistEntryRow,
  now: Date
): WaitlistEntryDisplay {
  const { patientFirstName, patientLastName, priority, ...rest } = row;
  return {
    ...rest,
    patientName: waitlistDisplayName({ patientFirstName, patientLastName }),
    priority: priority as WaitlistPriority,
    waitedDays: waitedDays(row.requestedAt, now),
  };
}

/**
 * Forma de respuesta de una solicitud. Vive aquí (y no en el router) para que
 * `appointments.ts` pueda derivar su schema recortado de candidatos sin un
 * ciclo de imports con `routers/waitlist.ts`.
 */
export const waitlistEntrySchema = z.object({
  createdAt: z.date(),
  earliestDate: z.string().nullable(),
  id: z.string(),
  latestDate: z.string().nullable(),
  modality: z.string(),
  notes: z.string().nullable(),
  offeredAt: z.date().nullable(),
  patientDocument: z.string().nullable(),
  patientId: z.string(),
  patientName: z.string(),
  practitionerId: z.string().nullable(),
  practitionerName: z.string().nullable(),
  priority: z.string(),
  reason: z.string(),
  requestedAt: z.date(),
  resolvedAt: z.date().nullable(),
  resolutionReason: z.string().nullable(),
  resultingAppointmentId: z.string().nullable(),
  serviceUnitId: z.string().nullable(),
  siteId: z.string(),
  specialtyCode: z.string().nullable(),
  specialtyName: z.string().nullable(),
  status: z.string(),
  waitedDays: z.number(),
});
