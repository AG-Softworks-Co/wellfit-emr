/**
 * Ciclo de vida de la referencia y contrarreferencia entre sedes.
 *
 * Una referencia mueve al paciente de una sede a otra. La contrarreferencia es
 * la respuesta clinica que vuelve a quien refirio, y es lo que cierra el
 * circuito: sin ella el medico de origen nunca sabe que paso con su paciente.
 *
 * Logica pura, sin base de datos, siguiendo el idioma del repositorio
 * (`scheduling/appointment-lifecycle.ts`).
 */

export const REFERRAL_STATUSES = [
  "enviada",
  "aceptada",
  "rechazada",
  "atendida",
  "contrarreferida",
  "anulada",
] as const;

export type ReferralStatus = (typeof REFERRAL_STATUSES)[number];

export const REFERRAL_PRIORITIES = [
  "emergencia",
  "urgente",
  "programada",
] as const;

export type ReferralPriority = (typeof REFERRAL_PRIORITIES)[number];

/**
 * Transiciones validas.
 *
 * `rechazada` y `anulada` son terminales: una referencia rechazada no se
 * reabre, se emite una nueva — asi la traza conserva quien rechazo y por que.
 * `contrarreferida` tambien lo es: es el cierre del circuito.
 */
export const REFERRAL_TRANSITIONS: Readonly<
  Record<ReferralStatus, readonly ReferralStatus[]>
> = {
  enviada: ["aceptada", "rechazada", "anulada"],
  aceptada: ["atendida", "anulada"],
  rechazada: [],
  atendida: ["contrarreferida"],
  contrarreferida: [],
  anulada: [],
};

export function isReferralStatus(value: string): value is ReferralStatus {
  return (REFERRAL_STATUSES as readonly string[]).includes(value);
}

export function isReferralPriority(value: string): value is ReferralPriority {
  return (REFERRAL_PRIORITIES as readonly string[]).includes(value);
}

export function canTransitionReferral(
  from: ReferralStatus,
  to: ReferralStatus
): boolean {
  return REFERRAL_TRANSITIONS[from].includes(to);
}

const REFERRAL_STATUS_LABELS: Readonly<Record<ReferralStatus, string>> = {
  aceptada: "Aceptada",
  anulada: "Anulada",
  atendida: "Atendida",
  contrarreferida: "Contrarreferida",
  enviada: "Enviada",
  rechazada: "Rechazada",
};

const REFERRAL_PRIORITY_LABELS: Readonly<Record<ReferralPriority, string>> = {
  emergencia: "Emergencia",
  programada: "Programada",
  urgente: "Urgente",
};

/** Etiqueta en español: los códigos crudos nunca llegan al usuario. */
export function referralStatusLabel(status: ReferralStatus): string {
  return REFERRAL_STATUS_LABELS[status];
}

export function referralPriorityLabel(priority: ReferralPriority): string {
  return REFERRAL_PRIORITY_LABELS[priority];
}

/** Estados en los que la referencia sigue esperando algo de alguien. */
export function isReferralOpen(status: ReferralStatus): boolean {
  return status === "enviada" || status === "aceptada" || status === "atendida";
}

export interface ReferralTransitionInput {
  from: ReferralStatus;
  to: ReferralStatus;
}

export interface ReferralTransitionError {
  code: "SAME_STATUS" | "TERMINAL_STATUS" | "INVALID_TRANSITION";
  message: string;
}

/**
 * Valida un cambio de estado y devuelve el error listo para el usuario.
 *
 * Devolver el mensaje en vez de lanzarlo deja la decision al llamador: el
 * router lo convierte en `CONFLICT`, la UI lo puede mostrar sin traducir
 * codigos.
 */
export function validateReferralTransition(
  input: ReferralTransitionInput
): ReferralTransitionError | null {
  const { from, to } = input;

  if (from === to) {
    return {
      code: "SAME_STATUS",
      message: `La referencia ya está ${referralStatusLabel(from).toLowerCase()}.`,
    };
  }

  if (REFERRAL_TRANSITIONS[from].length === 0) {
    return {
      code: "TERMINAL_STATUS",
      message: `Una referencia ${referralStatusLabel(from).toLowerCase()} no admite más cambios. Emita una nueva referencia.`,
    };
  }

  if (!canTransitionReferral(from, to)) {
    return {
      code: "INVALID_TRANSITION",
      message: `No se puede pasar de ${referralStatusLabel(from).toLowerCase()} a ${referralStatusLabel(to).toLowerCase()}.`,
    };
  }

  return null;
}

export interface ReferralRouteInput {
  destinationSiteId: string;
  originSiteId: string;
}

/**
 * Una referencia cruza sedes por definicion. Referir a la propia sede es una
 * interconsulta —que el producto ya modela dentro de la atencion— y aceptarla
 * aqui produciria bandejas donde origen y destino son el mismo servicio.
 */
export function validateReferralRoute(
  input: ReferralRouteInput
): { code: "SAME_SITE"; message: string } | null {
  if (input.originSiteId === input.destinationSiteId) {
    return {
      code: "SAME_SITE",
      message:
        "El destino debe ser una sede distinta. Para derivar dentro de la misma sede use una interconsulta.",
    };
  }
  return null;
}

/** Acciones disponibles para un estado, en el orden en que se ofrecen. */
export function availableReferralActions(
  status: ReferralStatus
): ReferralStatus[] {
  return [...REFERRAL_TRANSITIONS[status]];
}
