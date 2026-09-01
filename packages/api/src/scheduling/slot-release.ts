/**
 * Qué pasa con el cupo cuando se cancela la cita que lo ocupaba.
 *
 * Devolverlo siempre al público es tan malo como no devolverlo nunca: una cita
 * que se cancela diez minutos antes deja un hueco que nadie va a alcanzar a
 * tomar, y publicarlo hace que la agenda prometa una disponibilidad falsa —
 * Admisión la ofrece por teléfono y el paciente se presenta a una consulta que
 * ya no existe. Por eso el cupo solo vuelve a la bolsa si de verdad queda
 * tiempo de aprovecharlo y el profesional sigue disponible en esa franja.
 *
 * Módulo puro: la resolución contra base de datos vive en el router.
 */

/** Dos horas: margen razonable para avisar y que alguien alcance a llegar. */
export const DEFAULT_CANCELLATION_LEAD_MINUTES = 120;

export type SlotReleaseAction = "republish" | "retire";

export type SlotReleaseReason =
  | "republished"
  | "already_started"
  | "too_close"
  | "practitioner_unavailable"
  | "schedule_inactive";

export interface SlotReleaseDecision {
  action: SlotReleaseAction;
  /** Texto para el usuario, ya en español: se muestra al cancelar. */
  message: string;
  /** Minutos que faltaban para el cupo en el momento de decidir. */
  minutesUntilSlot: number;
  reason: SlotReleaseReason;
}

export interface SlotReleaseInput {
  /** Minutos de antelación mínimos para que valga la pena republicar. */
  leadMinutes: number;
  now: Date;
  /** `false` si una excepción (vacaciones, incapacidad…) cubre la franja. */
  practitionerAvailable: boolean;
  /** `false` si la parrilla que generó el cupo ya está archivada. */
  scheduleActive: boolean;
  slotStartAt: Date;
}

function minutesBetween(from: Date, to: Date): number {
  return Math.floor((to.getTime() - from.getTime()) / 60_000);
}

/**
 * El cupo se republica solo si se cumplen las cuatro condiciones. Se comprueban
 * de la más concreta a la más general para que el motivo que se le muestra al
 * usuario sea el que de verdad explica la decisión.
 */
export function decideSlotRelease(
  input: SlotReleaseInput
): SlotReleaseDecision {
  const minutesUntilSlot = minutesBetween(input.now, input.slotStartAt);
  const decide = (
    action: SlotReleaseAction,
    reason: SlotReleaseReason,
    message: string
  ): SlotReleaseDecision => ({ action, message, minutesUntilSlot, reason });

  if (minutesUntilSlot <= 0) {
    return decide(
      "retire",
      "already_started",
      "La cita se canceló, pero el cupo no vuelve a la agenda porque su hora ya pasó."
    );
  }

  if (!input.scheduleActive) {
    return decide(
      "retire",
      "schedule_inactive",
      "La cita se canceló. El cupo no vuelve a la agenda porque su parrilla está archivada."
    );
  }

  if (!input.practitionerAvailable) {
    return decide(
      "retire",
      "practitioner_unavailable",
      "La cita se canceló. El cupo no vuelve a la agenda porque el profesional tiene bloqueada esa franja."
    );
  }

  if (minutesUntilSlot < input.leadMinutes) {
    return decide(
      "retire",
      "too_close",
      `La cita se canceló. El cupo no vuelve a la agenda: faltan ${formatLead(minutesUntilSlot)} y la sede exige al menos ${formatLead(input.leadMinutes)} de antelación para reasignarlo.`
    );
  }

  return decide(
    "republish",
    "republished",
    `La cita se canceló y el cupo volvió a quedar disponible: faltan ${formatLead(minutesUntilSlot)}.`
  );
}

/** «135» → «2 h 15 min»; «45» → «45 min». Para mensajes, no para cálculo. */
export function formatLead(minutes: number): string {
  const safe = Math.max(0, minutes);
  const hours = Math.floor(safe / 60);
  const rest = safe % 60;

  if (hours === 0) {
    return `${rest} min`;
  }
  if (rest === 0) {
    return `${hours} h`;
  }
  return `${hours} h ${rest} min`;
}
