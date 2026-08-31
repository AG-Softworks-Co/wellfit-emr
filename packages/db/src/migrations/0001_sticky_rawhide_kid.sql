CREATE TABLE `appointment_type` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`default_duration_minutes` integer DEFAULT 30 NOT NULL,
	`color` text DEFAULT '#3b82f6' NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `appointment_type_name_idx` ON `appointment_type` (`name`);--> statement-breakpoint
CREATE TABLE `practitioner_schedule` (
	`id` text PRIMARY KEY NOT NULL,
	`practitioner_id` text NOT NULL,
	`site_id` text NOT NULL,
	`service_unit_id` text,
	`weekday` integer NOT NULL,
	`start_minute` integer NOT NULL,
	`end_minute` integer NOT NULL,
	`slot_minutes` integer DEFAULT 30 NOT NULL,
	`effective_from` integer NOT NULL,
	`effective_to` integer,
	`created_by` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`practitioner_id`) REFERENCES `practitioner`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`site_id`) REFERENCES `site`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`service_unit_id`) REFERENCES `service_unit`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `practitioner_schedule_lookup_idx` ON `practitioner_schedule` (`practitioner_id`,`site_id`,`weekday`);--> statement-breakpoint
CREATE TABLE `schedule_block` (
	`id` text PRIMARY KEY NOT NULL,
	`site_id` text NOT NULL,
	`practitioner_id` text,
	`starts_at` integer NOT NULL,
	`ends_at` integer NOT NULL,
	`reason` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`site_id`) REFERENCES `site`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`practitioner_id`) REFERENCES `practitioner`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `schedule_block_site_starts_idx` ON `schedule_block` (`site_id`,`starts_at`);--> statement-breakpoint
CREATE INDEX `schedule_block_practitioner_starts_idx` ON `schedule_block` (`practitioner_id`,`starts_at`);--> statement-breakpoint
ALTER TABLE `appointment` ADD `type_id` text REFERENCES appointment_type(id);--> statement-breakpoint
ALTER TABLE `appointment` ADD `checked_in_at` integer;--> statement-breakpoint
CREATE INDEX `appointment_type_idx` ON `appointment` (`type_id`);