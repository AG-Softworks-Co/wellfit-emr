/**
 * Comprobación de dosis diaria máxima al prescribir.
 *
 * Tercera barrera de la misma familia que [[allergy-check]] e
 * [[interaction-check]], y con la misma forma deliberada: **tres** salidas, no
 * dos. `clear` afirma que se comparó y cabe; `exceeded` afirma que no cabe;
 * `unverifiable` dice que no se comprobó nada, que no es lo mismo que decir que
 * está bien.
 *
 * Aquí el tercer estado es todavía más importante que en las otras dos, porque
 * hay **cuatro** motivos distintos por los que este cotejo no puede afirmar
 * nada, y los cuatro son corrientes:
 *
 * 1. La receta no trae posología estructurada (es texto libre).
 * 2. El catálogo no cubre la sustancia —o no tiene techo fijo, como la
 *    warfarina—.
 * 3. Las unidades no son comparables (una pauta en mL contra un techo en mg).
 * 4. El paciente no es un adulto, o no se sabe su edad. Los techos del catálogo
 *    son de adulto: aplicarle a un niño de doce kilos el techo de paracetamol de
 *    un adulto convertiría una sobredosis real en un «clear».
 *
 * **Se suma la medicación activa de la misma sustancia.** El caso que de verdad
 * mata no suele ser una receta excesiva sino dos correctas: paracetamol pautado
 * en urgencias y paracetamol pautado en planta. Como en las interacciones, se
 * mira la medicación **del paciente** y no la del episodio.
 *
 * Lógica pura, sin base de datos.
 */

import type { DoseUnit } from "./max-dose-catalog";
import { findMaxDailyDose, type MaxDailyDose } from "./max-dose-catalog";

/** Edad a partir de la cual se aplican los techos de adulto del catálogo. */
const ADULT_AGE_YEARS = 18;

/**
 * Posología estructurada.
 *
 * Va aparte del texto libre que ya guardaba la receta y **no lo sustituye**: el
 * texto sigue siendo lo que lee quien administra. Estos tres números existen
 * solo para poder sumar, que es algo que una frase no permite hacer.
 */
export interface StructuredDose {
  /** Cantidad por toma. */
  amount: number | null | undefined;
  /** Tomas al día. */
  perDay: number | null | undefined;
  /** Unidad de la cantidad, tal como se escribió. */
  unit: string | null | undefined;
}

/** Prescripción activa del paciente que aporta dosis de la misma sustancia. */
export interface ActiveDose extends StructuredDose {
  atcCode: string | null;
  genericName: string;
  id: string;
}

export type MaxDoseCheckStatus = "clear" | "exceeded" | "unverifiable";

export interface MaxDoseCheckResult {
  /** Lo que ya aportaban otras recetas activas de la misma sustancia. */
  activeDaily: number;
  /** Techo aplicado, cuando se pudo aplicar uno. */
  ceiling: MaxDailyDose | null;
  /** Recetas activas que aportaron a la suma. */
  contributing: { id: string; name: string; daily: number }[];
  /** Dosis diaria de esta receta, en la unidad del techo. */
  prescribedDaily: number | null;
  /** Por qué no se pudo comprobar. Solo con `unverifiable`. */
  reason: string | null;
  status: MaxDoseCheckStatus;
  /**
   * Recetas activas de la misma sustancia que **no** se pudieron sumar.
   *
   * Se cuentan aparte porque cambian el significado de un `clear`: si dos de las
   * cinco recetas activas no se pudieron leer, el total comparado no es el total
   * real, y decirlo importa más que el número.
   */
  uncountedActive: number;
}

/** Familias de unidad. No se convierte entre ellas: no hay factor que valga. */
const MASS_TO_MG: Record<string, number> = {
  G: 1000,
  GR: 1000,
  MCG: 0.001,
  MG: 1,
  UG: 0.001,
  ΜG: 0.001,
};

const INTERNATIONAL_UNITS = new Set(["UI", "IU", "U"]);
const VOLUME_ML = new Set(["ML", "CC"]);

