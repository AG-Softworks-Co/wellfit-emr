CREATE TABLE `encounter_coverage_period` (
	`id` text PRIMARY KEY NOT NULL,
	`encounter_id` text NOT NULL,
	`coverage_id` text NOT NULL,
	`started_at` integer NOT NULL,
	`ended_at` integer,
	`reason` text,
	`recorded_by` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`encounter_id`) REFERENCES `encounter`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`coverage_id`) REFERENCES `coverage`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`recorded_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `encounter_coverage_period_idx` ON `encounter_coverage_period` (`encounter_id`,`started_at`);--> statement-breakpoint
CREATE INDEX `encounter_coverage_open_idx` ON `encounter_coverage_period` (`encounter_id`,`ended_at`);--> statement-breakpoint
ALTER TABLE `encounter` ADD `coverage_id` text REFERENCES coverage(id);--> statement-breakpoint
CREATE INDEX `encounter_coverage_idx` ON `encounter` (`coverage_id`);