/**
 * Cuándo una cita puede darse por no asistida.
 *
 * Marcar la inasistencia a mano tiene dos problemas: se olvida —y entonces la
 * agenda de ayer queda llena de citas «programadas» que nunca ocurrieron, y el
 * indicador de inasistencia miente— o se hace demasiado pronto, sobre un
 * paciente que venía en camino.
 *
 * La regla es deliberadamente conservadora: solo se marcan citas cuya hora pasó
 * hace un margen prudente, que nadie marcó como llegado, y que no llegaron a
 * abrir atención. Una cita en la que el paciente sí se presentó nunca se toca,
 * aunque se haya quedado en `checked-in` por descuido: eso lo resuelve una
 * persona, porque el paciente estuvo.
 *
 * Módulo puro: quien lee y escribe es el router.
 */

/** Cuatro horas: la jornada acabó y el paciente no llegó. */
export const DEFAULT_NO_SHOW_GRACE_MINUTES = 240;

export interface NoShowCandidate {
  durationMinutes: number;
  encounterId: string | null;
  id: string;
  scheduledAt: Date;
  status: string;
}

/** Solo estas dos: la cita se dio y el paciente nunca se anunció. */
const MARKABLE_STATUSES = new Set(["scheduled", "confirmed"]);

export function isNoShow(
  appointment: NoShowCandidate,
  now: Date,
  graceMinutes: number = DEFAULT_NO_SHOW_GRACE_MINUTES
): boolean {
  if (!MARKABLE_STATUSES.has(appointment.status)) {
    return false;
  }

  /*
   * Si hay atencion abierta el paciente estuvo, aunque nadie moviera la cita a
   * «en sala». Marcarla como inasistencia seria registrar un dato falso sobre
   * una persona que si fue atendida.
   */
  if (appointment.encounterId) {
    return false;
  }

  const endsAt =
    appointment.scheduledAt.getTime() + appointment.durationMinutes * 60_000;

  return now.getTime() - endsAt >= graceMinutes * 60_000;
}

export function selectNoShowAppointments(
  appointments: readonly NoShowCandidate[],
  now: Date,
  graceMinutes: number = DEFAULT_NO_SHOW_GRACE_MINUTES
): NoShowCandidate[] {
  return appointments.filter((row) => isNoShow(row, now, graceMinutes));
}
