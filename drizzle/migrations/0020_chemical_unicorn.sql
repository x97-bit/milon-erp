CREATE TABLE `hr_advances` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`employee_id` varchar(64) NOT NULL,
	`amount` int NOT NULL,
	`currency` varchar(10) NOT NULL DEFAULT 'IQD',
	`request_date` varchar(10) NOT NULL,
	`reason` text,
	`status` varchar(20) NOT NULL DEFAULT 'pending',
	`approved_by` varchar(64),
	`approved_at` timestamp,
	`deducted_from_payroll_id` varchar(64),
	`notes` text,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `hr_advances_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `hr_attendance` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`employee_id` varchar(64) NOT NULL,
	`date` varchar(10) NOT NULL,
	`status` varchar(20) NOT NULL DEFAULT 'present',
	`check_in_time` varchar(5),
	`check_out_time` varchar(5),
	`working_hours` decimal(4,1),
	`overtime_hours` decimal(4,1) DEFAULT '0',
	`notes` text,
	`marked_by` varchar(64),
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `hr_attendance_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `hr_departments` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`name` varchar(255) NOT NULL,
	`description` text,
	`head_employee_id` varchar(64),
	`is_archived` boolean NOT NULL DEFAULT false,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `hr_departments_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `hr_employees` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`name` varchar(255) NOT NULL,
	`phone` varchar(50),
	`email` varchar(255),
	`avatar_url` text,
	`department_id` varchar(64),
	`job_title` varchar(255),
	`employment_type` varchar(30) NOT NULL DEFAULT 'full_time',
	`hire_date` varchar(10) NOT NULL,
	`end_date` varchar(10),
	`base_salary` int NOT NULL DEFAULT 0,
	`salary_currency` varchar(10) NOT NULL DEFAULT 'IQD',
	`date_of_birth` varchar(10),
	`gender` varchar(10),
	`national_id` varchar(50),
	`address` text,
	`emergency_contact_name` varchar(255),
	`emergency_contact_phone` varchar(50),
	`emergency_contact_relation` varchar(100),
	`status` varchar(20) NOT NULL DEFAULT 'active',
	`notes` text,
	`is_archived` boolean NOT NULL DEFAULT false,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `hr_employees_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `hr_leave_applications` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`employee_id` varchar(64) NOT NULL,
	`leave_type_id` varchar(64) NOT NULL,
	`start_date` varchar(10) NOT NULL,
	`end_date` varchar(10) NOT NULL,
	`total_days` int NOT NULL DEFAULT 1,
	`reason` text,
	`status` varchar(20) NOT NULL DEFAULT 'pending',
	`approved_by` varchar(64),
	`approver_comment` text,
	`approved_at` timestamp,
	`rejected_at` timestamp,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `hr_leave_applications_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `hr_leave_balances` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`employee_id` varchar(64) NOT NULL,
	`leave_type_id` varchar(64) NOT NULL,
	`year` int NOT NULL,
	`allocated` int NOT NULL DEFAULT 0,
	`used` int NOT NULL DEFAULT 0,
	`carried` int NOT NULL DEFAULT 0,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `hr_leave_balances_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `hr_leave_types` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`name` varchar(100) NOT NULL,
	`color` varchar(20) DEFAULT '#3b82f6',
	`max_days_per_year` int DEFAULT 0,
	`is_paid` boolean NOT NULL DEFAULT true,
	`requires_approval` boolean NOT NULL DEFAULT true,
	`is_active` boolean NOT NULL DEFAULT true,
	`sort_order` int NOT NULL DEFAULT 0,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `hr_leave_types_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `hr_payroll` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`employee_id` varchar(64) NOT NULL,
	`month` int NOT NULL,
	`year` int NOT NULL,
	`base_salary` int NOT NULL,
	`overtime_pay` int NOT NULL DEFAULT 0,
	`bonuses` int NOT NULL DEFAULT 0,
	`deductions` int NOT NULL DEFAULT 0,
	`advances_deducted` int NOT NULL DEFAULT 0,
	`net_salary` int NOT NULL,
	`currency` varchar(10) NOT NULL DEFAULT 'IQD',
	`status` varchar(20) NOT NULL DEFAULT 'draft',
	`paid_at` timestamp,
	`paid_by` varchar(64),
	`payment_method` varchar(30),
	`bonus_notes` text,
	`deduction_notes` text,
	`notes` text,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `hr_payroll_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE INDEX `hr_advances_store_status_idx` ON `hr_advances` (`store_id`,`status`);--> statement-breakpoint
CREATE INDEX `hr_advances_employee_idx` ON `hr_advances` (`employee_id`,`status`);--> statement-breakpoint
CREATE INDEX `hr_attendance_store_date_idx` ON `hr_attendance` (`store_id`,`date`);--> statement-breakpoint
CREATE INDEX `hr_attendance_employee_date_idx` ON `hr_attendance` (`employee_id`,`date`);--> statement-breakpoint
CREATE INDEX `hr_departments_store_idx` ON `hr_departments` (`store_id`,`is_archived`);--> statement-breakpoint
CREATE INDEX `hr_employees_store_status_idx` ON `hr_employees` (`store_id`,`status`,`is_archived`);--> statement-breakpoint
CREATE INDEX `hr_employees_store_dept_idx` ON `hr_employees` (`store_id`,`department_id`);--> statement-breakpoint
CREATE INDEX `hr_leaves_store_status_idx` ON `hr_leave_applications` (`store_id`,`status`);--> statement-breakpoint
CREATE INDEX `hr_leaves_employee_idx` ON `hr_leave_applications` (`employee_id`,`status`);--> statement-breakpoint
CREATE INDEX `hr_leave_balances_employee_year_idx` ON `hr_leave_balances` (`employee_id`,`year`);--> statement-breakpoint
CREATE INDEX `hr_leave_balances_store_idx` ON `hr_leave_balances` (`store_id`,`year`);--> statement-breakpoint
CREATE INDEX `hr_leave_types_store_idx` ON `hr_leave_types` (`store_id`,`is_active`);--> statement-breakpoint
CREATE INDEX `hr_payroll_store_period_idx` ON `hr_payroll` (`store_id`,`year`,`month`);--> statement-breakpoint
CREATE INDEX `hr_payroll_employee_period_idx` ON `hr_payroll` (`employee_id`,`year`,`month`);