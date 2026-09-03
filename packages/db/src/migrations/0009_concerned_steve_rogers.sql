CREATE TABLE `triage_assessment` (
	`id` text PRIMARY KEY NOT NULL,
	`encounter_id` text NOT NULL,
	`priority` text NOT NULL,
	`reason_text` text NOT NULL,
	`vitals_note` text,
	`assessed_by` text NOT NULL,
	`assessed_at` integer NOT NULL,
	`started_care_at` integer,
	`created_by` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`encounter_id`) REFERENCES `encounter`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`assessed_by`) REFERENCES `practitioner`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `triage_encounter_idx` ON `triage_assessment` (`encounter_id`,`assessed_at`);--> statement-breakpoint
CREATE INDEX `triage_pending_idx` ON `triage_assessment` (`started_care_at`,`priority`);