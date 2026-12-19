ALTER TABLE `maintenance` MODIFY COLUMN `store_id` varchar(64) NOT NULL;--> statement-breakpoint
ALTER TABLE `maintenance` ADD `inventory_id` varchar(64);--> statement-breakpoint
ALTER TABLE `maintenance` ADD `active_purchase_id` varchar(64);--> statement-breakpoint
UPDATE `maintenance` SET `active_purchase_id` = `purchase_id` WHERE `status` IN ('pending', 'in_progress');--> statement-breakpoint
UPDATE `maintenance` m INNER JOIN `inventory` i ON i.`purchase_id` = m.`purchase_id` AND i.`store_id` = m.`store_id` SET m.`inventory_id` = i.`id` WHERE m.`inventory_id` IS NULL;--> statement-breakpoint
ALTER TABLE `maintenance` ADD CONSTRAINT `maintenance_store_active_purchase_unique` UNIQUE(`store_id`,`active_purchase_id`);--> statement-breakpoint
CREATE INDEX `maintenance_store_status_idx` ON `maintenance` (`store_id`,`status`);--> statement-breakpoint
CREATE INDEX `maintenance_inventory_idx` ON `maintenance` (`inventory_id`);
