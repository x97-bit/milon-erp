# Performance indexes (DBP-07): production activation (additive only)

Six secondary indexes, chosen from the query shapes in the code, not the old blanket list of 130+ in `0005_add_performance_indexes.sql` (which is outside the journal and duplicates existing keys):

| Table | Index | Columns | Used by |
|---|---|---|---|
| `debt_payments` | `debt_payments_debt_idx` | `debt_id` | debt statements, debt amount correction, daily money report, accounting |
| `inventory_movements` | `inv_mov_store_type_date_idx` | `store_id, movement_type, movement_date, created_at` | stock-count history and totals in the reports hub |
| `cash_register_transactions` | `cash_txn_store_ref_idx` | `store_id, reference_type, reference_id` | sale/exchange till lookups on void, return and partial payments |
| `journal_entries` | `journal_store_ref_idx` | `store_id, reference_type, reference_id` | correlated down-payment subquery in the sales payment summary |
| `inventory` | `inventory_store_created_idx` | `store_id, created_at` | inventory list pages (newest first) |
| `sales` | `sales_store_created_idx` | `store_id, createdAt, id` | sales list pages (newest first, stable by id) |

No table, column or row changes. Query results are identical; only plans change.

1. Get owner approval.
2. Read-only metadata check: `SELECT table_name, index_name, GROUP_CONCAT(column_name ORDER BY seq_in_index) FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name IN ('debt_payments','inventory_movements','cash_register_transactions','journal_entries','inventory','sales') GROUP BY table_name, index_name`. Record the result. The file skips any index whose exact column list already exists under any name.
3. Take and verify a fresh encrypted backup.
4. Run `performance_indexes_20261126.sql` once, off-peak. Each statement is an online secondary-index build on MySQL 8. On TiDB, `CREATE INDEX` is an online DDL job as well; the `PREPARE`/`EXECUTE` form is supported. Whether production is MySQL or TiDB is **unconfirmed** here; check `SELECT VERSION()` first.
5. Verify with `pnpm db:verify-schema`. If an equivalent index already existed under another name, the verifier reports the declared name as missing. That is expected: record it and do not create a duplicate.

## Rollback

`DROP INDEX <name> ON <table>` for any of the six names. Data is not affected.
