ALTER TABLE `user_permissions` ADD `installments_view` boolean DEFAULT true;--> statement-breakpoint
ALTER TABLE `user_permissions` ADD `installments_manage` boolean DEFAULT false;--> statement-breakpoint
ALTER TABLE `user_permissions` ADD `loyalty_view` boolean DEFAULT true;--> statement-breakpoint
ALTER TABLE `user_permissions` ADD `loyalty_manage` boolean DEFAULT false;--> statement-breakpoint
ALTER TABLE `user_permissions` ADD `games_view` boolean DEFAULT true;--> statement-breakpoint
ALTER TABLE `user_permissions` ADD `games_manage` boolean DEFAULT false;--> statement-breakpoint
ALTER TABLE `user_permissions` ADD `users_view` boolean DEFAULT false;--> statement-breakpoint
ALTER TABLE `user_permissions` ADD `users_manage` boolean DEFAULT false;--> statement-breakpoint
ALTER TABLE `user_permissions` ADD `backup_access` boolean DEFAULT false;