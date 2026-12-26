-- Expand only. Verify keys, types, engine and collation before enabling new writers.
CREATE TABLE IF NOT EXISTS `xm_operation_receipts` (
  `id` varchar(36) NOT NULL PRIMARY KEY,
  `store_id` varchar(128) NOT NULL,
  `operation_type` varchar(96) NOT NULL,
  `request_id` varchar(128) NOT NULL,
  `actor_id` varchar(128) NOT NULL,
  `fingerprint` varchar(64) NOT NULL,
  `result_json` text NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY `xm_operation_receipt_scope` (`store_id`,`operation_type`,`request_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
