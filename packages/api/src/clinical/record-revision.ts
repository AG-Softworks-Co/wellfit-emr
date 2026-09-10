/**
 * Versionado de los registros clinicos estructurados (R—07).
 *
 * Un diagnostico, una observacion o un procedimiento se corregian con UPDATE:
 * el valor anterior desaparecia y no quedaba constancia de que hubo correccion,
 * quien la hizo ni por que. Para una historia clinica eso no es un detalle de
 * implementacion — es la diferencia entre un registro auditable y uno que no
 * puede sostenerse ante una revision.
 *
 * El modelo aqui es de historial encadenado: cada cambio escribe una revision
 * inmutable con el estado completo del registro, enlazada por hash a la
 * anterior. La fila viva sigue existiendo (las referencias a `diagnosis.id`
 * desde prescripciones y facturacion siguen siendo validas), pero ya no es la
 * unica fuente: lo que se registro, cuando y por que se cambio vive en la
 * cadena, y alterar la cadena hacia atras es detectable.
 *
 * Logica pura, sin base de datos.
 */

export const RECORD_ENTITY_TYPES = [
  "diagnosis",
  "observation",
  "procedure_record",
  "allergy_intolerance",
  "interconsultation",
] as const;

export type RecordEntityType = (typeof RECORD_ENTITY_TYPES)[number];

/** Campos del registro, ya normalizados a valores serializables. */
export type RecordSnapshot = Record<
  string,
  string | number | boolean | Date | null | undefined
>;

export interface RevisionInput {
  changeReason: string | null;
  entityId: string;
  entityType: RecordEntityType;
  occurredAt: Date;
  payload: RecordSnapshot;
  previousHashSha256: string | null;
  revisionNo: number;
}

/**
 * Serializa una revision de forma estable.
 *
 * Las claves se ordenan: si el orden dependiera de como se construyo el objeto,
 * dos revisiones identicas darian hashes distintos y la cadena seria inutil.
 */
export function serializeRevision(input: RevisionInput): string {
  const payloadParts = Object.keys(input.payload)
    .sort()
    .map((key) => `${key}=${normalizeValue(input.payload[key])}`);

  return [
    input.entityType,
    input.entityId,
    String(input.revisionNo),
    input.occurredAt.toISOString(),
    input.changeReason ?? "",
    input.previousHashSha256 ?? "",
    payloadParts.join(","),
  ].join("|");
}

