import { describe, expect, test } from "bun:test";

import type { SismedMode } from "../master-data/medication-product-policy";
import {
  identifyProduct,
  isIdentificationError,
  type PolicyContext,
  type ProductInput,
} from "./dispensed-product";

const ORIGINS = ["NO_IDENTIFICADO", "CAPTURA_MANUAL", "CATALOGO_LOCAL"];
const REASONS = ["PRODUCTO_SIN_CODIGO", "URGENCIA_ASISTENCIAL"];

function context(mode: SismedMode): PolicyContext {
  return {
    isKnownOrigin: (code) => ORIGINS.includes(code),
    isKnownReason: (code) => REASONS.includes(code),
    mode,
  };
}

function input(overrides: Partial<ProductInput> = {}): ProductInput {
  return {
    codigoSismed: null,
    missingReason: null,
    origenDato: "CAPTURA_MANUAL",
    ...overrides,
  };
}

describe("ningún modo impide despachar", () => {
  /*
    Es la comprobacion que sostiene el diseño entero, y la razon por la que la
    escalera existe. Si alguna posicion rechazara sin salida, se habria
    repetido en el sistema nuevo el pecado del que se esta sustituyendo: una
    regla de datos deteniendo a farmacia.
  */
  const MODES: SismedMode[] = ["OFF", "SOFT", "HARD"];

  test("con código, se dispensa en los tres modos", () => {
    for (const mode of MODES) {
      const result = identifyProduct(
        input({ codigoSismed: "ABC-123" }),
        context(mode)
      );
      expect(isIdentificationError(result)).toBe(false);
    }
  });

  test("sin código pero con motivo, se dispensa en los tres modos", () => {
    for (const mode of MODES) {
      const result = identifyProduct(
        input({ missingReason: "PRODUCTO_SIN_CODIGO" }),
        context(mode)
      );
      expect(isIdentificationError(result)).toBe(false);
    }
  });

  test("el único rechazo se resuelve eligiendo un motivo, no consiguiendo el código", () => {
    const blocked = identifyProduct(input(), context("HARD"));
    expect(isIdentificationError(blocked) && blocked.code).toBe(
      "MISSING_REASON_REQUIRED"
    );
    // El mensaje tiene que decir que se puede despachar igual: si suena a muro,
    // farmacia buscara la forma de rodearlo en vez de contestar.
    expect(isIdentificationError(blocked) && blocked.message).toContain(
      "Puede despachar igualmente"
    );

    const resolved = identifyProduct(
      input({ missingReason: "URGENCIA_ASISTENCIAL" }),
      context("HARD")
    );
    expect(isIdentificationError(resolved)).toBe(false);
  });
});

describe("la escalera distingue tres cosas distintas", () => {
  test("OFF no registra el hueco como algo que nadie miró", () => {
    const result = identifyProduct(input(), context("OFF"));
    expect(isIdentificationError(result)).toBe(false);
    if (!isIdentificationError(result)) {
      expect(result.status).toBe("undeclared_gap");
      // El motivo esta en la nota: sin el, dentro de un año nadie sabra si
      // falto por descuido o porque el padron no existia.
      expect(result.note).toContain("OFF");
    }
  });

  test("SOFT acepta el vacío pero lo deja escrito", () => {
    const result = identifyProduct(input(), context("SOFT"));
    if (!isIdentificationError(result)) {
      expect(result.status).toBe("undeclared_gap");
      expect(result.note).toContain("SOFT");
    }
  });

  test("HARD convierte el hueco en un hueco declarado", () => {
    const result = identifyProduct(
      input({ missingReason: "PADRON_NO_DISPONIBLE" }),
      { ...context("HARD"), isKnownReason: () => true }
    );
    if (!isIdentificationError(result)) {
      expect(result.status).toBe("declared_gap");
      expect(result.missingReason).toBe("PADRON_NO_DISPONIBLE");
    }
  });
});

describe("el origen del dato se exige siempre", () => {
  test("incluso en OFF, porque una fila sin origen no se puede interpretar", () => {
    const result = identifyProduct(
      input({ origenDato: "INVENTADO" }),
      context("OFF")
    );
    expect(isIdentificationError(result) && result.code).toBe("ORIGIN_UNKNOWN");
  });

  test("y el histórico se declara desconocido, no se retro-adivina", () => {
    // C-2, aplicacion directa de R—07: lo dispensado antes de que existiera
    // este concepto consta como lo que es.
    const result = identifyProduct(
      input({ origenDato: "NO_IDENTIFICADO" }),
      context("OFF")
    );
    expect(isIdentificationError(result)).toBe(false);
  });
});

describe("incoherencias de formulario no paran una dispensación", () => {
  test("un motivo junto a un código presente se descarta, no se rechaza", () => {
    /*
      Rechazarlo seria detener una dispensacion por una contradiccion que no
      afecta al hecho: el producto se identifico. Se deja constancia en la nota
      para que quien la lea sepa que se ignoro algo.
    */
    const result = identifyProduct(
      input({ codigoSismed: "ABC-123", missingReason: "URGENCIA_ASISTENCIAL" }),
      context("HARD")
    );
    expect(isIdentificationError(result)).toBe(false);
    if (!isIdentificationError(result)) {
      expect(result.status).toBe("identified");
      expect(result.missingReason).toBeNull();
      expect(result.note).toContain("descartó");
    }
  });

  test("un código con espacios alrededor sigue siendo un código", () => {
    const result = identifyProduct(
      input({ codigoSismed: "  ABC-123  " }),
      context("HARD")
    );
    if (!isIdentificationError(result)) {
      expect(result.status).toBe("identified");
      expect(result.note).toContain("ABC-123");
    }
  });

  test("un código vacío es ausencia, no un código", () => {
    // `""` llega de un formulario que se dejo en blanco. Tratarlo como codigo
    // guardaria una cadena vacia que luego nadie sabe distinguir de un hueco.
    const result = identifyProduct(
      input({ codigoSismed: "   " }),
      context("HARD")
    );
    expect(isIdentificationError(result) && result.code).toBe(
      "MISSING_REASON_REQUIRED"
    );
  });

  test("un motivo que no está en el catálogo se rechaza", () => {
    const result = identifyProduct(
      input({ missingReason: "porque sí" }),
      context("SOFT")
    );
    expect(isIdentificationError(result) && result.code).toBe(
      "REASON_NOT_RECOGNIZED"
    );
  });
});
