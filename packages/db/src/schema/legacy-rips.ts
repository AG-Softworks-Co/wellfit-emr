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

/**
 * Los cuatro campos del episodio que solo existian para el RIPS.
 *
 * `service_group_code`, `cause_external_code`, `finalidad_consulta_code` y
 * `condicion_destino_code` se validaban contra tablas de la Resolucion
 * 2275/2023 colombiana y solo se leian al generar el fichero RIPS. Retirado el
 * modulo, no queda en el sistema nadie que los escriba ni los lea.
 *
 * Se retiran por la misma razon que `care_modality` (ADR-0001): mientras una
 * columna colombiana viva en `encounter`, un camino de escritura nuevo la va a
 * rellenar sin querer y un lector nuevo la va a creer.
 *
 * **`admission_source` no esta aqui.** «De donde viene el paciente» es un hecho
 * asistencial, no un tramite colombiano: se queda en el episodio y pasa a
 * validarse contra el vocabulario propio de `clinical-vocabularies.v0.yaml`.
 */
export const legacyRipsEncounterReporting = sqliteTable(
  "legacy_rips_encounter_reporting",
  {
    /** Sin `references()`, por lo mismo que la tabla de arriba. */
    encounterId: text("encounter_id").primaryKey(),
    serviceGroupCode: text("service_group_code"),
    causeExternalCode: text("cause_external_code"),
    finalidadConsultaCode: text("finalidad_consulta_code"),
    condicionDestinoCode: text("condicion_destino_code"),
    /** Cuando se retiraron las columnas. Fecha del hecho, no de la fila. */
    retiredAt: integer("retired_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
  }
);

/**
 * Los identificadores colombianos que guardaba `organization`.
 *
 * Dos columnas, dos motivos distintos para estar aqui.
 *
 * `reps_code` era el Registro Especial de Prestadores de Servicios de Salud
 * colombiano. Su figura peruana no cae en el mismo sitio del modelo: en Peru
 * quien se inscribe ante SUSALUD no es la persona juridica sino cada
 * establecimiento, asi que el equivalente no es una columna nueva en
 * `organization` sino `site.ipress_code`. Por eso no fue un renombrado: fue una
 * retirada.
 *
 * `tax_id` si se renombro —a `ruc`—, pero el CONTENIDO que tenia era un NIT
 * colombiano de nueve digitos. Renombrar la columna sin tocar el valor deja la
 * misma mentira al reves: una etiqueta peruana sobre un numero que no lo es. El
 * valor que no tiene forma de RUC se retira aqui y la columna queda vacia, que
 * es lo honesto mientras nadie aporte el RUC verdadero.
 */
export const legacyColombianOrganizationIdentifiers = sqliteTable(
  "legacy_colombian_organization_identifiers",
  {
    /** Sin `references()`, por lo mismo que las tablas de arriba. */
    organizationId: text("organization_id").primaryKey(),
    repsCode: text("reps_code"),
    taxId: text("tax_id"),
    /** Cuando se retiraron. Fecha del hecho, no de la fila. */
    retiredAt: integer("retired_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
  }
);

/**
 * Lo que `diagnosis` guardaba en sus DOS columnas de certeza antes de la 0033.
 *
 * El caso es distinto de los de arriba y conviene decirlo: aqui no se retira un
 * concepto colombiano entero, sino el resultado de que un mismo eje viviera en
 * dos columnas a la vez.
 *
 *   - `certainty` era la constante. Nacio en el esquema fundacional con
 *     vocabulario FHIR (`confirmed`, de `Condition.verificationStatus`), nunca
 *     tuvo validador y la siembra la escribia igual en todas las filas. No es
 *     residuo colombiano: es residuo de un modelo que nadie llego a usar.
 *
 *   - `diagnosis_type` era la columna viva —validada contra
 *     `diagnosis_certainties`— y se conserva en el dominio activo con el nombre
 *     que le corresponde, `diagnosis_certainty`. Lo que se guarda aqui es su
 *     valor ORIGINAL, y ese si tiene residuo colombiano dentro: dos filas
 *     traian `'01'`, codigo de `RIPSTipoDiagnosticoPrincipalVersion2`.
 *
 * Se guardan las dos juntas a proposito. Sin el `diagnosis_type` original, la
 * traduccion `'01' -> PRESUNTIVO` que hace la 0033 no tendria contra que
 * comprobarse y habria que creersela.
 */
export const legacyDiagnosisCertainty = sqliteTable(
  "legacy_diagnosis_certainty",
  {
    /** Sin `references()`, por lo mismo que las tablas de arriba. */
    diagnosisId: text("diagnosis_id").primaryKey(),
    /** La constante FHIR retirada del modelo activo. */
    certainty: text("certainty"),
    /** El valor original del eje vivo, incluido el `'01'` colombiano. */
    diagnosisType: text("diagnosis_type"),
    /** Cuando se retiraron. Fecha del hecho, no de la fila. */
    retiredAt: integer("retired_at", { mode: "timestamp_ms" })
      .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
      .notNull(),
  }
);
