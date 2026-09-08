/**
 * Las invariantes que no se pueden escribir en SQL.
 *
 * Las nueve de `domain-invariants.ts` preguntan a la base si contiene un estado
 * imposible. Estas preguntan otra cosa: si el **código** tiene más de una puerta
 * para abrir o cerrar un episodio, o para citar. Una base sana hoy no dice nada
 * de eso — la segunda puerta puede llevar meses sin que nadie la cruce, y el
 * día que alguien la cruce ya no habrá nadie mirando.
 *
 * Una red atrapa después; una guardia impide antes. Las invariantes de dominio
 * son la red y esto es la guardia.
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
const CREATION_ALLOWED = new Map<string, string>([
  [
    "services/encounter-creation.ts",
    "Es el punto único de creación. Es el sitio del que habla esta comprobación.",
  ],
  [
    "seed.ts",
    "La siembra construye una base de demostración entera, incluidos episodios históricos ya cerrados que ningún flujo de la aplicación puede producir. Pasa por fuera a propósito y solo escribe en bases locales, y obedece los mismos invariantes que producción.",
  ],
]);

/**
 * Quién puede cerrar un episodio escribiendo `encounter` directamente.
 *
 * `encounter-creation.ts` aparece porque el `update` de una tabla también sale
 * en el patrón cuando el fichero la toca; su escritura es la creación, no un
 * cierre.
 */
const CLOSING_ALLOWED = new Map<string, string>([
  [
    "services/encounter-closing.ts",
    "Es el punto único de cierre: exige financiador y diagnóstico principal, y cierra las participaciones abiertas.",
  ],
  [
    "seed.ts",
    "Misma razón que en la creación: construye estados históricos que ningún flujo produce, y solo en bases locales.",
  ],
  [
    "routers/encounter-locations.ts",
    "Toca la clase del episodio al trasladar, no su cierre: R—02 dice justamente que un traslado no cierra nada.",
  ],
  [
    "routers/encounter-transfers.ts",
    "Igual que el anterior: cambia nivel de atención, no termina la atención.",
  ],
]);

/*
  El patron cubre `.insert(encounter)` con el espaciado que deje el formateador.
  No cubre SQL crudo: eso lo ve la revision, y quien escribe un INSERT crudo
  contra `encounter` ya sabe que esta haciendo algo especial.
*/
const ENCOUNTER_INSERT = /\.insert\(\s*encounter\s*\)/;

/*
  El cierre se reconoce por escribir `endedAt` en un `update` de `encounter`.
  Un `update` que solo toca la clase o la ubicacion no cierra nada, y por eso
  el patron pide las dos cosas en la misma sentencia.
*/
const ENCOUNTER_CLOSE = /\.update\(\s*encounter\s*\)[\s\S]{0,400}?endedAt/;

/* Citar: cualquier insercion de `appointment` fuera de las puertas conocidas. */
const APPOINTMENT_INSERT = /\.insert\(\s*appointment\s*\)/;

const BOOKING_ALLOWED = new Map<string, string>([
  [
    "routers/appointments.ts",
    "Puerta de registro directo. Desde H-A pasa por `validateBooking`: comprueba cruces siempre y exige motivo tipificado fuera de parrilla.",
  ],
  [
    "routers/scheduling.ts",
    "Reserva sobre cupo publicado: consume parrilla y comprueba disponibilidad. Es la puerta principal.",
  ],
  [
    "routers/waitlist.ts",
    "Promoción desde lista de espera; pasa por el cupo igual que la reserva.",
  ],
  [
    "seed.ts",
    "Misma razón que en las otras: base de demostración, solo local.",
  ],
]);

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
      if (CREATION_ALLOWED.has(relative)) {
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
    /*
      Se busca la **llamada** y no el nombre. Buscar el nombre a secas no
      comprueba nada: la linea del `import` ya lo contiene, asi que la
      comprobacion seguia verde con la llamada renombrada. Se descubrio
      probandola, que es la unica forma de descubrirlo.
    */
    for (const router of ["routers/encounters.ts", "routers/scheduling.ts"]) {
      const source = readFileSync(join(SRC, router), "utf8");
      expect(source).toContain("createEncounterRecord({");
    }
  });

  test("la lista de excepciones explica cada una", () => {
    // Una excepcion sin motivo es una excepcion que nadie puede revisar.
    for (const allowed of [
      CREATION_ALLOWED,
      CLOSING_ALLOWED,
      BOOKING_ALLOWED,
    ]) {
      for (const [, reason] of allowed) {
        expect(reason.length).toBeGreaterThan(40);
      }
    }
  });
});

function offendersFor(pattern: RegExp, allowed: Map<string, string>): string[] {
  const offenders: string[] = [];
  for (const file of sourceFiles(SRC)) {
    const relative = file.slice(SRC.length + 1).replaceAll("\\", "/");
    if (allowed.has(relative)) {
      continue;
    }
    if (pattern.test(readFileSync(file, "utf8"))) {
      offenders.push(relative);
    }
  }
  return offenders;
}

describe("solo hay una puerta para cerrar un episodio", () => {
  test("ningún otro fichero escribe `endedAt` sobre `encounter`", () => {
    /*
      Si esto falla: haz que llame a `closeEncounterRecord`. Cerrar por fuera se
      salta el financiador (D-1), el diagnostico principal (D-2) y deja las
      participaciones abiertas — los tres estados imposibles que las invariantes
      encontraban en cada siembra limpia.
    */
    expect(offendersFor(ENCOUNTER_CLOSE, CLOSING_ALLOWED)).toEqual([]);
  });

  test("las dos puertas conocidas pasan por el punto único", () => {
    for (const router of ["routers/encounters.ts", "routers/discharge.ts"]) {
      expect(readFileSync(join(SRC, router), "utf8")).toContain(
        "closeEncounterRecord({"
      );
    }
  });
});

describe("citar pasa siempre por la regla de reserva", () => {
  test("no hay puertas de cita fuera de las declaradas", () => {
    expect(offendersFor(APPOINTMENT_INSERT, BOOKING_ALLOWED)).toEqual([]);
  });

  test("el registro directo comprueba cruces y motivo", () => {
    /*
      Es la puerta que rodeaba la agenda entera. Se ejercito con una peticion
      real: dos pacientes a las 09:00 con el mismo medico, en un dia sin
      parrilla. Si alguien quita esta llamada, vuelve a estar abierta.
    */
    const source = readFileSync(join(SRC, "routers/appointments.ts"), "utf8");
    expect(source).toContain("validateBooking({");
  });
});
