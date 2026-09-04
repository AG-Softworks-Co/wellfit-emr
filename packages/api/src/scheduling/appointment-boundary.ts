/**
 * Frontera de la cita (R—01 · G—01).
 *
 * «Una cita no contiene datos clinicos». La cita es un acuerdo administrativo:
 * quien, cuando, donde y por que motivo declarado. Lo que se encuentra, se mide
 * o se prescribe pertenece a la atencion, no a la cita.
 *
 * La razon no es purista. Lo escrito en la nota de una cita no se versiona
 * (R—07), no lleva firma de profesional, no entra en el indice de la historia
 * y no viaja en un bundle. Un hallazgo clinico anotado ahi queda fuera del
 * expediente aunque quien lo escribio crea lo contrario — y esa creencia es
 * peor que no haberlo escrito, porque nadie lo va a buscar donde si esta.
 *
 * Por eso esto **avisa y no bloquea**. Bloquear una nota libre por heuristica
 * terminaria rechazando texto administrativo legitimo, y la reaccion seria
 * escribirlo peor para esquivar el filtro. Avisar señala donde va el dato sin
 * perderlo.
 *
 * Logica pura, sin base de datos.
 */

export const CLINICAL_SIGNAL_CODES = [
  "DIAGNOSIS_CODE",
  "VITAL_SIGNS",
  "MEDICATION_DOSE",
  "LAB_RESULT",
] as const;

export type ClinicalSignalCode = (typeof CLINICAL_SIGNAL_CODES)[number];

export interface ClinicalSignal {
  /** Donde pertenece ese dato. */
  belongsTo: string;
  code: ClinicalSignalCode;
  /** Fragmento detectado, para que el aviso señale que lo disparo. */
  match: string;
}

/**
 * Patrones de alta precision.
 *
 * Se eligieron por especificidad, no por cobertura: es preferible no detectar
 * una nota clinica que marcar como clinica una administrativa. Un falso aviso
 * enseña la frontera al reves y hace que se ignore el siguiente.
 */
const PATTERNS: {
  belongsTo: string;
  code: ClinicalSignalCode;
  regex: RegExp;
}[] = [
  {
    belongsTo: "la pestaña Diagnósticos de la atención",
    code: "DIAGNOSIS_CODE",
    // CIE-10: letra + 2 digitos, con subcategoria opcional (J45, E11.9, I10X).
    regex: /\b[A-TV-Z]\d{2}(?:[.X]\d?)?\b/g,
  },
  {
    belongsTo: "la pestaña Observaciones de la atención",
    code: "VITAL_SIGNS",
    // Presion arterial (150/95), saturacion, frecuencias con su etiqueta.
    regex:
      /\b(?:PA|TA)\s*:?\s*\d{2,3}\s*\/\s*\d{2,3}\b|\bSat(?:O2)?\s*:?\s*\d{2,3}\s*%|\b(?:FC|FR|Temp)\s*:?\s*\d{2,3}\b/gi,
  },
  {
    belongsTo: "la pestaña Medicamentos de la atención",
    code: "MEDICATION_DOSE",
    // Dosis con frecuencia: «500 mg c/8h», «10 UI cada 12 horas».
    regex:
      /\b\d+(?:[.,]\d+)?\s*(?:mg|g|ml|mcg|UI|mEq)\b[^.]{0,20}?(?:c\/\s*\d+\s*h|cada\s+\d+\s*(?:h|horas)|\bVO\b|\bIV\b|\bIM\b|\bSC\b)/gi,
  },
  {
    belongsTo: "la pestaña Órdenes o Informes de la atención",
    code: "LAB_RESULT",
    // Resultados con analito y valor: «HbA1c 8.2», «glucosa 180 mg/dl».
    regex:
      /\b(?:HbA1c|hemoglobina glicosilada|glucosa|glicemia|creatinina|colesterol|trigliceridos|hematocrito|leucocitos|plaquetas)\b\s*:?\s*\d+(?:[.,]\d+)?/gi,
  },
];

/**
 * Busca contenido clinico en una nota administrativa.
 *
 * Devuelve una señal por tipo, no una por coincidencia: repetir cuatro veces
 * «parece un diagnostico» no añade informacion y convierte el aviso en ruido.
 */
export function detectClinicalContent(text: string | null): ClinicalSignal[] {
  if (!text?.trim()) {
    return [];
  }

  const signals: ClinicalSignal[] = [];
  for (const pattern of PATTERNS) {
    const match = text.match(pattern.regex);
    if (match?.[0]) {
      signals.push({
        belongsTo: pattern.belongsTo,
        code: pattern.code,
        match: match[0].trim(),
      });
    }
  }
  return signals;
}

const SIGNAL_LABELS: Record<ClinicalSignalCode, string> = {
  DIAGNOSIS_CODE: "un código diagnóstico",
  LAB_RESULT: "un resultado de laboratorio",
  MEDICATION_DOSE: "una dosis de medicamento",
  VITAL_SIGNS: "signos vitales",
};

export interface BoundaryWarning {
  message: string;
  signals: ClinicalSignal[];
}

/**
 * Redacta el aviso, diciendo **donde va** el dato.
 *
 * Un aviso que solo dice «esto no va aqui» deja a quien escribe sin salida y se
 * ignora. Decir donde si va es lo unico que cambia la conducta.
 */
export function appointmentNoteWarning(
  text: string | null
): BoundaryWarning | null {
  const signals = detectClinicalContent(text);
  if (signals.length === 0) {
    return null;
  }

  const detalle = signals
    .map(
      (signal) =>
        `${SIGNAL_LABELS[signal.code]} («${signal.match}») en ${signal.belongsTo}`
    )
    .join("; ");

  return {
    message: `La nota de la cita es administrativa y no forma parte de la historia clínica: no se versiona ni se firma. Registre ${detalle}.`,
    signals,
  };
}
