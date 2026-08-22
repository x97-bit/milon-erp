CREATE TABLE `cash_register_sessions` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`opened_by` varchar(255) NOT NULL,
	`closed_by` varchar(255),
	`session_date` varchar(10) NOT NULL,
	`status` varchar(20) NOT NULL DEFAULT 'open',
	`opening_balance_iqd` int NOT NULL DEFAULT 0,
	`opening_balance_usd` decimal(12,2) NOT NULL DEFAULT '0',
	`closing_balance_iqd` int,
	`closing_balance_usd` decimal(12,2),
	`expected_balance_iqd` int DEFAULT 0,
	`expected_balance_usd` decimal(12,2) DEFAULT '0',
	`difference_iqd` int DEFAULT 0,
	`difference_usd` decimal(12,2) DEFAULT '0',
	`notes` text,
	`opened_at` timestamp NOT NULL DEFAULT (now()),
	`closed_at` timestamp,
	CONSTRAINT `cash_register_sessions_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `cash_register_transactions` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`session_id` varchar(64) NOT NULL,
	`user_id` varchar(255) NOT NULL,
	`transaction_type` varchar(30) NOT NULL,
	`direction` varchar(10) NOT NULL,
	`amount_iqd` int NOT NULL DEFAULT 0,
	`amount_usd` decimal(12,2) NOT NULL DEFAULT '0',
	`currency` varchar(10) NOT NULL DEFAULT 'IQD',
	`reference_type` varchar(50),
	`reference_id` varchar(64),
	`description` text,
	`notes` text,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `cash_register_transactions_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `journal_entries` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`user_id` varchar(255) NOT NULL,
	`sequence_number` int NOT NULL,
	`entry_date` varchar(10) NOT NULL,
	`entry_type` varchar(50) NOT NULL,
	`description` text NOT NULL,
	`debit_amount_iqd` int DEFAULT 0,
	`credit_amount_iqd` int DEFAULT 0,
	`debit_amount_usd` decimal(12,2) DEFAULT '0',
	`credit_amount_usd` decimal(12,2) DEFAULT '0',
	`reference_type` varchar(50),
	`reference_id` varchar(64),
	`related_party` varchar(255),
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `journal_entries_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `sales` ADD `payment_reference` varchar(100);--> statement-breakpoint
CREATE INDEX `cash_sessions_store_idx` ON `cash_register_sessions` (`store_id`);--> statement-breakpoint
CREATE INDEX `cash_sessions_date_idx` ON `cash_register_sessions` (`session_date`);--> statement-breakpoint
CREATE INDEX `cash_txn_store_idx` ON `cash_register_transactions` (`store_id`);--> statement-breakpoint
CREATE INDEX `cash_txn_session_idx` ON `cash_register_transactions` (`session_id`);--> statement-breakpoint
CREATE INDEX `cash_txn_type_idx` ON `cash_register_transactions` (`transaction_type`);--> statement-breakpoint
CREATE INDEX `journal_store_idx` ON `journal_entries` (`store_id`);--> statement-breakpoint
CREATE INDEX `journal_date_idx` ON `journal_entries` (`entry_date`);--> statement-breakpoint
CREATE INDEX `journal_type_idx` ON `journal_entries` (`entry_type`);--> statement-breakpoint
CREATE INDEX `journal_seq_idx` ON `journal_entries` (`store_id`,`sequence_number`);