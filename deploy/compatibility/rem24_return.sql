-- XM-05-05: immutable posting evidence + one controlled reversal per return.
-- Additive, compatible with old callers; no historical backfill/recalculation.
-- Deploy before the new returnsRouter code. No commands executed by this repair.
CREATE TABLE IF NOT EXISTS xm_return_postings (
  id varchar(64) NOT NULL PRIMARY KEY,
  store_id varchar(64) NOT NULL,
  return_id varchar(64) NOT NULL,
  posting_json text NOT NULL,
  reversal_id varchar(64) NULL,
  reversal_date varchar(10) NULL,
  reversal_reason text NULL,
  reversed_by varchar(128) NULL,
  result_json text NULL,
  created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY xm_return_postings_scope (store_id, return_id)
);
-- Verification (read-only, operator review):
-- SELECT store_id,return_id,COUNT(*) FROM xm_return_postings GROUP BY store_id,return_id HAVING COUNT(*)>1;
-- SELECT p.return_id FROM xm_return_postings p LEFT JOIN returns r ON r.id=p.return_id AND r.store_id=p.store_id WHERE r.id IS NULL;
-- Reconciliation: review posting_json and appended compensations against the
-- original return, cash, journal, receipts, inventory and account ledgers.
-- Legacy returns without evidence remain readable and cannot be auto-reversed.
-- Rollback: roll back application code only; retain evidence/table and all rows.
-- Never drop the table after postings exist. No destructive down migration.
-- Impact: one small evidence row per newly completed return; scoped unique lock.
