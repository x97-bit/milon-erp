-- Additive only. NOT executed by this repair. Back up and review before applying.
-- No historical backfill: legacy stock needs an approved physical opening snapshot.
CREATE TABLE IF NOT EXISTS xm_inventory_ledger (
  id varchar(64) NOT NULL PRIMARY KEY,
  store_id varchar(64) NOT NULL,
  inventory_identity varchar(128) NOT NULL,
  posting_id varchar(64) NOT NULL,
  event_type varchar(40) NOT NULL,
  tracking_type varchar(20) NOT NULL,
  signed_delta int NOT NULL,
  ownership_delta int NOT NULL,
  physical_delta int NOT NULL,
  reservation_delta int NOT NULL DEFAULT 0,
  quantity_before int NOT NULL,
  quantity_after int NOT NULL,
  unit_cost_dinar int NOT NULL,
  valuation_delta_dinar decimal(24,0) NOT NULL,
  currency varchar(3) NOT NULL DEFAULT 'IQD',
  source_type varchar(40) NOT NULL,
  source_document varchar(128) NOT NULL,
  business_date varchar(10) NOT NULL,
  reversal_of varchar(64) NULL,
  actor_id varchar(255) NOT NULL,
  snapshot_json text NOT NULL,
  created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY xm_stock_posting_scope (store_id, posting_id),
  KEY xm_stock_identity_date (store_id, inventory_identity, business_date)
);
-- The application exposes inserts/read only for this ledger. Restrict UPDATE/DELETE
-- for the application account using deployment-specific grants; do not grant here.
-- Include xm_inventory_ledger in BOTH portable and full backup/restore allowlists.

CREATE TABLE IF NOT EXISTS xm_accessory_reconciliations (
  id varchar(64) NOT NULL PRIMARY KEY,
  store_id varchar(64) NOT NULL,
  legacy_id varchar(64) NOT NULL,
  inventory_id varchar(64) NOT NULL,
  mode varchar(30) NOT NULL,
  quantity int NOT NULL,
  actor_id varchar(255) NOT NULL,
  snapshot_json text NOT NULL,
  reason text NOT NULL,
  created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY xm_accessory_reconcile_identity (store_id, legacy_id)
);
