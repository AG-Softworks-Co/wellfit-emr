CREATE TABLE `clinical_record_revision` (
	`id` text PRIMARY KEY NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`encounter_id` text,
	`patient_id` text NOT NULL,
	`revision_no` integer NOT NULL,
	`changed_fields` text,
	`change_reason` text,
	`payload_json` text NOT NULL,
	`hash_sha256` text NOT NULL,
	`previous_hash_sha256` text,
	`author_user_id` text NOT NULL,
	`author_practitioner_id` text,
	`occurred_at` integer NOT NULL,
	FOREIGN KEY (`encounter_id`) REFERENCES `encounter`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`patient_id`) REFERENCES `patient`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`author_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`author_practitioner_id`) REFERENCES `practitioner`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `clinical_record_revision_unique_idx` ON `clinical_record_revision` (`entity_type`,`entity_id`,`revision_no`);--> statement-breakpoint
CREATE INDEX `clinical_record_revision_entity_idx` ON `clinical_record_revision` (`entity_type`,`entity_id`);--> statement-breakpoint
CREATE INDEX `clinical_record_revision_encounter_idx` ON `clinical_record_revision` (`encounter_id`,`occurred_at`);