import { describe, expect, test } from "bun:test";
import { COVERED_SUBSTANCES, findMaxDailyDose } from "./max-dose-catalog";
import {
  type ActiveDose,
  checkMaxDose,
  convertTo,
  describeMaxDoseCheck,
  requiresJustification,
  validateMaxDoseOverride,
} from "./max-dose-check";

const ADULT = 40;

/** Quinto nivel ATC: una letra, dos digitos, dos letras, dos digitos. */
const ATC_LEVEL_5 = /^[A-Z]\d{2}[A-Z]{2}\d{2}$/;

function check(input: {
  amount?: number | null;
  perDay?: number | null;
  unit?: string | null;
  atcCode?: string | null;
  age?: number | null;
  active?: ActiveDose[];
}) {
  return checkMaxDose({
    activeMedications: input.active ?? [],
    atcCode: input.atcCode === undefined ? "N02BE01" : input.atcCode,
    dose: {
      amount: input.amount === undefined ? 500 : input.amount,
      perDay: input.perDay === undefined ? 3 : input.perDay,
      unit: input.unit === undefined ? "mg" : input.unit,
    },
    patientAgeYears: input.age === undefined ? ADULT : input.age,
  });
}

describe("checkMaxDose — dentro del techo", () => {
  test("una pauta corriente de paracetamol pasa", () => {
    const result = check({ amount: 500, perDay: 3 });
    expect(result.status).toBe("clear");
    expect(result.prescribedDaily).toBe(1500);
    expect(result.ceiling?.maxDailyDose).toBe(4000);
  });

  test("justo en el techo no lo supera", () => {
    const result = check({ amount: 1000, perDay: 4 });
    expect(result.prescribedDaily).toBe(4000);
    expect(result.status).toBe("clear");
  });

  test("un clear limpio no escribe detalle", () => {
    expect(describeMaxDoseCheck(check({}))).toBeNull();
  });
});

describe("checkMaxDose — por encima del techo", () => {
  test("una toma sola que ya se pasa", () => {
    const result = check({ amount: 1000, perDay: 5 });
    expect(result.status).toBe("exceeded");
    expect(requiresJustification(result)).toBe(true);
  });

  test("el detalle nombra el total, el techo y el matiz del catálogo", () => {
    const detail = describeMaxDoseCheck(check({ amount: 1000, perDay: 5 }));
    expect(detail).toContain("5000 mg");
    expect(detail).toContain("4000 mg");
    expect(detail).toContain("hepatopatía");
  });

  test("no repite el nombre del fármaco ni encadena puntos", () => {
    // Quien llama a esto ya ha dicho el nombre; repetirlo se lee como un fallo
    // del sistema justo cuando mas falta hace que se lea como un aviso.
    const detail = describeMaxDoseCheck(check({ amount: 1000, perDay: 5 }));
    expect(detail).not.toContain("Paracetamol:");
    expect(detail).not.toContain("..");
  });

  test("gramos se convierten antes de comparar", () => {
    const result = check({ amount: 1, perDay: 5, unit: "g" });
    expect(result.prescribedDaily).toBe(5000);
    expect(result.status).toBe("exceeded");
  });
});

describe("checkMaxDose — la suma con la medicación activa", () => {
  const activeParacetamol: ActiveDose = {
    amount: 1000,
    atcCode: "N02BE01",
    genericName: "PARACETAMOL",
    id: "act-1",
    perDay: 3,
    unit: "mg",
  };

  test("dos recetas correctas por separado se pasan juntas", () => {
    const result = check({
      active: [activeParacetamol],
      amount: 500,
      perDay: 3,
    });
    expect(result.activeDaily).toBe(3000);
    expect(result.prescribedDaily).toBe(1500);
    expect(result.status).toBe("exceeded");
  });

  test("el aviso dice cuánto aportaba ya lo activo", () => {
    const detail = describeMaxDoseCheck(
      check({ active: [activeParacetamol], amount: 500, perDay: 3 })
    );
    expect(detail).toContain("PARACETAMOL");
    expect(detail).toContain("3000 mg");
  });

  test("otra sustancia no suma aunque sea de la misma familia", () => {
    const ibuprofeno: ActiveDose = {
      amount: 600,
      atcCode: "M01AE01",
      genericName: "IBUPROFENO",
      id: "act-2",
      perDay: 3,
      unit: "mg",
    };
    const result = check({ active: [ibuprofeno], amount: 500, perDay: 3 });
    expect(result.activeDaily).toBe(0);
    expect(result.status).toBe("clear");
  });

  test("una activa sin posología se cuenta como no sumada, no como cero", () => {
    const sinPauta: ActiveDose = {
      amount: null,
      atcCode: "N02BE01",
      genericName: "PARACETAMOL",
      id: "act-3",
      perDay: null,
      unit: null,
    };
    const result = check({ active: [sinPauta], amount: 500, perDay: 3 });
    expect(result.status).toBe("clear");
    expect(result.uncountedActive).toBe(1);
    expect(describeMaxDoseCheck(result)).toContain("no entraron en la suma");
  });
});

