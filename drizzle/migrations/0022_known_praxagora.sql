ALTER TABLE `user_permissions` ADD `hr_view` boolean DEFAULT true;--> statement-breakpoint
ALTER TABLE `user_permissions` ADD `hr_manage` boolean DEFAULT false;--> statement-breakpoint
ALTER TABLE `user_permissions` ADD `hr_employees_view` boolean DEFAULT true;--> statement-breakpoint
ALTER TABLE `user_permissions` ADD `hr_employees_manage` boolean DEFAULT false;--> statement-breakpoint
ALTER TABLE `user_permissions` ADD `hr_attendance_view` boolean DEFAULT true;--> statement-breakpoint
ALTER TABLE `user_permissions` ADD `hr_attendance_manage` boolean DEFAULT false;--> statement-breakpoint
ALTER TABLE `user_permissions` ADD `hr_leaves_view` boolean DEFAULT true;--> statement-breakpoint
ALTER TABLE `user_permissions` ADD `hr_leaves_manage` boolean DEFAULT false;--> statement-breakpoint
ALTER TABLE `user_permissions` ADD `hr_advances_view` boolean DEFAULT true;--> statement-breakpoint
ALTER TABLE `user_permissions` ADD `hr_advances_manage` boolean DEFAULT false;--> statement-breakpoint
ALTER TABLE `user_permissions` ADD `hr_payroll_view` boolean DEFAULT false;--> statement-breakpoint
ALTER TABLE `user_permissions` ADD `hr_payroll_manage` boolean DEFAULT false;--> statement-breakpoint
ALTER TABLE `user_permissions` ADD `hr_shifts_view` boolean DEFAULT true;--> statement-breakpoint
ALTER TABLE `user_permissions` ADD `hr_shifts_manage` boolean DEFAULT false;--> statement-breakpoint
ALTER TABLE `user_permissions` ADD `hr_rewards_view` boolean DEFAULT true;--> statement-breakpoint
ALTER TABLE `user_permissions` ADD `hr_rewards_manage` boolean DEFAULT false;--> statement-breakpoint
ALTER TABLE `user_permissions` ADD `hr_holidays_view` boolean DEFAULT true;--> statement-breakpoint
ALTER TABLE `user_permissions` ADD `hr_holidays_manage` boolean DEFAULT false;