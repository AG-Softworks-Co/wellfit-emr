/**
 * El generador RIPS ya no genera, y estas pruebas dicen eso.
 *
 * Antes comprobaban que se negaba a producir un fichero **mal formado** —sin
 * número de factura, sin consecutivo—. Ahora se niega antes, y por una razón
 * distinta: `modalidadGrupoServicioTecSal` salía de `encounter.care_modality`,
 * columna colombiana retirada al legado (ADR-0001).
 *
 * No se han «arreglado» las pruebas para que sigan pasando. Lo que comprobaban
 * dejó de ser cierto, así que ahora comprueban lo que sí lo es: que la negativa
 * llega, que llega **antes de tocar la base**, y que dice por qué.
 */

import { describe, expect, it } from "bun:test";
import type { Db } from "../context";
import {
  generateRipsPayload,
  RipsGeneratorRetiredError,
} from "./rips-generator";

const anyInput = {
  operationType: "FEV_RIPS" as const,
  organizationTaxId: "900123456",
  payerId: "test-payer",
  periodFrom: new Date("2026-01-01"),
  periodTo: new Date("2026-01-31"),
};

describe("el generador RIPS, retirado", () => {
  it("se niega a generar, con un error propio y no uno genérico", async () => {
    await expect(
      generateRipsPayload({} as Db, anyInput)
    ).rejects.toBeInstanceOf(RipsGeneratorRetiredError);
  });

  it("se niega sin tocar la base", async () => {
    /*
      `{} as Db` no tiene un solo metodo. Si el generador leyera algo antes de
      pararse, esto reventaria con un TypeError en vez de con el error propio —
      que es justo la diferencia entre pararse en la puerta y pararse a mitad,
      dejando consumido el consecutivo de la exportacion.
    */
    await expect(
      generateRipsPayload({} as Db, {
        ...anyInput,
        operationType: "RIPS_SIN_FACTURA",
      })
    ).rejects.toBeInstanceOf(RipsGeneratorRetiredError);
  });

  it("dice por qué, y no solo que no", async () => {
    // Quien lo vea fallar en produccion no tiene este fichero delante.
    let message = "";
    try {
      await generateRipsPayload({} as Db, anyInput);
    } catch (caught) {
      message = (caught as Error).message;
    }

    expect(message).toContain("care_modality");
    expect(message).toContain("ADR-0001");
  });

  it("no emite el campo vacío como alternativa", async () => {
    /*
      Es la comprobacion que protege la decision. Un fichero incompleto que
      parece completo se envia, se acepta y se incumple con fecha; nadie se
      entera hasta la auditoria. Si alguien «arregla» esto devolviendo un
      payload con el campo a null, esta prueba se lo dice.
    */
    const result = await generateRipsPayload({} as Db, anyInput).then(
      () => "generó un fichero",
      () => "se negó"
    );

    expect(result).toBe("se negó");
  });
});
