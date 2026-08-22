CREATE TABLE `notification_preferences` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`installment_overdue` boolean NOT NULL DEFAULT true,
	`low_stock` boolean NOT NULL DEFAULT true,
	`warranty_expiring` boolean NOT NULL DEFAULT true,
	`maintenance_ready` boolean NOT NULL DEFAULT true,
	`debt_overdue` boolean NOT NULL DEFAULT true,
	`subscription_expiring` boolean NOT NULL DEFAULT true,
	`support_reply` boolean NOT NULL DEFAULT true,
	`daily_summary` boolean NOT NULL DEFAULT true,
	`hr_notifications` boolean NOT NULL DEFAULT true,
	`low_stock_threshold` int NOT NULL DEFAULT 5,
	`installment_overdue_days` int NOT NULL DEFAULT 1,
	`debt_overdue_days` int NOT NULL DEFAULT 7,
	`updated_at` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `notification_preferences_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `store_notifications` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`recipient_id` varchar(64),
	`type` varchar(50) NOT NULL,
	`category` varchar(30) NOT NULL,
	`title` varchar(255) NOT NULL,
	`message` text,
	`related_entity_id` varchar(64),
	`related_entity_type` varchar(50),
	`action_url` varchar(255),
	`priority` varchar(20) NOT NULL DEFAULT 'normal',
	`is_read` boolean NOT NULL DEFAULT false,
	`read_at` timestamp,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `store_notifications_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE INDEX `store_notif_store_idx` ON `store_notifications` (`store_id`,`is_read`,`created_at`);--> statement-breakpoint
CREATE INDEX `store_notif_recipient_idx` ON `store_notifications` (`recipient_id`,`is_read`);--> statement-breakpoint
CREATE INDEX `store_notif_type_idx` ON `store_notifications` (`store_id`,`category`);