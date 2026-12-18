-- DBP-07: ADDITIVE ONLY. Six secondary indexes for measured query shapes. No table,
-- column or row changes. Metadata-aware and safe to re-run: each index is created only
-- when the table has NO index (any name) with exactly the same column list, so an index
-- already added by hand (for example by scripts/add-indexes.mjs) is never duplicated.
-- Production activation follows PERFORMANCE_INDEXES_DEPLOYMENT.md (approval, verified
-- backup, off-peak). MySQL 8 builds secondary indexes online (INPLACE, concurrent DML).

SET @milon_has := (SELECT COUNT(*) FROM (
  SELECT index_name FROM information_schema.statistics
  WHERE table_schema = DATABASE() AND table_name = 'debt_payments'
  GROUP BY index_name HAVING GROUP_CONCAT(column_name ORDER BY seq_in_index) = 'debt_id' OR index_name = 'debt_payments_debt_idx'
) existing);
SET @milon_ddl := IF(@milon_has = 0, 'CREATE INDEX `debt_payments_debt_idx` ON `debt_payments` (`debt_id`)', 'DO 0');
PREPARE milon_stmt FROM @milon_ddl;
EXECUTE milon_stmt;
DEALLOCATE PREPARE milon_stmt;

SET @milon_has := (SELECT COUNT(*) FROM (
  SELECT index_name FROM information_schema.statistics
  WHERE table_schema = DATABASE() AND table_name = 'inventory_movements'
  GROUP BY index_name HAVING GROUP_CONCAT(column_name ORDER BY seq_in_index) = 'store_id,movement_type,movement_date,created_at' OR index_name = 'inv_mov_store_type_date_idx'
) existing);
SET @milon_ddl := IF(@milon_has = 0, 'CREATE INDEX `inv_mov_store_type_date_idx` ON `inventory_movements` (`store_id`, `movement_type`, `movement_date`, `created_at`)', 'DO 0');
PREPARE milon_stmt FROM @milon_ddl;
EXECUTE milon_stmt;
DEALLOCATE PREPARE milon_stmt;

SET @milon_has := (SELECT COUNT(*) FROM (
  SELECT index_name FROM information_schema.statistics
  WHERE table_schema = DATABASE() AND table_name = 'cash_register_transactions'
  GROUP BY index_name HAVING GROUP_CONCAT(column_name ORDER BY seq_in_index) = 'store_id,reference_type,reference_id' OR index_name = 'cash_txn_store_ref_idx'
) existing);
SET @milon_ddl := IF(@milon_has = 0, 'CREATE INDEX `cash_txn_store_ref_idx` ON `cash_register_transactions` (`store_id`, `reference_type`, `reference_id`)', 'DO 0');
PREPARE milon_stmt FROM @milon_ddl;
EXECUTE milon_stmt;
DEALLOCATE PREPARE milon_stmt;

SET @milon_has := (SELECT COUNT(*) FROM (
  SELECT index_name FROM information_schema.statistics
  WHERE table_schema = DATABASE() AND table_name = 'journal_entries'
  GROUP BY index_name HAVING GROUP_CONCAT(column_name ORDER BY seq_in_index) = 'store_id,reference_type,reference_id' OR index_name = 'journal_store_ref_idx'
) existing);
SET @milon_ddl := IF(@milon_has = 0, 'CREATE INDEX `journal_store_ref_idx` ON `journal_entries` (`store_id`, `reference_type`, `reference_id`)', 'DO 0');
PREPARE milon_stmt FROM @milon_ddl;
EXECUTE milon_stmt;
DEALLOCATE PREPARE milon_stmt;

SET @milon_has := (SELECT COUNT(*) FROM (
  SELECT index_name FROM information_schema.statistics
  WHERE table_schema = DATABASE() AND table_name = 'inventory'
  GROUP BY index_name HAVING GROUP_CONCAT(column_name ORDER BY seq_in_index) = 'store_id,created_at' OR index_name = 'inventory_store_created_idx'
) existing);
SET @milon_ddl := IF(@milon_has = 0, 'CREATE INDEX `inventory_store_created_idx` ON `inventory` (`store_id`, `created_at`)', 'DO 0');
PREPARE milon_stmt FROM @milon_ddl;
EXECUTE milon_stmt;
DEALLOCATE PREPARE milon_stmt;

SET @milon_has := (SELECT COUNT(*) FROM (
  SELECT index_name FROM information_schema.statistics
  WHERE table_schema = DATABASE() AND table_name = 'sales'
  GROUP BY index_name HAVING GROUP_CONCAT(column_name ORDER BY seq_in_index) = 'store_id,createdAt,id' OR index_name = 'sales_store_created_idx'
) existing);
SET @milon_ddl := IF(@milon_has = 0, 'CREATE INDEX `sales_store_created_idx` ON `sales` (`store_id`, `createdAt`, `id`)', 'DO 0');
PREPARE milon_stmt FROM @milon_ddl;
EXECUTE milon_stmt;
DEALLOCATE PREPARE milon_stmt;
