ALTER TABLE `external_maintenance` ADD `assigned_technician_employee_id` varchar(64);--> statement-breakpoint
ALTER TABLE `external_maintenance` ADD `assigned_technician_name_snapshot` varchar(255);--> statement-breakpoint
ALTER TABLE `external_maintenance` ADD `priority` varchar(20) DEFAULT 'normal' NOT NULL;--> statement-breakpoint
ALTER TABLE `external_maintenance` ADD `paused_at` timestamp;--> statement-breakpoint
ALTER TABLE `external_maintenance` ADD `total_paused_minutes` int DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `external_maintenance` ADD `labor_minutes` int DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `maintenance` ADD `assigned_technician_employee_id` varchar(64);--> statement-breakpoint
ALTER TABLE `maintenance` ADD `assigned_technician_name_snapshot` varchar(255);--> statement-breakpoint
ALTER TABLE `maintenance` ADD `priority` varchar(20) DEFAULT 'normal' NOT NULL;--> statement-breakpoint
ALTER TABLE `maintenance` ADD `started_at` timestamp;--> statement-breakpoint
ALTER TABLE `maintenance` ADD `paused_at` timestamp;--> statement-breakpoint
ALTER TABLE `maintenance` ADD `total_paused_minutes` int DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `maintenance` ADD `labor_minutes` int DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX `ext_maint_store_queue_idx` ON `external_maintenance` (`store_id`,`status`,`priority`,`assigned_technician_employee_id`);--> statement-breakpoint
CREATE INDEX `maintenance_store_queue_idx` ON `maintenance` (`store_id`,`status`,`priority`,`assigned_technician_employee_id`);