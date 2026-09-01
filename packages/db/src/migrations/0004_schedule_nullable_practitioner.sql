PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_availability_schedule` (
	`id` text PRIMARY KEY NOT NULL,
	`practitioner_id` text,
	`site_id` text NOT NULL,
	`service_unit_id` text,
	`specialty_code` text,
	`specialty_name` text,
	`start_date` text NOT NULL,
	`end_date` text NOT NULL,
	`start_time` text NOT NULL,
	`end_time` text NOT NULL,
	`time_blocks_json` text NOT NULL,
	`slot_duration_minutes` integer DEFAULT 30 NOT NULL,
	`buffer_minutes` integer DEFAULT 0 NOT NULL,
	`weekdays` text DEFAULT '1,2,3,4,5' NOT NULL,
	`modality` text DEFAULT 'presencial' NOT NULL,
	`allow_overbooking` integer DEFAULT true NOT NULL,
	`cancellation_lead_minutes` integer DEFAULT 120 NOT NULL,
	`max_overbookings_per_day` integer DEFAULT 2 NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`notes` text,
	`created_by` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`practitioner_id`) REFERENCES `practitioner`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`site_id`) REFERENCES `site`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`service_unit_id`) REFERENCES `service_unit`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_availability_schedule`("id", "practitioner_id", "site_id", "service_unit_id", "specialty_code", "specialty_name", "start_date", "end_date", "start_time", "end_time", "time_blocks_json", "slot_duration_minutes", "buffer_minutes", "weekdays", "modality", "allow_overbooking", "cancellation_lead_minutes", "max_overbookings_per_day", "status", "notes", "created_by", "created_at", "updated_at") SELECT "id", "practitioner_id", "site_id", "service_unit_id", "specialty_code", "specialty_name", "start_date", "end_date", "start_time", "end_time", "time_blocks_json", "slot_duration_minutes", "buffer_minutes", "weekdays", "modality", "allow_overbooking", "cancellation_lead_minutes", "max_overbookings_per_day", "status", "notes", "created_by", "created_at", "updated_at" FROM `availability_schedule`;--> statement-breakpoint
DROP TABLE `availability_schedule`;--> statement-breakpoint
ALTER TABLE `__new_availability_schedule` RENAME TO `availability_schedule`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `availability_schedule_practitioner_idx` ON `availability_schedule` (`practitioner_id`,`start_date`);--> statement-breakpoint
CREATE INDEX `availability_schedule_offering_idx` ON `availability_schedule` (`site_id`,`service_unit_id`,`specialty_code`,`start_date`);--> statement-breakpoint
CREATE INDEX `availability_schedule_site_idx` ON `availability_schedule` (`site_id`,`start_date`);--> statement-breakpoint
CREATE INDEX `availability_schedule_status_idx` ON `availability_schedule` (`status`,`start_date`);--> statement-breakpoint
CREATE TABLE `__new_availability_slot` (
	`id` text PRIMARY KEY NOT NULL,
	`schedule_id` text,
	`practitioner_id` text,
	`site_id` text NOT NULL,
	`service_unit_id` text,
	`specialty_code` text,
	`specialty_name` text,
	`start_at` integer NOT NULL,
	`end_at` integer NOT NULL,
	`duration_minutes` integer NOT NULL,
	`modality` text DEFAULT 'presencial' NOT NULL,
	`status` text DEFAULT 'available' NOT NULL,
	`appointment_id` text,
	`patient_id` text,
	`blocked_by_exception_id` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`schedule_id`) REFERENCES `availability_schedule`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`practitioner_id`) REFERENCES `practitioner`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`site_id`) REFERENCES `site`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`service_unit_id`) REFERENCES `service_unit`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`appointment_id`) REFERENCES `appointment`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`patient_id`) REFERENCES `patient`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_availability_slot`("id", "schedule_id", "practitioner_id", "site_id", "service_unit_id", "specialty_code", "specialty_name", "start_at", "end_at", "duration_minutes", "modality", "status", "appointment_id", "patient_id", "blocked_by_exception_id", "created_at", "updated_at") SELECT "id", "schedule_id", "practitioner_id", "site_id", "service_unit_id", "specialty_code", "specialty_name", "start_at", "end_at", "duration_minutes", "modality", "status", "appointment_id", "patient_id", "blocked_by_exception_id", "created_at", "updated_at" FROM `availability_slot`;--> statement-breakpoint
DROP TABLE `availability_slot`;--> statement-breakpoint
ALTER TABLE `__new_availability_slot` RENAME TO `availability_slot`;--> statement-breakpoint
CREATE INDEX `availability_slot_practitioner_start_idx` ON `availability_slot` (`practitioner_id`,`start_at`);--> statement-breakpoint
CREATE INDEX `availability_slot_offering_start_idx` ON `availability_slot` (`site_id`,`service_unit_id`,`specialty_code`,`start_at`);--> statement-breakpoint
CREATE INDEX `availability_slot_site_start_idx` ON `availability_slot` (`site_id`,`start_at`);--> statement-breakpoint
CREATE INDEX `availability_slot_status_start_idx` ON `availability_slot` (`status`,`start_at`);--> statement-breakpoint
CREATE INDEX `availability_slot_schedule_idx` ON `availability_slot` (`schedule_id`);--> statement-breakpoint
CREATE INDEX `availability_slot_appointment_idx` ON `availability_slot` (`appointment_id`);
