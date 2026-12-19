ALTER TABLE `sales` ADD `status` varchar(20) DEFAULT 'posted' NOT NULL;--> statement-breakpoint
ALTER TABLE `sales` ADD `status` varchar(20) NOT NULL DEFAULT 'posted';--> statement-breakpoint
ALTER TABLE `sales` ADD `voided_at` timestamp;--> statement-breakpoint
ALTER TABLE `sales` ADD `voided_by` varchar(255);--> statement-breakpoint
ALTER TABLE `sales` ADD `void_reason` text;--> statement-breakpoint
ALTER TABLE `sales` ADD `voided_total_dinar` int;--> statement-breakpoint
ALTER TABLE `sales` ADD `voided_total_usd` int;--> statement-breakpoint
CREATE INDEX `sales_store_status_idx` ON `sales` (`store_id`,`status`);
