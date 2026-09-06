import { describe, expect, test } from "bun:test";

import {
  allergyCodingState,
  defaultRecodeReason,
  suggestGroups,
  summarizeCoding,
} from "./allergy-coding";
import type { AllergenGroup } from "./atc-allergen-groups";

function group(
  code: string,
  label: string | null,
  substances: string[]
): AllergenGroup {
  return { code, label, medicationCount: substances.length, substances };
}

const CATALOG: AllergenGroup[] = [
  group("J01C", "Penicilinas", [
    "AMOXICILINA",
    "PENICILINA G BENZATINICA",
    "AMPICILINA",
  ]),
  group("J01D", "Cefalosporinas", ["CEFALEXINA", "CEFTRIAXONA"]),
  group("M01A", "Antiinflamatorios no esteroideos", [
    "IBUPROFENO",
    "NAPROXENO",
  ]),
  group("N02B", null, ["PARACETAMOL", "ACIDO ACETILSALICILICO"]),
];

describe("allergyCodingState", () => {
  test("una alergia en ATC con grupo válido es comprobable", () => {
    expect(
      allergyCodingState({
        codeSystem: "ATC",
        status: "active",
        substanceCode: "J01C",
      })
    ).toBe("checkable");
  });

  test("un ATC de quinto nivel también sirve: se recorta al grupo", () => {
    expect(
      allergyCodingState({
        codeSystem: "ATC",
        status: "active",
        substanceCode: "J01CE01",
      })
    ).toBe("checkable");
  });

  test("el látex no es una laguna: no se prescribe", () => {
    expect(
      allergyCodingState({
        codeSystem: "NO-FARMACOLOGICO",
        status: "active",
        substanceCode: "LATEX",
      })
    ).toBe("non-drug");
  });

  test("texto libre queda sin codificar", () => {
    expect(
      allergyCodingState({
        codeSystem: "TEXTO",
        status: "active",
        substanceCode: "Penicilina",
      })
    ).toBe("uncoded");
  });

  test("un código de otro vocabulario tampoco sirve", () => {
    // Alguien registró un CIE-10 —un diagnóstico— como alérgeno. Se ve en la
    // cabecera con criticidad alta y no puede frenar ninguna receta.
    expect(
      allergyCodingState({
        codeSystem: "CIE10",
        status: "active",
        substanceCode: "A000",
      })
    ).toBe("uncoded");
  });

  test("un ATC mal formado no cuenta como codificado", () => {
    expect(
      allergyCodingState({
        codeSystem: "ATC",
        status: "active",
        substanceCode: "PENICILINA",
      })
    ).toBe("uncoded");
  });

  test("una alergia resuelta queda fuera del cotejo por diseño", () => {
    expect(
      allergyCodingState({
        codeSystem: "TEXTO",
        status: "resolved",
        substanceCode: "Penicilina",
      })
    ).toBe("inactive");
  });
});

describe("summarizeCoding", () => {
  test("cuenta cada clase por separado", () => {
    const summary = summarizeCoding([
      { codeSystem: "ATC", status: "active", substanceCode: "J01C" },
      { codeSystem: "TEXTO", status: "active", substanceCode: "Penicilina" },
      {
        codeSystem: "NO-FARMACOLOGICO",
        status: "active",
        substanceCode: "LATEX",
      },
      { codeSystem: "TEXTO", status: "resolved", substanceCode: "Sulfas" },
    ]);
    expect(summary).toEqual({ checkable: 1, nonDrug: 1, uncoded: 1 });
  });

  test("sin alergias, todo a cero", () => {
    expect(summarizeCoding([])).toEqual({
      checkable: 0,
      nonDrug: 0,
      uncoded: 0,
    });
  });
});

