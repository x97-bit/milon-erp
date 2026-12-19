# «إضافة مخزون موجود» (Add existing stock): production activation (additive only)

Base: production `ab4396d5eed179ebe87ae80c3bfabf5ddea28a56` as last reported. It could NOT be re-verified from this sandbox (no production access is allowed). Read `RELEASE_COMMIT` and `/health` on the server before the release and stop if it differs.

1. Get the owner's explicit approval for this specific release and for the four additive tables in `existing_stock_20261125.sql`. No existing table, column or row is changed (no ALTER, DROP or UPDATE anywhere in the file).
2. Read-only preflight. `SELECT table_name FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name IN ('inventory_manual_batches','inventory_manual_entries','inventory_manual_audit','inventory_imei_locks')` must return no rows. If a table already exists, stop and compare its definition first.
3. Take a fresh encrypted backup and verify it (decrypt test and row counts) before the DDL.
4. Apply `existing_stock_20261125.sql` once, statement by statement (the `--> statement-breakpoint` lines separate statements). Every statement is `CREATE TABLE IF NOT EXISTS`. Do not run the Drizzle journal or `drizzle-kit push`.
5. Verify with `SHOW CREATE TABLE` for the four tables. Expected unique keys:
   - `inventory_manual_batches_store_key_uq (store_id, idempotency_key)`
   - `inventory_manual_entries_store_purchase_uq (store_id, purchase_id)`
   - primary key on `inventory_imei_locks.imei_key`
6. Deploy the release (clean clone, frozen lockfile, private handoff, `install-release.sh`) and check the checksum, `RELEASE_COMMIT`, health and HTTPS.
   - The DDL must come first. Until the tables exist, the new screen fails with a server error, and the stock report's manual-source column and filter query a missing table.
   - Dependencies, `package.json` and the lockfile are unchanged.

## Postflight (read-only)

- As a manager: open المخزن and confirm the «إضافة مخزون موجود» button shows. As a non-manager it must not show, and the server must answer FORBIDDEN.
- Add one synthetic test item in a test store, check the badge «إضافة يدوية» and the stock report source filter, then void it with a reason. Do not use a real customer store for this test without the owner's agreement.
- Confirm the daily money report and the purchase reports are unchanged. This feature adds no cash, no supplier debt and no purchase row to those reports.

## Rollback

Roll back the release only, to `ab4396d` (the previous release directory). The four tables stay in place and are ignored by the old code.
Rows written by the new release stay valid: stock rows are ordinary inventory rows, and the journal entries are balanced. Void them from the screen BEFORE rolling back if you want the opening balance reversed.
Never drop these tables once they hold rows. They are the audit evidence.
