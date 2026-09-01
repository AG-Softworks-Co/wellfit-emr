import { notification, patient } from "@ibt-his-platform/db/schema/clinical";
import type { AnyRouter } from "@orpc/server";
import { ORPCError } from "@orpc/server";
import { and, asc, count, eq } from "drizzle-orm";
import { z } from "zod";

import { maskRecipient } from "../notifications/templates";
import { recordAuditEventSafe } from "../security/audit";
import { requireSiteAccess } from "../security/authorize";
import { PERMISSIONS } from "../security/permissions";
import { permissionProcedure } from "../security/procedures";

const idSchema = z.string().min(1);
const NOTIFICATION_ENTITY = "notification";

const notificationSchema = z.object({
  appointmentId: z.string().nullable(),
  attempts: z.number(),
  body: z.string(),
  channel: z.string(),
  createdAt: z.date(),
  failureReason: z.string().nullable(),
  id: z.string(),
  kind: z.string(),
  patientId: z.string(),
  patientName: z.string(),
  /** Enmascarado a proposito: el listado no necesita el numero completo. */
  recipient: z.string(),
  scheduledFor: z.date(),
  sentAt: z.date().nullable(),
  status: z.string(),
  subject: z.string(),
});

/**
 * Bandeja de avisos.
 *
 * Se lee con `patients.read` porque el contenido nombra al paciente y dice a
 * que hora estara donde: es dato clinico-administrativo, no una cola tecnica.
 */
const listProcedure = permissionProcedure(PERMISSIONS.PATIENTS_READ)
  .input(
    z.object({
      siteId: idSchema,
      status: z
        .enum(["pending", "sent", "failed", "cancelled", "expired"])
        .optional(),
      kind: z.string().min(1).optional(),
      limit: z.number().int().min(1).max(200).default(50),
    })
  )
  .output(
    z.object({
      counts: z.object({
        cancelled: z.number(),
        failed: z.number(),
        pending: z.number(),
        sent: z.number(),
      }),
      items: z.array(notificationSchema),
    })
  )
  .handler(async ({ context, input }) => {
    await requireSiteAccess(context, input.siteId, PERMISSIONS.PATIENTS_READ);

    const conditions = [eq(notification.siteId, input.siteId)];
    if (input.status) {
      conditions.push(eq(notification.status, input.status));
    }
    if (input.kind) {
      conditions.push(eq(notification.kind, input.kind));
    }

    const rows = await context.db
      .select({
        appointmentId: notification.appointmentId,
        attempts: notification.attempts,
        body: notification.body,
        channel: notification.channel,
        createdAt: notification.createdAt,
        failureReason: notification.failureReason,
        firstName: patient.firstName,
        id: notification.id,
        kind: notification.kind,
        lastName1: patient.lastName1,
        patientId: notification.patientId,
        recipient: notification.recipient,
        scheduledFor: notification.scheduledFor,
        sentAt: notification.sentAt,
        status: notification.status,
        subject: notification.subject,
      })
      .from(notification)
      .leftJoin(patient, eq(notification.patientId, patient.id))
      .where(and(...conditions))
      .orderBy(asc(notification.scheduledFor))
      .limit(input.limit);

    const countsByStatus = await context.db
      .select({ status: notification.status, value: count() })
      .from(notification)
      .where(eq(notification.siteId, input.siteId))
      .groupBy(notification.status);

    const pick = (status: string) =>
      countsByStatus.find((row) => row.status === status)?.value ?? 0;

    return {
      counts: {
        cancelled: pick("cancelled") + pick("expired"),
        failed: pick("failed"),
        pending: pick("pending"),
        sent: pick("sent"),
      },
      items: rows.map(({ firstName, lastName1, ...row }) => ({
        ...row,
        patientName:
          [firstName, lastName1].filter(Boolean).join(" ") || "Paciente",
        recipient: maskRecipient(row.recipient),
      })),
    };
  });

/**
 * Devuelve el destinatario sin enmascarar para poder marcar.
 *
 * Es una accion aparte y auditada precisamente porque expone un dato de
 * contacto: verlo debe quedar registrado, no colarse en cada listado.
 */
const revealRecipientProcedure = permissionProcedure(PERMISSIONS.PATIENTS_READ)
  .input(z.object({ id: idSchema }))
  .output(z.object({ recipient: z.string() }))
  .handler(async ({ context, input }) => {
    const row = await requireNotification(context, input.id);

    recordAuditEventSafe(context, {
      actionCode: "notification.recipient.reveal",
      entityType: NOTIFICATION_ENTITY,
      entityId: input.id,
      patientId: row.patientId,
      resultCode: "success",
    });

    return { recipient: row.recipient };
  });

