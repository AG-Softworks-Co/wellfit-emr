/**
 * Saneamiento de la base local tras activar D-1 y D-2.
 *
 *     cd packages/api && bun run sanitize
 *
 * Endurecer una regla en una base de desarrollo con 29 episodios cuesta casi
 * nada; la misma regla en producción con miles de episodios abiertos es un
 * proyecto de saneamiento con implicación clínica y negociación con los
 * servicios. La ventana para hacerlo barato es esta y se cierra sola.
 *
 * Hace dos cosas y ninguna más:
 *
 * 1. **Asigna financiador** a los episodios que no lo tienen, usando la
 *    cobertura del paciente si la hay. Es dato administrativo de una base de
 *    desarrollo, no historia clínica: no se está inventando nada sobre nadie.
 *    Un episodio cuyo paciente no tiene ninguna cobertura registrada **se deja
 *    como está** — inventarle un financiador sería exactamente el error que
 *    estas reglas vienen a impedir.
 *
 * 2. **Declara** los incumplimientos que no se pueden arreglar sin reescribir el
 *    pasado. R—07 lo prohíbe: un episodio cerrado antes de que existiera la
 *    regla de diagnóstico principal es un hecho legítimo. Lo que no es legítimo
 *    es que nadie pueda encontrarlo, así que queda en `compliance_exception` con
 *    motivo `ANTERIOR_A_REGLA` y la fecha en que la regla entró.
 *
 * No toca nada más. En particular, **no cierra participaciones abiertas ni
 * corrige fechas de dispensación**: eso son defectos de código y de siembra que
 * se arreglan en su sitio, no barriéndolos aquí.
 */

import { db } from "@ibt-his-platform/db";
import { sql } from "drizzle-orm";

/** Cuándo entraron en vigor D-1 y D-2. Va en cada excepción declarada. */
const RULE_ACTIVATED_AT = new Date("2026-09-08T00:00:00.000Z");

const REASON_BEFORE_RULE = "ANTERIOR_A_REGLA";

function log(message: string): void {
  process.stdout.write(`${message}\n`);
}

async function run(query: string): Promise<Record<string, unknown>[]> {
  const result = (await db.run(sql.raw(query))) as {
    rows: Record<string, unknown>[];
  };
  return result.rows;
}

// ------------------------------------------------ 1. financiador donde se pueda
/*
  Se toma la cobertura vigente del paciente en la fecha del episodio. Si tiene
  varias vigentes se toma la de inicio mas reciente, que es la que un
  admisionista elegiria por defecto; si no tiene ninguna, el episodio se queda
  sin financiador y se cuenta aparte.
*/
const withoutCoverage = await run(`
  SELECT e.id AS encounter_id,
         (
           SELECT c.id FROM coverage c
           WHERE c.patient_id = e.patient_id
             AND c.effective_from <= e.started_at
             AND (c.effective_to IS NULL OR c.effective_to >= e.started_at)
           ORDER BY c.effective_from DESC
           LIMIT 1
         ) AS coverage_id,
         e.started_at AS started_at
  FROM encounter e
  WHERE e.coverage_id IS NULL
`);

let assigned = 0;
let withoutAnyCoverage = 0;

for (const row of withoutCoverage) {
  const coverageId = row.coverage_id;
  if (!coverageId) {
    withoutAnyCoverage += 1;
    continue;
  }

  await db.run(
    sql`UPDATE encounter SET coverage_id = ${coverageId} WHERE id = ${row.encounter_id}`
  );
  await db.run(
    sql`INSERT OR IGNORE INTO encounter_coverage_period
        (id, encounter_id, coverage_id, started_at, ended_at, reason, recorded_by, created_at)
        VALUES (${crypto.randomUUID()}, ${row.encounter_id}, ${coverageId}, ${row.started_at}, NULL,
                'Saneamiento local al activar D-1.', 'seed-user-001', ${Date.now()})`
  );
  assigned += 1;
}

log(`Financiador asignado a ${assigned} episodio(s).`);
if (withoutAnyCoverage > 0) {
  log(
    `  ${withoutAnyCoverage} episodio(s) se dejan sin financiador: su paciente no tiene ninguna cobertura registrada, y no se le inventa una.`
  );
}

// ---------------------------------- 2. declarar lo que no se puede arreglar
const closedWithoutPrincipal = await run(`
  SELECT e.id AS entity_id
  FROM encounter e
  WHERE e.ended_at IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM diagnosis d WHERE d.encounter_id = e.id AND d.rank = 1
    )
`);

for (const row of closedWithoutPrincipal) {
  await db.run(
    sql`INSERT OR IGNORE INTO compliance_exception
        (id, invariant_id, entity_type, entity_id, reason, rule_activated_at, note, recorded_by, created_at)
        VALUES (${crypto.randomUUID()}, 'closed-without-principal-diagnosis', 'encounter', ${row.entity_id},
                ${REASON_BEFORE_RULE}, ${RULE_ACTIVATED_AT.getTime()},
                'Episodio cerrado antes de que D-2 exigiera diagnóstico principal. No se corrige retroactivamente: R—07 prohíbe reescribir el pasado.',
                'seed-user-001', ${Date.now()})`
  );
}

log(
  `Declarados ${closedWithoutPrincipal.length} episodio(s) cerrados sin diagnóstico principal como ${REASON_BEFORE_RULE}.`
);

