ALTER TABLE `debt_transactions` ADD `external_maintenance_id` varchar(64);--> statement-breakpoint
ALTER TABLE `external_maintenance` ADD `linked_debt_id` varchar(64);--> statement-breakpoint
ALTER TABLE `external_maintenance` ADD `cash_transaction_id` varchar(64);--> statement-breakpoint
ALTER TABLE `external_maintenance` ADD `journal_entry_id` varchar(64);--> statement-breakpoint
ALTER TABLE `external_maintenance` ADD `delivered_at` timestamp;--> statement-breakpoint
ALTER TABLE `external_maintenance` ADD `delivered_by` varchar(255);--> statement-breakpoint
ALTER TABLE `debt_transactions` ADD `external_maintenance_id` varchar(64);
