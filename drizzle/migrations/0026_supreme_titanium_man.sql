CREATE TABLE `delivery_companies` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL DEFAULT 'default',
	`name` varchar(255) NOT NULL,
	`phone` varchar(50),
	`contact_person` varchar(255),
	`pending_balance_dinar` int DEFAULT 0,
	`pending_balance_usd` int DEFAULT 0,
	`total_deliveries` int DEFAULT 0,
	`notes` text,
	`is_active` boolean DEFAULT true,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `delivery_companies_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `delivery_transactions` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL DEFAULT 'default',
	`delivery_company_id` varchar(64) NOT NULL,
	`sale_id` varchar(64),
	`transaction_type` varchar(20) NOT NULL,
	`amount_dinar` int DEFAULT 0,
	`amount_usd` int DEFAULT 0,
	`delivery_fee` int DEFAULT 0,
	`transaction_date` varchar(10) NOT NULL,
	`reference` varchar(100),
	`notes` text,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `delivery_transactions_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `sales` ADD `payment_method` varchar(30) DEFAULT 'cash';--> statement-breakpoint
ALTER TABLE `sales` ADD `sale_type` varchar(30) DEFAULT 'cash';--> statement-breakpoint
ALTER TABLE `sales` ADD `linked_installment_id` varchar(64);--> statement-breakpoint
ALTER TABLE `sales` ADD `linked_debt_id` varchar(64);--> statement-breakpoint
ALTER TABLE `sales` ADD `linked_delivery_id` varchar(64);--> statement-breakpoint
ALTER TABLE `sales` ADD `delivery_company_id` varchar(64);--> statement-breakpoint
ALTER TABLE `sales` ADD `delivery_fee` int DEFAULT 0;--> statement-breakpoint
CREATE INDEX `delivery_companies_store_idx` ON `delivery_companies` (`store_id`);--> statement-breakpoint
CREATE INDEX `delivery_tx_store_company_idx` ON `delivery_transactions` (`store_id`,`delivery_company_id`);--> statement-breakpoint
CREATE INDEX `delivery_tx_store_date_idx` ON `delivery_transactions` (`store_id`,`transaction_date`);