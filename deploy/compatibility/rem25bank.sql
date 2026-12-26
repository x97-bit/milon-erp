CREATE TABLE IF NOT EXISTS xm_v2_bank_accounts (
 id VARCHAR(64) NOT NULL PRIMARY KEY,
 store_id VARCHAR(64) NOT NULL,
 name VARCHAR(120) NOT NULL,
 kind VARCHAR(16) NOT NULL,
 currency VARCHAR(3) NOT NULL,
 opening_amount DECIMAL(14,2) NOT NULL,
 opening_date VARCHAR(10) NOT NULL,
 opening_reference VARCHAR(100) NOT NULL,
 overdraft_policy VARCHAR(16) NOT NULL DEFAULT 'forbid',
 approved_by VARCHAR(255) NOT NULL,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE INDEX xm_v2_bank_account_name_uq (store_id,name),
 INDEX xm_v2_bank_account_store_idx (store_id)
);
CREATE TABLE IF NOT EXISTS xm_v2_bank_operations (
 id VARCHAR(64) NOT NULL PRIMARY KEY,
 store_id VARCHAR(64) NOT NULL,
 kind VARCHAR(32) NOT NULL,
 currency VARCHAR(3) NOT NULL,
 amount DECIMAL(14,2) NOT NULL,
 effective_date VARCHAR(10) NOT NULL,
 reference VARCHAR(100) NOT NULL,
 source_type VARCHAR(32) NOT NULL,
 source_id VARCHAR(64) NOT NULL,
 journal_entry_id VARCHAR(64) NOT NULL,
 reversal_of VARCHAR(64),
 reason TEXT NOT NULL,
 actor_id VARCHAR(255) NOT NULL,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE INDEX xm_v2_bank_reference_uq (store_id,reference),
 UNIQUE INDEX xm_v2_bank_source_uq (store_id,source_type,source_id),
 UNIQUE INDEX xm_v2_bank_reversal_uq (store_id,reversal_of),
 INDEX xm_v2_bank_operation_date_idx (store_id,effective_date)
);
CREATE TABLE IF NOT EXISTS xm_v2_bank_movements (
 id VARCHAR(64) NOT NULL PRIMARY KEY,
 store_id VARCHAR(64) NOT NULL,
 account_id VARCHAR(64) NOT NULL,
 operation_id VARCHAR(64) NOT NULL,
 signed_amount DECIMAL(14,2) NOT NULL,
 effective_date VARCHAR(10) NOT NULL,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE INDEX xm_v2_bank_leg_uq (store_id,operation_id,account_id),
 INDEX xm_v2_bank_movement_account_idx (store_id,account_id,effective_date)
);
CREATE TABLE IF NOT EXISTS xm_v2_bank_reconciliations (
 id VARCHAR(64) NOT NULL PRIMARY KEY,
 store_id VARCHAR(64) NOT NULL,
 account_id VARCHAR(64) NOT NULL,
 date_from VARCHAR(10) NOT NULL,
 date_to VARCHAR(10) NOT NULL,
 statement_reference VARCHAR(100) NOT NULL,
 statement_opening DECIMAL(14,2) NOT NULL,
 statement_closing DECIMAL(14,2) NOT NULL,
 statement_lines TEXT NOT NULL,
 result TEXT NOT NULL,
 actor_id VARCHAR(255) NOT NULL,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE INDEX xm_v2_bank_statement_uq (store_id,account_id,statement_reference),
 INDEX xm_v2_bank_review_account_idx (store_id,account_id,date_to)
);
