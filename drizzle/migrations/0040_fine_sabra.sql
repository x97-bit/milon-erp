CREATE TABLE `subscription_plan_revisions` (
	`id` varchar(64) NOT NULL,
	`plan_id` varchar(64) NOT NULL,
	`action` varchar(20) NOT NULL,
	`snapshot` text NOT NULL,
	`reason` text,
	`changed_by` varchar(64) NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `subscription_plan_revisions_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `subscription_plans` (
	`id` varchar(64) NOT NULL,
	`plan_key` varchar(50) NOT NULL,
	`name` varchar(100) NOT NULL,
	`status` varchar(20) NOT NULL DEFAULT 'draft',
	`annual_amount_iqd` int NOT NULL,
	`max_users` int NOT NULL,
	`max_products` int NOT NULL,
	`max_monthly_sales` int NOT NULL,
	`storage_quota_mb` int NOT NULL,
	`effective_from` timestamp NOT NULL DEFAULT (now()),
	`effective_until` timestamp,
	`approved_by` varchar(64),
	`approved_at` timestamp,
	`created_by` varchar(64) NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `subscription_plans_id` PRIMARY KEY(`id`),
	CONSTRAINT `subscription_plans_plan_key_unique` UNIQUE(`plan_key`)
);
--> statement-breakpoint
CREATE INDEX `subscription_plan_revisions_plan_idx` ON `subscription_plan_revisions` (`plan_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `subscription_plans_status_window_idx` ON `subscription_plans` (`status`,`effective_from`,`effective_until`);