function canonicalUnit(unit: string): string {
  return unit
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .trim()
    .toUpperCase();
}

/**
 * Convierte una cantidad a la unidad del techo, o `null` si no son comparables.
 *
 * Devolver `null` en vez de arriesgar un factor es la única respuesta honesta:
 * de mL a mg no se pasa sin conocer la concentración, y adivinarla produciría un
 * número que parece una comprobación y no lo es.
 */
export function convertTo(
  amount: number,
  from: string | null | undefined,
  to: DoseUnit
): number | null {
  if (!from) {
    return null;
  }
  const unit = canonicalUnit(from);

  if (to === "mg") {
    const factor = MASS_TO_MG[unit];
    return factor === undefined ? null : amount * factor;
  }
  if (to === "UI") {
    return INTERNATIONAL_UNITS.has(unit) ? amount : null;
  }
  return VOLUME_ML.has(unit) ? amount : null;
}

/** La dosis diaria de una pauta, en la unidad del techo. */
function dailyDose(dose: StructuredDose, ceiling: MaxDailyDose): number | null {
  const { amount, perDay } = dose;
  if (
    amount === null ||
    amount === undefined ||
    perDay === null ||
    perDay === undefined
  ) {
    return null;
  }
  if (!(Number.isFinite(amount) && Number.isFinite(perDay))) {
    return null;
  }
  if (amount <= 0 || perDay <= 0) {
    return null;
  }
  const converted = convertTo(amount, dose.unit, ceiling.unit);
  return converted === null ? null : converted * perDay;
}

function unverifiable(reason: string): MaxDoseCheckResult {
  return {
    activeDaily: 0,
    ceiling: null,
    contributing: [],
    prescribedDaily: null,
    reason,
    status: "unverifiable",
    uncountedActive: 0,
  };
}

/**
 * Coteja la dosis diaria contra el techo de la sustancia.
 *
 * `patientAgeYears` es obligatorio en la firma y admite `null` a propósito: un
 * parámetro opcional se olvida de pasar, y olvidarlo aquí significaría comparar
 * a un niño contra un techo de adulto sin que nada lo advirtiera.
 */
export function checkMaxDose(input: {
  activeMedications: ActiveDose[];
  atcCode: string | null | undefined;
  dose: StructuredDose;
  patientAgeYears: number | null;
}): MaxDoseCheckResult {
  const ceiling = findMaxDailyDose(input.atcCode);
  if (!ceiling) {
    return unverifiable(
      input.atcCode
        ? `el catalogo de dosis maximas no cubre la sustancia ${input.atcCode}`
        : "el medicamento prescrito no tiene codigo ATC"
    );
  }

  if (input.patientAgeYears === null) {
    return unverifiable(
      "no consta la edad del paciente y los techos del catalogo son de adulto"
    );
  }
  if (input.patientAgeYears < ADULT_AGE_YEARS) {
    return unverifiable(
      "el paciente no es adulto y la dosificacion pediatrica va por peso, que este catalogo no cubre"
    );
  }

  const prescribedDaily = dailyDose(input.dose, ceiling);
  if (prescribedDaily === null) {
    return unverifiable(
      "la receta no trae dosis por toma, tomas al dia o unidad comparable con el techo"
    );
  }

  // Solo suma lo que es la misma sustancia. Sumar la familia entera daria
  // totales sin sentido clinico —dos antibioticos distintos no comparten techo—
  // y la primera vez que un aviso carece de sentido deja de leerse.
  const sameSubstance = input.activeMedications.filter(
    (medication) => medication.atcCode?.trim().toUpperCase() === ceiling.atcCode
  );

  const contributing: MaxDoseCheckResult["contributing"] = [];
  let uncountedActive = 0;

  for (const medication of sameSubstance) {
    const daily = dailyDose(medication, ceiling);
    if (daily === null) {
      uncountedActive += 1;
      continue;
    }
    contributing.push({
      daily,
      id: medication.id,
      name: medication.genericName,
    });
  }

  const activeDaily = contributing.reduce((sum, item) => sum + item.daily, 0);
  const total = prescribedDaily + activeDaily;

  return {
    activeDaily,
    ceiling,
    contributing,
    prescribedDaily,
    reason: null,
    status: total > ceiling.maxDailyDose ? "exceeded" : "clear",
    uncountedActive,
  };
}

