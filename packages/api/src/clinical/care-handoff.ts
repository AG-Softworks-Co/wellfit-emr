/**
 * Traspaso de responsabilidad clinica entre servicios.
 *
 * El traslado mueve la cama. El traspaso mueve **la responsabilidad y lo que
 * el que recibe necesita saber**, y son dos cosas distintas: hoy el paciente
 * llega a planta y lo que urgencias sabia de el se queda entre una nota suelta
 * y la memoria de quien lo llevo. Es el punto donde mas se pierde de todo el
 * episodio, y donde se repiten pruebas que ya estaban hechas.
 *
 * **Un traspaso jamas bloquea un traslado.** Un paciente critico no puede
 * esperar a que alguien termine de escribir: el movimiento fisico ocurre y el
 * traspaso queda pendiente, visible para la unidad que recibe. Un requisito
 * documental que retiene a un paciente en la puerta es peor que un traspaso
 * que llega diez minutos tarde.
 *
 * **Un traspaso tampoco mueve ni cierra nada.** No abre tramo de ubicacion, no
 * cambia la clase del episodio y no lo termina: es informacion sobre un cambio
 * que ya ocurrio. Si este modulo necesitara alguna vez trasladar o dar de
 * alta, el modelo se rompio — es la misma frontera que protege R—02.
 *
 * Logica pura, sin base de datos.
 */

/**
 * Las cuatro partes de un traspaso, en el orden en que se cuentan.
 *
 * Es SBAR, que es como se traspasa un paciente en la practica y lo que la OMS
 * recomienda para el traspaso clinico. No se inventa una estructura propia:
 * quien entrega y quien recibe ya la conocen, y una estructura nueva obligaria
 * a aprender un formulario en el peor momento posible.
 */
export const HANDOFF_SECTIONS = [
  "situation",
  "background",
  "assessment",
  "recommendation",
] as const;

export type HandoffSection = (typeof HANDOFF_SECTIONS)[number];

export const HANDOFF_SECTION_LABELS: Readonly<
  Record<HandoffSection, { help: string; label: string }>
> = {
  assessment: {
    help: "Estado actual, constantes relevantes, resultados que ya hay.",
    label: "Evaluación",
  },
  background: {
    help: "Antecedentes, alergias y medicación que importan ahora.",
    label: "Antecedentes",
  },
  recommendation: {
    help: "Qué queda pendiente y qué se espera de quien recibe.",
    label: "Recomendación",
  },
  situation: {
    help: "Por qué está aquí y qué pasó en este servicio.",
    label: "Situación",
  },
};

export type HandoffStatus = "accepted" | "pending" | "voided";

export interface HandoffContent {
  assessment: string;
  background: string;
  recommendation: string;
  situation: string;
}

export interface HandoffDraft {
  content: HandoffContent;
  /** Quien entrega. Un traspaso sin autor no traspasa nada. */
  fromPractitionerId: string | null;
  fromServiceUnitId: string;
  toServiceUnitId: string;
}

export class HandoffError extends Error {}

/**
 * Longitud minima de cada parte.
 *
 * No es una medida de calidad: es el suelo por debajo del cual la casilla se
 * rellena con un guion para poder seguir. Un traspaso que dice «ok» en las
 * cuatro partes es peor que no tenerlo, porque aparenta que la informacion
 * viajo.
 */
const MIN_SECTION_LENGTH = 10;

/** Rellenos habituales que pasan el minimo sin decir nada. */
const FILLER = new Set([
  "sin novedad",
  "sin novedades",
  "nada que reportar",
  "no aplica",
  "sin datos",
  "ninguno",
  "ninguna",
]);

/** El punto final no distingue «sin novedad» de «sin novedad.». */
const TRAILING_DOT = /\.$/;

function normalize(text: string): string {
  return text.trim().toLowerCase().replace(TRAILING_DOT, "");
}

/** Partes que faltan o no dicen nada, con su nombre para el mensaje. */
export function missingSections(content: HandoffContent): HandoffSection[] {
  return HANDOFF_SECTIONS.filter((section) => {
    const value = content[section]?.trim() ?? "";
    return value.length < MIN_SECTION_LENGTH || FILLER.has(normalize(value));
  });
}

/**
 * Comprueba que el traspaso se puede entregar.
 *
 * `Recomendación` puede quedar legitimamente en «nada pendiente», asi que el
 * relleno se rechaza en las otras tres: si no hay situacion, antecedentes ni
 * evaluacion, no hay traspaso.
 */
export function assertDeliverable(draft: HandoffDraft): void {
  if (!draft.fromPractitionerId) {
    throw new HandoffError(
      "El traspaso necesita el profesional que entrega: sin autor no hay responsabilidad que traspasar."
    );
  }

  if (draft.fromServiceUnitId === draft.toServiceUnitId) {
    throw new HandoffError(
      "Origen y destino son el mismo servicio: no hay nada que traspasar."
    );
  }

  const missing = missingSections(draft.content).filter(
    (section) => section !== "recommendation"
  );

  if (missing.length > 0) {
    const names = missing
      .map((section) => HANDOFF_SECTION_LABELS[section].label)
      .join(", ");
    throw new HandoffError(
      `Falta contenido en: ${names}. Un traspaso incompleto aparenta que la información viajó cuando no lo hizo.`
    );
  }
}

export interface HandoffRecord {
  acceptedBy: string | null;
  fromPractitionerId: string | null;
  status: string;
}

/**
 * Comprueba que el traspaso se puede aceptar.
 *
 * Quien acepta no puede ser quien entrega: un traspaso que se acepta a si
 * mismo no traspasa nada, solo deja el registro de que alguien pulso dos
 * botones. Y aceptar dos veces borraria quien lo recibio primero.
 */
export function assertAcceptable(
  record: HandoffRecord,
  acceptingPractitionerId: string
): void {
  if (record.status === "accepted") {
    throw new HandoffError("Este traspaso ya fue aceptado.");
  }
  if (record.status === "voided") {
    throw new HandoffError("Este traspaso fue anulado.");
  }
  if (record.status !== "pending") {
    throw new HandoffError(`Estado de traspaso desconocido: ${record.status}.`);
  }
  if (record.fromPractitionerId === acceptingPractitionerId) {
    throw new HandoffError(
      "Quien entrega no puede aceptar su propio traspaso: haría falta que lo recibiera otra persona."
    );
  }
}

/**
 * A partir de cuanto un traspaso pendiente deja de ser normal.
 *
 * Media hora es lo que tarda una planta en instalar a un paciente y leer lo
 * que le mandaron. Mas alla, nadie lo ha leido.
 */
export const HANDOFF_STALE_MINUTES = 30;

export interface PendingHandoff {
  deliveredAt: Date;
  id: string;
}

/** Traspasos entregados que nadie ha aceptado a tiempo. */
export function staleHandoffs(
  pending: readonly PendingHandoff[],
  now: number = Date.now()
): PendingHandoff[] {
  return pending.filter(
    (handoff) =>
      (now - handoff.deliveredAt.getTime()) / 60_000 >= HANDOFF_STALE_MINUTES
  );
}
