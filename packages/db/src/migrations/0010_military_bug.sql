CREATE TABLE `medication_dispense` (
	`id` text PRIMARY KEY NOT NULL,
	`medication_order_id` text NOT NULL,
	`encounter_id` text NOT NULL,
	`lot_number` text,
	`expires_at` integer,
	`quantity` integer NOT NULL,
	`unit` text NOT NULL,
	`unit_cost_cents` integer DEFAULT 0 NOT NULL,
	`returned_quantity` integer DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'dispensed' NOT NULL,
	`dispensed_by` text NOT NULL,
	`dispensed_at` integer NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`medication_order_id`) REFERENCES `medication_order`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`encounter_id`) REFERENCES `encounter`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`dispensed_by`) REFERENCES `practitioner`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `dispense_order_idx` ON `medication_dispense` (`medication_order_id`);--> statement-breakpoint
CREATE INDEX `dispense_encounter_idx` ON `medication_dispense` (`encounter_id`,`dispensed_at`);--> statement-breakpoint
CREATE INDEX `dispense_status_idx` ON `medication_dispense` (`status`,`dispensed_at`);--> statement-breakpoint
CREATE INDEX `dispense_lot_idx` ON `medication_dispense` (`lot_number`);--> statement-breakpoint
CREATE TABLE `medication_return` (
	`id` text PRIMARY KEY NOT NULL,
	`dispense_id` text NOT NULL,
	`quantity` integer NOT NULL,
	`reason_code` text NOT NULL,
	`reason_note` text,
	`destination` text NOT NULL,
	`wasted_cents` integer DEFAULT 0 NOT NULL,
	`returned_by` text NOT NULL,
	`returned_at` integer NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`dispense_id`) REFERENCES `medication_dispense`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`returned_by`) REFERENCES `practitioner`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `return_dispense_idx` ON `medication_return` (`dispense_id`);--> statement-breakpoint
CREATE INDEX `return_reason_idx` ON `medication_return` (`reason_code`,`returned_at`);--> statement-breakpoint
CREATE INDEX `return_destination_idx` ON `medication_return` (`destination`,`returned_at`);