/** `true` si el resultado no se deja pasar sin justificar. */
export function requiresJustification(result: MaxDoseCheckResult): boolean {
  return result.status === "exceeded";
}

export interface MaxDoseOverrideError {
  code: "REASON_REQUIRED" | "REASON_TOO_SHORT";
  message: string;
}

/** El mismo mínimo que las otras dos barreras, por la misma razón. */
const MIN_OVERRIDE_REASON_LENGTH = 15;

/** Comprueba la justificación antes del INSERT, no después. */
export function validateMaxDoseOverride(
  reason: string | null | undefined
): MaxDoseOverrideError | null {
  const text = reason?.trim() ?? "";
  if (text.length === 0) {
    return {
      code: "REASON_REQUIRED",
      message:
        "Escriba la justificacion clinica para prescribir por encima del techo diario: queda en la historia con su nombre y la hora.",
    };
  }
  if (text.length < MIN_OVERRIDE_REASON_LENGTH) {
    return {
      code: "REASON_TOO_SHORT",
      message:
        "La justificacion debe explicar por que se supera el techo diario, no solo rellenar.",
    };
  }
  return null;
}

/** Cifra legible, sin decimales cuando no hacen falta. */
function amountText(value: number, unit: DoseUnit): string {
  const rounded = Math.round(value * 100) / 100;
  return `${rounded} ${unit}`;
}

/** El exceso, redactado para el prescriptor y para la auditoría. */
export function describeExcess(result: MaxDoseCheckResult): string {
  const { ceiling, prescribedDaily } = result;
  if (!(ceiling && prescribedDaily !== null)) {
    return "";
  }
  const total = prescribedDaily + result.activeDaily;
  // No se repite el nombre de la sustancia: quien llama a esto ya lo ha dicho,
  // y «Paracetamol supera la dosis maxima: Paracetamol: 5000 mg» se lee como un
  // fallo del sistema justo cuando mas falta hace que se lea como un aviso.
  const parts = [
    `${amountText(total, ceiling.unit)} al dia frente a un techo de ${amountText(ceiling.maxDailyDose, ceiling.unit)}`,
  ];
  if (result.contributing.length > 0) {
    const already = result.contributing
      .map((item) => `${item.name} (${amountText(item.daily, ceiling.unit)})`)
      .join("; ");
    parts.push(
      `Esta receta aporta ${amountText(prescribedDaily, ceiling.unit)} y ya habia activas: ${already}`
    );
  }
  // La nota del catalogo ya viene puntuada; añadir otro punto produce «3.000
  // mg..», que es de esas cosas pequeñas que hacen dudar del resto del aviso.
  return `${parts.join(". ")}. ${ceiling.note}`;
}

/**
 * Deja por escrito lo que el cotejo comprobó, o lo que no pudo comprobar.
 *
 * Un `clear` con recetas activas sin sumar **no** se deja mudo: el total que se
 * comparó no era el total real, y quien lea la orden mañana necesita saberlo.
 */
export function describeMaxDoseCheck(
  result: MaxDoseCheckResult
): string | null {
  if (result.status === "exceeded") {
    return describeExcess(result);
  }
  if (result.status === "unverifiable") {
    return `No se pudo comprobar: ${result.reason}.`;
  }
  if (result.uncountedActive > 0 && result.ceiling) {
    return `Comprobado contra ${amountText(result.ceiling.maxDailyDose, result.ceiling.unit)} al dia, pero ${result.uncountedActive} receta(s) activa(s) de la misma sustancia no traian posologia comparable y no entraron en la suma.`;
  }
  return null;
}
