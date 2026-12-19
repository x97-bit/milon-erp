CREATE TABLE `maintenance_part_requests` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`external_maintenance_id` varchar(64) NOT NULL,
	`estimate_id` varchar(64),
	`estimate_item_id` varchar(64),
	`inventory_id` varchar(64),
	`supplier_id` varchar(64),
	`request_type` varchar(20) NOT NULL,
	`status` varchar(20) NOT NULL DEFAULT 'requested',
	`description` varchar(500) NOT NULL,
	`quantity` int NOT NULL DEFAULT 1,
	`expected_date` varchar(10),
	`supplier_reference` varchar(120),
	`actual_unit_cost` int NOT NULL DEFAULT 0,
	`deposit_amount` int NOT NULL DEFAULT 0,
	`deposit_payment_method` varchar(20),
	`deposit_reference` varchar(120),
	`deposit_cash_transaction_id` varchar(64),
	`deposit_journal_entry_id` varchar(64),
	`deposit_received_at` timestamp,
	`requested_by_user_id` varchar(255),
	`requested_by_employee_id` varchar(64),
	`ordered_at` timestamp,
	`received_at` timestamp,
	`issued_at` timestamp,
	`cancelled_at` timestamp,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `maintenance_part_requests_id` PRIMARY KEY(`id`),
	CONSTRAINT `maintenance_part_requests_estimate_item_uq` UNIQUE(`store_id`,`estimate_item_id`)
);
--> statement-breakpoint
CREATE TABLE `maintenance_qa_inspections` (
	`id` varchar(64) NOT NULL,
	`store_id` varchar(64) NOT NULL,
	`external_maintenance_id` varchar(64) NOT NULL,
	`result` varchar(20) NOT NULL,
	`checklist` text NOT NULL,
	`notes` text,
	`failure_reason` text,
	`inspected_by_user_id` varchar(255),
	`inspected_by_employee_id` varchar(64),
	`override_reason` text,
	`overridden_by_user_id` varchar(255),
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `maintenance_qa_inspections_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `external_maintenance` ADD `qa_status` varchar(20) DEFAULT 'not_started' NOT NULL;--> statement-breakpoint
UPDATE `external_maintenance` SET `qa_status` = 'legacy_passed' WHERE `status` IN ('completed', 'delivered');--> statement-breakpoint
ALTER TABLE `external_maintenance` ADD `qa_inspection_id` varchar(64);--> statement-breakpoint
ALTER TABLE `external_maintenance` ADD `qa_passed_at` timestamp;--> statement-breakpoint
ALTER TABLE `external_maintenance` ADD `qa_passed_by_user_id` varchar(255);--> statement-breakpoint
ALTER TABLE `external_maintenance` ADD `qa_passed_by_employee_id` varchar(64);--> statement-breakpoint
ALTER TABLE `inventory` ADD `reserved_quantity` int DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX `maintenance_part_requests_record_status_idx` ON `maintenance_part_requests` (`store_id`,`external_maintenance_id`,`status`);--> statement-breakpoint
CREATE INDEX `maintenance_part_requests_inventory_status_idx` ON `maintenance_part_requests` (`store_id`,`inventory_id`,`status`);--> statement-breakpoint
CREATE INDEX `maintenance_qa_record_created_idx` ON `maintenance_qa_inspections` (`store_id`,`external_maintenance_id`,`created_at`);
