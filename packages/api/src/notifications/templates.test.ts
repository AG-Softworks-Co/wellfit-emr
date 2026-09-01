import { describe, expect, test } from "bun:test";

import {
  formatAppointmentMoment,
  maskRecipient,
  type NotificationContext,
  pickChannel,
  renderNotification,
} from "./templates";

const CITA = new Date("2026-10-05T14:00:00.000Z"); // 09:00 en Bogotá

function context(
  overrides: Partial<NotificationContext> = {}
): NotificationContext {
  return {
    appointmentAt: CITA,
    patientFirstName: "Marta",
    practitionerName: "Dr. Andrés Peña",
    reason: "Control de hipertensión",
    siteName: "Hospital Guillermo Kaelin de la Fuente",
    specialtyName: "Medicina General",
    ...overrides,
  };
}

describe("formatAppointmentMoment", () => {
  /** El paciente lee hora de Colombia, no UTC. */
  test("usa la zona de Bogotá", () => {
    expect(formatAppointmentMoment(CITA)).toContain("09:00");
  });

  /** El de 12 h arrastraba «a. m.» y chocaba con el punto de la frase. */
  test("usa reloj de 24 horas y no arrastra puntos", () => {
    const texto = formatAppointmentMoment(CITA);
    expect(texto).not.toContain("..");
    expect(texto).not.toContain("m.");
    expect(texto).toContain("a las 09:00");
  });

  test("incluye día de la semana y fecha larga", () => {
    const texto = formatAppointmentMoment(CITA);
    expect(texto).toContain("octubre");
    expect(texto).toContain("2026");
  });
});

describe("renderNotification", () => {
  test("el recordatorio nombra al paciente, el detalle y la hora", () => {
    const { body, subject } = renderNotification(
      "appointment_reminder",
      context()
    );
    expect(subject).toContain("Recordatorio");
    expect(body).toContain("Marta");
    expect(body).toContain("Medicina General");
    expect(body).toContain("Dr. Andrés Peña");
    expect(body).toContain("Hospital Guillermo Kaelin de la Fuente");
    expect(body).toContain("09:00");
  });

  /** El recordatorio pide aviso para poder reasignar el cupo. */
  test("el recordatorio invita a avisar si no puede asistir", () => {
    const { body } = renderNotification("appointment_reminder", context());
    expect(body).toContain("avísenos");
  });

  test("la cancelación invita a reprogramar", () => {
    const { body, subject } = renderNotification(
      "appointment_cancelled",
      context()
    );
    expect(subject).toContain("cancelada");
    expect(body).toContain("reprogramarla");
  });

  test("el cambio de horario da la nueva fecha", () => {
    const { body } = renderNotification("appointment_rescheduled", context());
    expect(body).toContain("nueva cita");
    expect(body).toContain("octubre");
  });

  test("la oferta de cupo pide confirmación", () => {
    const { body } = renderNotification("waitlist_offer", context());
    expect(body).toContain("liberó un cupo");
    expect(body).toContain("confírmenos");
  });

  /** Sin datos no se escriben huecos ni «null» en el mensaje. */
  test("omite limpiamente lo que falta", () => {
    const { body } = renderNotification(
      "appointment_reminder",
      context({
        practitionerName: null,
        siteName: null,
        specialtyName: null,
      })
    );
    expect(body).not.toContain("null");
    expect(body).not.toContain("undefined");
    expect(body).not.toContain("  ");
    expect(body).toContain("Marta");
  });

  /**
   * Una cita cancelada ya no tiene cupo del que leer la especialidad. Con un
   * «de» fijo el mensaje decia «su cita de con Dr. Peña».
   */
  test("sin especialidad no encadena «de con»", () => {
    const { body } = renderNotification(
      "appointment_cancelled",
      context({ specialtyName: null })
    );
    expect(body).not.toContain("de con");
    expect(body).toContain("su cita con Dr. Andrés Peña");
  });

  test("sin ningún detalle la frase sigue cerrando bien", () => {
    const { body } = renderNotification(
      "appointment_reminder",
      context({
        practitionerName: null,
        siteName: null,
        specialtyName: null,
      })
    );
    expect(body).toContain("su cita el lunes");
  });

  test("el recordatorio cabe en dos SMS", () => {
    const { body } = renderNotification("appointment_reminder", context());
    expect(body.length).toBeLessThan(320);
  });
});

describe("pickChannel", () => {
  test("prefiere el celular", () => {
    expect(pickChannel({ email: "a@b.co", phone: "3001234567" })).toEqual({
      channel: "sms",
      recipient: "3001234567",
    });
  });

  test("usa el correo si no hay celular", () => {
    expect(pickChannel({ email: "a@b.co", phone: null }).channel).toBe("email");
  });

  /**
   * Un paciente sin datos no debe desaparecer de la lista: alguien tiene que
   * marcarle.
   */
  test("sin datos de contacto cae en llamada, no en nada", () => {
    const result = pickChannel({ email: null, phone: null });
    expect(result.channel).toBe("phone_call");
    expect(result.recipient).toContain("sin dato");
  });
});

describe("maskRecipient", () => {
  test("enmascara el celular dejando los últimos cuatro", () => {
    expect(maskRecipient("3001234567")).toBe("••• ••• 4567");
  });

  test("enmascara el correo conservando el dominio", () => {
    expect(maskRecipient("marta.quiroga@correo.com")).toBe("ma•••@correo.com");
  });

  test("un valor muy corto se deja como está", () => {
    expect(maskRecipient("123")).toBe("123");
  });

  /** «••• ••• acto» no ocultaba nada y confundía la lista de llamadas. */
  test("el marcador de «sin contacto» no se enmascara", () => {
    expect(maskRecipient("sin dato de contacto")).toBe("sin dato de contacto");
  });
});
