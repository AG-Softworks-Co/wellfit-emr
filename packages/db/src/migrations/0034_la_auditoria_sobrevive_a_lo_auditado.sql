-- La auditoria no puede colgar de lo que audita.
--
-- COMO SE ENCONTRO
--
-- Migrando `observation` en la 0032 se corrio `PRAGMA foreign_key_check` sobre
-- la base intacta por costumbre, para comprobar que la reconstruccion no habia
-- roto nada. Devolvio **116.803 violaciones** repartidas en 33 pares de tablas,
-- que son **70.082 filas**. Ninguna la causo la 0032 —se verifico contra la
-- copia previa— y ninguna toca `observation`. Estaban ahi antes; nadie las
-- habia mirado.
--
-- La primera hipotesis era la obvia: que las claves foraneas no se aplicaran.
-- Es falsa. `PRAGMA foreign_keys` sobre la conexion real de `@libsql/client`
-- devuelve `1`. La aplicacion SI las exige al escribir.
--
-- LO QUE DE VERDAD PASABA, Y POR QUE IMPORTA MAS
--
-- `cleanSeedData()` abre con `PRAGMA foreign_keys = OFF`, borra 35 tablas y
-- vuelve a encenderlas. Entre las que NO borra estan `audit_event` y
-- `clinical_record_revision`. Con las claves apagadas el `ON DELETE cascade`
-- declarado no se dispara, asi que esas filas sobreviven al paciente que
-- describen y quedan apuntando a un id que ya no existe.
--
-- Y ahi esta lo importante, que no son los huerfanos: **el esquema declara
-- `ON DELETE cascade` desde `audit_event` y `clinical_record_revision` hacia
-- `patient` y `encounter`.** Leido literalmente, eso dice: «cuando se borre un
-- paciente, destruye tambien la prueba de quien accedio a el y la historia
-- clinica versionada de sus episodios».
--
-- Es exactamente al reves de lo que un registro de auditoria existe para hacer.
-- Un rastro que desaparece junto con el objeto que vigila no prueba nada, y en
-- `clinical_record_revision` es peor todavia: sus filas van encadenadas por
-- hash (`hash_sha256` / `previous_hash_sha256`), asi que un borrado en cascada
-- no solo se lleva versiones, corta la cadena por el medio y deja las
-- posteriores sin poder verificarse.
--
-- Que hoy no haya explotado es pura casualidad: la unica ruta que borra
-- pacientes es la siembra, y la siembra apaga las claves justo antes. El dia
-- que una purga de retencion —o un borrado por peticion del titular bajo la Ley
-- 29733— corra con las claves encendidas, se lleva la auditoria por delante sin
-- que nadie lo pida ni lo vea.
--
-- LA REGLA QUE SE FIJA AQUI
--
-- **Una tabla de auditoria o de historia no tiene claves foraneas hacia el
-- dominio activo.** Guarda el identificador como dato, no como referencia.
-- «El usuario U consulto al paciente P el dia D» es un hecho historico que
-- sigue siendo cierto despues de que P se borre.
--
-- No es un criterio nuevo en este repositorio: `schema/legacy-rips.ts` ya lo
-- razona para el legado —«una clave foranea desde el legado hacia el dominio
-- activo es una correa»— y aqui vale igual, por el mismo motivo y con mas
-- consecuencias.
--
-- QUE SE HACE, Y QUE NO
--
-- 1. `audit_event` y `clinical_record_revision` se reconstruyen SIN claves
--    foraneas. Las columnas se quedan, con su contenido intacto: **no se borra
--    ni una fila**. 68.305 + 7.501 siguen ahi al terminar.
--
-- 2. Los huerfanos de las otras doce tablas SI se retiran, y no es lo mismo:
--    un `billing_item` que apunta a un episodio inexistente no es un hecho
--    historico, es basura que dejo una siembra a medias. No hay nada que
--    preservar en un cargo sin atencion, en una notificacion sin cita o en una
--    dispensacion sin receta.
--
-- 3. Lo que NO se toca aqui es la fabrica: `cleanSeedData()` seguira produciendo
--    huerfanos hasta que borre tambien esas doce. Eso se arregla en `seed.ts`,
--    en el mismo cambio, porque una limpieza de datos sin cerrar la fuente solo
--    compra tiempo.

