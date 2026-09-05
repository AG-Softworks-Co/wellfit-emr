ALTER TABLE `medication_order` ADD `interaction_check_status` text DEFAULT 'clear' NOT NULL;--> statement-breakpoint
ALTER TABLE `medication_order` ADD `interaction_check_detail` text;--> statement-breakpoint
ALTER TABLE `medication_order` ADD `interaction_override_reason` text;--> statement-breakpoint
-- Mismo motivo que en 0015: las prescripciones anteriores se firmaron sin que
-- nadie cotejara interacciones. `clear` afirmaria una comprobacion que no hubo.
UPDATE `medication_order`
SET `interaction_check_status` = 'unverifiable',
    `interaction_check_detail` = 'Prescrita antes de que existiera la comprobacion de interacciones.';
