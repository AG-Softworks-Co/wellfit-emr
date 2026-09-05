ALTER TABLE `medication_order` ADD `dose_amount` real;--> statement-breakpoint
ALTER TABLE `medication_order` ADD `dose_amount_unit` text;--> statement-breakpoint
ALTER TABLE `medication_order` ADD `doses_per_day` integer;--> statement-breakpoint
ALTER TABLE `medication_order` ADD `max_dose_check_status` text DEFAULT 'unverifiable' NOT NULL;--> statement-breakpoint
ALTER TABLE `medication_order` ADD `max_dose_check_detail` text;--> statement-breakpoint
ALTER TABLE `medication_order` ADD `max_dose_override_reason` text;--> statement-breakpoint
-- Mismo motivo que en 0015 y 0016: las prescripciones anteriores se firmaron
-- sin que nadie cotejara la dosis diaria, y ademas no guardaban posologia
-- estructurada, asi que no se puede cotejar ahora ni retroactivamente. El
-- estado ya nace `unverifiable` por defecto; esto escribe el porque, para que
-- la orden diga que fue lo que no se comprobo en vez de callarlo.
UPDATE `medication_order`
SET `max_dose_check_detail` = 'Prescrita antes de que existiera la comprobacion de dosis maxima y sin posologia estructurada.';
