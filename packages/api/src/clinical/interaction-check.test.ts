import { describe, expect, test } from "bun:test";
import {
  COVERED_GROUPS,
  DRUG_INTERACTIONS,
  findInteraction,
  interactionKey,
} from "./interaction-catalog";
import {
  type ActiveMedication,
  checkInteractions,
  describeInteractionCheck,
  describeInteractions,
  requiresJustification,
} from "./interaction-check";

/** Warfarina: antitrombótico, grupo B01A. */
const warfarin: ActiveMedication = {
  atcCode: "B01AA03",
  genericName: "Warfarina",
  id: "med-warfarina",
};

/** Ibuprofeno: AINE, grupo M01A. Interacción declarada con B01A. */
const IBUPROFEN_ATC = "M01AE01";

describe("catalogo de interacciones", () => {
  test("cada pareja declarada esta dentro de la cobertura", () => {
    // Una pareja fuera de la cobertura declararia una interaccion sobre un
    // grupo del que el cotejo dice «no se comprobo»: se contradirian.
    for (const interaction of DRUG_INTERACTIONS) {
      expect(COVERED_GROUPS.has(interaction.groups[0])).toBe(true);
      expect(COVERED_GROUPS.has(interaction.groups[1])).toBe(true);
    }
  });

  test("no hay parejas duplicadas", () => {
    const keys = DRUG_INTERACTIONS.map((interaction) =>
      interactionKey(interaction.groups[0], interaction.groups[1])
    );
    expect(new Set(keys).size).toBe(keys.length);
  });

  test("se encuentra la pareja en cualquier orden", () => {
    expect(findInteraction("B01A", "M01A")).not.toBeNull();
    expect(findInteraction("M01A", "B01A")).not.toBeNull();
  });

  test("todas siguen pendientes de firma clinica", () => {
    // Cuando alguien las valide, esta prueba tendra que cambiar: es el
    // recordatorio de que el catalogo todavia no esta respaldado.
    for (const interaction of DRUG_INTERACTIONS) {
      expect(interaction.reviewedBy).toBeNull();
    }
  });
});

describe("cotejo de interacciones", () => {
  test("detecta warfarina con un AINE", () => {
    const result = checkInteractions({
      activeMedications: [warfarin],
      atcCode: IBUPROFEN_ATC,
    });

    expect(result.status).toBe("flagged");
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.severity).toBe("alta");
    expect(result.findings[0]?.otherMedicationName).toBe("Warfarina");
  });

  test("una pareja sin interaccion declarada, ambos cubiertos, queda comprobada", () => {
    // Omeprazol (A02B) y warfarina (B01A): los dos grupos estan revisados y no
    // hay pareja declarada, asi que aqui «clear» si es una afirmacion.
    const result = checkInteractions({
      activeMedications: [warfarin],
      atcCode: "A02BC01",
    });
    expect(result.status).toBe("clear");
  });

  test("un grupo fuera de la cobertura no da via libre", () => {
    // Levotiroxina (H03A) no esta en la lista de grupos revisados: la respuesta
    // no es «no hay interaccion», es «no se comprobo».
    const result = checkInteractions({
      activeMedications: [warfarin],
      atcCode: "H03AA01",
    });

    expect(result.status).toBe("unverifiable");
    expect(result.prescriptionReason).toContain("H03A");
  });

  test("la causa del farmaco prescrito no se atribuye a los activos", () => {
    // Decir «Warfarina (no se cubre el grupo H03A)» le adjudica a la warfarina
    // un grupo que no es el suyo: H03A es de la levotiroxina que se prescribe.
    const result = checkInteractions({
      activeMedications: [warfarin],
      atcCode: "H03AA01",
    });

    expect(result.unverifiable).toHaveLength(0);
    expect(result.unverifiableCount).toBe(1);
    expect(describeInteractionCheck(result)).toBe(
      "No se pudo comprobar: el catalogo de interacciones no cubre el grupo H03A del medicamento prescrito. Medicamentos activos sin cotejar: 1."
    );
  });

  test("un mismo farmaco repetido se nombra una vez", () => {
    // Nueve prescripciones de gentamicina no son nueve avisos distintos.
    const result = checkInteractions({
      activeMedications: [
        { atcCode: "J01GB03", genericName: "Gentamicina", id: "a" },
        { atcCode: "J01GB03", genericName: "Gentamicina", id: "b" },
      ],
      atcCode: IBUPROFEN_ATC,
    });

    expect(result.unverifiableCount).toBe(2);
    expect(describeInteractionCheck(result)).toBe(
      "No se pudo comprobar: Gentamicina (el catalogo no cubre el grupo J01G)."
    );
  });

  test("un medicamento activo sin ATC queda sin comprobar", () => {
    const result = checkInteractions({
      activeMedications: [
        { atcCode: null, genericName: "Escrito a mano", id: "med-x" },
      ],
      atcCode: IBUPROFEN_ATC,
    });

    expect(result.status).toBe("unverifiable");
    expect(result.unverifiable[0]?.reason).toBe("prescrito sin codigo ATC");
  });

  test("sin ATC en la prescripcion no se compara nada", () => {
    const result = checkInteractions({
      activeMedications: [warfarin],
      atcCode: null,
    });
    expect(result.status).toBe("unverifiable");
  });

  test("un paciente sin medicacion activa queda comprobado", () => {
    expect(
      checkInteractions({ activeMedications: [], atcCode: IBUPROFEN_ATC })
        .status
    ).toBe("clear");
  });

  test("una interaccion cierta pesa mas que una sin comprobar", () => {
    const result = checkInteractions({
      activeMedications: [
        warfarin,
        { atcCode: null, genericName: "Escrito a mano", id: "med-x" },
      ],
      atcCode: IBUPROFEN_ATC,
    });

    expect(result.status).toBe("flagged");
    expect(result.unverifiable).toHaveLength(1);
  });
});

