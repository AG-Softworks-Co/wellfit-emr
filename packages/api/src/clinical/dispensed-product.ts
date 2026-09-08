/**
 * Qué producto se entregó, y cuánto se exige saberlo.
 *
 * # La distinción que hace falta este módulo
 *
 * La prescripción nombra un **principio activo**: `generic_name` más `atc_code`.
 * Es lo correcto —prescribir una marca ata al paciente a un proveedor— y es lo
 * que hacen bien las tres barreras clínicas, que operan sobre ATC.
 *
 * Pero farmacia entrega un **producto comercial concreto**, con su marca, su
 * presentación y su lote. Hasta ahora eso no constaba en ninguna parte: se sabía
 * que se dispensó «paracetamol 500 mg» y no cuál de los treinta paracetamoles
 * del mercado salió del almacén. Sin eso no hay trazabilidad de lote hacia el
 * paciente, no hay reporte a SISMED, y una alerta sanitaria sobre un fabricante
 * no se puede convertir en una lista de pacientes.
 *
 * # La escalera, y por qué ninguna posición detiene a farmacia
 *
 * El padrón oficial peruano no está cargado y no depende de este equipo
 * (GAP-MED-001). Encender la exigencia antes de que exista la fuente convertiría
 * un hueco de catálogo en una farmacia parada, que es exactamente el pecado del
 * sistema al que se está sustituyendo.
 *
 * - `OFF` — no se pregunta, no se registra el hueco.
 * - `SOFT` — se pregunta, se acepta vacío, y el hueco **queda registrado**.
 * - `HARD` — se pregunta, y despachar sin código exige **un motivo tipificado**.
 *
 * `HARD` no es un muro: es una pregunta que siempre se puede contestar. El
 * medicamento sale en los tres modos. Lo que cambia es si su ausencia queda
 * escrita y si alguien tuvo que mirarla.
 *
 * # Lo que este módulo no hace jamás
 *
 * **No inventa un código.** Si el producto no se identifica, el resultado dice
 * que no se identificó — nunca genera un identificador sintético que pueda
 * confundirse con uno de DIGEMID o de SISMED. Un código falso pasa las
 * validaciones y llega al regulador; un hueco declarado, no.
 *
 * Módulo puro: quien lee la política y escribe en la base es el router.
 */

import type { SismedMode } from "../master-data/medication-product-policy";

/** Cómo quedó identificado el producto en una dispensación. */
export type ProductIdentificationStatus =
  /** Trae código del padrón. */
  | "identified"
  /** No trae código, y consta por qué. */
  | "declared_gap"
  /** No trae código y nadie dijo por qué. Solo posible en `OFF` y `SOFT`. */
  | "undeclared_gap";

export interface ProductIdentification {
  /** Motivo tipificado de la ausencia, si lo hay. */
  missingReason: string | null;
  /** Qué escribir en la ficha para quien la lea dentro de un año. */
  note: string;
  status: ProductIdentificationStatus;
}

export interface ProductIdentificationError {
  code: "MISSING_REASON_REQUIRED" | "REASON_NOT_RECOGNIZED" | "ORIGIN_UNKNOWN";
  message: string;
}

export interface ProductInput {
  /** Código SISMED, si se pudo obtener. */
  codigoSismed: string | null;
  /** Motivo tipificado si no hay código. */
  missingReason: string | null;
  /** De dónde salió la identificación. */
  origenDato: string;
}

export interface PolicyContext {
  /** `true` si el origen está en el vocabulario. */
  isKnownOrigin: (code: string) => boolean;
  /** `true` si el motivo está en el catálogo de motivos. */
  isKnownReason: (code: string) => boolean;
  mode: SismedMode;
}

/**
 * Decide cómo queda identificado el producto, o por qué falta un dato.
 *
 * El orden importa: primero el vocabulario del origen —que siempre se exige,
 * porque una fila sin origen no se puede interpretar en ningún modo—, después
 * la escalera.
 */
export function identifyProduct(
  input: ProductInput,
  context: PolicyContext
): ProductIdentification | ProductIdentificationError {
  if (!context.isKnownOrigin(input.origenDato)) {
    return {
      code: "ORIGIN_UNKNOWN",
      message: `Origen del dato no reconocido: ${input.origenDato}. Toda dispensación declara de dónde salió la identificación de su producto.`,
    };
  }

  const code = input.codigoSismed?.trim() || null;

  if (code) {
    /*
      Un motivo de ausencia junto a un codigo presente es contradictorio, pero
      no se rechaza: rechazarlo pararia una dispensacion por una incoherencia
      de formulario. Se ignora el motivo y se deja constancia en la nota.
    */
    return {
      missingReason: null,
      note: input.missingReason
        ? `Código ${code} (${input.origenDato}). Se descartó el motivo de ausencia: hay código.`
        : `Código ${code} (${input.origenDato}).`,
      status: "identified",
    };
  }

  if (context.mode === "OFF") {
    return {
      missingReason: null,
      note: "Sin código SISMED. La exigencia está en OFF: el padrón oficial aún no está cargado.",
      status: "undeclared_gap",
    };
  }

  if (input.missingReason) {
    if (!context.isKnownReason(input.missingReason)) {
      return {
        code: "REASON_NOT_RECOGNIZED",
        message: `Motivo de dispensación sin código no reconocido: ${input.missingReason}.`,
      };
    }
    return {
      missingReason: input.missingReason,
      note: `Sin código SISMED · ${input.missingReason}.`,
      status: "declared_gap",
    };
  }

  if (context.mode === "HARD") {
    /*
      El unico rechazo del modulo, y se puede resolver eligiendo un motivo de
      una lista — no obliga a conseguir el codigo. Farmacia despacha igual; lo
      que no puede es despachar sin que conste que falto.
    */
    return {
      code: "MISSING_REASON_REQUIRED",
      message:
        "Falta el código SISMED del producto. Puede despachar igualmente, pero indique por qué no lo lleva: el medicamento sale, el hueco queda registrado.",
    };
  }

  return {
    missingReason: null,
    note: "Sin código SISMED y sin motivo declarado. La exigencia está en SOFT.",
    status: "undeclared_gap",
  };
}

export function isIdentificationError(
  result: ProductIdentification | ProductIdentificationError
): result is ProductIdentificationError {
  return "code" in result;
}
