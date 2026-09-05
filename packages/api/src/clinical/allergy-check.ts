/**
 * Comprobacion de alergia al prescribir.
 *
 * La alergia se mostraba en la cabecera del paciente y no se comprobaba en
 * ningun sitio: el sistema aceptaba prescribir Penicilina G a un paciente con
 * alergia a penicilina documentada, criticidad alta y anafilaxia, sin un solo
 * aviso. Mostrar no es comprobar.
 *
 * **El vocabulario.** Alergeno y farmaco solo se pueden comparar si hablan el
 * mismo idioma. El medicamento ya guarda ATC —el catalogo lo trae en el 94% de
 * sus entradas— asi que el alergeno se codifica tambien contra ATC, al cuarto
 * nivel (subgrupo quimico-terapeutico, `J01C`), no al quinto.
 *
 * El cuarto nivel no es una eleccion de comodidad: el propio catalogo codifica
 * «Penicilina G Benzatinica 1.200.000 U.I.» como `J01CE01` en una entrada y
 * como `J01CE08` en otra. Una alergia guardada al quinto nivel no avisaria ante
 * la otra mitad de las presentaciones del mismo farmaco. Al cuarto, ambas caen
 * bajo `J01C` y la coincidencia es cierta.
 *
 * **Los tres resultados.** Un cotejo clinico no es un booleano. Falta el
 * tercero, que es el que sostiene la confianza en los otros dos: si la
 * prescripcion no trae ATC —el 6% del catalogo, o un medicamento escrito a
 * mano— o si la alergia esta en texto libre de antes de esta codificacion,
 * entonces el sistema **no ha comprobado nada**. Eso no es «no hay alergia»:
 * es «no se pudo comprobar», y tiene que verse, porque si no la ausencia de
 * aviso se lee como seguridad.
 *
 * Logica pura, sin base de datos.
 */

import { ATC_GROUP_LABELS } from "./atc-allergen-groups";
import { normalizeForComparison, uniqueBy } from "./text";

/** Sistema de codificacion con el que se registra un alergeno farmacologico. */
export const ALLERGY_CODE_SYSTEM_ATC = "ATC";

/** Alergeno que no es un farmaco (latex, alimentos, polen): nunca coteja. */
export const ALLERGY_CODE_SYSTEM_NON_DRUG = "NO-FARMACOLOGICO";

/** Longitud del subgrupo quimico-terapeutico: `J01C`. */
export const ATC_GROUP_LENGTH = 4;

const FULL_ATC_PATTERN = /^[A-V]\d{2}[A-Z]{2}\d{2}$/;
const ATC_GROUP_PATTERN = /^[A-V]\d{2}[A-Z]$/;

/**
 * Minimo del motivo para seguir adelante pese al aviso.
 *
 * Las correcciones de registro admiten cinco caracteres; aqui no. Prescribir
 * contra una alergia documentada es un acto que alguien va a tener que
 * sostener despues, y «ok» o «urg» no lo sostienen.
 */
const MIN_OVERRIDE_REASON_LENGTH = 15;

export interface AllergyRecord {
  codeSystem: string;
  criticality: string | null;
  id: string;
  reactionText: string | null;
  status: string;
  substanceCode: string;
}

/** Alergia activa que coincide con el farmaco prescrito. */
export interface AllergyConflict {
  allergyId: string;
  criticality: string | null;
  matchedGroup: string;
  reactionText: string | null;
  substanceCode: string;
}

/** Alergia activa que no se pudo comparar, y por que. */
export interface UnverifiableAllergy {
  allergyId: string;
  codeSystem: string;
  reason: "allergy-not-coded" | "prescription-without-atc";
  substanceCode: string;
}

export type AllergyCheckStatus = "clear" | "conflict" | "unverifiable";

export interface AllergyCheckResult {
  conflicts: AllergyConflict[];
  status: AllergyCheckStatus;
  unverifiable: UnverifiableAllergy[];
}

/** `true` si el codigo es un subgrupo ATC de cuarto nivel valido. */
export function isAtcGroup(value: string): boolean {
  return ATC_GROUP_PATTERN.test(value.trim().toUpperCase());
}

/**
 * Subgrupo de cuarto nivel de un codigo ATC.
 *
 * Devuelve `null` para lo que no sea ATC en vez de recortar a ciegas: recortar
 * «PENICILINA» a cuatro caracteres daria «PENI», que compararia con cualquier
 * cosa que empiece igual y no significa nada.
 */
export function atcGroupOf(value: string | null | undefined): string | null {
  const code = value?.trim().toUpperCase() ?? "";
  if (FULL_ATC_PATTERN.test(code)) {
    return code.slice(0, ATC_GROUP_LENGTH);
  }
  if (ATC_GROUP_PATTERN.test(code)) {
    return code;
  }
  return null;
}

function isActive(allergy: AllergyRecord): boolean {
  return allergy.status === "active";
}

function codedGroup(allergy: AllergyRecord): string | null {
  if (allergy.codeSystem.trim().toUpperCase() !== ALLERGY_CODE_SYSTEM_ATC) {
    return null;
  }
  return atcGroupOf(allergy.substanceCode);
}

