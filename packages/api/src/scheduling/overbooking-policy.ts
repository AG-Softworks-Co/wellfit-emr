/**
 * Cuándo se puede abrir un sobrecupo.
 *
 * El sobrecupo excede a propósito la capacidad de una agenda, así que no puede
 * ser una puerta abierta: sin tope, un mostrador con presión acaba metiendo
 * ocho pacientes en una mañana de seis y la consulta se desborda. Y hay franjas
 * donde no cabe ninguno — el profesional está de vacaciones, o la parrilla es
 * de un quirófano cuya capacidad es física y no se negocia.
 *
 * Módulo puro: quien consulta la base y arma el `OverbookingContext` es el
 * router.
 */

/** Dos por día y profesional: absorbe urgencias sin desfondar la agenda. */
export const DEFAULT_MAX_OVERBOOKINGS_PER_DAY = 2;

export type OverbookingRefusalReason =
  | "no_schedule"
  | "practitioner_blocked"
  | "schedule_forbids"
  | "daily_cap_reached"
  | "patient_overlap";

export interface OverbookingContext {
  /** Sobrecupos que ese profesional ya tiene ese día. */
  existingOverbookingsToday: number;
  /** Tope de sobrecupos por día para esa parrilla. */
  maxPerDay: number;
  /** `true` si el paciente ya tiene otra cita que se cruza. */
  patientHasOverlap: boolean;
  /** `true` si una excepción vigente cubre la franja pedida. */
  practitionerBlocked: boolean;
  /** `false` cuando la parrilla tiene el sobrecupo cerrado. */
  scheduleAllowsOverbooking: boolean;
  /** `false` si el profesional no tiene parrilla ese día en esa sede. */
  scheduleExists: boolean;
}

export interface OverbookingDecision {
  allowed: boolean;
  /** Texto ya en español, listo para mostrar. */
  message: string;
  reason: OverbookingRefusalReason | "allowed";
}

const REFUSALS: Record<OverbookingRefusalReason, string> = {
  no_schedule:
    "El profesional no tiene agenda ese día en esta sede. Un sobrecupo se abre sobre una jornada existente, no sobre un día libre.",
  practitioner_blocked:
    "El profesional tiene bloqueada esa franja (ausencia, vacaciones o jornada no laboral). Levante el bloqueo o elija otra hora.",
  schedule_forbids:
    "Esta parrilla no admite sobrecupo. Si la capacidad puede ampliarse, actívelo en Disponibilidad; si es una capacidad física, no debe ampliarse.",
  daily_cap_reached:
    "El profesional ya alcanzó el máximo de sobrecupos para ese día.",
  patient_overlap:
    "El paciente ya tiene otra cita que se cruza con ese horario.",
};

/**
 * Se comprueba de lo más determinante a lo más circunstancial: de nada sirve
 * decir «alcanzó el tope» si además el profesional ese día no trabaja.
 */
export function evaluateOverbooking(
  context: OverbookingContext
): OverbookingDecision {
  const refuse = (reason: OverbookingRefusalReason): OverbookingDecision => ({
    allowed: false,
    message: REFUSALS[reason],
    reason,
  });

  if (context.patientHasOverlap) {
    return refuse("patient_overlap");
  }
  if (!context.scheduleExists) {
    return refuse("no_schedule");
  }
  if (context.practitionerBlocked) {
    return refuse("practitioner_blocked");
  }
  if (!context.scheduleAllowsOverbooking) {
    return refuse("schedule_forbids");
  }
  if (context.existingOverbookingsToday >= context.maxPerDay) {
    return {
      allowed: false,
      message: `${REFUSALS.daily_cap_reached} Lleva ${context.existingOverbookingsToday} de ${context.maxPerDay}.`,
      reason: "daily_cap_reached",
    };
  }

  return {
    allowed: true,
    message: `Sobrecupo permitido: sería el ${context.existingOverbookingsToday + 1} de ${context.maxPerDay} de ese día.`,
    reason: "allowed",
  };
}
