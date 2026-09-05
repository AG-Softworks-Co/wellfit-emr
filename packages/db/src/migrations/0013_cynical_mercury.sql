CREATE TABLE `ai_suggestion` (
	`id` text PRIMARY KEY NOT NULL,
	`surface` text NOT NULL,
	`model_provider` text NOT NULL,
	`model_id` text NOT NULL,
	`prompt_version` text NOT NULL,
	`patient_id` text,
	`encounter_id` text,
	`subject_type` text,
	`subject_id` text,
	`input_digest` text NOT NULL,
	`input_summary_json` text,
	`proposed_json` text NOT NULL,
	`decision` text DEFAULT 'pending' NOT NULL,
	`accepted_fields` text,
	`edited_fields` text,
	`discarded_fields` text,
	`decided_by_user_id` text,
	`decided_at` integer,
	`latency_ms` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`created_by` text NOT NULL,
	FOREIGN KEY (`patient_id`) REFERENCES `patient`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`encounter_id`) REFERENCES `encounter`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`decided_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ai_suggestion_surface_created_idx` ON `ai_suggestion` (`surface`,`created_at`);--> statement-breakpoint
CREATE INDEX `ai_suggestion_decision_idx` ON `ai_suggestion` (`surface`,`decision`);--> statement-breakpoint
CREATE INDEX `ai_suggestion_patient_idx` ON `ai_suggestion` (`patient_id`,`created_at`);