/**
 * La invariante que no se puede escribir en SQL.
 *
 * Las nueve de `domain-invariants.ts` preguntan a la base si contiene un estado
 * imposible. Esta pregunta otra cosa: si el **código** tiene más de una puerta
 * para crear episodios. Una base sana hoy no dice nada de eso — la segunda
 * puerta puede llevar meses sin que nadie la cruce, y el día que alguien la
 * cruce ya no habrá nadie mirando.
 *
 * Por eso se comprueba sobre el texto fuente. Es una comprobación tosca y lo
 * asume: no entiende TypeScript, busca `.insert(encounter)`. Pero falla el día
 * que aparece la segunda ruta, que es exactamente el día en que hay que
 * enterarse — y no seis meses después, contando filas con vocabularios raros.
 */

import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const SRC = join(import.meta.dir, "..");

/**
 * Ficheros a los que se les permite insertar en `encounter`, y por qué.
 *
 * Cada excepción es una promesa: que ese fichero sabe lo que hace. Añadir uno
 * aquí debería costar una conversación, no un `git commit -a`.
 */
const ALLOWED = new Map<string, string>([
  [
    "services/encounter-creation.ts",
    "Es el punto único de creación. Es el sitio del que habla esta comprobación.",
  ],
  [
    "seed.ts",
    "La siembra construye una base de demostración entera, incluidos episodios históricos ya cerrados que ningún flujo de la aplicación puede producir. Pasa por fuera a propósito y solo escribe en bases locales.",
  ],
]);

/*
  El patron cubre `.insert(encounter)` con el espaciado que deje el formateador.
  No cubre SQL crudo: eso lo ve la revision, y quien escribe un INSERT crudo
  contra `encounter` ya sabe que esta haciendo algo especial.
*/
const ENCOUNTER_INSERT = /\.insert\(\s*encounter\s*\)/;

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry !== "node_modules" && entry !== "migrations") {
        out.push(...sourceFiles(full));
      }
    } else if (entry.endsWith(".ts") && !entry.endsWith(".test.ts")) {
      out.push(full);
    }
  }
  return out;
}

describe("solo hay una puerta para crear episodios", () => {
  test("ningún otro fichero inserta en `encounter`", () => {
    const offenders: string[] = [];

    for (const file of sourceFiles(SRC)) {
      const relative = file.slice(SRC.length + 1).replaceAll("\\", "/");
      if (ALLOWED.has(relative)) {
        continue;
      }
      if (ENCOUNTER_INSERT.test(readFileSync(file, "utf8"))) {
        offenders.push(relative);
      }
    }

    /*
      Si esto falla: no añadas el fichero a ALLOWED. Haz que llame a
      `createEncounterRecord`. La lista existe para dos casos que ya estaban
      justificados, no para ir creciendo — cada entrada nueva es una regla
      futura que se podra saltar por ahi.
    */
    expect(offenders).toEqual([]);
  });

  test("las dos puertas conocidas pasan por el punto único", () => {
    for (const router of ["routers/encounters.ts", "routers/scheduling.ts"]) {
      const source = readFileSync(join(SRC, router), "utf8");
      expect(source).toContain("createEncounterRecord");
    }
  });

  test("la lista de excepciones explica cada una", () => {
    // Una excepcion sin motivo es una excepcion que nadie puede revisar.
    for (const [, reason] of ALLOWED) {
      expect(reason.length).toBeGreaterThan(40);
    }
  });
});
