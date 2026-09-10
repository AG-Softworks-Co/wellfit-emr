-- Dos columnas para un solo eje, y la que llevaba el nombre correcto era la
-- que no se usaba.
--
-- QUE HABIA
--
-- `diagnosis` tenia dos columnas que decian hablar de lo mismo:
--
--   `diagnosis_type`  NOT NULL, sin nombre que lo delatara
--   `certainty`       anulable, con el nombre que describe el eje
--
-- La auditoria mostro que la que manda es la primera. `routers/clinical-
-- records.ts` y `ai/agent.ts` validan `diagnosisType` con
-- `isKnownDiagnosisCertainty()`, es decir, contra el vocabulario
-- `diagnosis_certainties` —PRESUNTIVO, DEFINITIVO, REPETIDO—. El campo llamado
-- «tipo» es, en el codigo vivo, el eje de CERTEZA.
--
-- `certainty`, la del nombre correcto, no tiene validador —`z.string()
-- .nullable()`— y la siembra la escribia constante: `"confirmed"` en las dos
-- unicas lineas que la tocaban. Las 34 filas de la base tenian `confirmed`. No
-- es un dato: es una constante heredada del esquema fundacional (0000), con
-- vocabulario FHIR (`Condition.verificationStatus`) que nadie eligio para este
-- HIS.
--
-- Por eso las 22 filas «PRESUNTIVO + confirmed» no eran una contradiccion de
-- captura, que fue la primera lectura: eran una columna viva junto a una
-- constante muerta. Nadie se contradijo; simplemente nadie miraba la segunda.
--
-- QUE SE HACE
--
-- El eje superviviente es `diagnosis_type`, porque es el que esta validado y el
-- que contiene el vocabulario peruano. Pero se queda con el nombre del otro:
-- `diagnosis_certainty`. Mantener «tipo» sobre un contenido que es certeza es
-- la misma mentira de etiqueta que las 0029 y 0030 existieron para corregir, y
-- ya se ha visto adonde lleva —a que nadie revise el campo porque su nombre no
-- invita a hacerlo—.
--
-- `certainty` se retira a `legacy_diagnosis_certainty`. Se retira, no se borra
-- (R—07), igual que `reps_code` en la 0029 y que `care_modality` en ADR-0001.
--
-- EL RESIDUO '01'
--
-- Dos filas tenian `diagnosis_type = '01'`, que es un codigo colombiano: viola
-- la regla de que un codigo interno nunca es numerico. Su equivalencia NO se
-- supone, se documenta. El diccionario RIPS que el repositorio llego a tener
-- —`resources/diccionario_tablas_corregido.json`, retirado en la 0028 y
-- recuperable en git— declara la tabla `RIPSTipoDiagnosticoPrincipalVersion2`:
--
--   01 -> «Impresion diagnostica»
--   02 -> «Confirmado nuevo»
--   03 -> «Confirmado repetido»
--
-- Y `clinical-vocabularies.v0.yaml` describe PRESUNTIVO como «Impresion
-- diagnostica; falta confirmacion». Son las mismas palabras. La traduccion
-- 01 -> PRESUNTIVO se apoya en esa coincidencia documentada, no en parecido.
--
-- Solo se traduce ese codigo, y solo esas dos filas. `02` y `03` no aparecen en
-- la base y no se traducen preventivamente: una tabla de conversion para datos
-- que no existen es codigo muerto que alguien acabara creyendose.
--
-- Esto NO devuelve el diccionario RIPS al HIS. Se usa como fuente historica
-- para transformar un dato heredado, una vez, y el valor activo final es el
-- vocabulario interno peruano.
--
-- LO QUE NO SE TOCA
--
-- `clinical_record_revision` guarda 1.561 instantaneas cuyo `payload_json`
-- contiene las claves `diagnosisType` y `certainty`, varias con el `'01'`
-- original. **No se reescriben.** Esas filas estan encadenadas por hash
-- (`hash_sha256` / `previous_hash_sha256`): reescribir el payload rompe la
-- cadena, y la cadena es justo lo que prueba que la historia no se ha tocado.
-- Una historia clinica que se puede corregir hacia atras no es una historia
-- clinica. `fieldLabel()` conserva las dos claves antiguas para poder seguir
-- mostrando esas revisiones.

-- ── 1. Legado: se captura ANTES de tocar nada ───────────────────────────────
-- Se guardan las dos columnas juntas, no solo la que se retira. El
-- `diagnosis_type` original es lo que da trazabilidad al `'01'`: sin el, la
-- traduccion de mas abajo seria irreversible y habria que creersela.
CREATE TABLE `legacy_diagnosis_certainty` (
	`diagnosis_id` text PRIMARY KEY NOT NULL,
	`certainty` text,
	`diagnosis_type` text,
	`retired_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
INSERT INTO `legacy_diagnosis_certainty` (`diagnosis_id`, `certainty`, `diagnosis_type`)
SELECT `id`, `certainty`, `diagnosis_type` FROM `diagnosis`;
--> statement-breakpoint

-- ── 2. El eje superviviente toma el nombre que le corresponde ───────────────
ALTER TABLE `diagnosis` RENAME COLUMN `diagnosis_type` TO `diagnosis_certainty`;
--> statement-breakpoint

-- ── 3. El residuo colombiano, con su equivalencia documentada arriba ────────
UPDATE `diagnosis` SET `diagnosis_certainty` = 'PRESUNTIVO'
WHERE `diagnosis_certainty` = '01';
--> statement-breakpoint

-- ── 4. La constante heredada sale del modelo activo ─────────────────────────
ALTER TABLE `diagnosis` DROP COLUMN `certainty`;
