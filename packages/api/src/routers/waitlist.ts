import {
  appointment,
  patient,
  practitioner,
} from "@ibt-his-platform/db/schema/clinical";
import {
  appointmentWaitlist,
  availabilitySlot,
} from "@ibt-his-platform/db/schema/scheduling";
import type { AnyRouter } from "@orpc/server";
import { ORPCError } from "@orpc/server";
import type { SQL } from "drizzle-orm";
import { and, asc, count, eq, inArray } from "drizzle-orm";
import { z } from "zod";

import type { Context } from "../context";
import {
  candidatesForSlot,
  summarizeWaitlist,
  type WaitlistEntry,
  waitedDays,
} from "../scheduling/waitlist";
import { recordAuditEventSafe } from "../security/audit";
import { requirePatientAccess, requireSiteAccess } from "../security/authorize";
import { PERMISSIONS } from "../security/permissions";
import { permissionProcedure } from "../security/procedures";

const idSchema = z.string().min(1);
const dateKeySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const WAITLIST_ENTITY = "appointment_waitlist";

/** Estados vivos: siguen esperando una cita. */
const OPEN_STATUSES = ["waiting", "offered"] as const;

const entrySchema = z.object({
  createdAt: z.date(),
  earliestDate: z.string().nullable(),
  id: z.string(),
  latestDate: z.string().nullable(),
  modality: z.string(),
  notes: z.string().nullable(),
  patientDocument: z.string().nullable(),
  patientId: z.string(),
  patientName: z.string(),
  practitionerId: z.string().nullable(),
  practitionerName: z.string().nullable(),
  priority: z.string(),
  reason: z.string(),
  requestedAt: z.date(),
  resolutionReason: z.string().nullable(),
  resolvedAt: z.date().nullable(),
  resultingAppointmentId: z.string().nullable(),
  siteId: z.string(),
  specialtyCode: z.string().nullable(),
  specialtyName: z.string().nullable(),
  status: z.string(),
  waitedDays: z.number(),
});

function selectEntryColumns() {
  return {
    createdAt: appointmentWaitlist.createdAt,
    earliestDate: appointmentWaitlist.earliestDate,
    id: appointmentWaitlist.id,
    latestDate: appointmentWaitlist.latestDate,
    modality: appointmentWaitlist.modality,
    notes: appointmentWaitlist.notes,
    patientDocument: patient.primaryDocumentNumber,
    patientFirstName: patient.firstName,
    patientId: appointmentWaitlist.patientId,
    patientLastName: patient.lastName1,
    practitionerId: appointmentWaitlist.practitionerId,
    practitionerName: practitioner.fullName,
    priority: appointmentWaitlist.priority,
    reason: appointmentWaitlist.reason,
    requestedAt: appointmentWaitlist.requestedAt,
    resolutionReason: appointmentWaitlist.resolutionReason,
    resolvedAt: appointmentWaitlist.resolvedAt,
    resultingAppointmentId: appointmentWaitlist.resultingAppointmentId,
    siteId: appointmentWaitlist.siteId,
    specialtyCode: appointmentWaitlist.specialtyCode,
    specialtyName: appointmentWaitlist.specialtyName,
    status: appointmentWaitlist.status,
  };
}

type EntryRow = Awaited<ReturnType<typeof loadRawEntries>>[number];

/** Une nombre y apellido, y calcula la espera en el momento de leer. */
function toEntry(row: EntryRow, now: Date) {
  const { patientFirstName, patientLastName, ...rest } = row;

  return {
    ...rest,
    patientName:
      [patientFirstName, patientLastName].filter(Boolean).join(" ") ||
      "Paciente",
    waitedDays: waitedDays(row.requestedAt, now),
  };
}

const addSchema = z.object({
  earliestDate: dateKeySchema.nullable().optional(),
  latestDate: dateKeySchema.nullable().optional(),
  modality: z.enum(["presencial", "telemedicina"]).default("presencial"),
  notes: z.string().min(1).nullable().optional(),
  patientId: idSchema,
  practitionerId: idSchema.nullable().optional(),
  priority: z.enum(["normal", "priority"]).default("normal"),
  reason: z.string().min(1),
  serviceUnitId: idSchema.nullable().optional(),
  siteId: idSchema,
  specialtyCode: idSchema.nullable().optional(),
  specialtyName: z.string().min(1).nullable().optional(),
});

