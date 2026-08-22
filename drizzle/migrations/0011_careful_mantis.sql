CREATE TABLE `prediction_contests` (
	`id` int AUTO_INCREMENT NOT NULL,
	`user_id` varchar(255) NOT NULL DEFAULT 'admin',
	`store_id` varchar(64) NOT NULL DEFAULT 'default',
	`title` varchar(300) NOT NULL,
	`description` text,
	`options` text NOT NULL,
	`correct_option` varchar(200),
	`prize_description` varchar(500) NOT NULL,
	`prize_cost` decimal(10,2) DEFAULT '0',
	`inventory_id` varchar(64),
	`deadline` timestamp NOT NULL,
	`status` varchar(20) NOT NULL DEFAULT 'active',
	`contest_token` varchar(64),
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `prediction_contests_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `prediction_entries` (
	`id` int AUTO_INCREMENT NOT NULL,
	`contest_id` int NOT NULL,
	`store_id` varchar(64) NOT NULL DEFAULT 'default',
	`customer_phone` varchar(50) NOT NULL,
	`customer_name` varchar(255),
	`selected_option` varchar(200) NOT NULL,
	`is_winner` boolean NOT NULL DEFAULT false,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `prediction_entries_id` PRIMARY KEY(`id`)
);