function isNonDrug(allergy: AllergyRecord): boolean {
  return (
    allergy.codeSystem.trim().toUpperCase() === ALLERGY_CODE_SYSTEM_NON_DRUG
  );
}

/**
 * Coteja el farmaco prescrito contra las alergias activas del paciente.
 *
 * Solo cuentan las activas: una alergia resuelta o inactiva es historia, y
 * bloquear por ella entrenaria a saltarse el aviso.
 */
export function checkAllergies(input: {
  allergies: AllergyRecord[];
  atcCode: string | null | undefined;
}): AllergyCheckResult {
  const active = input.allergies.filter(isActive);
  const prescribedGroup = atcGroupOf(input.atcCode);
  const prescribedFull = input.atcCode?.trim().toUpperCase() ?? "";

  // Sin ATC en la prescripcion no hay nada contra que comparar, y eso no
  // exime: las alergias farmacologicas activas quedan sin comprobar.
  if (!prescribedGroup) {
    const pending = active.filter((allergy) => !isNonDrug(allergy));
    return {
      conflicts: [],
      status: pending.length > 0 ? "unverifiable" : "clear",
      unverifiable: pending.map((allergy) => ({
        allergyId: allergy.id,
        codeSystem: allergy.codeSystem,
        reason: "prescription-without-atc" as const,
        substanceCode: allergy.substanceCode,
      })),
    };
  }

  const conflicts: AllergyConflict[] = [];
  const unverifiable: UnverifiableAllergy[] = [];

  for (const allergy of active) {
    // El latex y los mariscos no se prescriben: no cotejarlos contra un ATC no
    // es una laguna, es que no aplica.
    if (isNonDrug(allergy)) {
      continue;
    }

    const group = codedGroup(allergy);
    if (!group) {
      unverifiable.push({
        allergyId: allergy.id,
        codeSystem: allergy.codeSystem,
        reason: "allergy-not-coded",
        substanceCode: allergy.substanceCode,
      });
      continue;
    }

    // `startsWith` y no igualdad: una alergia guardada al quinto nivel por
    // precision (`J01CE01`) sigue cotejando contra ese mismo farmaco.
    if (prescribedFull.startsWith(group)) {
      conflicts.push({
        allergyId: allergy.id,
        criticality: allergy.criticality,
        matchedGroup: group,
        reactionText: allergy.reactionText,
        substanceCode: allergy.substanceCode,
      });
    }
  }

  let status: AllergyCheckStatus = "clear";
  if (conflicts.length > 0) {
    status = "conflict";
  } else if (unverifiable.length > 0) {
    status = "unverifiable";
  }

  return { conflicts, status, unverifiable };
}

export interface OverrideError {
  code: "REASON_REQUIRED" | "REASON_TOO_SHORT";
  message: string;
}

/**
 * Comprueba la justificacion clinica antes de dejar pasar la prescripcion.
 *
 * Se valida **antes** del INSERT: si se validara despues habria que deshacer
 * la fila, y la prescripcion habria existido —aunque fuera un instante— sin el
 * motivo que la sostiene.
 */
export function validateAllergyOverride(
  reason: string | null | undefined
): OverrideError | null {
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
        "La justificacion debe explicar por que se prescribe pese a la alergia, no solo rellenar.",
    };
  }
  return null;
}

/**
 * Nombre legible de un alergeno guardado.
 *
 * Un grupo codificado se nombra; un alergeno en texto libre se muestra tal cual
 * se escribio, que es todo lo que hay de el.
 */
export function allergenName(substanceCode: string): string {
  const group = atcGroupOf(substanceCode);
  if (!group) {
    return substanceCode;
  }
  return ATC_GROUP_LABELS[group] ?? group;
}

/**
 * Resumen legible del cotejo, para el mensaje de rechazo y la auditoria.
 *
 * Se nombra el grupo, no el codigo: quien lee «J01C (J01C, criticidad alta)»
 * no sabe de que alergia se le esta hablando, y el aviso que no se entiende se
 * despacha igual de rapido que el que no existe. Un grupo sin nombre declarado
 * cae en su codigo, que al menos se puede consultar.
 *
 * Y se nombra **una vez**. La misma alergia registrada dos veces —pasa, y en la
 * base local paso— produce dos coincidencias identicas, y repetir la linea no
 * anade informacion: alarga el aviso, que es la forma mas segura de que deje de
 * leerse.
 */
export function describeConflicts(conflicts: AllergyConflict[]): string {
  return uniqueBy(
    conflicts,
    (conflict) =>
      `${conflict.matchedGroup}|${normalizeForComparison(conflict.reactionText ?? "")}|${conflict.criticality ?? ""}`
  )
    .map((conflict) => {
      const criticality =
        conflict.criticality === "high" ? ", criticidad alta" : "";
      const reaction = conflict.reactionText
        ? `, reaccion: ${conflict.reactionText}`
        : "";
      const name =
        ATC_GROUP_LABELS[conflict.matchedGroup] ?? conflict.substanceCode;
      return `${name} (${conflict.matchedGroup}${criticality}${reaction})`;
    })
    .join("; ");
}
