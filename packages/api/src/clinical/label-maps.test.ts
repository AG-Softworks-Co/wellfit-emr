/**
 * La regla de los mapas de etiquetas.
 *
 * Lo que se protege no es código de pantalla: es que **la lista de opciones que
 * se le ofrece a un clínico sea exactamente el vocabulario que el servidor
 * admite**, ni una más ni una menos. Por eso el mapa vive en el dominio junto a
 * la lista de la que se deriva, y no en `apps/web`, donde estaba y donde nada
 * podía obligarle a coincidir.
 *
 * Lo que pasó cuando no se cumplía: el mapa tenía ocho entradas para un
 * vocabulario de cuatro —los alias `ambulatory`, `emergency`, `inpatient`,
 * `virtual`— y el desplegable se construía desde el mapa. Ofrecía «Ambulatoria»
 * dos veces, «Urgencias» dos veces, y una «Virtual» que el servidor rechaza.
 * Peor: un episodio guardado con un valor inválido se pintaba con etiqueta
 * bonita, idéntico a uno correcto.
 */

import { describe, expect, test } from "bun:test";
import {
  ENCOUNTER_CLASS_LABELS,
  ENCOUNTER_CLASS_OPTIONS,
  encounterClassLabel,
  labelFor,
} from "./code-labels";
import { ENCOUNTER_CLASSES } from "./encounter-transfer";

describe("el mapa de etiquetas se deriva del vocabulario", () => {
  test("tiene exactamente una entrada por valor del dominio", () => {
    expect(Object.keys(ENCOUNTER_CLASS_LABELS).sort()).toEqual(
      [...ENCOUNTER_CLASSES].sort()
    );
  });

  test("el desplegable ofrece cada opción una sola vez", () => {
    // Se comprueban los valores y tambien las etiquetas: dos codigos distintos
    // con el mismo texto son indistinguibles para quien elige.
    const values = ENCOUNTER_CLASS_OPTIONS.map((option) => option.value);
    const labels = ENCOUNTER_CLASS_OPTIONS.map((option) => option.label);

    expect(new Set(values).size).toBe(values.length);
    expect(new Set(labels).size).toBe(labels.length);
    expect(values.length).toBe(ENCOUNTER_CLASSES.length);
  });
});

describe("un valor no reconocido se pinta crudo y marcado", () => {
  test("no se traduce a una etiqueta bonita", () => {
    const result = encounterClassLabel("ambulatory");

    expect(result.known).toBe(false);
    expect(result.label).toBe("ambulatory");
  });

  test("un valor del vocabulario sí se traduce", () => {
    expect(encounterClassLabel("AMB")).toEqual({
      known: true,
      label: "Ambulatoria",
    });
  });

  test("la ausencia de valor no es un valor desconocido", () => {
    // Un campo vacio se pinta como vacio; marcarlo de invalido convertiria
    // cada hueco legitimo en un aviso, y los avisos que sobran no se leen.
    expect(labelFor(ENCOUNTER_CLASS_LABELS, null).label).toBe("");
    expect(labelFor(ENCOUNTER_CLASS_LABELS, "").label).toBe("");
  });
});
