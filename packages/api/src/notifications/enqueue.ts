import {
  appointment,
  appointmentType,
  notification,
  patient,
  patientContact,
  practitioner,
  site,
} from "@wellfit-emr/db/schema/clinical";
import { and, eq } from "drizzle-orm";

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
 * Encolar nunca debe tumbar la operación que lo originó: si por lo que sea no
 * se puede crear el aviso, la cita igual quedó agendada y el paciente igual
 * tiene su cupo. Por eso todo va envuelto y el fallo solo se registra.
 */
export async function enqueueNotificationSafe(
  context: Context,
  input: {
    appointmentId: string;
    kind: NotificationKind;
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
      typeName: appointmentType.name,
    })
    .from(appointment)
    .leftJoin(patient, eq(appointment.patientId, patient.id))
    .leftJoin(practitioner, eq(appointment.practitionerId, practitioner.id))
    .leftJoin(site, eq(appointment.siteId, site.id))
    .leftJoin(appointmentType, eq(appointment.typeId, appointmentType.id))
    .where(eq(appointment.id, input.appointmentId))
    .limit(1);

  if (!row) {
    return null;
  }

  /*
   * El recordatorio se programa 24 h antes (o sale de inmediato si la cita es
   * inminente); los demás avisos —cancelación, cambio de horario, cupo
   * liberado— salen ya: informan de algo que acaba de pasar y retrasarlos no
   * tendría ningún sentido.
   */
  const now = new Date();
  let scheduledFor = now;
  if (input.kind === "appointment_reminder") {
    const plan = planReminder(row.appointmentAt, now);
    if (!plan.scheduledFor) {
      return null;
    }
    scheduledFor = plan.scheduledFor;
  }

  /*
   * El contacto propio del paciente primero ("personal"), luego el primario.
   * El canal lo decide pickChannel con lo que haya: teléfono → correo → llamada.
   */
  const contacts = await context.db
    .select({
      contactType: patientContact.contactType,
      email: patientContact.email,
      isPrimary: patientContact.isPrimary,
      phone: patientContact.phone,
    })
    .from(patientContact)
    .where(eq(patientContact.patientId, row.patientId));

  const contact =
    contacts.find((c) => c.contactType === "personal") ??
    contacts.find((c) => c.isPrimary) ??
    contacts.at(0);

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
    // El tipo de cita ocupa el lugar de la especialidad en el mensaje: es lo
    // que el paciente reconoce de su cita en el modelo de main.
    specialtyName: row.typeName,
  });

  const id = crypto.randomUUID();

  await context.db.insert(notification).values({
    appointmentAt: row.appointmentAt,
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
 * Al cancelar o reprogramar una cita, NINGÚN aviso pendiente suyo sigue
 * teniendo sentido: el recordatorio apunta a una hora que ya no existe y el
 * aviso de "nueva hora" queda contradicho por la cancelación posterior. Se
 * anula todo lo pendiente de la cita — se marcan `cancelled`, no se borran:
 * el registro de que se habían programado forma parte de la trazabilidad.
 */
export async function cancelPendingNotificationsSafe(
  context: Context,
  appointmentId: string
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
          eq(notification.status, "pending")
        )
      );
  } catch (error) {
    process.stderr.write(
      `[notifications] no se pudieron anular avisos: ${error instanceof Error ? error.message : String(error)}\n`
    );
  }
}
