ALTER TABLE `appointment` ADD `visit_type` text;--> statement-breakpoint
ALTER TABLE `appointment` ADD `series_id` text;--> statement-breakpoint
ALTER TABLE `appointment` ADD `series_index` integer;--> statement-breakpoint
CREATE INDEX `appointment_series_idx` ON `appointment` (`series_id`);--> statement-breakpoint
ALTER TABLE `practitioner_schedule` ADD `overbooking_limit_per_day` integer DEFAULT 2 NOT NULL;