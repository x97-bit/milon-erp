CREATE TABLE `financial_reversals` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`source_type` varchar(50) NOT NULL,
	`source_id` varchar(64) NOT NULL,
	`reversal_date` varchar(10) NOT NULL,
	`reason` text NOT NULL,
	`amount_iqd` int NOT NULL DEFAULT 0,
	`amount_usd` decimal(12,2) NOT NULL DEFAULT '0',
	`source_cash_transaction_id` varchar(64),
	`source_journal_entry_id` varchar(64),
	`reversal_cash_transaction_id` varchar(64),
	`reversal_journal_entry_id` varchar(64),
	`reversed_by` varchar(255) NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `financial_reversals_id` PRIMARY KEY(`id`),
	CONSTRAINT `financial_reversals_source_unique_idx` UNIQUE(`store_id`,`source_type`,`source_id`)
);
--> statement-breakpoint
CREATE INDEX `financial_reversals_store_date_idx` ON `financial_reversals` (`store_id`,`reversal_date`);