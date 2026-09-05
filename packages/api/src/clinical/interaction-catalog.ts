/**
 * Catálogo de interacciones farmacológicas.
 *
 * **Lo que este catálogo no es.** No es una base de conocimiento clínica. Son
 * unas pocas parejas de grupos ATC de amplio consenso, declaradas aquí para que
 * el mecanismo exista y se pueda ejercitar. Antes de que esto signifique algo en
 * producción tiene que firmarlo un farmacéutico o un médico: cada entrada lleva
 * `revisadoPor`, y mientras esté en `null` la pareja está **propuesta**, no
 * validada.
 *
 * **Por qué se declara la cobertura aparte.** Un catálogo pequeño que solo
 * responde «hay interacción» o «no hay interacción» miente en el segundo caso:
 * la inmensa mayoría de las parejas no están en él, y devolver «no hay» sobre lo
 * que ni siquiera se miró convierte el silencio en una afirmación de seguridad.
 * Por eso `COVERED_GROUPS` dice qué grupos se han revisado de verdad: fuera de
 * esa lista la respuesta no es «no hay interacción», es **«no se comprobó»**.
 *
 * Es el mismo principio que sostiene la comprobación de alergia. Ver
 * [[allergy-check]].
 */

export type InteractionSeverity = "alta" | "moderada";

export interface DrugInteraction {
  /** Qué ocurre. Se muestra al prescriptor tal cual. */
  readonly effect: string;
  /** Grupos ATC de cuarto nivel implicados, en orden alfabético. */
  readonly groups: readonly [string, string];
  /** Profesional que la validó, o `null` mientras esté propuesta. */
  readonly reviewedBy: string | null;
  readonly severity: InteractionSeverity;
  /** De dónde sale la afirmación. */
  readonly source: string;
}

/**
 * Grupos ATC sobre los que este catálogo se ha revisado.
 *
 * Fuera de aquí el cotejo no afirma nada. Ampliar el catálogo es ampliar esta
 * lista **y** las parejas: añadir parejas sin ampliar la cobertura deja grupos
 * que parecen comprobados y no lo están.
 */
export const COVERED_GROUPS: ReadonlySet<string> = new Set([
  "A02A", // antiácidos
  "A02B", // antiulcerosos
  "B01A", // antitrombóticos
  "C03D", // diuréticos ahorradores de potasio
  "C09A", // IECA
  "C09C", // antagonistas de angiotensina II
  "C10A", // hipolipemiantes
  "J01E", // sulfonamidas y trimetoprima
  "J01F", // macrólidos y lincosamidas
  "J01M", // quinolonas
  "L04A", // inmunosupresores
  "M01A", // AINE
  "M04A", // antigotosos
  "N02A", // opioides
  "N05B", // benzodiazepinas
]);

/**
 * Parejas declaradas. Todas propuestas: ninguna lleva firma todavía.
 *
 * Los grupos van en orden alfabético dentro de cada pareja para que la búsqueda
 * sea una sola comparación y no dos.
 */
export const DRUG_INTERACTIONS: readonly DrugInteraction[] = [
  {
    effect:
      "Aumenta el riesgo hemorrágico: los AINE inhiben la agregación plaquetaria y lesionan la mucosa gástrica.",
    groups: ["B01A", "M01A"],
    reviewedBy: null,
    severity: "alta",
    source: "Interacción de consenso; pendiente de validación clínica.",
  },
  {
    effect:
      "El trimetoprima-sulfametoxazol potencia el efecto anticoagulante y eleva el INR.",
    groups: ["B01A", "J01E"],
    reviewedBy: null,
    severity: "alta",
    source: "Interacción de consenso; pendiente de validación clínica.",
  },
  {
    effect: "Las quinolonas pueden potenciar el efecto anticoagulante.",
    groups: ["B01A", "J01M"],
    reviewedBy: null,
    severity: "moderada",
    source: "Interacción de consenso; pendiente de validación clínica.",
  },
  {
    effect:
      "Riesgo de hiperpotasemia: ambos retienen potasio por mecanismos distintos.",
    groups: ["C03D", "C09A"],
    reviewedBy: null,
    severity: "alta",
    source: "Interacción de consenso; pendiente de validación clínica.",
  },
  {
    effect:
      "Doble bloqueo del sistema renina-angiotensina: hiperpotasemia, hipotensión y deterioro renal.",
    groups: ["C09A", "C09C"],
    reviewedBy: null,
    severity: "alta",
    source: "Interacción de consenso; pendiente de validación clínica.",
  },
  {
    effect:
      "Los AINE reducen la filtración glomerular y antagonizan el efecto antihipertensivo.",
    groups: ["C09A", "M01A"],
    reviewedBy: null,
    severity: "moderada",
    source: "Interacción de consenso; pendiente de validación clínica.",
  },
  {
    effect:
      "Los AINE reducen la filtración glomerular y antagonizan el efecto antihipertensivo.",
    groups: ["C09C", "M01A"],
    reviewedBy: null,
    severity: "moderada",
    source: "Interacción de consenso; pendiente de validación clínica.",
  },
  {
    effect:
      "Los macrólidos elevan la concentración de la estatina: riesgo de miopatía y rabdomiólisis.",
    groups: ["C10A", "J01F"],
    reviewedBy: null,
    severity: "alta",
    source: "Interacción de consenso; pendiente de validación clínica.",
  },
  {
    effect:
      "El alopurinol inhibe el metabolismo de azatioprina y mercaptopurina: toxicidad medular.",
    groups: ["L04A", "M04A"],
    reviewedBy: null,
    severity: "alta",
    source: "Interacción de consenso; pendiente de validación clínica.",
  },
  {
    effect:
      "Depresión respiratoria y sedación por potenciación mutua sobre el sistema nervioso central.",
    groups: ["N02A", "N05B"],
    reviewedBy: null,
    severity: "alta",
    source: "Interacción de consenso; pendiente de validación clínica.",
  },
  {
    effect:
      "Los antiácidos con cationes divalentes quelan la quinolona y reducen su absorción.",
    groups: ["A02A", "J01M"],
    reviewedBy: null,
    severity: "moderada",
    source: "Interacción de consenso; pendiente de validación clínica.",
  },
];

/** Clave estable de una pareja, independiente del orden en que llegue. */
export function interactionKey(left: string, right: string): string {
  return [left, right].sort().join("+");
}

const BY_KEY = new Map(
  DRUG_INTERACTIONS.map((interaction) => [
    interactionKey(interaction.groups[0], interaction.groups[1]),
    interaction,
  ])
);

/** Interacción declarada entre dos grupos, o `null` si no hay ninguna. */
export function findInteraction(
  left: string,
  right: string
): DrugInteraction | null {
  return BY_KEY.get(interactionKey(left, right)) ?? null;
}

/** `true` si el catálogo se ha revisado sobre este grupo. */
export function isCovered(group: string): boolean {
  return COVERED_GROUPS.has(group);
}
