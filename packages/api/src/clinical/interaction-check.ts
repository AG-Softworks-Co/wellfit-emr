/**
 * Comprobación de interacciones al prescribir.
 *
 * Misma forma que la comprobación de alergia y por la misma razón: el cotejo
 * tiene **tres** salidas, no dos. Aquí el tercer caso pesa todavía más, porque
 * el catálogo es pequeño a propósito: si «no hay interacción declarada» se
 * presentara como «no hay interacción», el sistema estaría afirmando sobre miles
 * de parejas que nadie ha mirado.
 *
 * Un fármaco fuera de la cobertura del catálogo da `unverifiable`. Dentro de la
 * cobertura y sin pareja declarada, da `clear` — y eso sí es una afirmación,
 * porque alguien revisó ese grupo.
 *
 * Lógica pura, sin base de datos.
 */

import { atcGroupOf } from "./allergy-check";
import {
  type DrugInteraction,
  findInteraction,
  type InteractionSeverity,
  isCovered,
} from "./interaction-catalog";
import { normalizeForComparison, uniqueBy } from "./text";

/** Prescripción activa del paciente contra la que se coteja. */
export interface ActiveMedication {
  atcCode: string | null;
  genericName: string;
  id: string;
}

export interface InteractionFinding {
  effect: string;
  /** Grupo del fármaco que se está prescribiendo. */
  group: string;
  /** Grupo del fármaco que el paciente ya tiene activo. */
  otherGroup: string;
  otherMedicationId: string;
  otherMedicationName: string;
  reviewedBy: string | null;
  severity: InteractionSeverity;
}

export type InteractionCheckStatus = "clear" | "flagged" | "unverifiable";

export interface InteractionCheckResult {
  findings: InteractionFinding[];
  /**
   * Por qué no se pudo situar el fármaco que se está prescribiendo.
   *
   * Va aparte de `unverifiable` porque la causa es distinta y confundirlas
   * miente: cuando el que no se puede situar es el fármaco nuevo, decir «no se
   * cubre el grupo X» junto al nombre de cada medicamento activo atribuye a
   * cada uno un grupo que no es el suyo.
   */
  prescriptionReason: string | null;
  status: InteractionCheckStatus;
  /** Medicamentos activos que no se pudieron comparar, y el porqué. */
  unverifiable: { medicationId: string; name: string; reason: string }[];
  /**
   * Cuántos medicamentos activos quedaron sin cotejar.
   *
   * No siempre es `unverifiable.length`: cuando el que no se puede situar es el
   * fármaco que se prescribe, no hay nada que decir de cada uno por separado
   * pero sí cuántos quedaron sin comparar.
   */
  unverifiableCount: number;
}

function toFinding(
  interaction: DrugInteraction,
  input: { group: string; otherGroup: string; other: ActiveMedication }
): InteractionFinding {
  return {
    effect: interaction.effect,
    group: input.group,
    otherGroup: input.otherGroup,
    otherMedicationId: input.other.id,
    otherMedicationName: input.other.genericName,
    reviewedBy: interaction.reviewedBy,
    severity: interaction.severity,
  };
}

/**
 * Coteja el fármaco que se prescribe contra los que el paciente ya tiene
 * activos.
 *
 * Se compara contra la medicación **del paciente**, no la del episodio: una
 * interacción no deja de existir porque los dos fármacos se hayan prescrito en
 * atenciones distintas.
 */
export function checkInteractions(input: {
  activeMedications: ActiveMedication[];
  atcCode: string | null | undefined;
}): InteractionCheckResult {
  const group = atcGroupOf(input.atcCode);
  const unverifiable: InteractionCheckResult["unverifiable"] = [];

  // Sin ATC o fuera de la cobertura, lo que falta comprobar es todo: no se
  // enumera medicamento por medicamento porque el que no se puede situar es el
  // que se esta prescribiendo.
  if (!group) {
    return {
      findings: [],
      prescriptionReason:
        input.activeMedications.length > 0
          ? "el medicamento prescrito no tiene codigo ATC"
          : null,
      status: input.activeMedications.length > 0 ? "unverifiable" : "clear",
      unverifiable: [],
      unverifiableCount: input.activeMedications.length,
    };
  }

  if (!isCovered(group)) {
    return {
      findings: [],
      prescriptionReason:
        input.activeMedications.length > 0
          ? `el catalogo de interacciones no cubre el grupo ${group} del medicamento prescrito`
          : null,
      status: input.activeMedications.length > 0 ? "unverifiable" : "clear",
      unverifiable: [],
      unverifiableCount: input.activeMedications.length,
    };
  }

  const findings: InteractionFinding[] = [];

  for (const medication of input.activeMedications) {
    const otherGroup = atcGroupOf(medication.atcCode);
    if (!otherGroup) {
      unverifiable.push({
        medicationId: medication.id,
        name: medication.genericName,
        reason: "prescrito sin codigo ATC",
      });
      continue;
    }
    if (!isCovered(otherGroup)) {
      unverifiable.push({
        medicationId: medication.id,
        name: medication.genericName,
        reason: `el catalogo no cubre el grupo ${otherGroup}`,
      });
      continue;
    }

    const interaction = findInteraction(group, otherGroup);
    if (interaction) {
      findings.push(
        toFinding(interaction, { group, other: medication, otherGroup })
      );
    }
  }

  let status: InteractionCheckStatus = "clear";
  if (findings.length > 0) {
    status = "flagged";
  } else if (unverifiable.length > 0) {
    status = "unverifiable";
  }

  return {
    findings,
    prescriptionReason: null,
    status,
    unverifiable,
    unverifiableCount: unverifiable.length,
  };
}

