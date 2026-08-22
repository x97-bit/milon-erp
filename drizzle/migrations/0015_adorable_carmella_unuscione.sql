CREATE TABLE `trial_registrations` (
	`id` varchar(64) NOT NULL,
	`full_name` varchar(255) NOT NULL,
	`store_name` varchar(255) NOT NULL,
	`phone` varchar(50) NOT NULL,
	`email` varchar(255),
	`city` varchar(100),
	`trial_start_date` timestamp NOT NULL DEFAULT (now()),
	`trial_end_date` timestamp NOT NULL,
	`status` varchar(30) NOT NULL DEFAULT 'pending',
	`converted_store_id` varchar(64),
	`admin_notes` text,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `trial_registrations_id` PRIMARY KEY(`id`)
);
