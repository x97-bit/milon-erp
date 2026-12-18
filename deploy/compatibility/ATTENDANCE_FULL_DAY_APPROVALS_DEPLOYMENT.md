# Full-day attendance approvals: production activation (additive only)

The application already reads and writes `attendance_full_day_approvals` (full-day / late waiver overlay) and includes it in full backups. Until Batch 9 no tracked, non-test DDL created it, so a database built only by the documented path lacked it (DBP-02, BRN-01).

1. Get owner approval for this one additive table. No existing table, column or row changes.
2. Read-only metadata check on production: `SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'attendance_full_day_approvals'`.
   - `1`: the table already exists. Compare `SHOW CREATE TABLE` with `attendance_full_day_approvals_20261126.sql`. If it matches, do nothing. If it differs, stop and review. Never drop or recreate it.
   - `0`: continue.
3. Take and verify a fresh encrypted backup before the DDL.
4. Apply exactly `attendance_full_day_approvals_20261126.sql` once. It is `CREATE TABLE IF NOT EXISTS`. Do not run the Drizzle journal, `drizzle-kit push` or `pnpm db:push` (now refused outside a loopback test database).
5. Verify with `pnpm db:verify-schema` (information_schema only, no business rows). Expect `complete: true`, or only gaps that are separately pending approval.

## Rollback

The release does not depend on dropping anything. If the table must be removed before any approval is recorded in it, `DROP TABLE attendance_full_day_approvals` is safe only when `SELECT COUNT(*)` on it is `0`; otherwise keep it, because rows are immutable management decisions.

## Fresh (empty) databases

`scripts/bootstrap-empty-database.mjs` now runs a pinned completion stage after the historical migrations: the four earlier standalone files and this one, then fails unless the physical schema contains every declared table and column.
