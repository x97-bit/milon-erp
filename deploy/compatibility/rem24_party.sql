-- XM-04-01 / XM-04-02 / XM-04-03. EXPAND ONLY; not executed by this task.
-- Purpose: explicit debt ownership independent of commercial role; cash-backed advance;
-- immutable allocation/reversal headers and source legs. No historical rows updated.
-- Compatibility: old clients/tables unchanged; MILON_PARTY_FINANCE defaults off,
-- and implementation is non-production-only pending central ledger verification.
-- Migration/reconciliation: operator reviews debt ID + original customer ID + Party ID
-- and reason through unified.linkObligation; never match historical names/phones.
-- Verify: SHOW INDEX on each new table; query orphan debt/party/voucher references
-- scoped by store_id; compare each advance amount to its unique voucher, and each
-- remaining to amount minus active allocation/refund headers (plus reversals).
-- Recovery: turn the feature off; preserve all tables and posted source evidence.
-- Never drop populated tables or undo postings with DELETE. Reverse reviewed
-- allocations/return unallocated advances in an open period before code rollback.
-- Impact: four empty additive InnoDB tables; application rollout and backups/schema
-- registry updates are separate parent-owned gates, not implicitly enabled here.

CREATE TABLE IF NOT EXISTS `xm_party_obligations` (
  `id` VARCHAR(64) NOT NULL PRIMARY KEY,
  `store_id` VARCHAR(64) NOT NULL,
  `party_id` VARCHAR(64) NOT NULL,
  `debt_id` VARCHAR(64) NOT NULL,
  `relationship` VARCHAR(32) NOT NULL,
  `source_reference` VARCHAR(128) NOT NULL,
  `reason` TEXT NOT NULL,
  `user_id` VARCHAR(255) NOT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY `xm_po_debt_uq` (`store_id`, `debt_id`),
  KEY `xm_po_party_idx` (`store_id`, `party_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `xm_party_advances` (
  `id` VARCHAR(64) NOT NULL PRIMARY KEY,
  `store_id` VARCHAR(64) NOT NULL,
  `party_id` VARCHAR(64) NOT NULL,
  `direction` VARCHAR(3) NOT NULL,
  `currency` VARCHAR(3) NOT NULL,
  `amount` DECIMAL(14,2) NOT NULL,
  `remaining` DECIMAL(14,2) NOT NULL,
  `voucher_id` VARCHAR(64) NOT NULL,
  `effective_date` VARCHAR(10) NOT NULL,
  `user_id` VARCHAR(255) NOT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY `xm_pa_voucher_uq` (`store_id`, `voucher_id`),
  KEY `xm_pa_party_idx` (`store_id`, `party_id`, `currency`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `xm_party_settlements` (
  `id` VARCHAR(64) NOT NULL PRIMARY KEY,
  `store_id` VARCHAR(64) NOT NULL,
  `party_id` VARCHAR(64) NOT NULL,
  `kind` VARCHAR(24) NOT NULL,
  `currency` VARCHAR(3) NOT NULL,
  `amount` DECIMAL(14,2) NOT NULL,
  `advance_id` VARCHAR(64) NULL,
  `voucher_id` VARCHAR(64) NULL,
  `reversal_of` VARCHAR(64) NULL,
  `effective_date` VARCHAR(10) NOT NULL,
  `reason` TEXT NOT NULL,
  `user_id` VARCHAR(255) NOT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY `xm_ps_reversal_uq` (`store_id`, `reversal_of`),
  KEY `xm_ps_party_idx` (`store_id`, `party_id`, `effective_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `xm_party_allocation_legs` (
  `id` VARCHAR(64) NOT NULL PRIMARY KEY,
  `store_id` VARCHAR(64) NOT NULL,
  `settlement_id` VARCHAR(64) NOT NULL,
  `source_type` VARCHAR(16) NOT NULL,
  `source_id` VARCHAR(64) NOT NULL,
  `side` VARCHAR(16) NOT NULL,
  `amount` DECIMAL(14,2) NOT NULL,
  `payment_id` VARCHAR(64) NULL,
  UNIQUE KEY `xm_pal_source_uq` (`store_id`, `settlement_id`, `source_type`, `source_id`),
  KEY `xm_pal_parent_idx` (`store_id`, `settlement_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- Read-only deployment verification examples (execute only in authorized integration lab):
-- SELECT po.id FROM xm_party_obligations po LEFT JOIN debts d
--   ON d.store_id=po.store_id AND d.id=po.debt_id LEFT JOIN xm_parties p
--   ON p.store_id=po.store_id AND p.id=po.party_id WHERE d.id IS NULL OR p.id IS NULL;
-- SELECT a.id FROM xm_party_advances a LEFT JOIN xm_party_vouchers v
--   ON v.store_id=a.store_id AND v.id=a.voucher_id WHERE v.id IS NULL
--   OR v.kind<>'advance' OR v.party_key<>CONCAT('party:',a.party_id)
--   OR v.currency<>a.currency OR v.direction<>a.direction OR v.amount<>a.amount;
-- SELECT a.id,a.remaining,a.amount-COALESCE(h.consumed,0) expected_remaining
--   FROM xm_party_advances a LEFT JOIN (
--     SELECT store_id,advance_id,SUM(CASE WHEN kind='allocation_reversal' THEN -amount
--       WHEN kind IN ('advance_allocation','advance_refund') THEN amount ELSE 0 END) consumed
--     FROM xm_party_settlements WHERE advance_id IS NOT NULL GROUP BY store_id,advance_id
--   ) h ON h.store_id=a.store_id AND h.advance_id=a.id
--   WHERE a.remaining<>a.amount-COALESCE(h.consumed,0) OR a.remaining<0 OR a.remaining>a.amount;
-- Reconcile source totals and cash evidence independently before permitting activation.
