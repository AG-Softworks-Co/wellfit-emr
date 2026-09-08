/**
 * Residuo colombiano retirado de las tablas activas, preservado y aislado.
 *
 * G-02 exige coexistencia: el residuo RIPS no se borra. Pero coexistir no es
 * seguir en medio. Mientras una columna colombiana viva en `encounter`, un
 * camino de escritura nuevo la va a rellenar sin querer y un lector nuevo la va
 * a creer. Aquí no: nada del dominio activo lee este módulo.
 *
 * Lo que entra aquí no vuelve. Si un concepto de estos hace falta en Perú,
 * nace como campo propio con vocabulario peruano — no reabriendo el envase
 * colombiano. Ver `docs/governance/adr-0001-modalidad-de-atencion.md`.
 */

import { sql } from "drizzle-orm";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

/**
 * Lo que decían `encounter.care_modality` y `encounter.modalidad_atencion_code`
 * antes de retirarse.
 *
 * Las dos se validaban contra la **misma** tabla de referencia RIPS
 * (`modalidadAtencion`, Resolución 2275/2023 colombiana) desde la misma función
 * del mismo router: eran el mismo hecho escrito dos veces. El eje que
 * expresaban —presencial / extramural / telemedicina— es además **ortogonal** a
 * ambulatoria/urgencias/hospitalización, que es lo que §5 pide y lo que
 * `encounter.encounter_class` ya dice con vocabulario cerrado.
 *
 * Se conserva la fila entera aunque hoy no la lea nadie: es el estado en que
 * estaba el dato el día de la retirada, y R—07 no permite hacerlo desaparecer.
 */
export const legacyRipsEncounterModality = sqliteTable(
  "legacy_rips_encounter_modality",
  {
    /**
     * Sin `references()` a propósito.
     *
     * Una clave foránea desde el legado hacia el dominio activo es una correa:
     * ata el borrado de un episodio a una tabla que ya nadie mantiene, y
     * convierte el residuo en algo que hay que tener en cuenta al tocar lo
     * vivo. Que es justo lo que este módulo existe para evitar.
     */
    encounterId: text("encounter_id").primaryKey(),
    careModality: text("care_modality"),
    modalidadAtencionCode: text("modalidad_atencion_code"),
    /** Cuándo se retiraron las columnas. Fecha del hecho, no de la fila. */
    retiredAt: integer("retired_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
  }
);
