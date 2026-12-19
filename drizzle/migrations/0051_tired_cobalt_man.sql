CREATE TABLE `maintenance_diagnoses` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`external_maintenance_id` varchar(64) NOT NULL,
	`version` int NOT NULL,
	`symptom_summary` text NOT NULL,
	`findings` text NOT NULL,
	`root_cause` text,
	`proposed_work` text NOT NULL,
	`risk_notes` text,
	`before_checks` text NOT NULL,
	`after_checks` text,
	`diagnosed_by_user_id` varchar(255),
	`diagnosed_by_employee_id` varchar(64),
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `maintenance_diagnoses_id` PRIMARY KEY(`id`),
	CONSTRAINT `maintenance_diagnoses_record_version_uq` UNIQUE(`store_id`,`external_maintenance_id`,`version`)
);
--> statement-breakpoint
CREATE TABLE `maintenance_estimate_items` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`estimate_id` varchar(64) NOT NULL,
	`item_type` varchar(20) NOT NULL,
	`inventory_id` varchar(64),
	`description` varchar(500) NOT NULL,
	`quantity` int NOT NULL DEFAULT 1,
	`unit_price` int NOT NULL DEFAULT 0,
	`line_total` int NOT NULL DEFAULT 0,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `maintenance_estimate_items_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `maintenance_estimates` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`external_maintenance_id` varchar(64) NOT NULL,
	`diagnosis_id` varchar(64) NOT NULL,
	`version` int NOT NULL,
	`status` varchar(20) NOT NULL DEFAULT 'draft',
	`scope_summary` text NOT NULL,
	`parts_total` int NOT NULL DEFAULT 0,
	`labor_total` int NOT NULL DEFAULT 0,
	`other_total` int NOT NULL DEFAULT 0,
	`discount_amount` int NOT NULL DEFAULT 0,
	`total_amount` int NOT NULL DEFAULT 0,
	`currency` varchar(10) NOT NULL DEFAULT 'IQD',
	`valid_until` varchar(10) NOT NULL,
	`expected_duration_days` int NOT NULL,
	`sent_at` timestamp,
	`decided_at` timestamp,
	`decision_customer_name` varchar(255),
	`decision_evidence` text,
	`rejection_reason` text,
	`created_by_user_id` varchar(255),
	`created_by_employee_id` varchar(64),
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `maintenance_estimates_id` PRIMARY KEY(`id`),
	CONSTRAINT `maintenance_estimates_record_version_uq` UNIQUE(`store_id`,`external_maintenance_id`,`version`)
);
--> statement-breakpoint
CREATE INDEX `maintenance_diagnoses_record_idx` ON `maintenance_diagnoses` (`store_id`,`external_maintenance_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `maintenance_estimate_items_estimate_idx` ON `maintenance_estimate_items` (`store_id`,`estimate_id`);--> statement-breakpoint
CREATE INDEX `maintenance_estimates_record_status_idx` ON `maintenance_estimates` (`store_id`,`external_maintenance_id`,`status`);