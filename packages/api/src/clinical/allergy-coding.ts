/**
 * Qué alergias se pueden cotejar de verdad, y cuáles no.
 *
 * R—08 introdujo el tercer resultado: si la alergia está en texto libre o
 * codificada contra otro vocabulario, el sistema **no comprueba nada** y la
 * prescripción se marca `unverifiable`. Eso es honesto, pero decirlo no lo
 * corrige: la alergia sigue viéndose en la cabecera —con su criticidad alta y su
 * «anafilaxia»— y sigue sin poder frenar una receta.
 *
 * Este módulo existe para cerrar ese hueco por el único camino defendible:
 * **proponer, nunca decidir**. El sistema puede ver que «Penicilina» se parece a
 * las sustancias del grupo `J01C` y ofrecerlo; no puede afirmar que lo sea. Una
 * recodificación automática escribiría un dato clínico que nadie ha comprobado,
 * y un alérgeno equivocado es peor que uno sin codificar: el sin codificar al
 * menos se declara no comprobado, mientras que el equivocado bloquea el fármaco
 * que no es y deja pasar el que sí.
 *
 * Por eso la recodificación pasa por `updateAllergy`, que exige motivo y deja
 * revisión encadenada (R—07): queda escrito quién lo decidió y por qué.
 *
 * Lógica pura, sin base de datos.
 */

import {
  ALLERGY_CODE_SYSTEM_ATC,
  ALLERGY_CODE_SYSTEM_NON_DRUG,
  atcGroupOf,
} from "./allergy-check";
import type { AllergenGroup } from "./atc-allergen-groups";
import { normalizeSearch } from "./atc-allergen-groups";

/**
 * Estado de codificación de una alergia.
 *
 * - `checkable`: codificada en ATC y con grupo válido; el cotejo la usa.
 * - `non-drug`: látex, alimentos, polen. No se prescriben, así que no cotejar
 *   no es una laguna — es que no aplica.
 * - `uncoded`: documentada pero **inservible para comprobar**. Es la que este
 *   módulo busca.
 * - `inactive`: resuelta o retirada. No entra en el cotejo por diseño.
 */
export type AllergyCodingState =
  | "checkable"
  | "non-drug"
  | "uncoded"
  | "inactive";

export interface CodingInput {
  codeSystem: string;
  status: string;
  substanceCode: string;
}

/** En qué estado de codificación está una alergia. */
export function allergyCodingState(allergy: CodingInput): AllergyCodingState {
  if (allergy.status !== "active") {
    return "inactive";
  }
  const system = allergy.codeSystem.trim().toUpperCase();
  if (system === ALLERGY_CODE_SYSTEM_NON_DRUG) {
    return "non-drug";
  }
  if (system === ALLERGY_CODE_SYSTEM_ATC && atcGroupOf(allergy.substanceCode)) {
    return "checkable";
  }
  return "uncoded";
}

/**
 * Cuántas alergias activas hay de cada clase.
 *
 * El recuento importa porque es lo que se enseña: «3 alergias activas» junto a
 * «1 sin codificar» dice algo muy distinto de «3 alergias activas» a secas.
 */
export function summarizeCoding(allergies: CodingInput[]): {
  checkable: number;
  nonDrug: number;
  uncoded: number;
} {
  const summary = { checkable: 0, nonDrug: 0, uncoded: 0 };
  for (const allergy of allergies) {
    const state = allergyCodingState(allergy);
    if (state === "checkable") {
      summary.checkable += 1;
    } else if (state === "non-drug") {
      summary.nonDrug += 1;
    } else if (state === "uncoded") {
      summary.uncoded += 1;
    }
  }
  return summary;
}

export interface GroupSuggestion {
  /** Subgrupo ATC de cuarto nivel propuesto. */
  code: string;
  /** Nombre curado del grupo, o `null` si no lo tiene. */
  label: string | null;
  /** Sustancia del grupo que motivó la propuesta. */
  matchedSubstance: string | null;
  /** Por qué se propone, en palabras que el clínico pueda contrastar. */
  reason: string;
}

/** Cuántas propuestas se ofrecen. Más de esto es una lista, no una sugerencia. */
const MAX_SUGGESTIONS = 5;

/** Por debajo de esto, cualquier texto coincide con demasiadas cosas. */
const MIN_TERM_LENGTH = 4;

const TRAILING_VOWEL = /[AEIOU]$/;

/**
 * La raíz de un nombre de fármaco, sin su vocal final.
 *
 * En castellano la misma DCI se escribe con dos terminaciones —«ciprofloxacina»
 * y «ciprofloxacino», ambas correctas— y el catálogo **no es coherente**: de las
 * 950 presentaciones de ciprofloxacino, las 859 del grupo sistémico `J01M`
 * dicen «CIPROFLOXACINA» y solo las 62 del colirio `S01A` dicen
 * «CIPROFLOXACINO».
 *
 * Sin esto, quien escribía «ciprofloxacino» recibía como propuesta el grupo de
 * las gotas oftálmicas y **no** el sistémico. La sugerencia no fallaba de forma
 * visible: ofrecía un grupo real, plausible y equivocado, que es la peor forma
 * de fallar cuando lo que se está codificando es un alérgeno.
 */
function stemOf(term: string): string | null {
  const stem = term.replace(TRAILING_VOWEL, "");
  return stem.length >= MIN_TERM_LENGTH && stem !== term ? stem : null;
}

