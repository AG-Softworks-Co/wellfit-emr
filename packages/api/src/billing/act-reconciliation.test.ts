import { describe, expect, test } from "bun:test";

import {
  type BilledItem,
  type ClinicalAct,
  describeReconciliation,
  reconcile,
  validateActLink,
} from "./act-reconciliation";

const acto = (
  id: string,
  code: string,
  serviceType: ClinicalAct["serviceType"] = "procedimiento"
): ClinicalAct => ({
  code,
  description: `Acto ${code}`,
  id,
  serviceType,
});

const linea = (
  id: string,
  serviceId: string | null,
  serviceCode: string,
  serviceType: BilledItem["serviceType"] = "procedimiento"
): BilledItem => ({
  id,
  quantity: 1,
  serviceCode,
  serviceId,
  serviceType,
});

describe("R—06 · una línea no puede afirmar un acto que no existe", () => {
  test("un acto de otro episodio se rechaza", () => {
    const error = validateActLink(
      {
        serviceCode: "890201",
        serviceId: "acto-de-otro",
        serviceType: "procedimiento",
      },
      [acto("acto-1", "890201")]
    );
    expect(error?.code).toBe("ACT_NOT_IN_ENCOUNTER");
    expect(error?.message).toContain("otra atención");
  });

  test("un código que no es el del acto se rechaza", () => {
    // Si se dejara divergir, la línea diría una cosa y el acto otra, y al
    // conciliar no habría forma de saber cuál de los dos es el bueno.
    const error = validateActLink(
      {
        serviceCode: "890301",
        serviceId: "acto-1",
        serviceType: "procedimiento",
      },
      [acto("acto-1", "890201")]
    );
    expect(error?.code).toBe("CODE_MISMATCH");
    expect(error?.message).toContain("890201");
  });

  test("un tipo que no corresponde al acto se rechaza", () => {
    const error = validateActLink(
      {
        serviceCode: "890201",
        serviceId: "acto-1",
        serviceType: "medicamento",
      },
      [acto("acto-1", "890201", "procedimiento")]
    );
    expect(error?.code).toBe("TYPE_MISMATCH");
  });

  test("un vínculo correcto pasa", () => {
    expect(
      validateActLink(
        {
          serviceCode: "890201",
          serviceId: "acto-1",
          serviceType: "procedimiento",
        },
        [acto("acto-1", "890201")]
      )
    ).toBeNull();
  });

  test("una línea sin acto declarado no se rechaza", () => {
    // Hay cobros legítimos sin acto clínico —una estancia, un insumo—. Exigir
    // uno empujaría a colgar la línea del acto que estuviera a mano, que es
    // peor que no tener vínculo.
    expect(
      validateActLink(
        {
          serviceCode: "ESTANCIA",
          serviceId: null,
          serviceType: "otro_servicio",
        },
        []
      )
    ).toBeNull();
  });
});

describe("qué quedó sin facturar y qué sin respaldo", () => {
  test("un acto que nadie factura se reporta", () => {
    const report = reconcile(
      [acto("acto-1", "890201"), acto("acto-2", "890301")],
      [linea("item-1", "acto-1", "890201")]
    );
    expect(report.unbilledActs).toHaveLength(1);
    expect(report.unbilledActs[0]?.act.id).toBe("acto-2");
    expect(report.unbilledActs[0]?.message).toContain("no se ha facturado");
  });

  test("una línea sin acto se reporta pero no invalida nada", () => {
    const report = reconcile(
      [acto("acto-1", "890201")],
      [linea("item-1", "acto-1", "890201"), linea("item-2", null, "ESTANCIA")]
    );
    expect(report.unbackedItems).toHaveLength(1);
    expect(report.unbackedItems[0]?.serviceCode).toBe("ESTANCIA");
  });

  test("facturar dos veces el mismo acto se detecta", () => {
    const report = reconcile(
      [acto("acto-1", "890201")],
      [linea("item-1", "acto-1", "890201"), linea("item-2", "acto-1", "890201")]
    );
    expect(report.duplicates).toHaveLength(1);
    expect(report.duplicates[0]?.itemIds).toEqual(["item-1", "item-2"]);
  });

  test("dos actos iguales el mismo día son dos actos, no un duplicado", () => {
    // Comparar por código en vez de por acto haría invisible el segundo
    // procedimiento y lo trataría como doble facturación del primero.
    const report = reconcile(
      [acto("acto-1", "890201"), acto("acto-2", "890201")],
      [linea("item-1", "acto-1", "890201"), linea("item-2", "acto-2", "890201")]
    );
    expect(report.duplicates).toEqual([]);
    expect(report.unbilledActs).toEqual([]);
    expect(report.isClean).toBe(true);
  });

  test("todo cuadrado se declara limpio", () => {
    const report = reconcile(
      [acto("acto-1", "890201")],
      [linea("item-1", "acto-1", "890201")]
    );
    expect(report.isClean).toBe(true);
    expect(describeReconciliation(report)).toContain("cada línea su acto");
  });

  test("un episodio sin actos ni líneas está limpio, no roto", () => {
    expect(reconcile([], []).isClean).toBe(true);
  });

  test("actos sin ninguna línea: todo sin facturar", () => {
    const report = reconcile([acto("acto-1", "890201")], []);
    expect(report.isClean).toBe(false);
    expect(report.unbilledActs).toHaveLength(1);
    expect(report.unbackedItems).toEqual([]);
  });
});

describe("resumen de la conciliación", () => {
  test("enumera cada tipo de discrepancia", () => {
    const report = reconcile(
      [acto("acto-1", "890201"), acto("acto-2", "890301")],
      [
        linea("item-1", "acto-1", "890201"),
        linea("item-2", "acto-1", "890201"),
        linea("item-3", null, "ESTANCIA"),
      ]
    );
    const texto = describeReconciliation(report);
    expect(texto).toContain("1 acto sin facturar");
    expect(texto).toContain("1 línea sin acto");
    expect(texto).toContain("más de una vez");
  });

  test("el singular y el plural concuerdan", () => {
    const uno = describeReconciliation(
      reconcile([acto("a", "1"), acto("b", "2")], [])
    );
    expect(uno).toContain("2 actos sin facturar");
  });
});
