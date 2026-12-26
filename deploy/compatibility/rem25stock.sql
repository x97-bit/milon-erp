CREATE TABLE IF NOT EXISTS xm_v2_stock_openings (
 id VARCHAR(64) PRIMARY KEY,
 store_id VARCHAR(64) NOT NULL,
 identity VARCHAR(128) NOT NULL,
 business_date VARCHAR(10) NOT NULL,
 actor_id VARCHAR(255) NOT NULL,
 reason TEXT NOT NULL,
 snapshot_json TEXT NOT NULL,
 baseline_json TEXT NOT NULL,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE KEY xm_v2_stock_opening_scope (store_id,identity)
);
CREATE TABLE IF NOT EXISTS xm_v2_stock_events (
 id VARCHAR(64) PRIMARY KEY,
 store_id VARCHAR(64) NOT NULL,
 identity VARCHAR(128) NOT NULL,
 source_key VARCHAR(160) NOT NULL,
 source_type VARCHAR(60) NOT NULL,
 source_document VARCHAR(128) NOT NULL,
 business_date VARCHAR(10) NOT NULL,
 owned_delta INT NOT NULL,
 physical_delta INT NOT NULL,
 reserved_delta INT NOT NULL,
 value_delta DECIMAL(24,0) NOT NULL,
 maintenance_delta DECIMAL(24,0) NOT NULL DEFAULT 0,
 evidence_json TEXT NOT NULL,
 reversal_of VARCHAR(64),
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE KEY xm_v2_stock_event_scope (store_id,source_key)
);
CREATE TABLE IF NOT EXISTS xm_v2_stock_links (
 id VARCHAR(64) PRIMARY KEY,
 store_id VARCHAR(64) NOT NULL,
 legacy_id VARCHAR(64) NOT NULL,
 inventory_id VARCHAR(64) NOT NULL,
 mode VARCHAR(30) NOT NULL,
 business_date VARCHAR(10) NOT NULL,
 actor_id VARCHAR(255) NOT NULL,
 reason TEXT NOT NULL,
 snapshot_json TEXT NOT NULL,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE KEY xm_v2_stock_link_scope (store_id,legacy_id)
);
CREATE TABLE IF NOT EXISTS xm_v2_stock_writeoffs (
 id VARCHAR(64) PRIMARY KEY,
 store_id VARCHAR(64) NOT NULL,
 inventory_id VARCHAR(64) NOT NULL,
 business_date VARCHAR(10) NOT NULL,
 actor_id VARCHAR(255) NOT NULL,
 reason TEXT NOT NULL,
 snapshot_json TEXT NOT NULL,
 movement_id VARCHAR(64) NOT NULL,
 reversal_id VARCHAR(64),
 reversal_date VARCHAR(10),
 reversal_reason TEXT,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE KEY xm_v2_stock_writeoff_movement (store_id,movement_id)
);
