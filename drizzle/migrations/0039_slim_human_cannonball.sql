CREATE TABLE `accounting_periods` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`period_start` varchar(10) NOT NULL,
	`period_end` varchar(10) NOT NULL,
	`status` varchar(20) NOT NULL DEFAULT 'open',
	`closing_notes` text,
	`closed_at` timestamp,
	`closed_by` varchar(255),
	`reopened_at` timestamp,
	`reopened_by` varchar(255),
	`reopen_reason` text,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `accounting_periods_id` PRIMARY KEY(`id`),
	CONSTRAINT `accounting_periods_store_range_unique_idx` UNIQUE(`store_id`,`period_start`,`period_end`)
);
--> statement-breakpoint
CREATE INDEX `accounting_periods_store_status_idx` ON `accounting_periods` (`store_id`,`status`);