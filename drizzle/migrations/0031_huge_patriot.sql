CREATE TABLE `installment_transactions` (
	`id` varchar(64) NOT NULL,
	`installment_id` varchar(64) NOT NULL,
	`type` varchar(30) NOT NULL,
	`amount` decimal(14,2) NOT NULL,
	`transaction_date` varchar(10) NOT NULL,
	`sale_id` varchar(64),
	`return_id` varchar(64),
	`exchange_id` varchar(64),
	`notes` text,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `installment_transactions_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE INDEX `installment_transactions_installment_idx` ON `installment_transactions` (`installment_id`);