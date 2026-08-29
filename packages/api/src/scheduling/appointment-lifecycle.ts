/**
 * Reglas del ciclo de vida de la cita (Admisión).
 * Lógica pura: el router la usa antes de tocar la base de datos.
 */

import { rangesOverlap } from "./slot-generation";

/**
 * Transiciones permitidas del estado de la cita. `cancelled` se maneja en
 * `appointments.cancel` porque además libera el cupo de la agenda.
 */
export const APPOINTMENT_TRANSITIONS: Record<string, readonly string[]> = {
  scheduled: ["confirmed", "arrived", "no-show"],
  confirmed: ["arrived", "no-show"],
  arrived: ["completed"],
  completed: [],
  cancelled: [],
  "no-show": [],
};

export function canTransitionAppointment(from: string, to: string): boolean {
  return (APPOINTMENT_TRANSITIONS[from] ?? []).includes(to);
}

export interface ScheduledAppointment {
  durationMinutes: number;
  id: string;
  scheduledAt: Date;
}

/**
 * `true` si el paciente ya tiene una cita activa que se cruza con el horario
 * pedido. `excludeAppointmentId` permite reprogramar la propia cita.
 */
export function patientHasOverlap(
  existing: readonly ScheduledAppointment[],
  startAt: Date,
  durationMinutes: number,
  excludeAppointmentId?: string
): boolean {
  const end = new Date(startAt.getTime() + durationMinutes * 60_000);

  return existing.some((row) => {
    if (excludeAppointmentId && row.id === excludeAppointmentId) {
      return false;
    }
    const rowEnd = new Date(
      row.scheduledAt.getTime() + row.durationMinutes * 60_000
    );
    return rangesOverlap(startAt, end, row.scheduledAt, rowEnd);
  });
}
