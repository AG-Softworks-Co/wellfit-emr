/**
 * Etiquetas legibles en español para los códigos clínicos que se persisten en
 * inglés. Convención del proyecto: la UI nunca muestra el código crudo.
 */

export const ENCOUNTER_CLASS_LABELS: Record<string, string> = {
  ambulatory: "Ambulatoria",
  emergency: "Urgencias",
  inpatient: "Hospitalización",
  virtual: "Virtual",
};

export const CARE_MODALITY_LABELS: Record<string, string> = {
  intramural: "Intramural",
  extramural: "Extramural",
  telemedicina: "Telemedicina",
};

/** Sexo al nacer (códigos RIPS: `H` hombre, `M` mujer, `I` indeterminado). */
export const SEX_AT_BIRTH_LABELS: Record<string, string> = {
  H: "Hombre",
  M: "Mujer",
  I: "Indeterminado",
};

export function encounterClassLabel(code: string): string {
  return ENCOUNTER_CLASS_LABELS[code] ?? code;
}

export function careModalityLabel(code: string): string {
  return CARE_MODALITY_LABELS[code] ?? code;
}

export function sexLabel(code: string): string {
  return SEX_AT_BIRTH_LABELS[code] ?? code;
}
