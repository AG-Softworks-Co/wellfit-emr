import { describe, expect, test } from "bun:test";

import {
  centsToSoles,
  type DispenseState,
  nextDispenseStatus,
  type ReturnReason,
  returnableQuantity,
  returnEffect,
  summarizeWaste,
  validateReturn,
} from "./medication-dispense";

const REASONS: ReturnReason[] = [
  {
    active: true,
    code: "SUSPENSION_MEDICA",
    default_destination: "restock",
    description: "",
    display_name: "Suspensión médica",
    requires_note: true,
    wasteful: false,
  },
  {
    active: true,
    code: "ALTA_PACIENTE",
    default_destination: "restock",
    description: "",
    display_name: "Alta del paciente",
    requires_note: false,
    wasteful: false,
  },
  {
    active: true,
    code: "DETERIORO_O_VENCIMIENTO",
    default_destination: "destroy",
    description: "",
    display_name: "Deterioro o vencimiento",
    requires_note: true,
    wasteful: true,
  },
];

const dispensadas = (
  overrides: Partial<DispenseState> = {}
): DispenseState => ({
  dispensedQuantity: 10,
  returnedQuantity: 0,
  unitCostCents: 250,
  ...overrides,
});

describe("R—03 · la devolución exige causa clínica", () => {
  test("rechaza una causal administrativa que no está en el catálogo", () => {
    // Este es el corazón de la regla: «reagendamiento» es justo el workaround
    // del legacy que el modelo nuevo no debe permitir.
    const error = validateReturn(
      {
        destination: "restock",
        note: "El paciente cambió de cita",
        quantity: 5,
        reasonCode: "REAGENDAMIENTO",
      },
      dispensadas(),
      REASONS
    );
    expect(error?.code).toBe("UNKNOWN_REASON");
    expect(error?.message).toContain("causas clínicas");
  });

  test("rechaza un motivo desactivado aunque exista", () => {
    const error = validateReturn(
      {
        destination: "restock",
        note: null,
        quantity: 1,
        reasonCode: "OBSOLETO",
      },
      dispensadas(),
      [
        ...REASONS,
        {
          active: false,
          code: "OBSOLETO",
          default_destination: "restock",
          description: "",
          display_name: "Obsoleto",
          requires_note: false,
          wasteful: false,
        },
      ]
    );
    expect(error?.code).toBe("UNKNOWN_REASON");
  });

  test("exige nota cuando el motivo la requiere", () => {
    const error = validateReturn(
      {
        destination: "restock",
        note: "   ",
        quantity: 2,
        reasonCode: "SUSPENSION_MEDICA",
      },
      dispensadas(),
      REASONS
    );
    expect(error?.code).toBe("NOTE_REQUIRED");
  });

  test("no exige nota cuando el motivo se explica solo", () => {
    expect(
      validateReturn(
        {
          destination: "restock",
          note: null,
          quantity: 2,
          reasonCode: "ALTA_PACIENTE",
        },
        dispensadas(),
        REASONS
      )
    ).toBeNull();
  });
});

describe("cantidad devuelta", () => {
  test("no se puede devolver más de lo entregado", () => {
    const error = validateReturn(
      {
        destination: "restock",
        note: null,
        quantity: 12,
        reasonCode: "ALTA_PACIENTE",
      },
      dispensadas(),
      REASONS
    );
    expect(error?.code).toBe("QUANTITY_EXCEEDS_DISPENSED");
    expect(error?.message).toContain("10 unidades");
  });

  test("descuenta lo ya devuelto antes", () => {
    const estado = dispensadas({ returnedQuantity: 7 });
    expect(returnableQuantity(estado)).toBe(3);

    const error = validateReturn(
      {
        destination: "restock",
        note: null,
        quantity: 4,
        reasonCode: "ALTA_PACIENTE",
      },
      estado,
      REASONS
    );
    expect(error?.message).toContain("3 unidades");
  });

  test("una dispensación ya devuelta por completo lo dice", () => {
    const error = validateReturn(
      {
        destination: "restock",
        note: null,
        quantity: 1,
        reasonCode: "ALTA_PACIENTE",
      },
      dispensadas({ returnedQuantity: 10 }),
      REASONS
    );
    expect(error?.message).toContain("por completo");
  });

  test("rechaza cantidades no positivas", () => {
    for (const quantity of [0, -3, Number.NaN]) {
      const error = validateReturn(
        {
          destination: "restock",
          note: null,
          quantity,
          reasonCode: "ALTA_PACIENTE",
        },
        dispensadas(),
        REASONS
      );
      expect(error?.code).toBe("QUANTITY_NOT_POSITIVE");
    }
  });
});

describe("efecto económico", () => {
  test("lo que vuelve a stock no es pérdida", () => {
    const efecto = returnEffect(
      {
        destination: "restock",
        note: null,
        quantity: 4,
        reasonCode: "ALTA_PACIENTE",
      },
      dispensadas()
    );
    expect(efecto.restockedUnits).toBe(4);
    expect(efecto.wastedCents).toBe(0);
    expect(efecto.wastedUnits).toBe(0);
  });

  test("lo que se destruye se valoriza en céntimos", () => {
    const efecto = returnEffect(
      {
        destination: "destroy",
        note: "Cadena de frío rota",
        quantity: 4,
        reasonCode: "DETERIORO_O_VENCIMIENTO",
      },
      dispensadas()
    );
    expect(efecto.wastedUnits).toBe(4);
    expect(efecto.wastedCents).toBe(1000);
    expect(efecto.restockedUnits).toBe(0);
  });
});

describe("estado de la dispensación", () => {
  test("una devolución parcial no la cierra", () => {
    expect(nextDispenseStatus(dispensadas(), 3)).toBe("partially_returned");
  });

  test("devolver el resto la cierra", () => {
    expect(nextDispenseStatus(dispensadas({ returnedQuantity: 7 }), 3)).toBe(
      "returned"
    );
  });

  test("sin devolución sigue dispensada", () => {
    expect(nextDispenseStatus(dispensadas(), 0)).toBe("dispensed");
  });
});

describe("resumen de desperdicio", () => {
  test("cuenta solo lo destruido y agrupa por motivo", () => {
    const resumen = summarizeWaste([
      {
        destination: "destroy",
        reasonCode: "DETERIORO_O_VENCIMIENTO",
        unitCostCents: 250,
        units: 4,
      },
      {
        destination: "restock",
        reasonCode: "ALTA_PACIENTE",
        unitCostCents: 250,
        units: 6,
      },
      {
        destination: "destroy",
        reasonCode: "REACCION_ADVERSA",
        unitCostCents: 1200,
        units: 2,
      },
    ]);

    // Reintegrar no es desperdiciar: contarlo inflaría el KPI y ocultaría el
    // problema real.
    expect(resumen.totalWastedUnits).toBe(6);
    expect(resumen.totalWastedCents).toBe(1000 + 2400);
    expect(resumen.restockedUnits).toBe(6);
    // Ordenado por costo: lo caro primero, que es donde está el dinero.
    expect(resumen.byReason[0]?.reasonCode).toBe("REACCION_ADVERSA");
  });

  test("sin devoluciones el resumen es cero, no vacío", () => {
    const resumen = summarizeWaste([]);
    expect(resumen.totalWastedCents).toBe(0);
    expect(resumen.byReason).toEqual([]);
  });
});

describe("presentación", () => {
  test("los céntimos se muestran como soles", () => {
    // Se guarda en céntimos para no arrastrar decimales en la aritmética.
    expect(centsToSoles(3400)).toContain("34");
    expect(centsToSoles(0)).toContain("0");
  });
});
