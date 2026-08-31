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
	`offered_slot_id` text,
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
CREATE INDEX `appointment_waitlist_specialty_idx` ON `appointment_waitlist` (`specialty_code`,`status`);--> statement-breakpoint
CREATE TABLE `availability_schedule` (
	`id` text PRIMARY KEY NOT NULL,
	`practitioner_id` text NOT NULL,
	`site_id` text NOT NULL,
	`service_unit_id` text,
	`specialty_code` text,
	`specialty_name` text,
	`start_date` text NOT NULL,
	`end_date` text NOT NULL,
	`start_time` text NOT NULL,
	`end_time` text NOT NULL,
	`time_blocks_json` text NOT NULL,
	`slot_duration_minutes` integer DEFAULT 30 NOT NULL,
	`buffer_minutes` integer DEFAULT 0 NOT NULL,
	`weekdays` text DEFAULT '1,2,3,4,5' NOT NULL,
	`modality` text DEFAULT 'presencial' NOT NULL,
	`allow_overbooking` integer DEFAULT true NOT NULL,
	`cancellation_lead_minutes` integer DEFAULT 120 NOT NULL,
	`max_overbookings_per_day` integer DEFAULT 2 NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`notes` text,
	`created_by` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`practitioner_id`) REFERENCES `practitioner`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`site_id`) REFERENCES `site`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`service_unit_id`) REFERENCES `service_unit`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `availability_schedule_practitioner_idx` ON `availability_schedule` (`practitioner_id`,`start_date`);--> statement-breakpoint
CREATE INDEX `availability_schedule_site_idx` ON `availability_schedule` (`site_id`,`start_date`);--> statement-breakpoint
CREATE INDEX `availability_schedule_status_idx` ON `availability_schedule` (`status`,`start_date`);--> statement-breakpoint
CREATE TABLE `availability_slot` (
	`id` text PRIMARY KEY NOT NULL,
	`schedule_id` text,
	`practitioner_id` text NOT NULL,
	`site_id` text NOT NULL,
	`service_unit_id` text,
	`specialty_code` text,
	`specialty_name` text,
	`start_at` integer NOT NULL,
	`end_at` integer NOT NULL,
	`duration_minutes` integer NOT NULL,
	`modality` text DEFAULT 'presencial' NOT NULL,
	`status` text DEFAULT 'available' NOT NULL,
	`appointment_id` text,
	`patient_id` text,
	`blocked_by_exception_id` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`schedule_id`) REFERENCES `availability_schedule`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`practitioner_id`) REFERENCES `practitioner`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`site_id`) REFERENCES `site`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`service_unit_id`) REFERENCES `service_unit`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`appointment_id`) REFERENCES `appointment`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`patient_id`) REFERENCES `patient`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `availability_slot_practitioner_start_idx` ON `availability_slot` (`practitioner_id`,`start_at`);--> statement-breakpoint
CREATE INDEX `availability_slot_site_start_idx` ON `availability_slot` (`site_id`,`start_at`);--> statement-breakpoint
CREATE INDEX `availability_slot_status_start_idx` ON `availability_slot` (`status`,`start_at`);--> statement-breakpoint
CREATE INDEX `availability_slot_schedule_idx` ON `availability_slot` (`schedule_id`);--> statement-breakpoint
CREATE INDEX `availability_slot_appointment_idx` ON `availability_slot` (`appointment_id`);--> statement-breakpoint
CREATE TABLE `schedule_exception` (
	`id` text PRIMARY KEY NOT NULL,
	`practitioner_id` text,
	`site_id` text NOT NULL,
	`exception_type` text NOT NULL,
	`start_at` integer NOT NULL,
	`end_at` integer NOT NULL,
	`reason` text NOT NULL,
	`affected_appointments` integer DEFAULT 0 NOT NULL,
	`blocked_slots` integer DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`created_by` text NOT NULL,
	`released_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`practitioner_id`) REFERENCES `practitioner`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`site_id`) REFERENCES `site`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `schedule_exception_site_start_idx` ON `schedule_exception` (`site_id`,`start_at`);--> statement-breakpoint
CREATE INDEX `schedule_exception_practitioner_start_idx` ON `schedule_exception` (`practitioner_id`,`start_at`);--> statement-breakpoint
CREATE INDEX `schedule_exception_status_idx` ON `schedule_exception` (`status`,`start_at`);