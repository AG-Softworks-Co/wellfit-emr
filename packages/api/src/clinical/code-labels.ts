/**
 * Etiquetas legibles en español para los códigos clínicos que se persisten en
 * inglés o en código.
 *
 * # La regla
 *
 * **Un mapa de etiquetas se deriva de un vocabulario cerrado; nunca es un
 * superconjunto escrito a mano.** Si el tipo tiene cuatro valores, el mapa tiene
 * cuatro entradas y lo garantiza el compilador — `Record<Vocabulario, string>`
 * falla tanto si falta una como si sobra.
 *
 * # Por qué
 *
 * Los dos mapas de este fichero traducían valores que el sistema no admite.
 * `ENCOUNTER_CLASS_LABELS` tenía ocho entradas para un vocabulario de cuatro, y
 * el de modalidad tenía once para uno de nueve. No era cosmético: el diálogo
 * «Iniciar atención» construía sus desplegables **desde estos mapas**, así que
 * ofrecía «Ambulatoria» dos veces, «Urgencias» dos veces, y una «Virtual» que el
 * servidor rechaza. Y como los alias tenían etiqueta bonita, un episodio con un
 * valor inválido se pintaba igual que uno correcto: el usuario no podía ver —y
 * por tanto no podía corregir— un dato roto.
 *
 * Un dato inválido que se pinta como válido es peor que un dato inválido
 * visible. Por eso `labelFor` devuelve también si lo conocía, y lo que no está
 * en el vocabulario se pinta **crudo y marcado**, jamás traducido.
 */

import { SCHEDULE_MODALITIES } from "../scheduling/slot-generation";
import { ENCOUNTER_CLASSES } from "./encounter-transfer";

/** Qué pintar, y si el vocabulario lo reconocía. */
export interface CodeLabel {
  /** `false` ⇒ pinte `label` crudo y marcado como no catalogado. */
  known: boolean;
  label: string;
}

/**
 * Traduce un código, y dice si lo conocía.
 *
 * Un código desconocido vuelve tal cual con `known: false`. No se inventa una
 * etiqueta y no se sustituye por un guion: quien mira la pantalla es la única
 * persona en posición de arreglar el dato, y no puede arreglar lo que no ve.
 */
export function labelFor<TCode extends string>(
  labels: Record<TCode, string>,
  code: string | null | undefined
): CodeLabel {
  if (!code) {
    return { known: false, label: "" };
  }
  const label = (labels as Record<string, string | undefined>)[code];
  return label === undefined
    ? { known: false, label: code }
    : { known: true, label };
}

/** Las opciones que un desplegable puede ofrecer: el vocabulario, una vez cada una. */
export function optionsOf<TCode extends string>(
  vocabulary: readonly TCode[],
  labels: Record<TCode, string>
): { label: string; value: TCode }[] {
  return vocabulary.map((value) => ({ label: labels[value], value }));
}

// ---------------------------------------------------------- clase del episodio

/**
 * Clase FHIR del episodio: es lo que responde a la modalidad
 * ambulatoria/hospitalaria/emergencia que exige §5 de la localización peruana.
 *
 * El vocabulario se importa del dominio en vez de copiarse. Copiado, las dos
 * listas empiezan iguales y divergen en el primer cambio — que es exactamente
 * como nacieron los alias que este fichero acaba de perder.
 */
export type EncounterClass = (typeof ENCOUNTER_CLASSES)[number];

export const ENCOUNTER_CLASS_LABELS: Record<EncounterClass, string> = {
  AMB: "Ambulatoria",
  EMER: "Urgencias",
  IMP: "Hospitalizacion",
  OBSENC: "Observacion",
};

export function encounterClassLabel(
  code: string | null | undefined
): CodeLabel {
  return labelFor(ENCOUNTER_CLASS_LABELS, code);
}

export const ENCOUNTER_CLASS_OPTIONS = optionsOf(
  ENCOUNTER_CLASSES,
  ENCOUNTER_CLASS_LABELS
);

// ------------------------------------------------------------ rol en el episodio

