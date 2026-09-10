CREATE TABLE `peru_reference_catalog` (
	`id` integer PRIMARY KEY NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`authority` text NOT NULL,
	`legal_basis` text,
	`source_url` text,
	`source_file` text,
	`source_checksum` text,
	`status` text DEFAULT 'official' NOT NULL,
	`status_reason` text,
	`entry_count` integer DEFAULT 0 NOT NULL,
	`last_loaded_at` integer,
	`is_active` integer DEFAULT true NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `peru_reference_catalog_code_unique` ON `peru_reference_catalog` (`code`);--> statement-breakpoint
CREATE INDEX `peru_ref_catalog_active_idx` ON `peru_reference_catalog` (`is_active`);--> statement-breakpoint
CREATE INDEX `peru_ref_catalog_authority_idx` ON `peru_reference_catalog` (`authority`);--> statement-breakpoint
CREATE TABLE `peru_reference_entry` (
	`id` integer PRIMARY KEY NOT NULL,
	`catalog_id` integer NOT NULL,
	`catalog_code` text NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`level` text NOT NULL,
	`parent_code` text,
	`extra` text,
	`enabled` integer DEFAULT true NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`catalog_id`) REFERENCES `peru_reference_catalog`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `peru_ref_entry_catalog_code_unique_idx` ON `peru_reference_entry` (`catalog_code`,`code`);--> statement-breakpoint
CREATE INDEX `peru_ref_entry_catalog_level_idx` ON `peru_reference_entry` (`catalog_code`,`level`);--> statement-breakpoint
CREATE INDEX `peru_ref_entry_parent_idx` ON `peru_reference_entry` (`catalog_code`,`parent_code`);--> statement-breakpoint
CREATE INDEX `peru_ref_entry_name_idx` ON `peru_reference_entry` (`catalog_code`,`name`);