describe("suggestGroups", () => {
  test("propone el grupo que se llama como el alérgeno", () => {
    // El grupo se llama «Penicilinas»: que su propio nombre coincida es mejor
    // razon que contener una sustancia parecida, y la propuesta lo dice.
    const [first] = suggestGroups("penicilina", CATALOG);
    expect(first?.code).toBe("J01C");
    expect(first?.reason).toContain("Penicilinas");
  });

  test("cuando el grupo no tiene nombre, propone por la sustancia y la nombra", () => {
    const [first] = suggestGroups("paracetamol", CATALOG);
    expect(first?.code).toBe("N02B");
    expect(first?.matchedSubstance).toBe("PARACETAMOL");
  });

  test("una coincidencia exacta de sustancia manda sobre el nombre del grupo", () => {
    const [first] = suggestGroups("ibuprofeno", CATALOG);
    expect(first?.code).toBe("M01A");
  });

  test("el nombre del grupo también sirve", () => {
    const [first] = suggestGroups("cefalospor", CATALOG);
    expect(first?.code).toBe("J01D");
  });

  test("los acentos y la caja no importan", () => {
    expect(suggestGroups("PENICILÍNA".normalize("NFC"), CATALOG)[0]?.code).toBe(
      "J01C"
    );
  });

  test("un texto demasiado corto no propone nada", () => {
    // «sal» coincidiria con media farmacopea. Una sugerencia que acierta poco
    // se acepta a ciegas igual que una que acierta mucho.
    expect(suggestGroups("sal", CATALOG)).toEqual([]);
    expect(suggestGroups("", CATALOG)).toEqual([]);
  });

  test("un alérgeno que no está en el catálogo no inventa un grupo", () => {
    expect(suggestGroups("mariscos", CATALOG)).toEqual([]);
  });

  test("no devuelve más de cinco propuestas", () => {
    const many: AllergenGroup[] = Array.from({ length: 20 }, (_, index) =>
      group(`X${String(index).padStart(2, "0")}A`, null, ["CILINA TEST"])
    );
    expect(suggestGroups("cilina", many).length).toBeLessThanOrEqual(5);
  });

  test("la variante ortográfica de la DCI también encuentra el grupo", () => {
    /*
      El caso real que lo motivo: el catalogo escribe «CIPROFLOXACINA» en el
      grupo sistemico J01M (859 presentaciones) y «CIPROFLOXACINO» en el colirio
      S01A (62). Quien escribia «ciprofloxacino» recibia el colirio y no el
      sistemico — una propuesta real, plausible y equivocada.
    */
    const catalog: AllergenGroup[] = [
      {
        code: "J01M",
        label: null,
        medicationCount: 859,
        substances: ["CIPROFLOXACINA"],
      },
      {
        code: "S01A",
        label: null,
        medicationCount: 62,
        substances: ["CIPROFLOXACINO"],
      },
    ];
    const [first] = suggestGroups("ciprofloxacino", catalog);
    expect(first?.code).toBe("S01A");
    expect(
      suggestGroups("ciprofloxacino", catalog).map((s) => s.code)
    ).toContain("J01M");
  });

  test("a igualdad de coincidencia manda el grupo más grande", () => {
    const catalog: AllergenGroup[] = [
      {
        code: "S02A",
        label: null,
        medicationCount: 2,
        substances: ["CIPROFLOXACINA"],
      },
      {
        code: "J01M",
        label: null,
        medicationCount: 859,
        substances: ["CIPROFLOXACINA"],
      },
    ];
    // La alergia que alguien documenta casi siempre es al sistemico, no a las
    // dos presentaciones oticas que comparten el nombre.
    expect(suggestGroups("ciprofloxacina", catalog)[0]?.code).toBe("J01M");
  });

  test("cada propuesta explica por qué se propone", () => {
    for (const suggestion of suggestGroups("penicilina", CATALOG)) {
      expect(suggestion.reason.length).toBeGreaterThan(0);
    }
  });
});

describe("defaultRecodeReason", () => {
  test("nombra el código anterior, su vocabulario y el nuevo grupo", () => {
    const reason = defaultRecodeReason("A000", "CIE10", "J01C");
    expect(reason).toContain("A000");
    expect(reason).toContain("CIE10");
    expect(reason).toContain("J01C");
  });

  test("es lo bastante largo para pasar la validación de corrección", () => {
    // `validateCorrection` exige un minimo. Un motivo por defecto que no lo
    // pasara convertiria el boton en un callejon sin salida.
    expect(defaultRecodeReason("X", "TEXTO", "J01C").length).toBeGreaterThan(
      20
    );
  });
});
