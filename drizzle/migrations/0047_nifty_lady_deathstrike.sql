CREATE TABLE `maintenance_receivable_locks` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`customer_key` varchar(64) NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `maintenance_receivable_locks_id` PRIMARY KEY(`id`),
	CONSTRAINT `maintenance_receivable_locks_store_customer_unique_idx` UNIQUE(`store_id`,`customer_key`)
);
