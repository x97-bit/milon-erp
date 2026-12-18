ALTER TABLE `user_permissions` ADD `maintenance_receive` boolean DEFAULT false;--> statement-breakpoint
ALTER TABLE `user_permissions` ADD `maintenance_diagnose` boolean DEFAULT false;--> statement-breakpoint
ALTER TABLE `user_permissions` ADD `maintenance_parts` boolean DEFAULT false;--> statement-breakpoint
ALTER TABLE `user_permissions` ADD `maintenance_price` boolean DEFAULT false;--> statement-breakpoint
ALTER TABLE `user_permissions` ADD `maintenance_complete` boolean DEFAULT false;--> statement-breakpoint
ALTER TABLE `user_permissions` ADD `maintenance_qa` boolean DEFAULT false;--> statement-breakpoint
ALTER TABLE `user_permissions` ADD `maintenance_financial_delivery` boolean DEFAULT false;--> statement-breakpoint
ALTER TABLE `user_permissions` ADD `maintenance_cancel` boolean DEFAULT false;--> statement-breakpoint
UPDATE `user_permissions`
SET `maintenance_receive` = COALESCE(`maintenance_manage`, false),
    `maintenance_diagnose` = COALESCE(`maintenance_manage`, false),
    `maintenance_parts` = COALESCE(`maintenance_manage`, false),
    `maintenance_price` = COALESCE(`maintenance_manage`, false),
    `maintenance_complete` = COALESCE(`maintenance_manage`, false),
    `maintenance_qa` = COALESCE(`maintenance_manage`, false),
    `maintenance_financial_delivery` = COALESCE(`maintenance_manage`, false),
    `maintenance_cancel` = COALESCE(`maintenance_manage`, false);
