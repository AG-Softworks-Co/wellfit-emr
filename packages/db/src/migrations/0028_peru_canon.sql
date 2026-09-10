-- Canonizacion peruana: se retira el modulo RIPS y lo que solo existia para el.
--
-- Escrita a mano a proposito. Un `DROP COLUMN` a secas haria desaparecer datos
-- del episodio, y R—07 no lo permite: lo que se retira se copia antes a su
-- tabla de legado, igual que se hizo con `care_modality` en ADR-0001.
--
-- Lo que NO se conserva son los catalogos y las exportaciones. `rips_reference_*`
-- es un padron colombiano que se puede volver a descargar de SISPRO si alguien
-- lo necesitase, y `rips_export*` guarda ficheros que el generador ya se negaba
-- a producir (GAP-REP-001). Ninguno de los dos es historia clinica de nadie.

CREATE TABLE `legacy_rips_encounter_reporting` (
	`encounter_id` text PRIMARY KEY NOT NULL,
	`service_group_code` text,
	`cause_external_code` text,
	`finalidad_consulta_code` text,
	`condicion_destino_code` text,
	`retired_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
INSERT INTO `legacy_rips_encounter_reporting`
	(`encounter_id`, `service_group_code`, `cause_external_code`, `finalidad_consulta_code`, `condicion_destino_code`)
SELECT `id`, `service_group_code`, `cause_external_code`, `finalidad_consulta_code`, `condicion_destino_code`
FROM `encounter`
WHERE `service_group_code` IS NOT NULL
   OR `cause_external_code` IS NOT NULL
   OR `finalidad_consulta_code` IS NOT NULL
   OR `condicion_destino_code` IS NOT NULL;
--> statement-breakpoint
DROP INDEX IF EXISTS `encounter_finalidad_idx`;--> statement-breakpoint
DROP INDEX IF EXISTS `encounter_cause_external_idx`;--> statement-breakpoint
ALTER TABLE `encounter` DROP COLUMN `service_group_code`;--> statement-breakpoint
ALTER TABLE `encounter` DROP COLUMN `cause_external_code`;--> statement-breakpoint
ALTER TABLE `encounter` DROP COLUMN `finalidad_consulta_code`;--> statement-breakpoint
ALTER TABLE `encounter` DROP COLUMN `condicion_destino_code`;--> statement-breakpoint
DROP TABLE IF EXISTS `rips_export_encounter`;--> statement-breakpoint
DROP TABLE IF EXISTS `rips_export`;--> statement-breakpoint
DROP TABLE IF EXISTS `rips_reference_entry`;--> statement-breakpoint
DROP TABLE IF EXISTS `rips_reference_table`;
--> statement-breakpoint
-- `rips_reference_name` guardaba «como se llama este codigo en el catalogo
-- oficial». El dato sigue siendo util —es lo que se enseña junto al codigo—
-- pero el catalogo ya no es el RIPS: se renombra para que el nombre de la
-- columna no siga afirmando un origen que dejo de ser cierto.
ALTER TABLE `diagnosis` RENAME COLUMN `rips_reference_name` TO `catalog_reference_name`;--> statement-breakpoint
ALTER TABLE `procedure_record` RENAME COLUMN `rips_reference_name` TO `catalog_reference_name`;
