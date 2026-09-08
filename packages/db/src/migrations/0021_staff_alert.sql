CREATE TABLE `staff_alert` (
	`id` text PRIMARY KEY NOT NULL,
	`site_id` text NOT NULL,
	`service_unit_id` text,
	`kind` text NOT NULL,
	`severity` text DEFAULT 'info' NOT NULL,
	`title` text NOT NULL,
	`body` text NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`dedupe_key` text NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`acknowledged_at` integer,
	`acknowledged_by` text,
	`resolved_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`site_id`) REFERENCES `site`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`service_unit_id`) REFERENCES `service_unit`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`acknowledged_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `staff_alert_inbox_idx` ON `staff_alert` (`service_unit_id`,`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `staff_alert_site_idx` ON `staff_alert` (`site_id`,`status`);--> statement-breakpoint
CREATE UNIQUE INDEX `staff_alert_dedupe_idx` ON `staff_alert` (`dedupe_key`);