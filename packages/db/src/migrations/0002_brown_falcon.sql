ALTER TABLE `practitioner_schedule` ADD `specialty_code` text;--> statement-breakpoint
ALTER TABLE `practitioner_schedule` ADD `specialty_name` text;--> statement-breakpoint
ALTER TABLE `practitioner_schedule` ADD `modality` text DEFAULT 'presencial' NOT NULL;--> statement-breakpoint
ALTER TABLE `practitioner_schedule` ADD `buffer_minutes` integer DEFAULT 0 NOT NULL;