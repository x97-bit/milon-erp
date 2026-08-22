CREATE TABLE `hr_advance_installments` (
	`id` varchar(64) NOT NULL,
	`advance_id` varchar(64) NOT NULL,
	`installment_number` int NOT NULL,
	`amount` int NOT NULL,
	`due_date` varchar(10) NOT NULL,
	`is_paid` boolean NOT NULL DEFAULT false,
	`paid_date` varchar(10),
	`payroll_id` varchar(64),
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `hr_advance_installments_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `hr_holidays` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`name` varchar(255) NOT NULL,
	`date` varchar(10) NOT NULL,
	`is_recurring` boolean NOT NULL DEFAULT false,
	`recurring_month_day` varchar(5),
	`notes` text,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `hr_holidays_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `hr_notifications` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`recipient_id` varchar(64) NOT NULL,
	`type` varchar(50) NOT NULL,
	`title` varchar(255) NOT NULL,
	`message` text,
	`related_entity_id` varchar(64),
	`is_read` boolean NOT NULL DEFAULT false,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `hr_notifications_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `hr_rewards_penalties` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`employee_id` varchar(64) NOT NULL,
	`type` varchar(20) NOT NULL,
	`amount` int NOT NULL,
	`reason` text,
	`date` varchar(10) NOT NULL,
	`performed_by` varchar(64),
	`payroll_id` varchar(64),
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `hr_rewards_penalties_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `hr_shift_days` (
	`id` varchar(64) NOT NULL,
	`shift_id` varchar(64) NOT NULL,
	`day_of_week` int NOT NULL,
	`is_work_day` boolean NOT NULL DEFAULT true,
	`custom_start_time` varchar(5),
	`custom_end_time` varchar(5),
	`custom_official_hours` decimal(4,1),
	CONSTRAINT `hr_shift_days_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `hr_shifts` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`name` varchar(255) NOT NULL,
	`start_time` varchar(5) NOT NULL,
	`end_time` varchar(5) NOT NULL,
	`allowed_delay_minutes` int NOT NULL DEFAULT 0,
	`overtime_start_after_minutes` int NOT NULL DEFAULT 0,
	`overtime_price_per_hour` int NOT NULL DEFAULT 0,
	`late_deduction_per_minute` int NOT NULL DEFAULT 0,
	`early_leave_deduction_per_minute` int NOT NULL DEFAULT 0,
	`absent_deduction_days` decimal(3,1) NOT NULL DEFAULT '1',
	`official_hours` decimal(4,1) NOT NULL DEFAULT '8',
	`break_duration_minutes` int NOT NULL DEFAULT 0,
	`is_active` boolean NOT NULL DEFAULT true,
	`notes` text,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `hr_shifts_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `hr_advances` ADD `number_of_installments` int DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `hr_advances` ADD `monthly_installment` int DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `hr_advances` ADD `total_paid` int DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `hr_advances` ADD `remaining_amount` int DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `hr_advances` ADD `start_installment_date` varchar(10);--> statement-breakpoint
ALTER TABLE `hr_employees` ADD `shift_id` varchar(64);--> statement-breakpoint
CREATE INDEX `hr_installments_advance_idx` ON `hr_advance_installments` (`advance_id`);--> statement-breakpoint
CREATE INDEX `hr_installments_due_idx` ON `hr_advance_installments` (`due_date`,`is_paid`);--> statement-breakpoint
CREATE INDEX `hr_holidays_store_date_idx` ON `hr_holidays` (`store_id`,`date`);--> statement-breakpoint
CREATE INDEX `hr_notifications_recipient_idx` ON `hr_notifications` (`recipient_id`,`is_read`);--> statement-breakpoint
CREATE INDEX `hr_notifications_store_idx` ON `hr_notifications` (`store_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `hr_rp_store_date_idx` ON `hr_rewards_penalties` (`store_id`,`date`);--> statement-breakpoint
CREATE INDEX `hr_rp_employee_idx` ON `hr_rewards_penalties` (`employee_id`,`date`);--> statement-breakpoint
CREATE INDEX `hr_shift_days_shift_idx` ON `hr_shift_days` (`shift_id`);--> statement-breakpoint
CREATE INDEX `hr_shifts_store_idx` ON `hr_shifts` (`store_id`,`is_active`);