describe("checkMaxDose — los cuatro motivos de «no se comprobó»", () => {
  test("sin código ATC", () => {
    const result = check({ atcCode: null });
    expect(result.status).toBe("unverifiable");
    expect(result.reason).toContain("no tiene codigo ATC");
  });

  test("sustancia fuera del catálogo", () => {
    const result = check({ atcCode: "B01AA03" });
    expect(result.status).toBe("unverifiable");
    expect(result.reason).toContain("no cubre la sustancia");
  });

  test("sin posología estructurada", () => {
    const result = check({ amount: null, perDay: null });
    expect(result.status).toBe("unverifiable");
    expect(result.reason).toContain("no trae dosis por toma");
  });

  test("unidad no comparable con el techo", () => {
    const result = check({ unit: "mL" });
    expect(result.status).toBe("unverifiable");
  });

  test("edad desconocida", () => {
    const result = check({ age: null });
    expect(result.status).toBe("unverifiable");
    expect(result.reason).toContain("edad");
  });

  test("paciente pediátrico no se compara contra techo de adulto", () => {
    const result = check({ age: 6, amount: 1000, perDay: 5 });
    expect(result.status).toBe("unverifiable");
    expect(result.reason).toContain("pediatrica");
  });

  test("cero tomas al día no es una pauta", () => {
    expect(check({ perDay: 0 }).status).toBe("unverifiable");
  });

  test("una cantidad negativa no es una pauta", () => {
    expect(check({ amount: -500 }).status).toBe("unverifiable");
  });

  test("nada de esto exige justificación: no se afirmó nada", () => {
    expect(requiresJustification(check({ atcCode: null }))).toBe(false);
  });
});

describe("convertTo", () => {
  test("gramos a miligramos", () => {
    expect(convertTo(2, "g", "mg")).toBe(2000);
  });

  test("microgramos a miligramos", () => {
    expect(convertTo(500, "mcg", "mg")).toBe(0.5);
  });

  test("la caja y los acentos no importan", () => {
    expect(convertTo(1, "MG", "mg")).toBe(1);
    expect(convertTo(1, "µg", "mg")).toBe(0.001);
  });

  test("de mililitros a miligramos no se pasa sin la concentración", () => {
    expect(convertTo(10, "mL", "mg")).toBeNull();
  });

  test("unidades internacionales no son masa", () => {
    expect(convertTo(1000, "UI", "mg")).toBeNull();
    expect(convertTo(1000, "UI", "UI")).toBe(1000);
  });

  test("una unidad desconocida no se adivina", () => {
    expect(convertTo(1, "cucharadas", "mg")).toBeNull();
  });
});

describe("validateMaxDoseOverride", () => {
  test("sin motivo se rechaza", () => {
    expect(validateMaxDoseOverride(null)?.code).toBe("REASON_REQUIRED");
    expect(validateMaxDoseOverride("   ")?.code).toBe("REASON_REQUIRED");
  });

  test("un motivo de relleno se rechaza", () => {
    expect(validateMaxDoseOverride("ok")?.code).toBe("REASON_TOO_SHORT");
  });

  test("una justificación real pasa", () => {
    expect(
      validateMaxDoseOverride(
        "Dolor oncologico refractario, pauta acordada con el comite de dolor."
      )
    ).toBeNull();
  });
});

describe("el catálogo", () => {
  test("cada entrada declara de dónde sale y quién la avaló", () => {
    for (const code of COVERED_SUBSTANCES) {
      const entry = findMaxDailyDose(code);
      expect(entry?.source.length).toBeGreaterThan(0);
      // Mientras nadie firme, la entrada esta propuesta. Esta prueba falla el
      // dia en que alguien la de por validada sin firmarla.
      expect(entry?.reviewedBy).toBeNull();
    }
  });

  test("los techos son positivos y las sustancias, de quinto nivel", () => {
    for (const code of COVERED_SUBSTANCES) {
      const entry = findMaxDailyDose(code);
      expect(entry?.maxDailyDose).toBeGreaterThan(0);
      expect(code).toMatch(ATC_LEVEL_5);
    }
  });

  test("los fármacos sin techo fijo quedan deliberadamente fuera", () => {
    // Warfarina la fija el INR; morfina en dolor oncologico se titula sin
    // techo; los corticoides dependen de la indicacion. Un numero inventado
    // para cualquiera de los tres seria peor que no comprobar.
    expect(COVERED_SUBSTANCES.has("B01AA03")).toBe(false);
    expect(COVERED_SUBSTANCES.has("N02AA01")).toBe(false);
    expect(COVERED_SUBSTANCES.has("H02AB07")).toBe(false);
  });

  test("no hay sustancias repetidas", () => {
    const codes = [...COVERED_SUBSTANCES];
    expect(new Set(codes).size).toBe(codes.length);
  });
});
