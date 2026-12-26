CREATE TABLE IF NOT EXISTS xm_v2_ledger_configs (
 store_id VARCHAR(64) PRIMARY KEY,
 mode VARCHAR(16) NOT NULL,
 cutover_date VARCHAR(10) NOT NULL,
 policy_ref VARCHAR(255) NOT NULL,
 approved_by VARCHAR(255) NOT NULL,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS xm_v2_ledger_accounts (
 id VARCHAR(128) PRIMARY KEY,
 store_id VARCHAR(64) NOT NULL,
 code VARCHAR(64) NOT NULL,
 name VARCHAR(255) NOT NULL,
 category VARCHAR(24) NOT NULL,
 currency VARCHAR(3) NOT NULL,
 control VARCHAR(64) NOT NULL,
 approval_ref VARCHAR(255) NOT NULL,
 UNIQUE KEY xm_v2_ledger_account_code_uq (store_id,code,currency)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS xm_v2_ledger_mappings (
 id VARCHAR(128) PRIMARY KEY,
 store_id VARCHAR(64) NOT NULL,
 event_key VARCHAR(100) NOT NULL,
 currency VARCHAR(3) NOT NULL,
 debit_account_id VARCHAR(128) NOT NULL,
 credit_account_id VARCHAR(128) NOT NULL,
 approval_ref VARCHAR(255) NOT NULL,
 UNIQUE KEY xm_v2_ledger_mapping_uq (store_id,event_key,currency)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS xm_v2_ledger_entries (
 id VARCHAR(128) PRIMARY KEY,
 store_id VARCHAR(64) NOT NULL,
 source_type VARCHAR(40) NOT NULL,
 source_id VARCHAR(128) NOT NULL,
 source_fingerprint VARCHAR(64) NOT NULL,
 effective_date VARCHAR(10) NOT NULL,
 period_id VARCHAR(64) NOT NULL,
 kind VARCHAR(40) NOT NULL,
 reversal_of VARCHAR(128),
 source_snapshot TEXT NOT NULL,
 approval_ref VARCHAR(255) NOT NULL,
 posted_by VARCHAR(255) NOT NULL,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE KEY xm_v2_ledger_source_uq (store_id,source_type,source_id),
 UNIQUE KEY xm_v2_ledger_reversal_uq (store_id,reversal_of),
 KEY xm_v2_ledger_date_idx (store_id,effective_date)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS xm_v2_ledger_lines (
 id VARCHAR(128) PRIMARY KEY,
 store_id VARCHAR(64) NOT NULL,
 entry_id VARCHAR(128) NOT NULL,
 account_id VARCHAR(128) NOT NULL,
 currency VARCHAR(3) NOT NULL,
 debit_minor VARCHAR(30) NOT NULL,
 credit_minor VARCHAR(30) NOT NULL,
 source_row_ref VARCHAR(255) NOT NULL,
 mapping_snapshot TEXT NOT NULL,
 reverses_line_id VARCHAR(128),
 KEY xm_v2_ledger_line_entry_idx (store_id,entry_id),
 KEY xm_v2_ledger_line_account_idx (store_id,account_id)
) ENGINE=InnoDB;
