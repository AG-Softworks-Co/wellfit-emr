CREATE TABLE `compliance_exception` (
	`id` text PRIMARY KEY NOT NULL,
	`invariant_id` text NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`reason` text NOT NULL,
	`rule_activated_at` integer NOT NULL,
	`note` text,
	`recorded_by` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`recorded_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `compliance_exception_unique_idx` ON `compliance_exception` (`invariant_id`,`entity_id`);