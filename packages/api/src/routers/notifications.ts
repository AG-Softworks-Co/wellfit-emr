import type { AnyRouter } from "@orpc/server";
import { ORPCError } from "@orpc/server";
import { notification, patient } from "@wellfit-emr/db/schema/clinical";
import { and, asc, count, eq } from "drizzle-orm";
import { z } from "zod";

import { maskRecipient } from "../notifications/templates";
import { recordAuditEventSafe } from "../security/audit";
import { requirePatientAccess, requireSiteAccess } from "../security/authorize";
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
  /** Enmascarado a propósito: el listado no necesita el número completo. */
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
 * qué hora estará dónde: es dato clínico-administrativo, no una cola técnica.
 */
const listProcedure = permissionProcedure(PERMISSIONS.PATIENTS_READ)
  .input(
    z.object({
      kind: z.string().min(1).optional(),
      limit: z.number().int().min(1).max(200).default(50),
      siteId: idSchema,
      status: z
        .enum(["pending", "sent", "failed", "cancelled", "expired"])
        .optional(),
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
 * Es una acción aparte y auditada precisamente porque expone un dato de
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
      appointmentAt: notification.appointmentAt,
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
  /*
   * Alcance horizontal: reveal/markHandled/retry exponen contacto y texto del
   * aviso — un actor acotado a otra sede no debe alcanzarlos por id.
   */
  await requirePatientAccess(context, row.patientId, "read");
  return row;
}

/**
 * Marca el aviso como atendido a mano.
 *
 * Sin proveedor conectado, este es el camino real: alguien llama al paciente y
 * deja constancia. Registrar quién y cuándo es justo lo que convierte una lista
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

/** Vuelve a dejar pendiente un aviso fallido o caducado, para reintentarlo. */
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

    /*
     * Reencolar un aviso cuya cita ya pasó es un bucle sin salida: el
     * despachador lo vuelve a caducar en el próximo run (appointment_at ya
     * pasó). Si la cita se movió, se genera un aviso nuevo con la nueva hora.
     */
    if (
      row.appointmentAt &&
      row.appointmentAt.getTime() + 15 * 60_000 < Date.now()
    ) {
      throw new ORPCError("BAD_REQUEST", {
        message: "La cita de este aviso ya pasó: no hay nada que reintentar.",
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

    // El reintento mueve el aviso de vuelta a la bandeja activa: queda
    // registrado quién lo pidió, igual que reveal y markHandled.
    recordAuditEventSafe(context, {
      actionCode: "notification.retry",
      entityType: NOTIFICATION_ENTITY,
      entityId: input.id,
      patientId: row.patientId,
      resultCode: "success",
    });

    return { id: input.id, status: "pending" };
  });

/** Avisos de un paciente, para la ficha. */
const forPatientProcedure = permissionProcedure(PERMISSIONS.PATIENTS_READ)
  .input(
    z.object({
      limit: z.number().int().min(1).max(50).default(10),
      patientId: idSchema,
    })
  )
  .output(z.object({ items: z.array(notificationSchema) }))
  .handler(async ({ context, input }) => {
    // Alcance horizontal: un actor con patients.read acotado a otra sede no
    // puede leer los avisos (hora, tipo, texto) de pacientes fuera de su
    // alcance — misma política que los demás listados PHI de main.
    await requirePatientAccess(context, input.patientId, "read");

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
