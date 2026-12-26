CREATE TABLE IF NOT EXISTS xm_v2_freight_documents (
  id VARCHAR(64) PRIMARY KEY,
  store_id VARCHAR(64) NOT NULL,
  supplier_id VARCHAR(64) NOT NULL,
  source_ref VARCHAR(160) NOT NULL,
  effective_date VARCHAR(10) NOT NULL,
  currency VARCHAR(3) NOT NULL,
  kind VARCHAR(16) NOT NULL,
  reverses_id VARCHAR(64),
  actor_id VARCHAR(128) NOT NULL,
  reason VARCHAR(300) NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY xm_v2_freight_source (store_id, supplier_id, source_ref),
  UNIQUE KEY xm_v2_freight_reversal (store_id, reverses_id),
  KEY xm_v2_freight_date (store_id, effective_date)
);
CREATE TABLE IF NOT EXISTS xm_v2_freight_allocations (
  id VARCHAR(64) PRIMARY KEY,
  store_id VARCHAR(64) NOT NULL,
  document_id VARCHAR(64) NOT NULL,
  purchase_id VARCHAR(64) NOT NULL,
  inventory_id VARCHAR(64) NOT NULL,
  capitalized_units DECIMAL(20,0) NOT NULL,
  expense_units DECIMAL(20,0) NOT NULL,
  inventory_delta_iqd DECIMAL(20,0) NOT NULL,
  snapshot_json TEXT NOT NULL,
  KEY xm_v2_freight_purchase (store_id, purchase_id),
  KEY xm_v2_freight_allocation_doc (store_id, document_id)
);
CREATE TABLE IF NOT EXISTS xm_v2_freight_liabilities (
  id VARCHAR(64) PRIMARY KEY,
  store_id VARCHAR(64) NOT NULL,
  document_id VARCHAR(64) NOT NULL,
  party_id VARCHAR(64) NOT NULL,
  party_name VARCHAR(255) NOT NULL,
  party_kind VARCHAR(16) NOT NULL,
  currency VARCHAR(3) NOT NULL,
  amount_units DECIMAL(20,0) NOT NULL,
  effective_date VARCHAR(10) NOT NULL,
  evidence_ref VARCHAR(160) NOT NULL,
  KEY xm_v2_freight_party (store_id, party_id, currency),
  KEY xm_v2_freight_liability_doc (store_id, document_id)
);
