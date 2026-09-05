ALTER TABLE `encounter` ADD `service_group_code` text;--> statement-breakpoint
-- Reparto de los dos vocabularios que convivian en `encounter_class`.
--
-- Lo que parece un codigo RIPS (numerico) pasa a `service_group_code`, y la
-- clase queda en su valor FHIR. Sin este reparto, los episodios ya creados
-- seguirian mostrando «01» donde la pantalla espera un nivel de atencion, y la
-- exportacion RIPS perderia el grupo de servicio de los nuevos.
UPDATE `encounter`
SET `service_group_code` = `encounter_class`
WHERE `encounter_class` GLOB '[0-9]*';
--> statement-breakpoint
UPDATE `encounter`
SET `encounter_class` = 'AMB'
WHERE `encounter_class` GLOB '[0-9]*' OR `encounter_class` = 'ambulatory';
