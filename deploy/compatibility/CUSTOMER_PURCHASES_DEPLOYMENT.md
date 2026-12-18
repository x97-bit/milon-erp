# «شراء من زبون» — production activation (additive only)

1. Owner approval for this single additive table (no existing table/column/data changes).
2. Read-only preflight on production: `SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'customer_purchases'` must be `0` (or the existing definition must match exactly).
3. Take and verify a fresh backup before DDL.
4. Apply exactly `customer_purchases_20261124.sql` once (it is `CREATE TABLE IF NOT EXISTS`). Do not run the Drizzle journal or `drizzle-kit push`.
5. Verify with `SHOW CREATE TABLE customer_purchases` and `SHOW INDEX FROM customer_purchases` (PRIMARY, `customer_purchases_store_purchase_uq`, `customer_purchases_store_created_idx`, `customer_purchases_store_phone_idx`).
6. Deploy the release. Until the table exists, the server keeps working; only the customer-purchase endpoints fail.

Rollback: release rollback only. The empty table may stay; never drop it once rows exist (it is the seller-ownership evidence).
