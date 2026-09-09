/**
 * De quien es la agenda que se esta pidiendo.
 *
 * Hasta ahora `practitionerId` era un **filtro que mandaba el cliente**: quien
 * lo omitia recibia la sede entera y quien ponia el identificador de otro
 * recibia la agenda de otro, con nombre de paciente incluido. Se comprobo el 8
 * de septiembre de 2026: una medica pidio la agenda de una companera y el
 * servidor se la dio.
 *
 * Un filtro parte de «todo» y reduce; una asignacion parte de «lo mio». Se
 * parecen en la pantalla y son sistemas opuestos: con filtro, olvidarse de
 * filtrar enseña la agenda de otro, y el valor por defecto —no decir de quien—
 * es el peor de todos.
 *
 * Aqui se decide **en el servidor**. Quien solo tiene agenda propia recibe la
 * suya la pida o no; pedir la de otro se rechaza en vez de atenderse.
 *
 * Modulo puro: no sabe de HTTP ni de base de datos, solo de la regla.
 */

export interface AgendaActor {
  /** `true` si su rol le permite mirar la agenda de cualquiera. */
  canViewAnyAgenda: boolean;
  /** Profesional al que esta ligada la cuenta; `null` si no es nadie clinicamente. */
  practitionerId: string | null;
}

export type AgendaScope =
  | { kind: "all"; practitionerId: null }
  | { kind: "own"; practitionerId: string }
  | { kind: "requested"; practitionerId: string };

export class AgendaScopeError extends Error {
  readonly code: "no_practitioner_link" | "not_your_agenda";

  constructor(code: "no_practitioner_link" | "not_your_agenda") {
    super(
      code === "no_practitioner_link"
        ? "Esta cuenta no está vinculada a ningún profesional, así que no tiene agenda propia."
        : "Solo puede consultar su propia agenda."
    );
    this.code = code;
    this.name = "AgendaScopeError";
  }
}

/**
 * El alcance efectivo de una consulta de agenda.
 *
 * - Quien puede ver cualquier agenda (mostrador, maestro de agenda,
 *   coordinacion) conserva el comportamiento de siempre: filtra si quiere.
 * - Quien no, recibe **la suya**, y da igual que la pida o no. Omitir el
 *   profesional deja de significar «toda la sede» para quien no tiene por que
 *   verla.
 * - Pedir la de otro no devuelve una lista vacia: se rechaza. Una lista vacia
 *   se confunde con «ese dia no tenia pacientes», que es informacion sobre otra
 *   persona que tampoco corresponde dar.
 */
export function resolveAgendaScope(
  actor: AgendaActor,
  requestedPractitionerId?: string | null
): AgendaScope {
  if (actor.canViewAnyAgenda) {
    return requestedPractitionerId
      ? { kind: "requested", practitionerId: requestedPractitionerId }
      : { kind: "all", practitionerId: null };
  }

  if (!actor.practitionerId) {
    throw new AgendaScopeError("no_practitioner_link");
  }

  if (
    requestedPractitionerId &&
    requestedPractitionerId !== actor.practitionerId
  ) {
    throw new AgendaScopeError("not_your_agenda");
  }

  return { kind: "own", practitionerId: actor.practitionerId };
}
