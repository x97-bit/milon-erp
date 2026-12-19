# نقد / آجل / جزئي at purchase time: production activation (additive only)

1. Get owner approval for this one additive table. No existing table, column or data changes.
2. Run a read-only preflight on production. `SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'purchase_payment_terms'` must return `0`, or the existing definition must match exactly. `customer_purchases` must already exist (release 7da2192).
3. Take and verify a fresh encrypted backup before the DDL.
4. Apply exactly `purchase_payment_terms_20261125.sql` once. It is `CREATE TABLE IF NOT EXISTS`. Do not run the Drizzle journal or `drizzle-kit push`.
5. Verify with `SHOW CREATE TABLE purchase_payment_terms` and `SHOW INDEX FROM purchase_payment_terms`. Expect PRIMARY, `purchase_payment_terms_store_purchase_uq` and `purchase_payment_terms_store_due_idx`.
6. Deploy the release.
   - Purchases made before the feature have no terms row. They keep behaving exactly as before: supplier purchases are credit, and customer purchases keep their `settlement`.
   - Until the table exists, new purchases carrying a payment and the purchase list enrichment fail. That is why the DDL goes first.

## Rollback

Roll back the release only, to `releases/7da2192` (or the base 839dae6).

Rows written by the new release stay valid: the money movements live in the existing tables (`supplier_payments`, the cash and journal tables, and `debts`). The old release simply ignores the terms table.

Never drop the table once it has rows. It is the evidence of what was agreed at purchase time.
