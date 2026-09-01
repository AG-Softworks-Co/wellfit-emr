/**
 * Semántica de offering/capacity/assignment para parrillas IBT.
 * OFFERING = service_unit + specialty · CAPACITY = slot · ASSIGNMENT = practitioner al reservar.
 */

/** Especialidades que exigen médico de cabecera al confirmar la cita (DEC-18-06). */
export const PRIMARY_CARE_SPECIALTY_CODES = new Set(["MEDFAM"]);

export function isServiceLevelSchedule(
  practitionerId: string | null | undefined
): boolean {
  return !practitionerId;
}

export function requiresPractitionerAtBooking(
  specialtyCode: string | null | undefined
): boolean {
  if (!specialtyCode) {
    return false;
  }
  return PRIMARY_CARE_SPECIALTY_CODES.has(specialtyCode);
}

/**
 * Practitioner efectivo al reservar: slot nominado, input del operador, o error.
 */
export function resolveBookingPractitionerId(input: {
  slotPractitionerId: string | null | undefined;
  requestedPractitionerId?: string | null;
  specialtyCode: string | null | undefined;
}): string {
  const resolved =
    input.slotPractitionerId ?? input.requestedPractitionerId ?? null;

  if (requiresPractitionerAtBooking(input.specialtyCode) && !resolved) {
    throw new Error("PRIMARY_CARE_PRACTITIONER_REQUIRED");
  }

  if (isServiceLevelSchedule(input.slotPractitionerId) && !resolved) {
    throw new Error("SERVICE_LEVEL_PRACTITIONER_REQUIRED");
  }

  if (!resolved) {
    throw new Error("PRACTITIONER_REQUIRED");
  }

  return resolved;
}

export function bookingPractitionerErrorMessage(code: string): string {
  switch (code) {
    case "PRIMARY_CARE_PRACTITIONER_REQUIRED":
      return "Medicina familiar requiere seleccionar el profesional de cabecera antes de confirmar.";
    case "SERVICE_LEVEL_PRACTITIONER_REQUIRED":
      return "Este cupo es del servicio: seleccione el profesional que atenderá antes de confirmar.";
    default:
      return "Seleccione el profesional que atenderá la cita.";
  }
}

/**
 * Practitioner efectivo al reprogramar.
 *
 * El cupo destino manda cuando esta nominado. Si es service-level su
 * `practitionerId` es null, y reprogramar no puede dejar la cita sin
 * profesional: se conserva el que ya tenia. Solo cuando no hay ninguno de los
 * dos se exige que el operador elija.
 */
export function resolveReschedulePractitionerId(input: {
  slotPractitionerId: string | null | undefined;
  currentPractitionerId: string | null | undefined;
  requestedPractitionerId?: string | null;
  specialtyCode: string | null | undefined;
}): string {
  return resolveBookingPractitionerId({
    slotPractitionerId: input.slotPractitionerId,
    requestedPractitionerId:
      input.requestedPractitionerId ?? input.currentPractitionerId,
    specialtyCode: input.specialtyCode,
  });
}
