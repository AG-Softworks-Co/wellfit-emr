CREATE TABLE `care_handoff` (
	`id` text PRIMARY KEY NOT NULL,
	`encounter_id` text NOT NULL,
	`from_service_unit_id` text NOT NULL,
	`to_service_unit_id` text NOT NULL,
	`from_practitioner_id` text NOT NULL,
	`to_practitioner_id` text,
	`situation` text NOT NULL,
	`background` text NOT NULL,
	`assessment` text NOT NULL,
	`recommendation` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`delivered_at` integer NOT NULL,
	`accepted_at` integer,
	`voided_reason` text,
	`delivered_by` text NOT NULL,
	`accepted_by` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`encounter_id`) REFERENCES `encounter`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`from_service_unit_id`) REFERENCES `service_unit`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`to_service_unit_id`) REFERENCES `service_unit`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`from_practitioner_id`) REFERENCES `practitioner`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`to_practitioner_id`) REFERENCES `practitioner`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`delivered_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`accepted_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `care_handoff_encounter_idx` ON `care_handoff` (`encounter_id`,`delivered_at`);--> statement-breakpoint
CREATE INDEX `care_handoff_inbox_idx` ON `care_handoff` (`to_service_unit_id`,`status`,`delivered_at`);