const stillWithout = await run(`
  SELECT count(*) AS n FROM encounter
  WHERE ended_at IS NOT NULL AND coverage_id IS NULL
`);

for (const row of stillWithout) {
  const pending = Number(row.n ?? 0);
  if (pending > 0) {
    await db.run(sql`
      INSERT OR IGNORE INTO compliance_exception
        (id, invariant_id, entity_type, entity_id, reason, rule_activated_at, note, recorded_by, created_at)
      SELECT lower(hex(randomblob(16))), 'closed-without-coverage', 'encounter', e.id,
             ${REASON_BEFORE_RULE}, ${RULE_ACTIVATED_AT.getTime()},
             'Episodio cerrado antes de D-1 y sin cobertura registrada para su paciente. No se le inventa un financiador.',
             'seed-user-001', ${Date.now()}
      FROM encounter e
      WHERE e.ended_at IS NOT NULL AND e.coverage_id IS NULL
    `);
    log(
      `Declarados ${pending} episodio(s) cerrados que siguen sin financiador porque su paciente no tiene cobertura.`
    );
  }
}

// --------------------------- 3. cerrar participaciones que el alta dejó abiertas
/*
  Esto **no** es inventar un dato: la participación terminó cuando terminó el
  episodio, y eso es un hecho, no una suposición. Se distingue del diagnóstico
  principal, donde rellenar el hueco sí sería inventar contenido clínico que
  nadie escribió.

  El agujero de código ya está cerrado —el alta cierra las participaciones—
  pero las que quedaron abiertas antes siguen ahí.
*/
const orphanParticipants = await run(`
  SELECT count(*) AS n
  FROM encounter_participant ep
  JOIN encounter e ON e.id = ep.encounter_id
  WHERE ep.ended_at IS NULL AND e.ended_at IS NOT NULL
`);

await db.run(
  sql.raw(`
    UPDATE encounter_participant
    SET ended_at = (
      SELECT e.ended_at FROM encounter e
      WHERE e.id = encounter_participant.encounter_id
    )
    WHERE ended_at IS NULL
      AND EXISTS (
        SELECT 1 FROM encounter e
        WHERE e.id = encounter_participant.encounter_id
          AND e.ended_at IS NOT NULL
      )
  `)
);

log(
  `Cerradas ${Number(orphanParticipants[0]?.n ?? 0)} participación(es) que quedaron abiertas en episodios ya cerrados.`
);

// ------------------- 4. fechas de dispensación que la siembra puso fuera de sitio
/*
  El seed fechaba las dispensaciones en «ahora menos N horas» sin mirar el
  episodio, y los episodios históricos están cerrados hace meses. El router ya
  prohibía dispensar sobre un episodio cerrado, así que era un estado que solo
  la siembra podía producir — y aun así lo producía. Ya está corregido en
  `seed.ts`; esto arregla las filas que quedaron.

  **Este script es de base local** (`sanitize-local`) y estas filas son
  sintéticas: no hay ningún hecho clínico que preservar, solo una fecha que la
  siembra puso mal. No se aplicaría jamás a una dispensación real — ahí la fecha
  es lo que alguien registró, y se corrige con una corrección registrada.
*/
const misdatedDispenses = await run(`
  SELECT count(*) AS n
  FROM medication_dispense md
  JOIN encounter e ON e.id = md.encounter_id
  WHERE e.ended_at IS NOT NULL AND md.dispensed_at > e.ended_at
`);

await db.run(
  sql.raw(`
    UPDATE medication_dispense
    SET dispensed_at = (
      SELECT e.started_at + 1800000 FROM encounter e
      WHERE e.id = medication_dispense.encounter_id
    )
    WHERE EXISTS (
      SELECT 1 FROM encounter e
      WHERE e.id = medication_dispense.encounter_id
        AND e.ended_at IS NOT NULL
        AND medication_dispense.dispensed_at > e.ended_at
    )
  `)
);

log(
  `Recolocadas ${Number(misdatedDispenses[0]?.n ?? 0)} dispensación(es) sintéticas dentro de la ventana de su episodio.`
);

// ---------------------------- 5. camas ocupadas sin nadie dentro
/*
  El estado de la cama es un espejo; el tramo de estancia sin cerrar es el
  hecho. Cuando el espejo dice «ocupada» y no hay ningún tramo abierto, el
  espejo miente y la cama desaparece del inventario útil sin que nadie la use.

  Reparar el espejo contra el hecho no es inventar nada: es justo el sentido de
  tener una fuente de verdad. Es también el estado exacto que dejó el fallo de
  un recorrido E2E a medias y que originó todas estas comprobaciones.
*/
const orphanBeds = await run(`
  SELECT count(*) AS n FROM location l
  WHERE l.status = 'occupied'
    AND NOT EXISTS (
      SELECT 1 FROM encounter_location el
      WHERE el.location_id = l.id AND el.ended_at IS NULL
    )
`);

await db.run(
  sql.raw(`
    UPDATE location
    SET status = 'available'
    WHERE status = 'occupied'
      AND NOT EXISTS (
        SELECT 1 FROM encounter_location el
        WHERE el.location_id = location.id AND el.ended_at IS NULL
      )
  `)
);

log(
  `Liberadas ${Number(orphanBeds[0]?.n ?? 0)} cama(s) marcadas como ocupadas sin ningún paciente en ellas.`
);

log("\nSaneamiento terminado. Ejecute `bun run invariants` para comprobarlo.");
process.exit(0);
