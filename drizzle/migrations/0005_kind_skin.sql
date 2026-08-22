CREATE TABLE `loyalty_customers` (
	`id` int AUTO_INCREMENT NOT NULL,
	`user_id` varchar(255) NOT NULL DEFAULT 'admin',
	`store_id` varchar(64) NOT NULL DEFAULT 'default',
	`phone` varchar(50) NOT NULL,
	`name` varchar(255),
	`total_points` int NOT NULL DEFAULT 0,
	`lifetime_points` int NOT NULL DEFAULT 0,
	`membership_level` varchar(20) NOT NULL DEFAULT 'bronze',
	`last_visit` timestamp DEFAULT (now()),
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `loyalty_customers_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `loyalty_settings` (
	`id` int NOT NULL DEFAULT 1,
	`user_id` varchar(255) NOT NULL DEFAULT 'admin',
	`store_id` varchar(64) NOT NULL DEFAULT 'default',
	`points_per_1000_iqd` int NOT NULL DEFAULT 1,
	`points_for_1000_discount` int NOT NULL DEFAULT 8,
	`max_discount_pct` decimal(5,4) NOT NULL DEFAULT '0.0300',
	`min_invoice_for_spin` int NOT NULL DEFAULT 25000,
	`raffle_budget_pct` decimal(5,4) NOT NULL DEFAULT '0.0500',
	`max_loyalty_cost_pct` decimal(5,4) NOT NULL DEFAULT '0.4000',
	`is_active` boolean NOT NULL DEFAULT true,
	`updated_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `loyalty_settings_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `points_transactions` (
	`id` int AUTO_INCREMENT NOT NULL,
	`user_id` varchar(255) NOT NULL DEFAULT 'admin',
	`store_id` varchar(64) NOT NULL DEFAULT 'default',
	`customer_phone` varchar(50) NOT NULL,
	`invoice_id` varchar(64),
	`points_added` int NOT NULL DEFAULT 0,
	`points_deducted` int NOT NULL DEFAULT 0,
	`reason` varchar(50) NOT NULL,
	`notes` text,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `points_transactions_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `raffles` (
	`id` int AUTO_INCREMENT NOT NULL,
	`user_id` varchar(255) NOT NULL DEFAULT 'admin',
	`store_id` varchar(64) NOT NULL DEFAULT 'default',
	`title` varchar(200) NOT NULL,
	`prize_description` varchar(500),
	`prize_cost` decimal(10,2) DEFAULT '0',
	`budget_source_month` varchar(10),
	`winner_phone` varchar(50),
	`winner_name` varchar(255),
	`status` varchar(20) NOT NULL DEFAULT 'upcoming',
	`draw_date` varchar(10),
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `raffles_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `spin_log` (
	`id` int AUTO_INCREMENT NOT NULL,
	`user_id` varchar(255) NOT NULL DEFAULT 'admin',
	`store_id` varchar(64) NOT NULL DEFAULT 'default',
	`customer_phone` varchar(50) NOT NULL,
	`invoice_id` varchar(64) NOT NULL,
	`prize_name` varchar(100) NOT NULL,
	`prize_cost` decimal(10,4) NOT NULL DEFAULT '0',
	`prize_type` varchar(30) NOT NULL,
	`prize_value` varchar(50),
	`is_redeemed` boolean NOT NULL DEFAULT false,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `spin_log_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `wheel_prizes` (
	`id` int AUTO_INCREMENT NOT NULL,
	`user_id` varchar(255) NOT NULL DEFAULT 'admin',
	`store_id` varchar(64) NOT NULL DEFAULT 'default',
	`name` varchar(100) NOT NULL,
	`name_ar` varchar(100) NOT NULL,
	`real_cost` decimal(10,4) NOT NULL,
	`probability` decimal(5,4) NOT NULL,
	`prize_type` varchar(30) NOT NULL,
	`prize_value` varchar(50),
	`color` varchar(20) DEFAULT '#3b82f6',
	`is_active` boolean NOT NULL DEFAULT true,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `wheel_prizes_id` PRIMARY KEY(`id`)
);
