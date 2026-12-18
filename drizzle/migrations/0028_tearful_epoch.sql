CREATE TABLE `debt_transactions` (
	`id` varchar(64) NOT NULL,
	`debt_id` varchar(64) NOT NULL,
	`type` varchar(30) NOT NULL DEFAULT 'purchase',
	`amount` decimal(14,2) NOT NULL,
	`description` text,
	`transaction_date` varchar(10) NOT NULL,
	`sale_id` varchar(64),
	`notes` text,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `debt_transactions_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `users` ADD `employee_id` varchar(64);--> statement-breakpoint
ALTER TABLE `hr_attendance` ADD CONSTRAINT `hr_attendance_employee_day_unique_idx` UNIQUE(`store_id`,`employee_id`,`date`);--> statement-breakpoint
ALTER TABLE `users` ADD CONSTRAINT `users_employee_unique_idx` UNIQUE(`employee_id`);--> statement-breakpoint
CREATE INDEX `debt_transactions_debt_id_idx` ON `debt_transactions` (`debt_id`);--> statement-breakpoint
CREATE INDEX `users_store_employee_idx` ON `users` (`store_id`,`employee_id`);