-- ── 1. audit_event: sin correas ─────────────────────────────────────────────
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_audit_event` (
	`id` integer PRIMARY KEY NOT NULL,
	`patient_id` text,
	`encounter_id` text,
	`user_id` text NOT NULL,
	`action_code` text NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text,
	`occurred_at` integer NOT NULL,
	`channel` text NOT NULL,
	`ip_hash` text,
	`result_code` text NOT NULL,
	`reason_code` text,
	`sequence_number` integer NOT NULL,
	`previous_hash_sha256` text,
	`chain_hash_sha256` text
);
--> statement-breakpoint
INSERT INTO `__new_audit_event` SELECT `id`, `patient_id`, `encounter_id`, `user_id`, `action_code`, `entity_type`, `entity_id`, `occurred_at`, `channel`, `ip_hash`, `result_code`, `reason_code`, `sequence_number`, `previous_hash_sha256`, `chain_hash_sha256` FROM `audit_event`;--> statement-breakpoint
DROP TABLE `audit_event`;--> statement-breakpoint
ALTER TABLE `__new_audit_event` RENAME TO `audit_event`;--> statement-breakpoint
CREATE INDEX `audit_event_patient_time_idx` ON `audit_event` (`patient_id`,`occurred_at`);--> statement-breakpoint
CREATE INDEX `audit_event_user_time_idx` ON `audit_event` (`user_id`,`occurred_at`);--> statement-breakpoint
CREATE INDEX `audit_event_action_time_idx` ON `audit_event` (`action_code`,`occurred_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `audit_event_sequence_unique_idx` ON `audit_event` (`sequence_number`);
--> statement-breakpoint

-- ── 2. clinical_record_revision: igual, y con mas motivo ────────────────────
-- Aqui la cascada no solo borraba: partia la cadena de hash. Una version
-- posterior cuyo `previous_hash_sha256` apunta a una fila que ya no existe no
-- se puede verificar nunca mas.
CREATE TABLE `__new_clinical_record_revision` (
	`id` text PRIMARY KEY NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`encounter_id` text,
	`patient_id` text NOT NULL,
	`revision_no` integer NOT NULL,
	`changed_fields` text,
	`change_reason` text,
	`payload_json` text NOT NULL,
	`hash_sha256` text NOT NULL,
	`previous_hash_sha256` text,
	`author_user_id` text NOT NULL,
	`author_practitioner_id` text,
	`occurred_at` integer NOT NULL
);
--> statement-breakpoint
INSERT INTO `__new_clinical_record_revision` SELECT `id`, `entity_type`, `entity_id`, `encounter_id`, `patient_id`, `revision_no`, `changed_fields`, `change_reason`, `payload_json`, `hash_sha256`, `previous_hash_sha256`, `author_user_id`, `author_practitioner_id`, `occurred_at` FROM `clinical_record_revision`;--> statement-breakpoint
DROP TABLE `clinical_record_revision`;--> statement-breakpoint
ALTER TABLE `__new_clinical_record_revision` RENAME TO `clinical_record_revision`;--> statement-breakpoint
CREATE UNIQUE INDEX `clinical_record_revision_unique_idx` ON `clinical_record_revision` (`entity_type`,`entity_id`,`revision_no`);--> statement-breakpoint
CREATE INDEX `clinical_record_revision_entity_idx` ON `clinical_record_revision` (`entity_type`,`entity_id`);--> statement-breakpoint
CREATE INDEX `clinical_record_revision_encounter_idx` ON `clinical_record_revision` (`encounter_id`,`occurred_at`);
--> statement-breakpoint
PRAGMA foreign_keys=ON;
--> statement-breakpoint

