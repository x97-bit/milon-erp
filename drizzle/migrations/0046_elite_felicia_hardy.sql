CREATE TABLE `maintenance_events` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`maintenance_type` varchar(20) NOT NULL,
	`maintenance_id` varchar(64) NOT NULL,
	`event_type` varchar(40) NOT NULL,
	`from_status` varchar(30),
	`to_status` varchar(30),
	`reason` text,
	`metadata` text,
	`performed_by_user_id` varchar(255),
	`performed_by_employee_id` varchar(64),
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `maintenance_events_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `external_maintenance` ADD `cancellation_reason` text;--> statement-breakpoint
ALTER TABLE `external_maintenance` ADD `cancelled_at` timestamp;--> statement-breakpoint
ALTER TABLE `external_maintenance` ADD `cancelled_by_user_id` varchar(255);--> statement-breakpoint
ALTER TABLE `external_maintenance` ADD `cancelled_by_employee_id` varchar(64);--> statement-breakpoint
CREATE INDEX `maintenance_events_store_record_idx` ON `maintenance_events` (`store_id`,`maintenance_type`,`maintenance_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `maintenance_events_store_type_idx` ON `maintenance_events` (`store_id`,`event_type`,`created_at`);