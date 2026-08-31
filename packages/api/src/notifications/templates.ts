/**
 * Qué se le dice al paciente y por qué canal.
 *
 * El aviso al paciente no es adorno: la inasistencia baja cuando alguien
 * recuerda su cita, y ese es el número que la agenda por fin sabe medir. Hasta
 * ahora no había ni mensaje ni registro de haberlo intentado.
 *
 * Este módulo redacta; no envía. Separarlo permite probar el texto sin tocar
 * proveedores, y sobre todo permite **guardar el mensaje redactado** en la
 * bandeja: aunque no haya SMS configurado, el mostrador puede leerlo y llamar.
 */

export type NotificationChannel = "sms" | "email" | "whatsapp" | "phone_call";

export type NotificationKind =
  | "appointment_reminder"
  | "appointment_cancelled"
  | "appointment_rescheduled"
  | "waitlist_offer";

export const CHANNEL_LABELS: Record<NotificationChannel, string> = {
  email: "Correo",
  phone_call: "Llamada",
  sms: "SMS",
  whatsapp: "WhatsApp",
};

export const KIND_LABELS: Record<NotificationKind, string> = {
  appointment_cancelled: "Cita cancelada",
  appointment_reminder: "Recordatorio de cita",
  appointment_rescheduled: "Cambio de horario",
  waitlist_offer: "Cupo disponible",
};

export interface NotificationContext {
  appointmentAt: Date;
  patientFirstName: string;
  practitionerName: string | null;
  reason: string | null;
  siteName: string | null;
  specialtyName: string | null;
}

export interface RenderedNotification {
  body: string;
  subject: string;
}

const DATE_FORMAT = new Intl.DateTimeFormat("es-CO", {
  day: "numeric",
  month: "long",
  timeZone: "America/Bogota",
  weekday: "long",
  year: "numeric",
});

/**
 * 24 horas a proposito. El formato de 12 termina en «a. m.», que choca con el
 * punto de la frase y deja «a las 08:00 a. m.. Si no puede…»; recortarlo daba
 * el resultado contrario, «a. m» sin cerrar. En agenda clinica el reloj de 24
 * horas ademas no admite confusion entre las 8 de la manana y las 8 de la
 * noche, que es justo el error que hace perder una cita.
 */
const TIME_FORMAT = new Intl.DateTimeFormat("es-CO", {
  hour: "2-digit",
  hour12: false,
  minute: "2-digit",
  timeZone: "America/Bogota",
});

export function formatAppointmentMoment(value: Date): string {
  return `${DATE_FORMAT.format(value)} a las ${TIME_FORMAT.format(value)}`;
}

/**
 * «de Medicina General con Dr. Peña en Sede Norte», ya con su preposicion.
 *
 * La preposicion va aqui y no en la plantilla: con la especialidad ausente
 * —una cita cancelada ya no tiene cupo del que leerla— un «de» fijo producia
 * «su cita de con Dr. Peña». Devuelve cadena vacia cuando no hay nada que
 * decir, y las plantillas lo insertan tal cual.
 */
function describeAppointment(context: NotificationContext): string {
  const parts = [
    context.specialtyName ? `de ${context.specialtyName}` : null,
    context.practitionerName ? `con ${context.practitionerName}` : null,
    context.siteName ? `en ${context.siteName}` : null,
  ].filter(Boolean);

  return parts.length > 0 ? `${parts.join(" ")} ` : "";
}

/**
 * El SMS se cobra por tramos de 160 caracteres, así que el recordatorio va al
 * grano. El correo puede extenderse; la llamada usa el mismo texto como guion
 * para quien marca.
 */
export function renderNotification(
  kind: NotificationKind,
  context: NotificationContext
): RenderedNotification {
  const cuando = formatAppointmentMoment(context.appointmentAt);
  const detalle = describeAppointment(context);
  const saludo = `Hola ${context.patientFirstName}`;

  if (kind === "appointment_reminder") {
    return {
      body: `${saludo}, le recordamos su cita ${detalle}el ${cuando}. Si no puede asistir, avísenos con anticipación para ofrecer el cupo a otro paciente.`,
      subject: "Recordatorio de su cita",
    };
  }

  if (kind === "appointment_cancelled") {
    return {
      body: `${saludo}, su cita ${detalle}del ${cuando} fue cancelada. Comuníquese con nosotros para reprogramarla.`,
      subject: "Su cita fue cancelada",
    };
  }

  if (kind === "appointment_rescheduled") {
    return {
      body: `${saludo}, el horario de su cita ${detalle}cambió. Su nueva cita es el ${cuando}.`,
      subject: "Cambio en el horario de su cita",
    };
  }

  return {
    body: `${saludo}, se liberó un cupo ${detalle}para el ${cuando}. Si le sirve, confírmenos para asignárselo.`,
    subject: "Hay un cupo disponible para usted",
  };
}

/**
 * Elige el canal según lo que el paciente tenga registrado.
 *
 * La llamada es el respaldo, no el descarte: un paciente sin celular ni correo
 * sigue teniendo derecho a que le avisen, y el mostrador necesita saber que le
 * toca marcar. Devolver `null` habría hecho que esos pacientes desaparecieran
 * silenciosamente de la lista.
 */
export function pickChannel(contact: {
  email: string | null;
  phone: string | null;
}): { channel: NotificationChannel; recipient: string } {
  if (contact.phone) {
    return { channel: "sms", recipient: contact.phone };
  }
  if (contact.email) {
    return { channel: "email", recipient: contact.email };
  }
  return { channel: "phone_call", recipient: "sin dato de contacto" };
}

const HAS_DIGITS = /\d/;

/** «3001234567» → «••• ••• 4567». Para listados y trazas. */
export function maskRecipient(value: string): string {
  const trimmed = value.trim();
  if (trimmed.includes("@")) {
    const [user = "", domain = ""] = trimmed.split("@");
    return `${user.slice(0, 2)}•••@${domain}`;
  }
  /*
   * Lo que no es un contacto —«sin dato de contacto»— se deja tal cual.
   * Enmascararlo producia «••• ••• acto», que no oculta nada y confunde a
   * quien lee la lista de llamadas.
   */
  if (!HAS_DIGITS.test(trimmed) || trimmed.length <= 4) {
    return trimmed;
  }
  return `••• ••• ${trimmed.slice(-4)}`;
}