-- ── 3. La basura operativa ──────────────────────────────────────────────────
-- Doce tablas cuyos huerfanos no son historia de nada. Se retiran de dentro
-- hacia fuera, para que un borrado no deje a su vez colgando al siguiente.
--
-- Los recuentos comprobados antes de escribir esto:
--   billing_item 4.632/4.704 · notification 2.037/2.089
--   encounter_coverage_period 965/987 · encounter_location 918/936
--   location 255/260 · referral 211/215 · triage_assessment 196/200
--   appointment_waitlist 169/173 · care_handoff 117/121 · staff_alert 112/116
--   medication_dispense 24/24 · medication_return 18/18
DELETE FROM `medication_return` WHERE (`created_by` IS NOT NULL AND `created_by` NOT IN (SELECT `id` FROM `user`))
   OR (`returned_by` IS NOT NULL AND `returned_by` NOT IN (SELECT `id` FROM `practitioner`))
   OR (`dispense_id` IS NOT NULL AND `dispense_id` NOT IN (SELECT `id` FROM `medication_dispense`));
--> statement-breakpoint
DELETE FROM `medication_dispense` WHERE (`created_by` IS NOT NULL AND `created_by` NOT IN (SELECT `id` FROM `user`))
   OR (`dispensed_by` IS NOT NULL AND `dispensed_by` NOT IN (SELECT `id` FROM `practitioner`))
   OR (`encounter_id` IS NOT NULL AND `encounter_id` NOT IN (SELECT `id` FROM `encounter`))
   OR (`medication_order_id` IS NOT NULL AND `medication_order_id` NOT IN (SELECT `id` FROM `medication_order`));
--> statement-breakpoint
DELETE FROM `billing_item` WHERE (`payer_id` IS NOT NULL AND `payer_id` NOT IN (SELECT `id` FROM `payer`))
   OR (`encounter_id` IS NOT NULL AND `encounter_id` NOT IN (SELECT `id` FROM `encounter`));
--> statement-breakpoint
DELETE FROM `notification` WHERE (`created_by` IS NOT NULL AND `created_by` NOT IN (SELECT `id` FROM `user`))
   OR (`site_id` IS NOT NULL AND `site_id` NOT IN (SELECT `id` FROM `site`))
   OR (`appointment_id` IS NOT NULL AND `appointment_id` NOT IN (SELECT `id` FROM `appointment`))
   OR (`patient_id` IS NOT NULL AND `patient_id` NOT IN (SELECT `id` FROM `patient`));
--> statement-breakpoint
DELETE FROM `encounter_coverage_period` WHERE (`recorded_by` IS NOT NULL AND `recorded_by` NOT IN (SELECT `id` FROM `user`))
   OR (`coverage_id` IS NOT NULL AND `coverage_id` NOT IN (SELECT `id` FROM `coverage`))
   OR (`encounter_id` IS NOT NULL AND `encounter_id` NOT IN (SELECT `id` FROM `encounter`));
--> statement-breakpoint
DELETE FROM `encounter_location` WHERE (`recorded_by` IS NOT NULL AND `recorded_by` NOT IN (SELECT `id` FROM `user`))
   OR (`location_id` IS NOT NULL AND `location_id` NOT IN (SELECT `id` FROM `location`))
   OR (`service_unit_id` IS NOT NULL AND `service_unit_id` NOT IN (SELECT `id` FROM `service_unit`))
   OR (`encounter_id` IS NOT NULL AND `encounter_id` NOT IN (SELECT `id` FROM `encounter`));
