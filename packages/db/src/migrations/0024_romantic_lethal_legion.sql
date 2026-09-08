CREATE TABLE `legacy_rips_encounter_modality` (
	`encounter_id` text PRIMARY KEY NOT NULL,
	`care_modality` text,
	`modalidad_atencion_code` text,
	`retired_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
--
-- Se copia ANTES de retirar. G-02 exige coexistencia: el residuo colombiano no
-- se borra, se aparta. Si esta sentencia no corriera primero, las dos columnas
-- siguientes se llevarian el dato por delante y R—07 no admite eso ni para un
-- campo que ya no se usa.
--
INSERT INTO `legacy_rips_encounter_modality`
  (`encounter_id`, `care_modality`, `modalidad_atencion_code`, `retired_at`)
SELECT `id`, `care_modality`, `modalidad_atencion_code`,
       (cast(unixepoch('subsecond') * 1000 as integer))
FROM `encounter`;
--> statement-breakpoint
ALTER TABLE `encounter` DROP COLUMN `care_modality`;--> statement-breakpoint
ALTER TABLE `encounter` DROP COLUMN `modalidad_atencion_code`;