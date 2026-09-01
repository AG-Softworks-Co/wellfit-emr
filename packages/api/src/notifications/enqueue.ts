import {
  appointment,
  notification,
  patient,
  patientContact,
  practitioner,
  site,
} from "@ibt-his-platform/db/schema/clinical";
import { availabilitySlot } from "@ibt-his-platform/db/schema/scheduling";
import { and, eq, inArray } from "drizzle-orm";

import type { Context } from "../context";
import { planReminder } from "./schedule-rules";
import {
  type NotificationKind,
  pickChannel,
  renderNotification,
} from "./templates";

/**
 * Deja el aviso redactado en la bandeja.
 *
 * Encolar nunca debe tumbar la operacion que lo origino: si por lo que sea no
 * se puede crear el aviso, la cita igual quedo agendada y el paciente igual
 * tiene su cupo. Por eso todo va envuelto y el fallo solo se registra.
 */
export async function enqueueNotificationSafe(
  context: Context,
  input: {
    appointmentId: string;
    kind: NotificationKind;
    /** Momento en que debe salir; por defecto, ya. */
    scheduledFor?: Date;
  }
): Promise<string | null> {
  try {
    return await enqueueNotification(context, input);
  } catch (error) {
    process.stderr.write(
      `[notifications] no se pudo encolar ${input.kind}: ${error instanceof Error ? error.message : String(error)}\n`
    );
    return null;
  }
}

async function enqueueNotification(
  context: Context,
  input: {
    appointmentId: string;
    kind: NotificationKind;
    scheduledFor?: Date;
  }
): Promise<string | null> {
  const [row] = await context.db
    .select({
      appointmentAt: appointment.scheduledAt,
      patientFirstName: patient.firstName,
      patientId: appointment.patientId,
      practitionerName: practitioner.fullName,
      reason: appointment.reason,
      siteId: appointment.siteId,
      siteName: site.name,
      specialtyName: availabilitySlot.specialtyName,
    })
    .from(appointment)
    .leftJoin(patient, eq(appointment.patientId, patient.id))
    .leftJoin(practitioner, eq(appointment.practitionerId, practitioner.id))
    .leftJoin(site, eq(appointment.siteId, site.id))
    .leftJoin(
      availabilitySlot,
      eq(availabilitySlot.appointmentId, appointment.id)
    )
    .where(eq(appointment.id, input.appointmentId))
    .limit(1);

  if (!row) {
    return null;
  }

  /*
   * El recordatorio se programa; los demas avisos —cancelacion, cambio de
   * horario, cupo liberado— salen ya: informan de algo que acaba de pasar y
   * retrasarlos no tendria ningun sentido.
   */
  const now = new Date();
  let scheduledFor = input.scheduledFor ?? now;
  if (input.kind === "appointment_reminder" && !input.scheduledFor) {
    const plan = planReminder(row.appointmentAt, now);
    if (!plan.scheduledFor) {
      return null;
    }
    scheduledFor = plan.scheduledFor;
  }

  const [contact] = await context.db
    .select({ email: patientContact.email, phone: patientContact.phone })
    .from(patientContact)
    .where(
      and(
        eq(patientContact.patientId, row.patientId),
        eq(patientContact.contactType, "self")
      )
    )
    .limit(1);

  const { channel, recipient } = pickChannel({
    email: contact?.email ?? null,
    phone: contact?.phone ?? null,
  });

  const rendered = renderNotification(input.kind, {
    appointmentAt: row.appointmentAt,
    patientFirstName: row.patientFirstName ?? "paciente",
    practitionerName: row.practitionerName,
    reason: row.reason,
    siteName: row.siteName,
    specialtyName: row.specialtyName,
  });

  const id = crypto.randomUUID();

  await context.db.insert(notification).values({
    appointmentId: input.appointmentId,
    body: rendered.body,
    channel,
    createdBy: context.session?.user?.id ?? null,
    id,
    kind: input.kind,
    patientId: row.patientId,
    recipient,
    scheduledFor,
    siteId: row.siteId,
    status: "pending",
    subject: rendered.subject,
  });

  return id;
}

/**
 * Anula los avisos que ya no aplican para una cita.
 *
 * Al cancelar una cita, su recordatorio deja de tener sentido: mandarlo seria
 * decirle al paciente que asista a algo que ya no existe. Se marcan
 * `cancelled`, no se borran: el registro de que se habia programado forma parte
 * de la trazabilidad.
 */
export async function cancelPendingNotificationsSafe(
  context: Context,
  appointmentId: string,
  kinds: readonly NotificationKind[] = ["appointment_reminder"]
): Promise<void> {
  try {
    await context.db
      .update(notification)
      .set({
        failureReason: "La cita cambió y el aviso dejó de aplicar.",
        status: "cancelled",
      })
      .where(
        and(
          eq(notification.appointmentId, appointmentId),
          eq(notification.status, "pending"),
          inArray(notification.kind, [...kinds])
        )
      );
  } catch (error) {
    process.stderr.write(
      `[notifications] no se pudieron anular avisos: ${error instanceof Error ? error.message : String(error)}\n`
    );
  }
}
