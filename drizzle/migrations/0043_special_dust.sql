ALTER TABLE `external_maintenance` ADD `started_by_user_id` varchar(255);--> statement-breakpoint
ALTER TABLE `external_maintenance` ADD `started_by_employee_id` varchar(64);--> statement-breakpoint
ALTER TABLE `external_maintenance` ADD `started_at` timestamp;