/**
 * `true` si alguna interacción es de las que no se dejan pasar sin justificar.
 *
 * Solo las de severidad alta bloquean. Bloquear también las moderadas —un AINE
 * con un IECA es media consulta de atención primaria— convertiría la barrera en
 * un trámite diario, y un trámite diario se despacha sin leerlo: se perdería
 * justo la atención que las altas necesitan.
 */
export function requiresJustification(result: InteractionCheckResult): boolean {
  return result.findings.some((finding) => finding.severity === "alta");
}

export interface InteractionOverrideError {
  code: "REASON_REQUIRED" | "REASON_TOO_SHORT";
  message: string;
}

/**
 * Minimo del motivo, el mismo que para la alergia y por lo mismo: prescribir
 * contra una interaccion alta es un acto que alguien tendra que sostener.
 */
const MIN_OVERRIDE_REASON_LENGTH = 15;

/** Comprueba la justificacion antes del INSERT, no despues. */
export function validateInteractionOverride(
  reason: string | null | undefined
): InteractionOverrideError | null {
  const text = reason?.trim() ?? "";
  if (text.length === 0) {
    return {
      code: "REASON_REQUIRED",
      message:
        "Escriba la justificacion clinica para mantener la prescripcion: queda en la historia con su nombre y la hora.",
    };
  }
  if (text.length < MIN_OVERRIDE_REASON_LENGTH) {
    return {
      code: "REASON_TOO_SHORT",
      message:
        "La justificacion debe explicar por que se prescribe pese a la interaccion, no solo rellenar.",
    };
  }
  return null;
}

/**
 * Deja por escrito lo que el cotejo comprobo, o lo que no pudo comprobar.
 *
 * Un `clear` sin detalle es una afirmacion; los otros dos casos tienen que
 * decir en que consistio la duda.
 */
export function describeInteractionCheck(
  result: InteractionCheckResult
): string | null {
  if (result.status === "flagged") {
    return describeInteractions(result.findings);
  }
  if (result.status === "unverifiable") {
    if (result.prescriptionReason) {
      // Un solo motivo y un recuento. Enumerar los treinta medicamentos que no
      // se pudieron comparar por una causa que no es de ninguno de ellos
      // convierte el aviso en un muro que nadie lee.
      return `No se pudo comprobar: ${result.prescriptionReason}. Medicamentos activos sin cotejar: ${result.unverifiableCount}.`;
    }
    const names = uniqueBy(
      result.unverifiable,
      (item) => `${normalizeForComparison(item.name)}|${item.reason}`
    )
      .map((item) => `${item.name} (${item.reason})`)
      .join("; ");
    return `No se pudo comprobar: ${names}.`;
  }
  return null;
}

/**
 * Resumen legible, para el mensaje de rechazo y para la auditoria.
 *
 * Se nombra cada interaccion una vez. Un paciente con dos recetas activas del
 * mismo farmaco produce dos hallazgos identicos, y repetir la misma frase no
 * informa de nada: alarga el aviso, que es la forma mas segura de que deje de
 * leerse.
 */
export function describeInteractions(findings: InteractionFinding[]): string {
  return uniqueBy(
    findings,
    (finding) =>
      `${normalizeForComparison(finding.otherMedicationName)}|${finding.otherGroup}`
  )
    .map(
      (finding) =>
        `${finding.otherMedicationName} (${finding.otherGroup}, severidad ${finding.severity}): ${finding.effect}`
    )
    .join(" ");
}
