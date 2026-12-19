-- R0 version 20261218: mandatory nullable provenance and tenant indexes.
-- Metadata-aware additions only. NULL historical ownership is never backfilled.
-- Existing incompatible definitions are not modified; verification must fail closed.

SET @milon_r0_has := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'sales' AND column_name = 'customer_profile_id');
SET @milon_r0_ddl := IF(@milon_r0_has = 0, 'ALTER TABLE `sales` ADD COLUMN `customer_profile_id` varchar(64) NULL', 'DO 0');
PREPARE milon_r0_stmt FROM @milon_r0_ddl;
EXECUTE milon_r0_stmt;
DEALLOCATE PREPARE milon_r0_stmt;

SET @milon_r0_has := (SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'sales' AND index_name = 'sales_store_profile_date_idx');
SET @milon_r0_ddl := IF(@milon_r0_has = 0, 'CREATE INDEX `sales_store_profile_date_idx` ON `sales` (`store_id`, `customer_profile_id`, `saleDate`)', 'DO 0');
PREPARE milon_r0_stmt FROM @milon_r0_ddl;
EXECUTE milon_r0_stmt;
DEALLOCATE PREPARE milon_r0_stmt;

SET @milon_r0_has := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'external_maintenance' AND column_name = 'customer_profile_id');
SET @milon_r0_ddl := IF(@milon_r0_has = 0, 'ALTER TABLE `external_maintenance` ADD COLUMN `customer_profile_id` varchar(64) NULL', 'DO 0');
PREPARE milon_r0_stmt FROM @milon_r0_ddl;
EXECUTE milon_r0_stmt;
DEALLOCATE PREPARE milon_r0_stmt;

SET @milon_r0_has := (SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'external_maintenance' AND index_name = 'ext_maint_store_profile_created_idx');
SET @milon_r0_ddl := IF(@milon_r0_has = 0, 'CREATE INDEX `ext_maint_store_profile_created_idx` ON `external_maintenance` (`store_id`, `customer_profile_id`, `created_at`, `id`)', 'DO 0');
PREPARE milon_r0_stmt FROM @milon_r0_ddl;
EXECUTE milon_r0_stmt;
DEALLOCATE PREPARE milon_r0_stmt;

SET @milon_r0_has := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'debts' AND column_name = 'customer_profile_id');
SET @milon_r0_ddl := IF(@milon_r0_has = 0, 'ALTER TABLE `debts` ADD COLUMN `customer_profile_id` varchar(64) NULL', 'DO 0');
PREPARE milon_r0_stmt FROM @milon_r0_ddl;
EXECUTE milon_r0_stmt;
DEALLOCATE PREPARE milon_r0_stmt;

SET @milon_r0_has := (SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'debts' AND index_name = 'debts_store_profile_account_idx');
SET @milon_r0_ddl := IF(@milon_r0_has = 0, 'CREATE INDEX `debts_store_profile_account_idx` ON `debts` (`store_id`, `customer_profile_id`, `direction`, `currency`, `status`)', 'DO 0');
PREPARE milon_r0_stmt FROM @milon_r0_ddl;
EXECUTE milon_r0_stmt;
DEALLOCATE PREPARE milon_r0_stmt;

SET @milon_r0_has := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'loyalty_customers' AND column_name = 'customer_profile_id');
SET @milon_r0_ddl := IF(@milon_r0_has = 0, 'ALTER TABLE `loyalty_customers` ADD COLUMN `customer_profile_id` varchar(64) NULL', 'DO 0');
PREPARE milon_r0_stmt FROM @milon_r0_ddl;
EXECUTE milon_r0_stmt;
DEALLOCATE PREPARE milon_r0_stmt;

SET @milon_r0_has := (SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'loyalty_customers' AND index_name = 'loyalty_store_profile_unique');
SET @milon_r0_ddl := IF(@milon_r0_has = 0, 'CREATE UNIQUE INDEX `loyalty_store_profile_unique` ON `loyalty_customers` (`store_id`, `customer_profile_id`)', 'DO 0');
PREPARE milon_r0_stmt FROM @milon_r0_ddl;
EXECUTE milon_r0_stmt;
DEALLOCATE PREPARE milon_r0_stmt;

SET @milon_r0_has := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'points_transactions' AND column_name = 'customer_profile_id');
SET @milon_r0_ddl := IF(@milon_r0_has = 0, 'ALTER TABLE `points_transactions` ADD COLUMN `customer_profile_id` varchar(64) NULL', 'DO 0');
PREPARE milon_r0_stmt FROM @milon_r0_ddl;
EXECUTE milon_r0_stmt;
DEALLOCATE PREPARE milon_r0_stmt;

SET @milon_r0_has := (SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'points_transactions' AND index_name = 'points_store_profile_idx');
SET @milon_r0_ddl := IF(@milon_r0_has = 0, 'CREATE INDEX `points_store_profile_idx` ON `points_transactions` (`store_id`, `customer_profile_id`)', 'DO 0');
PREPARE milon_r0_stmt FROM @milon_r0_ddl;
EXECUTE milon_r0_stmt;
DEALLOCATE PREPARE milon_r0_stmt;
