ALTER TABLE `user_permissions` ADD `journal_view` boolean DEFAULT false;--> statement-breakpoint
-- Preserve current access: every employee who can view accounting today keeps
-- the journal. Owners/admins bypass this table. Branch-manager presets saved
-- afterwards turn it off explicitly.
UPDATE `user_permissions` SET `journal_view` = COALESCE(`accounting_view`, false);
