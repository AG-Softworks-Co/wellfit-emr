import { describe, expect, test } from "bun:test";

import {
  type BookingClash,
  type BookingContext,
  isBookingError,
  overlaps,
  validateBooking,
} from "./extemporaneous-booking";

function context(overrides: Partial<BookingContext> = {}): BookingContext {
  return {
    clashes: [],
    matchesPublishedSlot: true,
    reason: null,
    ...overrides,
  };
}

function clash(whose: BookingClash["whose"], at = "2027-03-15T09:00:00.000Z") {
  return { appointmentId: "other", scheduledAt: new Date(at), whose };
}

describe("una cita que sale de la parrilla", () => {
  test("se registra sin declarar nada", () => {
    const result = validateBooking(context());
    expect(result).toEqual({ origin: "grid", reason: null });
  });

  test("no admite motivo, porque no es un registro fuera de parrilla", () => {
    /*
      Si se aceptara, esta cita contaria como extemporanea y ensuciaria la
      unica medida que dice cuanta agenda se lleva por fuera del sistema.
    */
    const result = validateBooking(context({ reason: "TELEFONO" }));
    expect(isBookingError(result) && result.code).toBe("REASON_NOT_NEEDED");
  });
});

describe("una cita fuera de la parrilla", () => {
  test("sin motivo se rechaza, y el mensaje ofrece las dos salidas", () => {
    const result = validateBooking(context({ matchesPublishedSlot: false }));
    expect(isBookingError(result) && result.code).toBe("REASON_REQUIRED");
    // Quien esperaba encontrar cupo tiene que poder darse cuenta de que el
    // error no es suyo: puede que la parrilla no este publicada.
    expect(isBookingError(result) && result.message).toContain(
      "revise la agenda"
    );
  });

  test("con motivo tipificado se registra, y queda marcada como tal", () => {
    const result = validateBooking(
      context({ matchesPublishedSlot: false, reason: "MOSTRADOR" })
    );
    expect(result).toEqual({ origin: "extemporaneous", reason: "MOSTRADOR" });
  });

  test("un motivo inventado no vale", () => {
    // Si valiera cualquier cadena, el campo seria una nota libre y los
    // indicadores no podrian agrupar nada.
    const result = validateBooking(
      context({ matchesPublishedSlot: false, reason: "porque sí" })
    );
    expect(isBookingError(result) && result.code).toBe("REASON_NOT_RECOGNIZED");
  });
});

describe("ningún motivo legitima pisar a otro paciente", () => {
  test("el cruce con el profesional se rechaza aunque venga justificado", () => {
    /*
      Es la comprobacion que sostiene el diseño entero. El motivo legitima
      estar fuera de la parrilla, no ocupar a un profesional que ya esta
      ocupado. Si esto pasara, la puerta seguiria rodeando la agenda con un
      papel de permiso.
    */
    const result = validateBooking(
      context({
        clashes: [clash("practitioner")],
        matchesPublishedSlot: false,
        reason: "TELEFONO",
      })
    );
    expect(isBookingError(result) && result.code).toBe("PRACTITIONER_CLASH");
  });

  test("también dentro de la parrilla", () => {
    const result = validateBooking(
      context({ clashes: [clash("practitioner")] })
    );
    expect(isBookingError(result) && result.code).toBe("PRACTITIONER_CLASH");
  });

  test("el cruce se comprueba antes que la falta de motivo", () => {
    /*
      Al reves, a quien intenta citar encima de otro paciente se le contestaria
      «falta el motivo» y lo daria por un tramite: pondria uno y volveria a
      intentarlo.
    */
    const result = validateBooking(
      context({ clashes: [clash("practitioner")], matchesPublishedSlot: false })
    );
    expect(isBookingError(result) && result.code).toBe("PRACTITIONER_CLASH");
  });

  test("el cruce del paciente también se rechaza, y se nombra a quién", () => {
    const result = validateBooking(
      context({ clashes: [clash("patient")], matchesPublishedSlot: false })
    );
    expect(isBookingError(result) && result.code).toBe("PATIENT_CLASH");
    expect(isBookingError(result) && result.message).toContain("El paciente");
  });

  test("el del profesional pesa más que el del paciente", () => {
    // Los dos son error; se nombra primero el que afecta a la agenda de otros.
    const result = validateBooking(
      context({ clashes: [clash("patient"), clash("practitioner")] })
    );
    expect(isBookingError(result) && result.code).toBe("PRACTITIONER_CLASH");
  });
});

describe("solaparse no es tocarse", () => {
  const at = (iso: string, durationMinutes = 30) => ({
    durationMinutes,
    scheduledAt: new Date(iso),
  });

  test("dos citas consecutivas no se solapan", () => {
    /*
      Rechazarlas dejaria media agenda sin poder llenarse: una parrilla de
      citas de 30 minutos es exactamente una cadena de citas que se tocan.
    */
    expect(
      overlaps(at("2027-03-15T09:00:00Z"), at("2027-03-15T09:30:00Z"))
    ).toBe(false);
  });

  test("un minuto de invasión ya es solape", () => {
    expect(
      overlaps(at("2027-03-15T09:00:00Z"), at("2027-03-15T09:29:00Z"))
    ).toBe(true);
  });

  test("una cita larga se traga a una corta que empieza después", () => {
    expect(
      overlaps(at("2027-03-15T09:00:00Z", 120), at("2027-03-15T10:00:00Z"))
    ).toBe(true);
  });

  test("y el solape se mira en los dos sentidos", () => {
    expect(
      overlaps(at("2027-03-15T10:00:00Z"), at("2027-03-15T09:00:00Z", 120))
    ).toBe(true);
  });
});