--> statement-breakpoint
DELETE FROM `care_handoff` WHERE (`accepted_by` IS NOT NULL AND `accepted_by` NOT IN (SELECT `id` FROM `user`))
   OR (`delivered_by` IS NOT NULL AND `delivered_by` NOT IN (SELECT `id` FROM `user`))
   OR (`to_practitioner_id` IS NOT NULL AND `to_practitioner_id` NOT IN (SELECT `id` FROM `practitioner`))
   OR (`from_practitioner_id` IS NOT NULL AND `from_practitioner_id` NOT IN (SELECT `id` FROM `practitioner`))
   OR (`to_service_unit_id` IS NOT NULL AND `to_service_unit_id` NOT IN (SELECT `id` FROM `service_unit`))
   OR (`from_service_unit_id` IS NOT NULL AND `from_service_unit_id` NOT IN (SELECT `id` FROM `service_unit`))
   OR (`encounter_id` IS NOT NULL AND `encounter_id` NOT IN (SELECT `id` FROM `encounter`));
--> statement-breakpoint
DELETE FROM `triage_assessment` WHERE (`created_by` IS NOT NULL AND `created_by` NOT IN (SELECT `id` FROM `user`))
   OR (`assessed_by` IS NOT NULL AND `assessed_by` NOT IN (SELECT `id` FROM `practitioner`))
   OR (`encounter_id` IS NOT NULL AND `encounter_id` NOT IN (SELECT `id` FROM `encounter`));
--> statement-breakpoint
DELETE FROM `referral` WHERE (`created_by` IS NOT NULL AND `created_by` NOT IN (SELECT `id` FROM `user`))
   OR (`counter_referred_by` IS NOT NULL AND `counter_referred_by` NOT IN (SELECT `id` FROM `practitioner`))
   OR (`resulting_appointment_id` IS NOT NULL AND `resulting_appointment_id` NOT IN (SELECT `id` FROM `appointment`))
   OR (`decision_by` IS NOT NULL AND `decision_by` NOT IN (SELECT `id` FROM `practitioner`))
   OR (`requested_by` IS NOT NULL AND `requested_by` NOT IN (SELECT `id` FROM `practitioner`))
   OR (`destination_service_unit_id` IS NOT NULL AND `destination_service_unit_id` NOT IN (SELECT `id` FROM `service_unit`))
   OR (`origin_encounter_id` IS NOT NULL AND `origin_encounter_id` NOT IN (SELECT `id` FROM `encounter`))
   OR (`destination_site_id` IS NOT NULL AND `destination_site_id` NOT IN (SELECT `id` FROM `site`))
   OR (`origin_site_id` IS NOT NULL AND `origin_site_id` NOT IN (SELECT `id` FROM `site`))
   OR (`patient_id` IS NOT NULL AND `patient_id` NOT IN (SELECT `id` FROM `patient`));
--> statement-breakpoint
DELETE FROM `appointment_waitlist` WHERE (`created_by` IS NOT NULL AND `created_by` NOT IN (SELECT `id` FROM `user`))
   OR (`resulting_appointment_id` IS NOT NULL AND `resulting_appointment_id` NOT IN (SELECT `id` FROM `appointment`))
   OR (`service_unit_id` IS NOT NULL AND `service_unit_id` NOT IN (SELECT `id` FROM `service_unit`))
   OR (`practitioner_id` IS NOT NULL AND `practitioner_id` NOT IN (SELECT `id` FROM `practitioner`))
   OR (`site_id` IS NOT NULL AND `site_id` NOT IN (SELECT `id` FROM `site`))
   OR (`patient_id` IS NOT NULL AND `patient_id` NOT IN (SELECT `id` FROM `patient`));
--> statement-breakpoint
DELETE FROM `staff_alert` WHERE (`acknowledged_by` IS NOT NULL AND `acknowledged_by` NOT IN (SELECT `id` FROM `user`))
   OR (`service_unit_id` IS NOT NULL AND `service_unit_id` NOT IN (SELECT `id` FROM `service_unit`))
   OR (`site_id` IS NOT NULL AND `site_id` NOT IN (SELECT `id` FROM `site`));
--> statement-breakpoint
DELETE FROM `location` WHERE (`service_unit_id` IS NOT NULL AND `service_unit_id` NOT IN (SELECT `id` FROM `service_unit`))
   OR (`site_id` IS NOT NULL AND `site_id` NOT IN (SELECT `id` FROM `site`));
