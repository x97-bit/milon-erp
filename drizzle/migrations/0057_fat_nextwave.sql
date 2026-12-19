CREATE TABLE `maintenance_appointments` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`appointment_number` varchar(30) NOT NULL,
	`customer_name` varchar(255) NOT NULL,
	`customer_phone` varchar(50) NOT NULL,
	`device_model` varchar(255) NOT NULL,
	`issue_summary` text NOT NULL,
	`scheduled_start_at` timestamp NOT NULL,
	`duration_minutes` int NOT NULL DEFAULT 30,
	`status` varchar(20) NOT NULL DEFAULT 'scheduled',
	`assigned_technician_employee_id` varchar(64),
	`business_account_id` varchar(64),
	`service_agreement_id` varchar(64),
	`workflow_template_id` varchar(64),
	`converted_maintenance_id` varchar(64),
	`notes` text,
	`cancellation_reason` text,
	`created_by_user_id` varchar(255),
	`created_by_employee_id` varchar(64),
	`updated_by_user_id` varchar(255),
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `maintenance_appointments_id` PRIMARY KEY(`id`),
	CONSTRAINT `maintenance_appointments_store_number_uq` UNIQUE(`store_id`,`appointment_number`)
);
--> statement-breakpoint
CREATE TABLE `maintenance_branch_transfer_packages` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`external_maintenance_id` varchar(64) NOT NULL,
	`destination_store_id` varchar(64) NOT NULL,
	`destination_store_name_snapshot` varchar(255) NOT NULL,
	`status` varchar(20) NOT NULL DEFAULT 'ready',
	`readiness_snapshot` text NOT NULL,
	`manifest_hash` varchar(64) NOT NULL,
	`custody_reference` varchar(120),
	`acknowledgement_reference` varchar(120),
	`cancellation_reason` text,
	`created_by_user_id` varchar(255),
	`dispatched_by_user_id` varchar(255),
	`acknowledged_by_user_id` varchar(255),
	`dispatched_at` timestamp,
	`acknowledged_at` timestamp,
	`cancelled_at` timestamp,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `maintenance_branch_transfer_packages_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `maintenance_business_accounts` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`account_code` varchar(40) NOT NULL,
	`legal_name` varchar(255) NOT NULL,
	`display_name` varchar(255) NOT NULL,
	`contact_name` varchar(255) NOT NULL,
	`contact_phone` varchar(50) NOT NULL,
	`contact_email` varchar(255),
	`billing_address` text,
	`tax_number` varchar(100),
	`billing_cycle` varchar(20) NOT NULL DEFAULT 'per_repair',
	`credit_limit_dinar` int NOT NULL DEFAULT 0,
	`active` boolean NOT NULL DEFAULT true,
	`created_by_user_id` varchar(255),
	`updated_by_user_id` varchar(255),
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `maintenance_business_accounts_id` PRIMARY KEY(`id`),
	CONSTRAINT `maintenance_business_accounts_store_code_uq` UNIQUE(`store_id`,`account_code`)
);
--> statement-breakpoint
CREATE TABLE `maintenance_service_agreements` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`business_account_id` varchar(64) NOT NULL,
	`version` int NOT NULL,
	`status` varchar(20) NOT NULL DEFAULT 'draft',
	`title` varchar(255) NOT NULL,
	`effective_from` varchar(10) NOT NULL,
	`effective_until` varchar(10),
	`response_hours` int NOT NULL,
	`diagnosis_hours` int NOT NULL,
	`repair_hours` int NOT NULL,
	`pickup_hours` int NOT NULL,
	`default_priority` varchar(20) NOT NULL DEFAULT 'high',
	`labor_discount_bps` int NOT NULL DEFAULT 0,
	`parts_discount_bps` int NOT NULL DEFAULT 0,
	`billing_terms_days` int NOT NULL DEFAULT 0,
	`terms` text,
	`created_by_user_id` varchar(255),
	`approved_by_user_id` varchar(255),
	`approved_at` timestamp,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `maintenance_service_agreements_id` PRIMARY KEY(`id`),
	CONSTRAINT `maintenance_service_agreements_version_uq` UNIQUE(`store_id`,`business_account_id`,`version`)
);
--> statement-breakpoint
CREATE TABLE `maintenance_workflow_templates` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`series_id` varchar(64) NOT NULL,
	`version` int NOT NULL,
	`status` varchar(20) NOT NULL DEFAULT 'draft',
	`name` varchar(255) NOT NULL,
	`device_category` varchar(80) NOT NULL DEFAULT 'any',
	`fault_category` varchar(80) NOT NULL DEFAULT 'any',
	`intake_checklist` text NOT NULL,
	`diagnosis_checklist` text NOT NULL,
	`repair_checklist` text NOT NULL,
	`qa_checklist` text NOT NULL,
	`expected_labor_minutes` int NOT NULL DEFAULT 60,
	`created_by_user_id` varchar(255),
	`activated_by_user_id` varchar(255),
	`activated_at` timestamp,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `maintenance_workflow_templates_id` PRIMARY KEY(`id`),
	CONSTRAINT `maintenance_workflow_templates_version_uq` UNIQUE(`store_id`,`series_id`,`version`)
);
--> statement-breakpoint
ALTER TABLE `external_maintenance` ADD `appointment_id` varchar(64);--> statement-breakpoint
ALTER TABLE `external_maintenance` ADD `business_account_id` varchar(64);--> statement-breakpoint
ALTER TABLE `external_maintenance` ADD `service_agreement_id` varchar(64);--> statement-breakpoint
ALTER TABLE `external_maintenance` ADD `service_agreement_snapshot` text;--> statement-breakpoint
ALTER TABLE `external_maintenance` ADD `workflow_template_id` varchar(64);--> statement-breakpoint
ALTER TABLE `external_maintenance` ADD `workflow_template_version` int;--> statement-breakpoint
ALTER TABLE `external_maintenance` ADD `workflow_template_snapshot` text;--> statement-breakpoint
CREATE INDEX `maintenance_appointments_store_time_idx` ON `maintenance_appointments` (`store_id`,`scheduled_start_at`,`status`);--> statement-breakpoint
CREATE INDEX `maintenance_appointments_store_phone_idx` ON `maintenance_appointments` (`store_id`,`customer_phone`,`scheduled_start_at`);--> statement-breakpoint
CREATE INDEX `maintenance_branch_transfer_record_idx` ON `maintenance_branch_transfer_packages` (`store_id`,`external_maintenance_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `maintenance_branch_transfer_destination_idx` ON `maintenance_branch_transfer_packages` (`store_id`,`destination_store_id`,`status`);--> statement-breakpoint
CREATE INDEX `maintenance_business_accounts_store_active_idx` ON `maintenance_business_accounts` (`store_id`,`active`,`display_name`);--> statement-breakpoint
CREATE INDEX `maintenance_service_agreements_active_idx` ON `maintenance_service_agreements` (`store_id`,`business_account_id`,`status`,`effective_from`);--> statement-breakpoint
CREATE INDEX `maintenance_workflow_templates_active_idx` ON `maintenance_workflow_templates` (`store_id`,`status`,`device_category`,`fault_category`);--> statement-breakpoint
CREATE INDEX `ext_maint_store_business_idx` ON `external_maintenance` (`store_id`,`business_account_id`,`status`);--> statement-breakpoint
CREATE INDEX `ext_maint_store_appointment_idx` ON `external_maintenance` (`store_id`,`appointment_id`);