CREATE TABLE `attendance_checkout_corrections` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`employee_id` varchar(64) NOT NULL,
	`work_date` varchar(10) NOT NULL,
	`accepted_last_in_punch_id` varchar(64) NOT NULL,
	`approved_checkout_at` bigint NOT NULL,
	`reason` text NOT NULL,
	`approved_by_user_id` varchar(255) NOT NULL,
	`approved_at` bigint NOT NULL,
	`original_state_json` text NOT NULL,
	CONSTRAINT `attendance_checkout_corrections_id` PRIMARY KEY(`id`),
	CONSTRAINT `attendance_checkout_corrections_employee_day_uq` UNIQUE(`store_id`,`employee_id`,`work_date`)
);
--> statement-breakpoint
ALTER TABLE `hr_payroll` ADD `calculation_snapshot` json;