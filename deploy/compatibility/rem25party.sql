CREATE TABLE IF NOT EXISTS `xm_v2_party_advances` (
  `id` varchar(64) NOT NULL PRIMARY KEY,
  `store_id` varchar(64) NOT NULL,
  `party_id` varchar(64) NOT NULL,
  `direction` varchar(3) NOT NULL,
  `currency` varchar(3) NOT NULL,
  `amount` decimal(14,2) NOT NULL,
  `remaining` decimal(14,2) NOT NULL,
  `voucher_id` varchar(64) NOT NULL,
  `effective_date` varchar(10) NOT NULL,
  `user_id` varchar(255) NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE INDEX `xm_v2_party_advance_voucher` (`store_id`,`voucher_id`),
  INDEX `xm_v2_party_advance_party` (`store_id`,`party_id`)
);

CREATE TABLE IF NOT EXISTS `xm_v2_party_legs` (
  `id` varchar(64) NOT NULL PRIMARY KEY,
  `store_id` varchar(64) NOT NULL,
  `settlement_id` varchar(64) NOT NULL,
  `source_type` varchar(24) NOT NULL,
  `source_id` varchar(64) NOT NULL,
  `currency` varchar(3) NOT NULL,
  `side` varchar(16) NOT NULL,
  `amount` decimal(14,2) NOT NULL,
  `payment_id` varchar(64) NOT NULL,
  UNIQUE INDEX `xm_v2_party_leg_source` (`store_id`,`settlement_id`,`source_type`,`source_id`,`currency`),
  INDEX `xm_v2_party_leg_parent` (`store_id`,`settlement_id`)
);

CREATE TABLE IF NOT EXISTS `xm_v2_party_settlements` (
  `id` varchar(64) NOT NULL PRIMARY KEY,
  `store_id` varchar(64) NOT NULL,
  `party_id` varchar(64) NOT NULL,
  `kind` varchar(24) NOT NULL,
  `currency` varchar(3) NOT NULL,
  `amount` decimal(14,2) NOT NULL,
  `advance_id` varchar(64),
  `voucher_id` varchar(64),
  `reversal_of` varchar(64),
  `effective_date` varchar(10) NOT NULL,
  `reason` text NOT NULL,
  `user_id` varchar(255) NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE INDEX `xm_v2_party_settlement_reversal` (`store_id`,`reversal_of`),
  INDEX `xm_v2_party_settlement_party` (`store_id`,`party_id`,`effective_date`)
);

CREATE TABLE IF NOT EXISTS `xm_v2_party_vouchers` (
  `id` varchar(64) NOT NULL PRIMARY KEY,
  `store_id` varchar(64) NOT NULL,
  `party_key` varchar(128) NOT NULL,
  `party_name` varchar(255) NOT NULL,
  `idempotency_key` varchar(96) NOT NULL,
  `request_hash` varchar(64) NOT NULL,
  `kind` varchar(16) NOT NULL,
  `reversal_of` varchar(64),
  `direction` varchar(3) NOT NULL,
  `currency` varchar(3) NOT NULL,
  `amount` decimal(14,2) NOT NULL,
  `effective_date` varchar(10) NOT NULL,
  `description` text NOT NULL,
  `user_id` varchar(255) NOT NULL,
  `session_id` varchar(64) NOT NULL,
  `cash_transaction_id` varchar(64) NOT NULL,
  `journal_entry_id` varchar(64) NOT NULL,
  `journal_sequence` int NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE INDEX `xm_v2_party_voucher_request` (`store_id`,`idempotency_key`),
  UNIQUE INDEX `xm_v2_party_voucher_reversal` (`store_id`,`reversal_of`),
  UNIQUE INDEX `xm_v2_party_voucher_cash` (`store_id`,`cash_transaction_id`),
  UNIQUE INDEX `xm_v2_party_voucher_journal` (`store_id`,`journal_entry_id`)
);
