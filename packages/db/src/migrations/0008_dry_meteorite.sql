CREATE TABLE `encounter_location` (
	`id` text PRIMARY KEY NOT NULL,
	`encounter_id` text NOT NULL,
	`service_unit_id` text NOT NULL,
	`location_id` text,
	`started_at` integer NOT NULL,
	`ended_at` integer,
	`reason` text,
	`recorded_by` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`encounter_id`) REFERENCES `encounter`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`service_unit_id`) REFERENCES `service_unit`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`location_id`) REFERENCES `location`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`recorded_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `encounter_location_encounter_idx` ON `encounter_location` (`encounter_id`,`started_at`);--> statement-breakpoint
CREATE INDEX `encounter_location_open_idx` ON `encounter_location` (`service_unit_id`,`ended_at`);--> statement-breakpoint
CREATE INDEX `encounter_location_location_idx` ON `encounter_location` (`location_id`);--> statement-breakpoint
CREATE TABLE `location` (
	`id` text PRIMARY KEY NOT NULL,
	`site_id` text NOT NULL,
	`service_unit_id` text,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`kind` text DEFAULT 'bed' NOT NULL,
	`status` text DEFAULT 'available' NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	`notes` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`site_id`) REFERENCES `site`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`service_unit_id`) REFERENCES `service_unit`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `location_site_code_idx` ON `location` (`site_id`,`code`);--> statement-breakpoint
CREATE INDEX `location_unit_status_idx` ON `location` (`service_unit_id`,`status`);