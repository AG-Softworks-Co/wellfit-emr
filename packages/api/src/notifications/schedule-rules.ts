/**
 * Cuándo toca avisar, y cuándo ya no vale la pena.
 *
 * Un recordatorio que llega después de la cita es peor que ninguno: molesta al
 * paciente y ensucia el registro de lo que sí se intentó. Y mandar dos avisos
 * de la misma cita el mismo día es la forma más rápida de que la gente empiece
 * a ignorarlos.
 *
 * Módulo puro: quien lee la bandeja y llama al proveedor es el job.
 */

/** Un día antes: da margen para reprogramar y el cupo aún se puede reasignar. */
export const DEFAULT_REMINDER_LEAD_HOURS = 24;

/**
 * Pasada la hora de la cita el aviso ya no sirve. Se deja un margen corto por
 * si el despachador se retrasa unos minutos.
 */
export const REMINDER_GRACE_MINUTES = 15;

export type NotificationStatus =
  | "pending"
  | "sent"
  | "failed"
  | "cancelled"
  | "expired";

export interface ReminderPlan {
  reason: string;
  /** `null` si la cita es tan próxima que no hay nada que programar. */
  scheduledFor: Date | null;
}

/**
 * Momento en que debe salir el recordatorio.
 *
 * Si la cita es dentro de menos del margen —alguien agenda para dentro de dos
 * horas— el recordatorio sale de inmediato en vez de programarse para un
 * instante ya pasado, que nunca se dispararía.
 */
export function planReminder(
  appointmentAt: Date,
  now: Date,
  leadHours: number = DEFAULT_REMINDER_LEAD_HOURS
): ReminderPlan {
  if (appointmentAt.getTime() <= now.getTime()) {
    return {
      reason: "La cita ya pasó: no se programa recordatorio.",
      scheduledFor: null,
    };
  }

  const target = new Date(appointmentAt.getTime() - leadHours * 3_600_000);

  if (target.getTime() <= now.getTime()) {
    return {
      reason: `La cita es en menos de ${leadHours} h: el recordatorio sale de inmediato.`,
      scheduledFor: now,
    };
  }

  return {
    reason: `Se enviará ${leadHours} h antes de la cita.`,
    scheduledFor: target,
  };
}

export interface PendingNotification {
  appointmentAt: Date | null;
  id: string;
  scheduledFor: Date;
  status: string;
}

/** Está pendiente y ya le llegó la hora. */
export function isDue(notification: PendingNotification, now: Date): boolean {
  return (
    notification.status === "pending" &&
    notification.scheduledFor.getTime() <= now.getTime()
  );
}

/**
 * El aviso perdió su razón de ser porque la cita ya ocurrió. Se marca
 * `expired`, no `failed`: nada falló, simplemente dejó de tener sentido, y
 * mezclarlos haría que el indicador de errores del canal mintiera.
 */
export function isExpired(
  notification: PendingNotification,
  now: Date
): boolean {
  if (!notification.appointmentAt) {
    return false;
  }
  return (
    notification.appointmentAt.getTime() + REMINDER_GRACE_MINUTES * 60_000 <
    now.getTime()
  );
}

export interface DispatchDecision {
  dispatch: PendingNotification[];
  expire: PendingNotification[];
}

/** Reparte la bandeja en lo que se manda y lo que se deja caducar. */
export function selectForDispatch<T extends PendingNotification>(
  notifications: readonly T[],
  now: Date
): { dispatch: T[]; expire: T[] } {
  const decision: { dispatch: T[]; expire: T[] } = {
    dispatch: [],
    expire: [],
  };

  for (const notification of notifications) {
    if (notification.status !== "pending") {
      continue;
    }
    if (isExpired(notification, now)) {
      decision.expire.push(notification);
      continue;
    }
    if (isDue(notification, now)) {
      decision.dispatch.push(notification);
    }
  }

  return decision;
}
