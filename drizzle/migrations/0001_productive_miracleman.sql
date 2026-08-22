ALTER TABLE `sales` ADD `subtotalDinar` int DEFAULT 0;--> statement-breakpoint
ALTER TABLE `sales` ADD `discountType` varchar(20);--> statement-breakpoint
ALTER TABLE `sales` ADD `discountValue` int DEFAULT 0;--> statement-breakpoint
ALTER TABLE `sales` ADD `discountAmount` int DEFAULT 0;