/**
 * Rol de un participante en la atención.
 *
 * **Este vocabulario todavía no es cerrado en el servidor**: la columna
 * `encounter_participant.participant_role` acepta cualquier cadena. Aquí se
 * declara cerrado igualmente, de modo que un rol que no esté en la lista se
 * pinte marcado — que es la forma de que el hueco se vea en vez de disimularse.
 *
 * Le falta `responsable`, que no es sinónimo de tratante: en un episodio con
 * varios profesionales, responsable es quien firma. Pendiente (H-2).
 */
export const PARTICIPANT_ROLES = [
  "anesthesiologist",
  "assistant",
  "consultant",
  "nurse",
  "primary",
  "resident",
] as const;

export type ParticipantRole = (typeof PARTICIPANT_ROLES)[number];

export const PARTICIPANT_ROLE_LABELS: Record<ParticipantRole, string> = {
  anesthesiologist: "Anestesiologo",
  assistant: "Asistente",
  consultant: "Consultor",
  nurse: "Enfermeria",
  primary: "Medico tratante",
  resident: "Residente",
};

export function participantRoleLabel(
  code: string | null | undefined
): CodeLabel {
  return labelFor(PARTICIPANT_ROLE_LABELS, code);
}

export const PARTICIPANT_ROLE_OPTIONS = optionsOf(
  PARTICIPANT_ROLES,
  PARTICIPANT_ROLE_LABELS
);

// ------------------------------------------------------------------------ sexo

/**
 * Sexo al nacer segun el catalogo peruano (`config/master-data`): M/F/I.
 *
 * No es la convencion colombiana H/M: con esa tabla, un paciente registrado
 * como `M` (masculino) se mostraba como «Mujer». La fuente de verdad es el
 * catalogo, y estas etiquetas deben coincidir con el.
 */
export const SEXES_AT_BIRTH = ["M", "F", "I"] as const;

export type SexAtBirth = (typeof SEXES_AT_BIRTH)[number];

export const SEX_AT_BIRTH_LABELS: Record<SexAtBirth, string> = {
  M: "Masculino",
  F: "Femenino",
  I: "Intersexual",
};

export function sexLabel(code: string | null | undefined): CodeLabel {
  return labelFor(SEX_AT_BIRTH_LABELS, code);
}

// ------------------------------------------------ modalidad del cupo y la cita

/**
 * Modalidad de la parrilla, el cupo y la cita: cómo se presta la atención.
 *
 * **Es un eje distinto de la clase del episodio**, no una alternativa. Una
 * teleconsulta es ambulatoria *y* telemedicina a la vez. Por eso vive en su
 * propia columna desde siempre en la agenda, y por eso el ADR-0001 retiró la
 * columna colombiana que intentaba decir las dos cosas con un solo campo.
 *
 * El vocabulario se importa de `SCHEDULE_MODALITIES`, que es lo que el servidor
 * valida. Este mapa existía **dos veces escrito a mano** —en `agenda-shared` y
 * en `agenda-model`— y ya había divergido: el mismo cupo se llamaba
 * «Telemedicina» en una pantalla y «Teleconsulta» en otra.
 *
 * Se conserva «Telemedicina» porque es lo que dice la columna: la modalidad de
 * un cupo es telemedicina, y la cita que se pone encima es una teleconsulta.
 * Nombrar la modalidad por lo que se hace en ella confundía las dos cosas.
 */
export type ScheduleModality = (typeof SCHEDULE_MODALITIES)[number];

export const SCHEDULE_MODALITY_LABELS: Record<ScheduleModality, string> = {
  domiciliaria: "Domiciliaria",
  presencial: "Presencial",
  telemedicina: "Telemedicina",
};

export function scheduleModalityLabel(
  code: string | null | undefined
): CodeLabel {
  return labelFor(SCHEDULE_MODALITY_LABELS, code);
}

export const SCHEDULE_MODALITY_OPTIONS = optionsOf(
  SCHEDULE_MODALITIES,
  SCHEDULE_MODALITY_LABELS
);
