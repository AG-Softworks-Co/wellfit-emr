import { describe, expect, test } from "bun:test";

import {
  ALLERGY_CODE_SYSTEM_ATC,
  ALLERGY_CODE_SYSTEM_NON_DRUG,
  type AllergyRecord,
  atcGroupOf,
  checkAllergies,
  describeConflicts,
  isAtcGroup,
  validateAllergyOverride,
} from "./allergy-check";

/** La alergia del hallazgo: penicilinas, criticidad alta, anafilaxia. */
const penicillinAllergy: AllergyRecord = {
  codeSystem: ALLERGY_CODE_SYSTEM_ATC,
  criticality: "high",
  id: "alg-1",
  reactionText: "anafilaxia",
  status: "active",
  substanceCode: "J01C",
};

describe("subgrupo ATC", () => {
  test("recorta el codigo completo al cuarto nivel", () => {
    expect(atcGroupOf("J01CE01")).toBe("J01C");
    expect(atcGroupOf("j01ce08")).toBe("J01C");
  });

  test("acepta un subgrupo ya recortado", () => {
    expect(atcGroupOf("J01C")).toBe("J01C");
    expect(isAtcGroup("J01C")).toBe(true);
  });

  test("no recorta a ciegas lo que no es ATC", () => {
    // «PENICILINA» recortada a cuatro daria «PENI», que compararia con
    // cualquier cosa que empiece igual y no significa nada.
    expect(atcGroupOf("PENICILINA")).toBeNull();
    expect(atcGroupOf("")).toBeNull();
    expect(atcGroupOf(null)).toBeNull();
    expect(isAtcGroup("PENI")).toBe(false);
  });
});

describe("cotejo de alergia al prescribir", () => {
  test("el hallazgo: penicilina G a un alergico a penicilinas ya no pasa", () => {
    const result = checkAllergies({
      allergies: [penicillinAllergy],
      atcCode: "J01CE01",
    });

    expect(result.status).toBe("conflict");
    expect(result.conflicts).toHaveLength(1);
    expect(result.conflicts[0]?.matchedGroup).toBe("J01C");
    expect(result.conflicts[0]?.criticality).toBe("high");
  });

  test("coteja la otra codificacion del mismo farmaco", () => {
    // El catalogo guarda «Penicilina G Benzatinica 1.200.000 U.I.» como
    // J01CE01 en una entrada y como J01CE08 en otra. Al cuarto nivel las dos
    // caen bajo J01C; al quinto, una de las dos se habria escapado.
    expect(
      checkAllergies({ allergies: [penicillinAllergy], atcCode: "J01CE08" })
        .status
    ).toBe("conflict");
  });

  test("una alergia guardada al quinto nivel sigue cotejando", () => {
    const precise = { ...penicillinAllergy, substanceCode: "J01CE01" };
    expect(
      checkAllergies({ allergies: [precise], atcCode: "J01CE01" }).status
    ).toBe("conflict");
  });

  test("no bloquea otro grupo terapeutico", () => {
    // Gentamicina es J01G: mismo primer nivel que las penicilinas, distinto
    // subgrupo. Bloquear aqui entrenaria a ignorar el aviso.
    const result = checkAllergies({
      allergies: [penicillinAllergy],
      atcCode: "J01GB03",
    });
    expect(result.status).toBe("clear");
    expect(result.conflicts).toHaveLength(0);
  });

  test("una alergia resuelta o inactiva no bloquea", () => {
    for (const status of ["resolved", "inactive"]) {
      expect(
        checkAllergies({
          allergies: [{ ...penicillinAllergy, status }],
          atcCode: "J01CE01",
        }).status
      ).toBe("clear");
    }
  });

  test("un alergeno no farmacologico no coteja contra ningun ATC", () => {
    const latex: AllergyRecord = {
      codeSystem: ALLERGY_CODE_SYSTEM_NON_DRUG,
      criticality: "high",
      id: "alg-latex",
      reactionText: "urticaria",
      status: "active",
      substanceCode: "Latex",
    };
    const result = checkAllergies({
      allergies: [latex],
      atcCode: "J01CE01",
    });
    expect(result.status).toBe("clear");
    expect(result.unverifiable).toHaveLength(0);
  });
});

