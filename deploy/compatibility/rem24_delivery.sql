-- XM-09-01 / XM-09-03 / XM-09-04. EXPAND ONLY; do not run automatically.
-- Purpose: explicit store-borne IQD offsets, logistics events and optional allocations.
-- Compatibility: no legacy table/column changes, no historical fee reinterpretation,
-- no invoice/stock/accounting-policy changes. Aggregate settlements remain valid.
-- Deployment: reviewed CREATEs first, then application. Schema is imported directly
-- from drizzle/rem24delivery.ts; db.ts/schema.ts must not be changed for registration.
-- Verification (read-only after applying to an isolated synthetic DB): SHOW CREATE
-- TABLE for each table, check unique store/sale and store/settlement constraints;
-- replay fee 5000 + cash 145000 against 150000, reverse, reconcile expenses/cash.
-- Reconciliation: delivery adjustment -fee matches expense +fee; reversal adjustment
-- +fee matches signed expense -fee. cash remains net only. No automatic backfill.
-- Recovery: roll back application to previous version; keep these audit tables.
-- Never DROP tables containing events. No historical correction is included.
-- Expected impact: four empty tables and indexes; no scanning/updating legacy rows.
CREATE TABLE IF NOT EXISTS xm_delivery_fees (
  id varchar(64) NOT NULL PRIMARY KEY, store_id varchar(64) NOT NULL,
  settlement_id varchar(64) NOT NULL, company_id varchar(64) NOT NULL,
  fee_dinar int NOT NULL, fee_reason text NOT NULL, expense_id varchar(64) NOT NULL,
  journal_entry_id varchar(64) NOT NULL, created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY xm_delivery_fee_settlement (store_id, settlement_id)
);
CREATE TABLE IF NOT EXISTS xm_delivery_shipments (
  id varchar(64) NOT NULL PRIMARY KEY, store_id varchar(64) NOT NULL,
  sale_id varchar(64) NOT NULL, company_id varchar(64) NOT NULL,
  state varchar(30) NOT NULL, event_date varchar(10) NOT NULL, expected_dinar int NOT NULL,
  collected_dinar int NOT NULL DEFAULT 0, settled_dinar int NOT NULL DEFAULT 0,
  version int NOT NULL DEFAULT 1, created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY xm_delivery_shipment_sale (store_id, sale_id),
  KEY xm_delivery_shipment_company (store_id, company_id)
);
CREATE TABLE IF NOT EXISTS xm_delivery_shipment_events (
  id varchar(64) NOT NULL PRIMARY KEY, store_id varchar(64) NOT NULL,
  shipment_id varchar(64) NOT NULL, from_state varchar(30), to_state varchar(30) NOT NULL,
  version int NOT NULL, event_date varchar(10) NOT NULL, collected_dinar int NOT NULL DEFAULT 0,
  reason text NOT NULL, actor_id varchar(255) NOT NULL,
  created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY xm_delivery_shipment_history (store_id, shipment_id)
);
CREATE TABLE IF NOT EXISTS xm_delivery_allocations (
  id varchar(64) NOT NULL PRIMARY KEY, store_id varchar(64) NOT NULL,
  settlement_id varchar(64) NOT NULL, shipment_id varchar(64) NOT NULL, amount_dinar int NOT NULL,
  UNIQUE KEY xm_delivery_allocation_shipment (store_id, settlement_id, shipment_id)
);
