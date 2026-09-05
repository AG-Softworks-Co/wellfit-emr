/**
 * Registro de gobernanza de sugerencias de IA.
 *
 * Cuando un modelo propone datos que una persona acepta, la pregunta que hay
 * que poder responder despues no es «que dijo el modelo» sino **que hizo el
 * clinico con lo que dijo**. Sin esa segunda mitad no se puede distinguir un
 * modelo util de uno que se ignora, ni un dato verificado de uno aceptado sin
 * mirar; y cuando un dato erroneo llega a la historia, no se sabe si el error
 * lo introdujo el modelo o la persona.
 *
 * Por eso lo que se guarda es la terna completa: que se propuso, con que modelo
 * y version, y que decidio quien lo reviso.
 *
 * **No se guarda la entrada en crudo.** Un PDF de historia clinica copiado a
 * una tabla de gobernanza duplicaria datos personales en un almacen con otra
 * retencion y otro control de acceso. Se guarda una huella que permite
 * comprobar que dos ejecuciones vieron lo mismo, y un resumen estructurado
 * —nombre de archivo, paginas, tamaño— que basta para investigar un caso.
 *
 * Logica pura, sin base de datos.
 */

export const AI_SURFACES = [
  "patient_autofill",
  "document_summary",
  "assistant_chat",
] as const;

export type AiSurface = (typeof AI_SURFACES)[number];

export const AI_DECISIONS = [
  "pending",
  "accepted",
  "edited",
  "rejected",
] as const;

export type AiDecision = (typeof AI_DECISIONS)[number];

export type SuggestionValues = Record<string, string | number | null>;

export interface DecisionOutcome {
  /** Campos propuestos que la persona conservo tal cual. */
  acceptedFields: string[];
  decision: AiDecision;
  /** Campos propuestos que no quedaron en el resultado final. */
  discardedFields: string[];
  /** Campos propuestos que la persona cambio antes de guardar. */
  editedFields: string[];
}

function normalize(value: string | number | null | undefined): string {
  if (value === null || value === undefined) {
    return "";
  }
  return String(value).trim();
}

/**
 * Compara lo propuesto con lo que finalmente se guardo.
 *
 * Solo se miran los campos que el modelo propuso: los que la persona rellena
 * por su cuenta no son merito ni culpa del modelo, y contarlos distorsionaria
 * la tasa de aceptacion en ambos sentidos.
 */
export function classifyDecision(
  proposed: SuggestionValues,
  finalValues: SuggestionValues
): DecisionOutcome {
  const acceptedFields: string[] = [];
  const editedFields: string[] = [];
  const discardedFields: string[] = [];

  for (const field of Object.keys(proposed).sort()) {
    const suggested = normalize(proposed[field]);
    if (suggested === "") {
      // El modelo no propuso nada para este campo: no hay decision que medir.
      continue;
    }
    const kept = normalize(finalValues[field]);
    if (kept === "") {
      discardedFields.push(field);
    } else if (kept === suggested) {
      acceptedFields.push(field);
    } else {
      editedFields.push(field);
    }
  }

  const proposedCount =
    acceptedFields.length + editedFields.length + discardedFields.length;

  if (proposedCount === 0) {
    return {
      acceptedFields,
      decision: "pending",
      discardedFields,
      editedFields,
    };
  }

  // Basta un campo corregido o descartado para que la revision no haya sido
  // una aceptacion en bloque; distinguirlo es el objetivo de la medida.
  if (acceptedFields.length === proposedCount) {
    return {
      acceptedFields,
      decision: "accepted",
      discardedFields,
      editedFields,
    };
  }
  if (acceptedFields.length === 0 && editedFields.length === 0) {
    return {
      acceptedFields,
      decision: "rejected",
      discardedFields,
      editedFields,
    };
  }
  return { acceptedFields, decision: "edited", discardedFields, editedFields };
}

/** Huella de la entrada: permite comparar ejecuciones sin guardar el contenido. */
export async function computeInputDigest(input: string): Promise<string> {
  const buffer = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(input)
  );
  return Array.from(new Uint8Array(buffer))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

const DECISION_LABELS: Record<AiDecision, string> = {
  accepted: "Aceptada sin cambios",
  edited: "Aceptada con correcciones",
  pending: "Sin revisar",
  rejected: "Descartada",
};

export function decisionLabel(decision: AiDecision): string {
  return DECISION_LABELS[decision];
}

/** Resumen legible de la decision, para la pantalla de gobernanza. */
export function describeDecision(outcome: DecisionOutcome): string {
  const partes: string[] = [];
  if (outcome.acceptedFields.length > 0) {
    partes.push(`${outcome.acceptedFields.length} sin cambios`);
  }
  if (outcome.editedFields.length > 0) {
    partes.push(`${outcome.editedFields.length} corregidos`);
  }
  if (outcome.discardedFields.length > 0) {
    partes.push(`${outcome.discardedFields.length} descartados`);
  }
  if (partes.length === 0) {
    return "El modelo no propuso ningún campo.";
  }
  return `${decisionLabel(outcome.decision)}: ${partes.join(", ")}.`;
}

export interface SurfaceStats {
  acceptanceRate: number | null;
  byDecision: Record<AiDecision, number>;
  reviewed: number;
  total: number;
}

/**
 * Tasa de aceptacion de una superficie.
 *
 * Las sugerencias sin revisar quedan fuera del denominador: contarlas como
 * rechazos castigaria al modelo por algo que nadie miro, y contarlas como
 * aceptaciones diria que se acepto lo que nadie decidio.
 */
export function summarizeDecisions(decisions: AiDecision[]): SurfaceStats {
  const byDecision: Record<AiDecision, number> = {
    accepted: 0,
    edited: 0,
    pending: 0,
    rejected: 0,
  };
  for (const decision of decisions) {
    byDecision[decision] += 1;
  }

  const reviewed = decisions.length - byDecision.pending;
  return {
    acceptanceRate: reviewed === 0 ? null : byDecision.accepted / reviewed,
    byDecision,
    reviewed,
    total: decisions.length,
  };
}
