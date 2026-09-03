CREATE TABLE `referral` (
	`id` text PRIMARY KEY NOT NULL,
	`patient_id` text NOT NULL,
	`origin_site_id` text NOT NULL,
	`destination_site_id` text NOT NULL,
	`origin_encounter_id` text,
	`destination_service_unit_id` text,
	`requested_specialty_code` text,
	`requested_by` text NOT NULL,
	`requested_at` integer NOT NULL,
	`priority` text DEFAULT 'programada' NOT NULL,
	`reason_text` text NOT NULL,
	`clinical_summary` text NOT NULL,
	`status` text DEFAULT 'enviada' NOT NULL,
	`decision_by` text,
	`decision_at` integer,
	`decision_note` text,
	`resulting_appointment_id` text,
	`counter_referral_summary` text,
	`counter_referred_at` integer,
	`counter_referred_by` text,
	`created_by` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`patient_id`) REFERENCES `patient`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`origin_site_id`) REFERENCES `site`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`destination_site_id`) REFERENCES `site`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`origin_encounter_id`) REFERENCES `encounter`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`destination_service_unit_id`) REFERENCES `service_unit`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`requested_by`) REFERENCES `practitioner`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`decision_by`) REFERENCES `practitioner`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`resulting_appointment_id`) REFERENCES `appointment`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`counter_referred_by`) REFERENCES `practitioner`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `referral_destination_status_idx` ON `referral` (`destination_site_id`,`status`,`requested_at`);--> statement-breakpoint
CREATE INDEX `referral_origin_status_idx` ON `referral` (`origin_site_id`,`status`,`requested_at`);--> statement-breakpoint
CREATE INDEX `referral_patient_idx` ON `referral` (`patient_id`,`requested_at`);--> statement-breakpoint
CREATE INDEX `referral_encounter_idx` ON `referral` (`origin_encounter_id`);