describe("lo que no se pudo comprobar", () => {
  test("una prescripcion sin ATC no da via libre: da «no verificable»", () => {
    const result = checkAllergies({
      allergies: [penicillinAllergy],
      atcCode: null,
    });

    expect(result.status).toBe("unverifiable");
    expect(result.unverifiable[0]?.reason).toBe("prescription-without-atc");
  });

  test("una alergia en texto libre no da via libre", () => {
    const legacy: AllergyRecord = {
      ...penicillinAllergy,
      codeSystem: "texto",
      substanceCode: "Penicilina",
    };
    const result = checkAllergies({
      allergies: [legacy],
      atcCode: "J01CE01",
    });

    expect(result.status).toBe("unverifiable");
    expect(result.unverifiable[0]?.reason).toBe("allergy-not-coded");
  });

  test("un paciente sin alergias queda comprobado, no pendiente", () => {
    expect(checkAllergies({ allergies: [], atcCode: null }).status).toBe(
      "clear"
    );
  });

  test("una coincidencia cierta pesa mas que una sin comprobar", () => {
    const legacy: AllergyRecord = {
      ...penicillinAllergy,
      codeSystem: "texto",
      id: "alg-2",
      substanceCode: "Mariscos",
    };
    const result = checkAllergies({
      allergies: [penicillinAllergy, legacy],
      atcCode: "J01CE01",
    });

    expect(result.status).toBe("conflict");
    expect(result.unverifiable).toHaveLength(1);
  });
});

describe("justificacion para prescribir pese a la alergia", () => {
  test("sin motivo, no pasa", () => {
    expect(validateAllergyOverride(null)?.code).toBe("REASON_REQUIRED");
    expect(validateAllergyOverride("   ")?.code).toBe("REASON_REQUIRED");
  });

  test("un motivo de relleno no es una justificacion", () => {
    expect(validateAllergyOverride("ok")?.code).toBe("REASON_TOO_SHORT");
    expect(validateAllergyOverride("urgente")?.code).toBe("REASON_TOO_SHORT");
  });

  test("una justificacion clinica pasa", () => {
    expect(
      validateAllergyOverride(
        "Alergia referida sin reaccion documentada; sin alternativa para sifilis gestacional."
      )
    ).toBeNull();
  });
});

describe("resumen del cotejo", () => {
  test("nombra el grupo, la criticidad y la reaccion", () => {
    // «J01C (J01C, criticidad alta)» no le dice a nadie de que alergia se le
    // esta hablando, y el aviso que no se entiende se despacha igual de rapido
    // que el que no existe.
    expect(
      describeConflicts([
        {
          allergyId: "alg-1",
          criticality: "high",
          matchedGroup: "J01C",
          reactionText: "anafilaxia",
          substanceCode: "J01C",
        },
      ])
    ).toBe("Penicilinas (J01C, criticidad alta, reaccion: anafilaxia)");
  });

  test("la misma alergia registrada dos veces se nombra una vez", () => {
    // Pasa: en la base local llegaron a convivir dos filas J01C identicas.
    // Repetir la linea no anade informacion, solo alarga el aviso.
    const conflict = {
      allergyId: "alg-1",
      criticality: "high",
      matchedGroup: "J01C",
      reactionText: "anafilaxia",
      substanceCode: "J01C",
    };

    expect(
      describeConflicts([conflict, { ...conflict, allergyId: "alg-2" }])
    ).toBe("Penicilinas (J01C, criticidad alta, reaccion: anafilaxia)");
  });

  test("dos reacciones distintas al mismo grupo si se nombran las dos", () => {
    // Aqui no hay repeticion: son dos hechos clinicos distintos sobre el mismo
    // grupo, y quien prescribe necesita ver los dos.
    const base = {
      allergyId: "alg-1",
      criticality: "high",
      matchedGroup: "J01C",
      substanceCode: "J01C",
    };

    expect(
      describeConflicts([
        { ...base, reactionText: "anafilaxia" },
        { ...base, allergyId: "alg-2", reactionText: "urticaria" },
      ])
    ).toBe(
      "Penicilinas (J01C, criticidad alta, reaccion: anafilaxia); Penicilinas (J01C, criticidad alta, reaccion: urticaria)"
    );
  });

  test("un grupo sin nombre declarado cae en su codigo", () => {
    expect(
      describeConflicts([
        {
          allergyId: "alg-2",
          criticality: null,
          matchedGroup: "S01E",
          reactionText: null,
          substanceCode: "S01E",
        },
      ])
    ).toBe("S01E (S01E)");
  });
});
