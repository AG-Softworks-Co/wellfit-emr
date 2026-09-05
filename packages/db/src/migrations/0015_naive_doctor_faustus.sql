ALTER TABLE `medication_order` ADD `allergy_check_status` text DEFAULT 'clear' NOT NULL;--> statement-breakpoint
ALTER TABLE `medication_order` ADD `allergy_check_detail` text;--> statement-breakpoint
ALTER TABLE `medication_order` ADD `allergy_override_reason` text;--> statement-breakpoint
-- Las prescripciones anteriores a esta migracion se firmaron sin que el
-- sistema cotejara nada. Dejarlas en `clear` -el valor por defecto de la
-- columna- afirmaria de ellas una comprobacion que nunca ocurrio, y esa
-- afirmacion es justo la que hubo que corregir: la ausencia de aviso no es
-- seguridad. Se marcan como no verificadas.
UPDATE `medication_order`
SET `allergy_check_status` = 'unverifiable',
    `allergy_check_detail` = 'Prescrita antes de que existiera la comprobacion de alergia.';
