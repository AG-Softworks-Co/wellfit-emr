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
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { SCHEDULE_MODALITIES } from "../scheduling/slot-generation";
import {
  ENCOUNTER_CLASS_LABELS,
  ENCOUNTER_CLASS_OPTIONS,
  encounterClassLabel,
  labelFor,
  SCHEDULE_MODALITY_LABELS,
  SCHEDULE_MODALITY_OPTIONS,
  scheduleModalityLabel,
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

describe("la modalidad del cupo, que estaba duplicada", () => {
  test("tiene exactamente una entrada por valor del dominio", () => {
    expect(Object.keys(SCHEDULE_MODALITY_LABELS).sort()).toEqual(
      [...SCHEDULE_MODALITIES].sort()
    );
  });

  test("el desplegable ofrece cada opción una sola vez", () => {
    const labels = SCHEDULE_MODALITY_OPTIONS.map((option) => option.label);
    expect(new Set(labels).size).toBe(labels.length);
    expect(labels.length).toBe(SCHEDULE_MODALITIES.length);
  });

  test("una modalidad que el servidor no admite se pinta cruda", () => {
    expect(scheduleModalityLabel("teleconsulta")).toEqual({
      known: false,
      label: "teleconsulta",
    });
  });
});

describe("ningún mapa de etiquetas se escribe a mano en la web", () => {
  /*
    `MODALITY_LABELS` existia dos veces escrito a mano y ya habia divergido:
    «Telemedicina» en una pantalla y «Teleconsulta» en otra, para el mismo cupo.
    Esta comprobacion es lo que impide que vuelva a pasar sin que nadie lo vea.

    Se busca la forma exacta `Record<string, string>` en un `const` de mayusculas
    terminado en `_LABELS`: es como se escriben estos mapas en el proyecto, y es
    justo la que no debe existir — un mapa correcto se teclea
    `Record<MiVocabulario, string>` y lo comprueba el compilador.
  */
  const WEB_SRC = join(import.meta.dir, "../../../../apps/web/src");
  const HANDWRITTEN = /const [A-Z_]+_LABELS: Record<string, string>/g;

  function webFiles(dir: string): string[] {
    const out: string[] = [];
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) {
        out.push(...webFiles(full));
      } else if (entry.endsWith(".ts") || entry.endsWith(".tsx")) {
        out.push(full);
      }
    }
    return out;
  }

  test("los vocabularios clínicos no tienen mapa suelto en la web", () => {
    /*
      La lista blanca es lo que todavia no se ha migrado. Es corta a proposito y
      **no debe crecer**: cada entrada es un mapa que puede divergir del
      servidor sin que nadie se entere. Lo que hay aqui son etiquetas de estados
      y de presentacion que no viajan a ningun campo validado.
    */
    const CLINICAL = ["MODALITY", "ENCOUNTER_CLASS", "CARE_MODALITY", "SEX"];
    const offenders: string[] = [];

    for (const file of webFiles(WEB_SRC)) {
      /*
        `matchAll` y no `match`. Con `match` solo se miraba la primera
        coincidencia del fichero, asi que un mapa clinico colado detras de otro
        de presentacion pasaba desapercibido — se descubrio probandolo, igual
        que la guardia de reserva.
      */
      const source = readFileSync(file, "utf8");
      for (const match of source.matchAll(HANDWRITTEN)) {
        if (CLINICAL.some((name) => match[0].includes(name))) {
          offenders.push(file.slice(WEB_SRC.length + 1).replaceAll("\\", "/"));
        }
      }
    }

    expect(offenders).toEqual([]);
  });
});
