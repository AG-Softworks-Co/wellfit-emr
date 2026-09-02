CREATE TABLE `appointment_waitlist` (
	`id` text PRIMARY KEY NOT NULL,
	`patient_id` text NOT NULL,
	`site_id` text NOT NULL,
	`practitioner_id` text,
	`service_unit_id` text,
	`specialty_code` text,
	`specialty_name` text,
	`modality` text DEFAULT 'presencial' NOT NULL,
	`priority` text DEFAULT 'normal' NOT NULL,
	`reason` text NOT NULL,
	`notes` text,
	`earliest_date` text,
	`latest_date` text,
	`status` text DEFAULT 'waiting' NOT NULL,
	`requested_at` integer NOT NULL,
	`offered_at` integer,
	`resolved_at` integer,
	`resolution_reason` text,
	`resulting_appointment_id` text,
	`created_by` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`patient_id`) REFERENCES `patient`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`site_id`) REFERENCES `site`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`practitioner_id`) REFERENCES `practitioner`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`service_unit_id`) REFERENCES `service_unit`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`resulting_appointment_id`) REFERENCES `appointment`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `appointment_waitlist_site_status_idx` ON `appointment_waitlist` (`site_id`,`status`,`requested_at`);--> statement-breakpoint
CREATE INDEX `appointment_waitlist_patient_idx` ON `appointment_waitlist` (`patient_id`,`status`);--> statement-breakpoint
CREATE INDEX `appointment_waitlist_specialty_idx` ON `appointment_waitlist` (`specialty_code`,`status`);