/**
 * Inscribe al paciente en la lista de espera.
 *
 * Se rechaza si ya esta esperando lo mismo: la lista pierde todo su valor como
 * medida de demanda si el mismo paciente aparece cinco veces por haber llamado
 * cinco dias seguidos.
 */
const addProcedure = permissionProcedure(PERMISSIONS.PATIENTS_WRITE)
  .input(addSchema)
  .output(entrySchema)
  .handler(async ({ context, input }) => {
    await requirePatientAccess(context, input.patientId, "write");
    await requireSiteAccess(context, input.siteId, PERMISSIONS.PATIENTS_WRITE);

    if (
      input.earliestDate &&
      input.latestDate &&
      input.earliestDate > input.latestDate
    ) {
      throw new ORPCError("BAD_REQUEST", {
        message: "La fecha final de la ventana debe ser posterior al inicio.",
      });
    }

    const [duplicate] = await context.db
      .select({ id: appointmentWaitlist.id })
      .from(appointmentWaitlist)
      .where(
        and(
          eq(appointmentWaitlist.patientId, input.patientId),
          eq(appointmentWaitlist.siteId, input.siteId),
          inArray(appointmentWaitlist.status, [...OPEN_STATUSES])
        )
      )
      .limit(1);

    if (duplicate) {
      throw new ORPCError("CONFLICT", {
        message:
          "Este paciente ya está en la lista de espera de esta sede. Actualice la solicitud existente en vez de crear otra.",
      });
    }

    const id = crypto.randomUUID();
    const requestedAt = new Date();

    await context.db.insert(appointmentWaitlist).values({
      createdBy: context.session.user.id,
      earliestDate: input.earliestDate ?? null,
      id,
      latestDate: input.latestDate ?? null,
      modality: input.modality,
      notes: input.notes ?? null,
      patientId: input.patientId,
      practitionerId: input.practitionerId ?? null,
      priority: input.priority,
      reason: input.reason,
      requestedAt,
      serviceUnitId: input.serviceUnitId ?? null,
      siteId: input.siteId,
      specialtyCode: input.specialtyCode ?? null,
      specialtyName: input.specialtyName ?? null,
      status: "waiting",
    });

    recordAuditEventSafe(context, {
      actionCode: "scheduling.waitlist.add",
      entityType: WAITLIST_ENTITY,
      entityId: id,
      patientId: input.patientId,
      resultCode: "success",
    });

    const [created] = await loadEntries(context, { id });
    if (!created) {
      throw new ORPCError("INTERNAL_SERVER_ERROR", {
        message: "No se pudo leer la solicitud recién creada.",
      });
    }
    return created;
  });

async function loadRawEntries(
  context: Context,
  filter: {
    id?: string;
    onlyOpen?: boolean;
    priority?: string;
    siteId?: string;
    specialtyCode?: string;
  }
) {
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
    conditions.push(inArray(appointmentWaitlist.status, [...OPEN_STATUSES]));
  }

  const rows = await context.db
    .select(selectEntryColumns())
    .from(appointmentWaitlist)
    .leftJoin(patient, eq(appointmentWaitlist.patientId, patient.id))
    .leftJoin(
      practitioner,
      eq(appointmentWaitlist.practitionerId, practitioner.id)
    )
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(asc(appointmentWaitlist.requestedAt));

  return rows;
}

/** Filas de la lista de espera ya listas para la respuesta. */
async function loadEntries(
  context: Context,
  filter: Parameters<typeof loadRawEntries>[1]
) {
  const rows = await loadRawEntries(context, filter);
  const now = new Date();
  return rows.map((row) => toEntry(row, now));
}

const listProcedure = permissionProcedure(PERMISSIONS.PATIENTS_READ)
  .input(
    z.object({
      onlyOpen: z.boolean().default(true),
      priority: z.enum(["normal", "priority"]).optional(),
      siteId: idSchema,
      specialtyCode: idSchema.optional(),
    })
  )
  .output(
    z.object({
      entries: z.array(entrySchema),
      stats: z.object({
        averageWaitDays: z.number(),
        longestWaitDays: z.number(),
        priority: z.number(),
        total: z.number(),
      }),
    })
  )
  .handler(async ({ context, input }) => {
    await requireSiteAccess(context, input.siteId, PERMISSIONS.PATIENTS_READ);

    const entries = await loadEntries(context, input);
    const now = new Date();

    return {
      entries,
      stats: summarizeWaitlist(
        entries.map((entry) => ({
          ...entry,
          priority: entry.priority as "normal" | "priority",
        })),
        now
      ),
    };
  });

