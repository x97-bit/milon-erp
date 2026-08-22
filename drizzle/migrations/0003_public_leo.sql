CREATE TABLE `debt_payments` (
	`id` varchar(64) NOT NULL,
	`debt_id` varchar(64) NOT NULL,
	`amount` decimal(14,2) NOT NULL,
	`payment_date` varchar(10) NOT NULL,
	`payment_method` varchar(50) DEFAULT 'cash',
	`notes` text,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `debt_payments_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `debts` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL DEFAULT 'default',
	`user_id` varchar(255) NOT NULL DEFAULT 'admin',
	`customer_name` varchar(255) NOT NULL,
	`customer_phone` varchar(50),
	`description` text,
	`currency` varchar(10) NOT NULL DEFAULT 'IQD',
	`total_amount` decimal(14,2) NOT NULL DEFAULT '0',
	`paid_amount` decimal(14,2) NOT NULL DEFAULT '0',
	`remaining_amount` decimal(14,2) NOT NULL DEFAULT '0',
	`due_date` varchar(10),
	`status` varchar(20) NOT NULL DEFAULT 'active',
	`notes` text,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `debts_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `installment_payments` (
	`id` varchar(64) NOT NULL,
	`installment_id` varchar(64) NOT NULL,
	`amount` decimal(14,2) NOT NULL,
	`payment_date` varchar(10) NOT NULL,
	`month_number` int,
	`payment_method` varchar(50) DEFAULT 'cash',
	`notes` text,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `installment_payments_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `installments` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL DEFAULT 'default',
	`user_id` varchar(255) NOT NULL DEFAULT 'admin',
	`customer_name` varchar(255) NOT NULL,
	`customer_phone` varchar(50),
	`item_description` text NOT NULL,
	`currency` varchar(10) NOT NULL DEFAULT 'IQD',
	`total_price` decimal(14,2) NOT NULL DEFAULT '0',
	`down_payment` decimal(14,2) NOT NULL DEFAULT '0',
	`monthly_payment` decimal(14,2) NOT NULL DEFAULT '0',
	`number_of_months` int NOT NULL DEFAULT 1,
	`paid_months` int NOT NULL DEFAULT 0,
	`paid_amount` decimal(14,2) NOT NULL DEFAULT '0',
	`remaining_amount` decimal(14,2) NOT NULL DEFAULT '0',
	`start_date` varchar(10) NOT NULL,
	`next_payment_date` varchar(10),
	`status` varchar(20) NOT NULL DEFAULT 'active',
	`notes` text,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `installments_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `user_permissions` ADD `debts_view` boolean DEFAULT true;--> statement-breakpoint
ALTER TABLE `user_permissions` ADD `debts_manage` boolean DEFAULT false;