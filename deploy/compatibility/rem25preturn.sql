CREATE TABLE IF NOT EXISTS `xm_v2_preturn_allocations` (
  `id` varchar(64) NOT NULL PRIMARY KEY,
  `store_id` varchar(64) NOT NULL,
  `credit_id` varchar(64) NOT NULL,
  `purchase_id` varchar(64) NOT NULL,
  `units` decimal(20,0) NOT NULL,
  `effective_date` varchar(10) NOT NULL,
  `actor_id` varchar(255) NOT NULL,
  `journal_id` varchar(64) NOT NULL,
  `reversal_id` varchar(64) NULL,
  `reversal_date` varchar(10) NULL,
  `reversal_reason` text NULL,
  INDEX `xm_v2_preturn_allocations_credit` (`store_id`,`credit_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `xm_v2_preturn_credits` (
  `id` varchar(64) NOT NULL PRIMARY KEY,
  `store_id` varchar(64) NOT NULL,
  `supplier_id` varchar(64) NOT NULL,
  `document_id` varchar(64) NOT NULL,
  `currency` varchar(3) NOT NULL,
  `total_units` decimal(20,0) NOT NULL,
  `allocated_units` decimal(20,0) NOT NULL DEFAULT '0',
  `status` varchar(20) NOT NULL DEFAULT 'active',
  UNIQUE INDEX `xm_v2_preturn_credits_doc` (`store_id`,`document_id`),
  INDEX `xm_v2_preturn_credits_party` (`store_id`,`supplier_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `xm_v2_preturn_documents` (
  `id` varchar(64) NOT NULL PRIMARY KEY,
  `store_id` varchar(64) NOT NULL,
  `supplier_id` varchar(64) NOT NULL,
  `purchase_id` varchar(64) NOT NULL,
  `effective_date` varchar(10) NOT NULL,
  `currency` varchar(3) NOT NULL,
  `quantity` int NOT NULL,
  `supplier_units` decimal(20,0) NOT NULL,
  `inventory_cost_iqd` decimal(20,0) NOT NULL,
  `reduce_units` decimal(20,0) NOT NULL,
  `refund_units` decimal(20,0) NOT NULL,
  `future_units` decimal(20,0) NOT NULL,
  `status` varchar(20) NOT NULL,
  `supplier_reference` varchar(120) NOT NULL,
  `reason` text NOT NULL,
  `snapshot_json` text NOT NULL,
  `actor_id` varchar(255) NOT NULL,
  `cash_id` varchar(64) NULL,
  `journal_id` varchar(64) NULL,
  `settlement_date` varchar(10) NULL,
  `reversal_id` varchar(64) NULL,
  `reversal_date` varchar(10) NULL,
  `reversal_reason` text NULL,
  `reversal_actor` varchar(255) NULL,
  `reversal_cash_id` varchar(64) NULL,
  `reversal_journal_id` varchar(64) NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX `xm_v2_preturn_documents_source` (`store_id`,`purchase_id`),
  INDEX `xm_v2_preturn_documents_party` (`store_id`,`supplier_id`,`effective_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `xm_v2_preturn_entries` (
  `id` varchar(64) NOT NULL PRIMARY KEY,
  `store_id` varchar(64) NOT NULL,
  `posting_id` varchar(64) NOT NULL,
  `account` varchar(40) NOT NULL,
  `currency` varchar(3) NOT NULL,
  `debit_units` decimal(20,0) NOT NULL,
  `credit_units` decimal(20,0) NOT NULL,
  `effective_date` varchar(10) NOT NULL,
  `reversal_of` varchar(64) NULL,
  INDEX `xm_v2_preturn_entries_posting` (`store_id`,`posting_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `xm_v2_preturn_lines` (
  `id` varchar(64) NOT NULL PRIMARY KEY,
  `store_id` varchar(64) NOT NULL,
  `document_id` varchar(64) NOT NULL,
  `purchase_id` varchar(64) NOT NULL,
  `inventory_id` varchar(64) NOT NULL,
  `quantity` int NOT NULL,
  `supplier_units` decimal(20,0) NOT NULL,
  `inventory_cost_iqd` decimal(20,0) NOT NULL,
  `identity_json` text NOT NULL,
  `movement_id` varchar(64) NOT NULL,
  `reversal_movement_id` varchar(64) NULL,
  UNIQUE INDEX `xm_v2_preturn_lines_doc_inventory` (`store_id`,`document_id`,`inventory_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
