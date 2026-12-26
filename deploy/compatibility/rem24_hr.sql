-- XM-03-01/02/03/09/11. Additive expansion; run only through reviewed deployment.
-- Existing columns, originals, historical migrations and balances are untouched.
-- Requires InnoDB and the shared xm_operation_receipts expansion for keyed replay.
-- Recognition stays on dated payment events; compensation = net cash + advance setoff.
-- Reversal is a negative cost event on its own open business date, not an edit of the original.
-- No accrual-basis activation or bulk historical backfill. Manual salaries expenses remain separate:
-- reconcile suspected overlap by source evidence; never deduplicate by amount/name/date.
CREATE TABLE IF NOT EXISTS xm_hr_advance_funding (
 id varchar(64) PRIMARY KEY, store_id varchar(128) NOT NULL, advance_id varchar(64) NOT NULL,
 kind varchar(24) NOT NULL, amount int NOT NULL, currency varchar(3) NOT NULL,
 effective_date varchar(10) NOT NULL, reference varchar(500) NOT NULL,
 cash_transaction_id varchar(64) NULL, journal_entry_id varchar(64) NULL,
 actor_id varchar(128) NOT NULL, reversed_at timestamp NULL, reversal_id varchar(64) NULL,
 created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE KEY xm_hr_funding_advance(store_id,advance_id)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS xm_hr_payroll_recoveries (
 id varchar(64) PRIMARY KEY, store_id varchar(128) NOT NULL, payroll_id varchar(64) NOT NULL,
 advance_id varchar(64) NOT NULL, installment_id varchar(64) NULL,
 amount int NOT NULL, released int NOT NULL DEFAULT 0,
 created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
 KEY xm_hr_recovery_payroll(store_id,payroll_id)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS xm_hr_payroll_cost_events (
 id varchar(64) PRIMARY KEY, store_id varchar(128) NOT NULL, payroll_id varchar(64) NOT NULL,
 payment_event_id varchar(128) NOT NULL, kind varchar(16) NOT NULL,
 effective_date varchar(10) NOT NULL, currency varchar(3) NOT NULL, amount int NOT NULL,
 advances_deducted int NOT NULL, journal_entry_id varchar(64) NOT NULL,
 created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE KEY xm_hr_cost_event(store_id,payment_event_id,kind),
 KEY xm_hr_cost_period(store_id,effective_date)
) ENGINE=InnoDB;
-- Verification (read-only; expected no rows, scope store_id explicitly in production tooling):
-- SELECT r.store_id,r.payroll_id,SUM(r.amount-r.released) recovered,p.advances_deducted
-- FROM xm_hr_payroll_recoveries r JOIN hr_payroll p ON p.id=r.payroll_id AND p.store_id=r.store_id
-- GROUP BY r.store_id,r.payroll_id,p.advances_deducted HAVING recovered<>p.advances_deducted;
-- SELECT f.* FROM xm_hr_advance_funding f LEFT JOIN hr_advances a ON a.id=f.advance_id AND a.store_id=f.store_id
-- WHERE a.id IS NULL OR f.amount<>a.amount OR f.currency<>a.currency;
-- SELECT store_id,payment_event_id,kind,COUNT(*) FROM xm_hr_payroll_cost_events GROUP BY store_id,payment_event_id,kind HAVING COUNT(*)<>1;
-- Reconciliation: old approved loans are never automatically deemed delivered. An authorized
-- manager+accountant must document prior delivery and the original voucher before eligibility.
-- Old drafts without complete allocation evidence fail closed if recovery would be reduced.
-- Resolve separately by reviewed compensating transactions, never fabricated child/payment rows.
-- Before legacy reversal the linked original payment is snapshotted without changing its period.
-- Already-reversed pre-expansion history requires a separately approved read-only diagnosis/mapping.
-- Recovery/rollback: retain all three tables and receipts even if code is rolled back. Stop new
-- HR financial writes, reconcile/export events under normal backup controls, then roll forward.
-- Do not drop populated tables or switch readers back to mutable status (would lose history).
-- Operational impact: apply expansion before enabling code, with backup and migration gate;
-- all mutation sets use the existing transaction and tenant store-lock ordering.
