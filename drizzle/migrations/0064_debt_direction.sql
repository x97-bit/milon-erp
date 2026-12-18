ALTER TABLE `debts` ADD `direction` varchar(12) DEFAULT 'receivable' NOT NULL;--> statement-breakpoint
CREATE INDEX `debts_store_direction_status_idx` ON `debts` (`store_id`,`direction`,`status`);