/**
 * A quien se le puede ofrecer un cupo concreto, en el orden en que hay que
 * llamar. Es lo que convierte un hueco que la agenda no puede publicar —una
 * cancelacion de ultima hora— en una consulta aprovechada.
 */
const candidatesForSlotProcedure = permissionProcedure(
  PERMISSIONS.PATIENTS_READ
)
  .input(z.object({ slotId: idSchema }))
  .output(
    z.object({
      candidates: z.array(entrySchema),
      slot: z.object({
        practitionerId: z.string().nullable(),
        siteId: z.string(),
        specialtyName: z.string().nullable(),
        startAt: z.date(),
      }),
    })
  )
  .handler(async ({ context, input }) => {
    const [slot] = await context.db
      .select({
        modality: availabilitySlot.modality,
        practitionerId: availabilitySlot.practitionerId,
        siteId: availabilitySlot.siteId,
        specialtyCode: availabilitySlot.specialtyCode,
        specialtyName: availabilitySlot.specialtyName,
        startAt: availabilitySlot.startAt,
      })
      .from(availabilitySlot)
      .where(eq(availabilitySlot.id, input.slotId))
      .limit(1);

    if (!slot) {
      throw new ORPCError("NOT_FOUND", { message: "Cupo no encontrado." });
    }

    await requireSiteAccess(context, slot.siteId, PERMISSIONS.PATIENTS_READ);

    const entries = await loadEntries(context, {
      onlyOpen: true,
      siteId: slot.siteId,
    });
    const now = new Date();

    const matches = candidatesForSlot(
      entries.map(
        (entry) =>
          ({
            ...entry,
            priority: entry.priority as "normal" | "priority",
          }) as WaitlistEntry
      ),
      slot,
      now
    );

    const byId = new Map(entries.map((entry) => [entry.id, entry]));

    return {
      candidates: matches
        .map((match) => byId.get(match.entry.id))
        .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry)),
      slot: {
        practitionerId: slot.practitionerId,
        siteId: slot.siteId,
        specialtyName: slot.specialtyName,
        startAt: slot.startAt,
      },
    };
  });

/** Cierra la solicitud sin cita: el paciente desistio o ya no aplica. */
const resolveProcedure = permissionProcedure(PERMISSIONS.PATIENTS_WRITE)
  .input(
    z.object({
      id: idSchema,
      resolutionReason: z.string().min(1),
      status: z.enum(["cancelled", "expired"]).default("cancelled"),
    })
  )
  .output(entrySchema)
  .handler(async ({ context, input }) => {
    const entry = await requireOpenEntry(context, input.id);

    await context.db
      .update(appointmentWaitlist)
      .set({
        resolutionReason: input.resolutionReason,
        resolvedAt: new Date(),
        status: input.status,
      })
      .where(eq(appointmentWaitlist.id, input.id));

    recordAuditEventSafe(context, {
      actionCode: "scheduling.waitlist.resolve",
      entityType: WAITLIST_ENTITY,
      entityId: input.id,
      patientId: entry.patientId,
      resultCode: "success",
    });

    const [updated] = await loadEntries(context, { id: input.id });
    if (!updated) {
      throw new ORPCError("NOT_FOUND", { message: "Solicitud no encontrada." });
    }
    return updated;
  });

async function requireOpenEntry(context: Context, id: string) {
  const [entry] = await context.db
    .select({
      patientId: appointmentWaitlist.patientId,
      siteId: appointmentWaitlist.siteId,
      status: appointmentWaitlist.status,
    })
    .from(appointmentWaitlist)
    .where(eq(appointmentWaitlist.id, id))
    .limit(1);

  if (!entry) {
    throw new ORPCError("NOT_FOUND", { message: "Solicitud no encontrada." });
  }
  if (!(OPEN_STATUSES as readonly string[]).includes(entry.status)) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Esta solicitud de lista de espera ya está cerrada.",
    });
  }

  await requirePatientAccess(context, entry.patientId, "write");
  await requireSiteAccess(context, entry.siteId, PERMISSIONS.PATIENTS_WRITE);

  return entry;
}

/**
 * Agenda al paciente de la lista sobre un cupo libre y cierra su solicitud.
 *
 * Las dos escrituras van en la misma transaccion: si la solicitud quedara
 * abierta con la cita ya creada, el paciente seguiria recibiendo llamadas para
 * un cupo que ya tomo.
 */
