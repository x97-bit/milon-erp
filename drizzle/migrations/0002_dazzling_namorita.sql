ALTER TABLE `user_permissions` ADD `accounting_view` boolean DEFAULT true;--> statement-breakpoint
ALTER TABLE `user_permissions` ADD `accounting_manage` boolean DEFAULT false;--> statement-breakpoint
ALTER TABLE `user_permissions` ADD `accessories_view` boolean DEFAULT true;--> statement-breakpoint
ALTER TABLE `user_permissions` ADD `accessories_manage` boolean DEFAULT false;--> statement-breakpoint
ALTER TABLE `user_permissions` ADD `returns_view` boolean DEFAULT true;--> statement-breakpoint
ALTER TABLE `user_permissions` ADD `returns_manage` boolean DEFAULT false;