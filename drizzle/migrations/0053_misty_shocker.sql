ALTER TABLE `warranty_claims` ADD `resolution_evidence` text;--> statement-breakpoint
ALTER TABLE `warranty_claims` ADD `resolution_inventory_id` varchar(64);--> statement-breakpoint
ALTER TABLE `warranty_claims` ADD `refund_amount` int DEFAULT 0;--> statement-breakpoint
ALTER TABLE `warranty_claims` ADD `refund_payment_method` varchar(20);--> statement-breakpoint
ALTER TABLE `warranty_claims` ADD `refund_reference` varchar(255);--> statement-breakpoint
ALTER TABLE `warranty_claims` ADD `cash_transaction_id` varchar(64);--> statement-breakpoint
ALTER TABLE `warranty_claims` ADD `journal_entry_id` varchar(64);--> statement-breakpoint
ALTER TABLE `warranty_claims` ADD `resolved_by_user_id` varchar(64);--> statement-breakpoint
ALTER TABLE `warranty_claims` ADD `resolved_by_employee_id` varchar(64);--> statement-breakpoint
CREATE INDEX `warranty_claims_store_status_idx` ON `warranty_claims` (`store_id`,`status`);--> statement-breakpoint
CREATE INDEX `warranty_claims_store_maintenance_idx` ON `warranty_claims` (`store_id`,`maintenance_id`);