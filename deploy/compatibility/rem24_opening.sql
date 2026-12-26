-- XM-07-03: reviewed pre-history supplier opening evidence only. Never seed a difference.
CREATE TABLE IF NOT EXISTS xm_supplier_opening_proofs (
  id VARCHAR(64) PRIMARY KEY,
  store_id VARCHAR(64) NOT NULL,
  supplier_id VARCHAR(64) NOT NULL,
  approved_by VARCHAR(255) NOT NULL,
  reference VARCHAR(128) NOT NULL,
  amount_iqd INT NOT NULL,
  amount_usd DECIMAL(12,2) NOT NULL,
  approved_at TIMESTAMP NOT NULL,
  UNIQUE KEY xm_supplier_opening_scope (store_id, supplier_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
