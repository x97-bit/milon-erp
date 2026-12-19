ALTER TABLE `external_maintenance` ADD `expected_completion_date` varchar(10);--> statement-breakpoint
ALTER TABLE `external_maintenance` ADD `expected_completion_date` varchar(10);
CREATE INDEX `ext_maint_store_expected_completion_idx` ON `external_maintenance` (`store_id`,`expected_completion_date`);