const bookFromWaitlistProcedure = permissionProcedure(
  PERMISSIONS.PATIENTS_WRITE
)
  .input(z.object({ id: idSchema, slotId: idSchema }))
  .output(
    z.object({
      appointmentId: z.string(),
      id: z.string(),
      scheduledAt: z.date(),
      waitedDays: z.number(),
    })
  )
  .handler(async ({ context, input }) => {
    const entry = await requireOpenEntry(context, input.id);

    const [full] = await context.db
      .select()
      .from(appointmentWaitlist)
      .where(eq(appointmentWaitlist.id, input.id))
      .limit(1);

    const [slot] = await context.db
      .select()
      .from(availabilitySlot)
      .where(eq(availabilitySlot.id, input.slotId))
      .limit(1);

    if (!(full && slot)) {
      throw new ORPCError("NOT_FOUND", { message: "Cupo no encontrado." });
    }
    if (slot.status !== "available") {
      throw new ORPCError("CONFLICT", {
        message: "Ese cupo ya no está disponible.",
      });
    }
    await requireSiteAccess(context, slot.siteId, PERMISSIONS.PATIENTS_WRITE);

    const appointmentId = crypto.randomUUID();

    await context.db.transaction(async (tx) => {
      await tx.insert(appointment).values({
        createdBy: context.session.user.id,
        durationMinutes: slot.durationMinutes,
        id: appointmentId,
        notes: `Desde lista de espera · ${full.reason}`,
        patientId: full.patientId,
        practitionerId: slot.practitionerId,
        reason: full.reason,
        scheduledAt: slot.startAt,
        serviceUnitId: slot.serviceUnitId,
        siteId: slot.siteId,
        status: "scheduled",
      });

      await tx
        .update(availabilitySlot)
        .set({
          appointmentId,
          patientId: full.patientId,
          status: "booked",
        })
        .where(eq(availabilitySlot.id, input.slotId));

      await tx
        .update(appointmentWaitlist)
        .set({
          resolutionReason: "Agendado desde la lista de espera",
          resolvedAt: new Date(),
          resultingAppointmentId: appointmentId,
          status: "scheduled",
        })
        .where(eq(appointmentWaitlist.id, input.id));
    });

    recordAuditEventSafe(context, {
      actionCode: "scheduling.waitlist.book",
      entityType: "appointment",
      entityId: appointmentId,
      patientId: entry.patientId,
      resultCode: "success",
    });

    return {
      appointmentId,
      id: input.id,
      scheduledAt: slot.startAt,
      waitedDays: waitedDays(full.requestedAt, new Date()),
    };
  });

const statsProcedure = permissionProcedure(PERMISSIONS.PATIENTS_READ)
  .input(z.object({ siteId: idSchema }))
  .output(
    z.object({
      averageWaitDays: z.number(),
      longestWaitDays: z.number(),
      priority: z.number(),
      resolvedThisMonth: z.number(),
      total: z.number(),
    })
  )
  .handler(async ({ context, input }) => {
    await requireSiteAccess(context, input.siteId, PERMISSIONS.PATIENTS_READ);

    const entries = await loadEntries(context, {
      onlyOpen: true,
      siteId: input.siteId,
    });

    const [resolved] = await context.db
      .select({ value: count() })
      .from(appointmentWaitlist)
      .where(
        and(
          eq(appointmentWaitlist.siteId, input.siteId),
          eq(appointmentWaitlist.status, "scheduled")
        )
      );

    return {
      ...summarizeWaitlist(
        entries.map((entry) => ({
          ...entry,
          priority: entry.priority as "normal" | "priority",
        })),
        new Date()
      ),
      resolvedThisMonth: resolved?.value ?? 0,
    };
  });

export interface WaitlistRouter extends Record<string, AnyRouter> {
  add: typeof addProcedure;
  bookFromWaitlist: typeof bookFromWaitlistProcedure;
  candidatesForSlot: typeof candidatesForSlotProcedure;
  list: typeof listProcedure;
  resolve: typeof resolveProcedure;
  stats: typeof statsProcedure;
}

export const waitlistRouter: WaitlistRouter = {
  add: addProcedure,
  bookFromWaitlist: bookFromWaitlistProcedure,
  candidatesForSlot: candidatesForSlotProcedure,
  list: listProcedure,
  resolve: resolveProcedure,
  stats: statsProcedure,
};
