-- Segunda tanda de la canonizacion peruana: los identificadores.
--
-- La 0028 se llevo el modulo RIPS. Quedaban vivas cuatro columnas cuyo NOMBRE
-- seguia siendo colombiano aunque el contenido ya no lo fuera, que es el peor
-- de los dos estados: el dato es correcto y la etiqueta miente, asi que nadie
-- lo revisa.
--
-- Escrita a mano, como la 0028. `RENAME COLUMN` conserva el contenido; el
-- unico caso que pierde una columna —`organization.reps_code`— copia antes a su
-- tabla de legado, igual que se hizo con `care_modality` en ADR-0001.

-- ── organization: los dos identificadores colombianos ───────────────────────
-- `reps_code` se RETIRA. El REPS colombiano registra a la persona juridica;
-- RENIPRESS registra al establecimiento. No es la misma columna en otro idioma:
-- es otro sitio del modelo, y ese sitio es `site.ipress_code`, mas abajo.
--
-- `tax_id` se RENOMBRA a `ruc`, pero su contenido no se conserva a ciegas: lo
-- que habia era un NIT de nueve digitos, y dejarlo bajo una etiqueta peruana es
-- la misma mentira al reves. Lo que no tiene forma de RUC se retira y la
-- columna queda vacia, que es lo honesto hasta que alguien aporte el verdadero.
CREATE TABLE `legacy_colombian_organization_identifiers` (
	`organization_id` text PRIMARY KEY NOT NULL,
	`reps_code` text,
	`tax_id` text,
	`retired_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
INSERT INTO `legacy_colombian_organization_identifiers`
	(`organization_id`, `reps_code`, `tax_id`)
SELECT `id`, `reps_code`, `tax_id` FROM `organization`
WHERE `reps_code` IS NOT NULL OR `tax_id` IS NOT NULL;
--> statement-breakpoint
DROP INDEX IF EXISTS `organization_reps_code_idx`;--> statement-breakpoint
ALTER TABLE `organization` DROP COLUMN `reps_code`;
--> statement-breakpoint
DROP INDEX IF EXISTS `organization_tax_id_idx`;--> statement-breakpoint
ALTER TABLE `organization` RENAME COLUMN `tax_id` TO `ruc`;--> statement-breakpoint
-- El RUC son once digitos y empieza por 10, 15, 17 o 20. Lo que no lo cumpla no
-- es un RUC: se vacia. Queda su rastro en la tabla de legado de arriba.
UPDATE `organization`
SET `ruc` = NULL
WHERE `ruc` IS NOT NULL
  AND (length(`ruc`) <> 11 OR substr(`ruc`, 1, 2) NOT IN ('10','15','17','20'));
--> statement-breakpoint
CREATE UNIQUE INDEX `organization_ruc_idx` ON `organization` (`ruc`);
--> statement-breakpoint

-- ── site.ipress_code: columna nueva ─────────────────────────────────────────
-- El codigo estaba declarado en `config/master-data/facilities.v0.yaml` desde
-- el principio y no llegaba a la base: la siembra lo leia y lo tiraba. Sin el,
-- ninguna atencion puede identificar su establecimiento ante SUSALUD.
--
-- Nace anulable a proposito. El padron RENIPRESS no se ha podido obtener, asi
-- que no hay contra que validarlo (ver docs/regulatory/peru/legal-gaps.md).
ALTER TABLE `site` ADD `ipress_code` text;--> statement-breakpoint
CREATE INDEX `site_ipress_code_idx` ON `site` (`ipress_code`);
--> statement-breakpoint

-- ── site.municipality_code → ubigeo_code ────────────────────────────────────
-- El dato ya es UBIGEO del INEI desde que entro el padron peruano. El nombre
-- era lo ultimo que seguia diciendo «municipio», que es la division colombiana.
ALTER TABLE `site` RENAME COLUMN `municipality_code` TO `ubigeo_code`;
--> statement-breakpoint

-- ── procedure_record.cups_code → procedure_code ─────────────────────────────
-- La columna guarda CPMS del MINSA desde la 0028 y seguia llamandose CUPS. Se
-- nombra por lo que es —el codigo del procedimiento— y no por el catalogo del
-- dia: el catalogo se declara aparte, en `catalog_reference_name`, donde puede
-- cambiar sin arrastrar un ALTER TABLE detras.
DROP INDEX IF EXISTS `procedure_encounter_cups_idx`;--> statement-breakpoint
ALTER TABLE `procedure_record` RENAME COLUMN `cups_code` TO `procedure_code`;--> statement-breakpoint
CREATE INDEX `procedure_encounter_code_idx` ON `procedure_record` (`encounter_id`,`procedure_code`);

--> statement-breakpoint
-- ── patient.municipality_code → ubigeo_code ─────────────────────────────────
-- La misma mentira que en `site`, y esta la ve el admisionista cada vez que
-- registra a alguien. El valor ya se valida contra el UBIGEO del INEI desde
-- `routers/patients.ts`; «municipio» es la division colombiana.
DROP INDEX IF EXISTS `patient_municipality_idx`;--> statement-breakpoint
ALTER TABLE `patient` RENAME COLUMN `municipality_code` TO `ubigeo_code`;--> statement-breakpoint
CREATE INDEX `patient_ubigeo_idx` ON `patient` (`ubigeo_code`);
