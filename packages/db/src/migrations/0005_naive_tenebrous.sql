DROP INDEX `practitioner_rethus_number_idx`;--> statement-breakpoint
ALTER TABLE `practitioner` ADD `professional_college` text;--> statement-breakpoint
ALTER TABLE `practitioner` ADD `professional_registry_number` text;--> statement-breakpoint
CREATE INDEX `practitioner_registry_number_idx` ON `practitioner` (`professional_college`,`professional_registry_number`);--> statement-breakpoint
-- Respaldo de datos. `db:generate` solo emite DDL: un backfill no lo genera
-- ninguna herramienta, por eso va escrito aqui. El registro colombiano pasa a
-- la nueva columna y se marca su emisor como heredado, para no perder el dato
-- de un profesional ya cargado antes de la canonizacion peruana.
UPDATE `practitioner`
   SET `professional_registry_number` = `rethus_number`,
       `professional_college` = 'RETHUS_LEGACY'
 WHERE `rethus_number` IS NOT NULL
   AND `professional_registry_number` IS NULL
