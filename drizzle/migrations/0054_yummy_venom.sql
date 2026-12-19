ALTER TABLE `maintenance_part_requests` ADD `deposit_refund_amount` int DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `maintenance_part_requests` ADD `deposit_refund_payment_method` varchar(20);--> statement-breakpoint
ALTER TABLE `maintenance_part_requests` ADD `deposit_refund_reference` varchar(120);--> statement-breakpoint
ALTER TABLE `maintenance_part_requests` ADD `deposit_refund_cash_transaction_id` varchar(64);--> statement-breakpoint
ALTER TABLE `maintenance_part_requests` ADD `deposit_refund_journal_entry_id` varchar(64);--> statement-breakpoint
ALTER TABLE `maintenance_part_requests` ADD `deposit_refunded_at` timestamp;--> statement-breakpoint
ALTER TABLE `maintenance_part_requests` ADD `deposit_refunded_by_user_id` varchar(255);--> statement-breakpoint
ALTER TABLE `maintenance_part_requests` ADD `deposit_refunded_by_employee_id` varchar(64);