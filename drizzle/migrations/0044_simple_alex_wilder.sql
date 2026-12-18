CREATE TABLE `backup_runs` (
	`id` varchar(64) NOT NULL,
	`backup_key` varchar(500) NOT NULL,
	`status` varchar(20) NOT NULL DEFAULT 'succeeded',
	`encryption` varchar(30) NOT NULL,
	`table_count` int NOT NULL,
	`total_rows` int NOT NULL,
	`size_bytes` int NOT NULL,
	`retention_until` timestamp NOT NULL,
	`integrity_checked_at` timestamp,
	`restore_drill_status` varchar(30) NOT NULL DEFAULT 'pending',
	`restore_drill_at` timestamp,
	`restore_drill_summary` text,
	`expires_at` timestamp,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `backup_runs_id` PRIMARY KEY(`id`),
	CONSTRAINT `backup_runs_backup_key_unique` UNIQUE(`backup_key`)
);
--> statement-breakpoint
CREATE INDEX `backup_runs_retention_idx` ON `backup_runs` (`status`,`retention_until`);--> statement-breakpoint
CREATE INDEX `backup_runs_restore_idx` ON `backup_runs` (`restore_drill_status`,`created_at`);