async function requireNotification(
  context: Parameters<typeof requireSiteAccess>[0],
  id: string
) {
  const [row] = await context.db
    .select({
      patientId: notification.patientId,
      recipient: notification.recipient,
      siteId: notification.siteId,
      status: notification.status,
    })
    .from(notification)
    .where(eq(notification.id, id))
    .limit(1);

  if (!row) {
    throw new ORPCError("NOT_FOUND", { message: "Aviso no encontrado." });
  }
  if (row.siteId) {
    await requireSiteAccess(context, row.siteId, PERMISSIONS.PATIENTS_READ);
  }
  return row;
}

/**
 * Marca el aviso como atendido a mano.
 *
 * Sin proveedor conectado, este es el camino real: alguien llama al paciente y
 * deja constancia. Registrar quien y cuando es justo lo que convierte una lista
 * de llamadas en algo auditable.
 */
const markHandledProcedure = permissionProcedure(PERMISSIONS.PATIENTS_WRITE)
  .input(
    z.object({
      id: idSchema,
      note: z.string().min(1).max(280).optional(),
      status: z.enum(["sent", "cancelled"]).default("sent"),
    })
  )
  .output(z.object({ id: z.string(), status: z.string() }))
  .handler(async ({ context, input }) => {
    const row = await requireNotification(context, input.id);

    if (!["pending", "failed"].includes(row.status)) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Este aviso ya está cerrado.",
      });
    }

    await context.db
      .update(notification)
      .set({
        failureReason: input.note ?? null,
        sentAt: input.status === "sent" ? new Date() : null,
        status: input.status,
      })
      .where(eq(notification.id, input.id));

    recordAuditEventSafe(context, {
      actionCode: "notification.mark_handled",
      entityType: NOTIFICATION_ENTITY,
      entityId: input.id,
      patientId: row.patientId,
      resultCode: "success",
    });

    return { id: input.id, status: input.status };
  });

/** Vuelve a dejar pendiente un aviso fallido, para reintentarlo. */
const retryProcedure = permissionProcedure(PERMISSIONS.PATIENTS_WRITE)
  .input(z.object({ id: idSchema }))
  .output(z.object({ id: z.string(), status: z.string() }))
  .handler(async ({ context, input }) => {
    const row = await requireNotification(context, input.id);

    if (!["failed", "expired"].includes(row.status)) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Solo se reintentan los avisos fallidos o caducados.",
      });
    }

    await context.db
      .update(notification)
      .set({
        failureReason: null,
        scheduledFor: new Date(),
        status: "pending",
      })
      .where(eq(notification.id, input.id));

    return { id: input.id, status: "pending" };
  });

/** Avisos de un paciente, para la ficha. */
const forPatientProcedure = permissionProcedure(PERMISSIONS.PATIENTS_READ)
  .input(
    z.object({
      patientId: idSchema,
      limit: z.number().int().min(1).max(50).default(10),
    })
  )
  .output(z.object({ items: z.array(notificationSchema) }))
  .handler(async ({ context, input }) => {
    const rows = await context.db
      .select({
        appointmentId: notification.appointmentId,
        attempts: notification.attempts,
        body: notification.body,
        channel: notification.channel,
        createdAt: notification.createdAt,
        failureReason: notification.failureReason,
        firstName: patient.firstName,
        id: notification.id,
        kind: notification.kind,
        lastName1: patient.lastName1,
        patientId: notification.patientId,
        recipient: notification.recipient,
        scheduledFor: notification.scheduledFor,
        sentAt: notification.sentAt,
        status: notification.status,
        subject: notification.subject,
      })
      .from(notification)
      .leftJoin(patient, eq(notification.patientId, patient.id))
      .where(eq(notification.patientId, input.patientId))
      .orderBy(asc(notification.scheduledFor))
      .limit(input.limit);

    return {
      items: rows.map(({ firstName, lastName1, ...row }) => ({
        ...row,
        patientName:
          [firstName, lastName1].filter(Boolean).join(" ") || "Paciente",
        recipient: maskRecipient(row.recipient),
      })),
    };
  });

export interface NotificationsRouter extends Record<string, AnyRouter> {
  forPatient: typeof forPatientProcedure;
  list: typeof listProcedure;
  markHandled: typeof markHandledProcedure;
  retry: typeof retryProcedure;
  revealRecipient: typeof revealRecipientProcedure;
}

export const notificationsRouter: NotificationsRouter = {
  forPatient: forPatientProcedure,
  list: listProcedure,
  markHandled: markHandledProcedure,
  retry: retryProcedure,
  revealRecipient: revealRecipientProcedure,
};
