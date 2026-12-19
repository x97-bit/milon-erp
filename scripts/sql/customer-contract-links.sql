-- PREPARATION ONLY. Run only after separate schema approval. No backfill.
-- Keep MILON_CUSTOMER_WORKFLOW_ENABLED off until this table is deployed.
CREATE TABLE customer_contract_links (
  store_id VARCHAR(64) NOT NULL,
  installment_id VARCHAR(64) NOT NULL,
  customer_profile_id VARCHAR(64) NOT NULL,
  PRIMARY KEY (store_id, installment_id),
  KEY customer_contract_links_profile_idx (store_id, customer_profile_id)
);
-- Application validates and locks same-store profile and contract ownership.
-- Do not drop links after activation: rollback via directory degraded mode keeps
-- identity-aware reads and freezes profile writes without losing ownership.