function normalizeValue(
  value: string | number | boolean | Date | null | undefined
): string {
  if (value === null || value === undefined) {
    return "";
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  return String(value);
}

export async function computeRevisionHash(
  input: RevisionInput
): Promise<string> {
  const encoder = new TextEncoder();
  const buffer = await crypto.subtle.digest(
    "SHA-256",
    encoder.encode(serializeRevision(input))
  );
  return Array.from(new Uint8Array(buffer))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export interface CorrectionError {
  code: "REASON_REQUIRED" | "REASON_TOO_SHORT" | "NO_CHANGES";
  message: string;
}

/** Longitud minima de un motivo que explique algo. */
const MIN_REASON_LENGTH = 5;

/**
 * Valida una correccion antes de escribirla.
 *
 * El motivo es obligatorio y no puede ser un relleno. Una correccion sin motivo
 * deja el historial tecnicamente completo y clinicamente mudo: se ve que el
 * dato cambio, pero no si fue un error de digitacion o un cambio de criterio,
 * que es justo lo que se necesita saber despues.
 */
export function validateCorrection(
  changeReason: string | null | undefined,
  changedFields: string[]
): CorrectionError | null {
  if (changedFields.length === 0) {
    return {
      code: "NO_CHANGES",
      message:
        "No hay cambios que registrar: el registro quedaria igual que antes.",
    };
  }

  const reason = changeReason?.trim() ?? "";
  if (reason.length === 0) {
    return {
      code: "REASON_REQUIRED",
      message:
        "Indique por que se corrige el registro. Queda en la historia junto al valor anterior.",
    };
  }
  if (reason.length < MIN_REASON_LENGTH) {
    return {
      code: "REASON_TOO_SHORT",
      message: "El motivo debe explicar la correccion, no solo rellenar.",
    };
  }

  return null;
}

/**
 * Campos que realmente cambian entre dos estados.
 *
 * Se compara sobre el estado nuevo fusionado, no sobre el input: un input
 * parcial que reenvia el mismo valor no es un cambio.
 */
export function changedFields(
  before: RecordSnapshot,
  after: RecordSnapshot
): string[] {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  const changed: string[] = [];
  for (const key of keys) {
    if (normalizeValue(before[key]) !== normalizeValue(after[key])) {
      changed.push(key);
    }
  }
  return changed.sort();
}

export interface StoredRevision {
  changeReason: string | null;
  entityId: string;
  entityType: RecordEntityType;
  hashSha256: string;
  occurredAt: Date;
  payload: RecordSnapshot;
  previousHashSha256: string | null;
  revisionNo: number;
}

export interface ChainProblem {
  code: "BROKEN_LINK" | "SEQUENCE_GAP" | "HASH_MISMATCH";
  message: string;
  revisionNo: number;
}

/**
 * Verifica la cadena de revisiones de un registro.
 *
 * Detecta tres cosas distintas: que falte una revision (alguien borro), que el
 * enlace al hash anterior no corresponda (alguien reordeno o inserto), y que el
 * hash no coincida con el contenido (alguien edito una revision pasada).
 */
export async function verifyRevisionChain(
  revisions: StoredRevision[]
): Promise<ChainProblem[]> {
  const problems: ChainProblem[] = [];
  const ordered = [...revisions].sort((a, b) => a.revisionNo - b.revisionNo);

  let expectedPrevious: string | null = null;
  let expectedNumber = 1;

  for (const revision of ordered) {
    if (revision.revisionNo !== expectedNumber) {
      problems.push({
        code: "SEQUENCE_GAP",
        message: `Falta la revision ${expectedNumber}: la historia esta incompleta.`,
        revisionNo: revision.revisionNo,
      });
      expectedNumber = revision.revisionNo;
    }

    if (revision.previousHashSha256 !== expectedPrevious) {
      problems.push({
        code: "BROKEN_LINK",
        message: `La revision ${revision.revisionNo} no enlaza con la anterior.`,
        revisionNo: revision.revisionNo,
      });
    }

    const recomputed = await computeRevisionHash({
      changeReason: revision.changeReason,
      entityId: revision.entityId,
      entityType: revision.entityType,
      occurredAt: revision.occurredAt,
      payload: revision.payload,
      previousHashSha256: revision.previousHashSha256,
      revisionNo: revision.revisionNo,
    });
    if (recomputed !== revision.hashSha256) {
      problems.push({
        code: "HASH_MISMATCH",
        message: `El contenido de la revision ${revision.revisionNo} no coincide con su hash.`,
        revisionNo: revision.revisionNo,
      });
    }

    expectedPrevious = revision.hashSha256;
    expectedNumber += 1;
  }

  return problems;
}

/** Prefijo que marca una revision como transicion de flujo, no correccion. */
export const TRANSITION_PREFIX = "Cambio de estado";

const WORKFLOW_STATUS_LABELS: Record<string, string> = {
  cancelled: "Cancelada",
  completed: "Respondida",
  in_progress: "En curso",
  requested: "Solicitada",
};

/**
 * Redaccion automatica de una transicion de estado.
 *
 * Responder una interconsulta no es corregir un dato: es avanzar un flujo. Pedir
 * ahi un «motivo de la correccion» obligaria a inventar una justificacion que no
 * existe —«porque me respondieron»— y ensuciaria el historial con texto vacio.
 * El motivo lo redacta el sistema y describe el hecho.
 *
 * Los estados se traducen aqui porque este texto lo lee una persona. El valor
 * crudo no se pierde: sigue en el payload de la revision, que es donde debe
 * estar la verdad de maquina.
 */
export function describeTransition(from: string, to: string): string {
  const desde = WORKFLOW_STATUS_LABELS[from] ?? from;
  const hasta = WORKFLOW_STATUS_LABELS[to] ?? to;
  return `${TRANSITION_PREFIX}: ${desde} → ${hasta}`;
}

/** Una transicion no se resume con «se corrigio»: el motivo ya la describe. */
export function isTransitionReason(reason: string | null): boolean {
  return reason?.startsWith(TRANSITION_PREFIX) ?? false;
}

/**
 * Etiquetas legibles de los campos, para mostrar que cambio.
 *
 * Hay tres claves para dos campos, y es a proposito. La 0033 unifico el eje de
 * certeza diagnostica: `diagnosis_type` paso a llamarse `diagnosis_certainty` y
 * la columna `certainty` se retiro. Pero las instantaneas ya escritas —1.561 en
 * la base de desarrollo— siguen llevando las claves antiguas dentro de su
 * `payload_json`, y esas filas NO se reescriben: van encadenadas por hash, y
 * una historia clinica que se puede corregir hacia atras no prueba nada.
 *
 * Asi que las claves viejas se quedan aqui. No son deuda: son el unico modo de
 * que una revision de antes de la 0033 se siga leyendo en pantalla.
 */
const FIELD_LABELS: Record<string, string> = {
  /** Retirada en la 0033. Solo aparece en revisiones anteriores. */
  certainty: "certeza (retirado)",
  code: "código",
  codeSystem: "sistema de codificación",
  criticality: "criticidad",
  procedureCode: "código de procedimiento",
  description: "descripción",
  diagnosisCertainty: "certeza diagnóstica",
  /** Nombre anterior de `diagnosisCertainty`. Solo en revisiones anteriores. */
  diagnosisType: "certeza diagnóstica (nombre anterior)",
  observationType: "tipo de observación",
  onsetAt: "fecha de inicio",
  performedAt: "fecha de realización",
  performerId: "profesional que realiza",
  rank: "orden",
  reactionText: "reacción",
  status: "estado",
  substanceCode: "sustancia",
  valueNum: "valor numérico",
  valueText: "valor",
  valueUnit: "unidad",
};

export function fieldLabel(field: string): string {
  return FIELD_LABELS[field] ?? field;
}

/** Resumen legible de una correccion, para la linea de tiempo. */
export function describeChange(fields: string[]): string {
  const labels = fields.map(fieldLabel);
  if (labels.length === 0) {
    return "Sin cambios";
  }
  if (labels.length === 1) {
    return `Se corrigió ${labels[0]}`;
  }
  const last = labels.at(-1);
  return `Se corrigieron ${labels.slice(0, -1).join(", ")} y ${last}`;
}
