CREATE TABLE `external_maintenance_photos` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`external_maintenance_id` varchar(64) NOT NULL,
	`category` varchar(20) NOT NULL,
	`file_key` varchar(500) NOT NULL,
	`content_type` varchar(100) NOT NULL,
	`size_bytes` int NOT NULL,
	`created_by_user_id` varchar(255),
	`created_by_employee_id` varchar(64),
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `external_maintenance_photos_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `external_maintenance` ADD `intake_screen_condition` varchar(30);--> statement-breakpoint
ALTER TABLE `external_maintenance` ADD `intake_body_condition` varchar(30);--> statement-breakpoint
ALTER TABLE `external_maintenance` ADD `intake_powers_on` boolean;--> statement-breakpoint
ALTER TABLE `external_maintenance` ADD `intake_liquid_damage` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `external_maintenance` ADD `intake_accessories` text;--> statement-breakpoint
ALTER TABLE `external_maintenance` ADD `intake_notes` text;--> statement-breakpoint
ALTER TABLE `external_maintenance` ADD `privacy_acknowledged` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `external_maintenance` ADD `privacy_acknowledged_at` timestamp;--> statement-breakpoint
ALTER TABLE `external_maintenance` ADD `backup_confirmed` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `external_maintenance` ADD `sim_removed_confirmed` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `external_maintenance` ADD `repair_mode_confirmed` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `external_maintenance` ADD `device_lock_removed_confirmed` boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX `external_maintenance_photos_store_record_idx` ON `external_maintenance_photos` (`store_id`,`external_maintenance_id`,`created_at`);