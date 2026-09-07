ALTER TABLE `schedule_exception` ADD `series_id` text;--> statement-breakpoint
ALTER TABLE `schedule_exception` ADD `recurrence_label` text;--> statement-breakpoint
CREATE INDEX `schedule_exception_series_idx` ON `schedule_exception` (`series_id`);