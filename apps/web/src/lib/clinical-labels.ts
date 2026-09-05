/**
 * Etiquetas legibles en español para los códigos clínicos que se persisten en
 * inglés. Convención del proyecto: la UI nunca muestra el código crudo.
 */

/**
 * Clase FHIR del episodio.
 *
 * Las claves son los codigos que el modelo guarda —AMB, EMER, IMP, OBSENC—. La
 * tabla anterior usaba palabras inglesas («ambulatory», «emergency») que ninguna
 * fila tenia, asi que la pantalla mostraba «EMER» en crudo. Se conservan esas
 * formas largas como alias porque quedan episodios antiguos con ellas.
 */
export const ENCOUNTER_CLASS_LABELS: Record<string, string> = {
  AMB: "Ambulatoria",
  EMER: "Urgencias",
  IMP: "Hospitalizacion",
  OBSENC: "Observacion",
  ambulatory: "Ambulatoria",
  emergency: "Urgencias",
  inpatient: "Hospitalizacion",
  virtual: "Virtual",
};

/**
 * Modalidad de atencion.
 *
 * Las claves numericas son los codigos que el modelo guarda, tomados del
 * catalogo `ModalidadAtencion`; las palabras son formas antiguas que aun
 * quedan en filas creadas antes. Sin los codigos, la pantalla mostraba «01».
 */
/**
 * Rol de un participante en la atencion.
 *
 * Son los mismos valores que ofrece el formulario de participantes; tenerlos
 * aqui evita que una pantalla muestre `primary` mientras otra dice «Medico
 * tratante» para el mismo dato.
 */
export const PARTICIPANT_ROLE_LABELS: Record<string, string> = {
  anesthesiologist: "Anestesiologo",
  assistant: "Asistente",
  consultant: "Consultor",
  nurse: "Enfermeria",
  primary: "Medico tratante",
  resident: "Residente",
};

export function participantRoleLabel(code: string): string {
  return PARTICIPANT_ROLE_LABELS[code] ?? code;
}

export const CARE_MODALITY_LABELS: Record<string, string> = {
  "01": "Intramural",
  "02": "Extramural unidad movil",
  "03": "Extramural domiciliaria",
  "04": "Extramural jornada de salud",
  "06": "Telemedicina interactiva",
  "07": "Telemedicina no interactiva",
  "08": "Telemedicina telexperticia",
  "09": "Telemedicina telemonitoreo",
  extramural: "Extramural",
  intramural: "Intramural",
  telemedicina: "Telemedicina",
};

/**
 * Sexo al nacer segun el catalogo peruano (`config/master-data`): M/F/I.
 *
 * No es la convencion colombiana H/M: con esa tabla, un paciente registrado
 * como `M` (masculino) se mostraba como «Mujer». La fuente de verdad es el
 * catalogo, y estas etiquetas deben coincidir con el.
 */
export const SEX_AT_BIRTH_LABELS: Record<string, string> = {
  M: "Masculino",
  F: "Femenino",
  I: "Intersexual",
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