describe("que se hace con el hallazgo", () => {
  test("una interaccion alta exige justificacion", () => {
    const result = checkInteractions({
      activeMedications: [warfarin],
      atcCode: IBUPROFEN_ATC,
    });
    expect(requiresJustification(result)).toBe(true);
  });

  test("una moderada se registra pero no bloquea", () => {
    // Enalapril (C09A) con ibuprofeno (M01A): media consulta de primaria.
    // Bloquearlo convertiria la barrera en un tramite, y un tramite diario se
    // despacha sin leerlo.
    const result = checkInteractions({
      activeMedications: [
        { atcCode: "C09AA02", genericName: "Enalapril", id: "med-enalapril" },
      ],
      atcCode: IBUPROFEN_ATC,
    });

    expect(result.status).toBe("flagged");
    expect(result.findings[0]?.severity).toBe("moderada");
    expect(requiresJustification(result)).toBe(false);
  });

  test("dos recetas del mismo farmaco son una sola interaccion en el aviso", () => {
    // Repetir la misma frase no informa: alarga el aviso, que es la forma mas
    // segura de que deje de leerse.
    const result = checkInteractions({
      activeMedications: [warfarin, { ...warfarin, id: "med-warfarina-2" }],
      atcCode: IBUPROFEN_ATC,
    });

    expect(result.findings).toHaveLength(2);
    expect(
      describeInteractions(result.findings).match(/Warfarina/g)
    ).toHaveLength(1);
  });

  test("el mismo farmaco escrito de dos formas es una sola linea", () => {
    // El catalogo devuelve «IBUPROFENO»; quien prescribe a mano escribe
    // «Ibuprofeno». Son el mismo farmaco.
    const result = checkInteractions({
      activeMedications: [
        { atcCode: "M01AE01", genericName: "Ibuprofeno", id: "a" },
        { atcCode: "M01AE01", genericName: "IBUPROFENO", id: "b" },
      ],
      atcCode: "C09AA02",
    });

    expect(result.findings).toHaveLength(2);
    expect(
      describeInteractions(result.findings).split("severidad")
    ).toHaveLength(2);
  });

  test("el resumen nombra el otro farmaco, la severidad y el efecto", () => {
    const result = checkInteractions({
      activeMedications: [warfarin],
      atcCode: IBUPROFEN_ATC,
    });
    const text = describeInteractions(result.findings);

    expect(text).toContain("Warfarina");
    expect(text).toContain("severidad alta");
    expect(text).toContain("hemorr");
  });
});