interface GroupMatch {
  reason: string;
  score: number;
  substance: string | null;
}

/**
 * Cuánto se parece un grupo al texto buscado, y por qué.
 *
 * Se puntúa el nombre del grupo y cada una de sus sustancias, y gana la
 * coincidencia más fuerte. Los números no son arbitrarios: una coincidencia
 * exacta de sustancia (120) manda sobre el nombre del grupo (100), y este sobre
 * un prefijo (90); la raíz sin vocal final (70) queda por debajo de todos ellos
 * porque acierta con la variante ortográfica pero es una señal más débil que el
 * nombre escrito tal cual.
 */
function scoreGroup(
  group: AllergenGroup,
  term: string,
  stem: string | null
): GroupMatch | null {
  const label = group.label ? normalizeSearch(group.label) : null;
  let best: GroupMatch | null = null;

  if (label?.startsWith(term)) {
    best = {
      reason: `el grupo se llama «${group.label}»`,
      score: 100,
      substance: null,
    };
  } else if (label?.includes(term)) {
    best = {
      reason: `el nombre del grupo contiene «${term}»`,
      score: 80,
      substance: null,
    };
  }

  for (const substance of group.substances) {
    const normalized = normalizeSearch(substance);
    let score = 0;
    if (normalized === term) {
      score = 120;
    } else if (normalized.startsWith(term)) {
      score = 90;
    } else if (normalized.includes(term)) {
      score = 60;
    } else if (stem && normalized.startsWith(stem)) {
      score = 70;
    }
    if (score > (best?.score ?? 0)) {
      best = { reason: `contiene «${substance}»`, score, substance };
    }
  }

  return best;
}

/**
 * Propone grupos ATC para un alérgeno escrito en texto libre.
 *
 * El orden no es alfabético ni por tamaño: primero lo que coincide de forma más
 * específica. Una sustancia que **empieza** por el texto buscado («PENICILINA G»
 * para «penicilina») es mejor candidata que una que solo lo contiene en medio, y
 * un grupo con nombre curado es uno que alguien revisó.
 *
 * Devuelve lista vacía cuando el texto es demasiado corto para significar algo.
 * Proponer cinco grupos ante «sal» sería ruido con aspecto de ayuda, y una
 * sugerencia que acierta poco se acepta a ciegas igual que una que acierta
 * mucho — con la diferencia de que esta escribe un alérgeno falso.
 */
export function suggestGroups(
  substanceText: string,
  groups: AllergenGroup[]
): GroupSuggestion[] {
  const term = normalizeSearch(substanceText);
  if (term.length < MIN_TERM_LENGTH) {
    return [];
  }

  const stem = stemOf(term);
  const scored: {
    score: number;
    size: number;
    suggestion: GroupSuggestion;
  }[] = [];

  for (const group of groups) {
    const best = scoreGroup(group, term, stem);
    if (best) {
      scored.push({
        score: best.score,
        size: group.medicationCount,
        suggestion: {
          code: group.code,
          label: group.label,
          matchedSubstance: best.substance,
          reason: best.reason,
        },
      });
    }
  }

  /*
    A igualdad de coincidencia manda el tamano del grupo. No es una heuristica
    de conveniencia: cuando la misma sustancia aparece en un grupo sistemico con
    859 presentaciones y en un colirio con dos, la alergia que alguien
    documentara casi siempre es a la primera. Ofrecer el colirio delante seria
    tecnicamente cierto y practicamente inutil.
  */
  return scored
    .sort(
      (a, b) =>
        b.score - a.score ||
        b.size - a.size ||
        a.suggestion.code.localeCompare(b.suggestion.code)
    )
    .slice(0, MAX_SUGGESTIONS)
    .map((entry) => entry.suggestion);
}

/**
 * Motivo por defecto para reclasificar un alérgeno como no farmacológico.
 *
 * Existe porque el dato real lo pedía: la base traía «Broncoespasmo ante
 * exposición a ácaros del polvo» guardado con un código CIE-10. Un ácaro no es
 * un fármaco y **no hay grupo ATC correcto** para él; forzar uno sería inventar
 * una alergia medicamentosa que nadie ha diagnosticado.
 *
 * Marcarla como no farmacológica no la esconde: sigue en la historia y sigue
 * viéndose en la cabecera. Lo que cambia es que deja de contarse como una
 * comprobación pendiente, porque no lo era — el cotejo contra el ATC de un
 * medicamento no le aplica.
 */
export function defaultNonDrugReason(
  previousCode: string,
  previousSystem: string
): string {
  return `Reclasificación del alérgeno «${previousCode}» (${previousSystem}) como no farmacológico: no es un medicamento, así que el cotejo contra el ATC de una prescripción no le aplica.`;
}

/**
 * Motivo por defecto para la revisión encadenada de una recodificación.
 *
 * Se ofrece redactado porque el motivo aquí es siempre el mismo hecho —la
 * alergia no era comprobable y ahora lo es—, y un campo vacío ante un motivo
 * obvio se rellena con «ok». Quien recodifica puede reescribirlo; lo que no
 * puede es dejarlo en blanco.
 */
export function defaultRecodeReason(
  previousCode: string,
  previousSystem: string,
  newGroup: string
): string {
  return `Recodificación del alérgeno «${previousCode}» (${previousSystem}) al grupo ATC ${newGroup} para que el cotejo al prescribir pueda comprobarlo.`;
}
