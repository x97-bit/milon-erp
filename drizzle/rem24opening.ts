import { mysqlTable, varchar, int, decimal, timestamp, uniqueIndex } from 'drizzle-orm/mysql-core';

// Optional, reviewed carry-in BEFORE all available history. No automatic population or writer.
export const supplierOpeningProofs = mysqlTable('xm_supplier_opening_proofs', {
  id: varchar('id', { length: 64 }).primaryKey(),
  storeId: varchar('store_id', { length: 64 }).notNull(),
  supplierId: varchar('supplier_id', { length: 64 }).notNull(),
  approvedBy: varchar('approved_by', { length: 255 }).notNull(),
  reference: varchar('reference', { length: 128 }).notNull(),
  amountIQD: int('amount_iqd').notNull(),
  amountUSD: decimal('amount_usd', { precision: 12, scale: 2 }).notNull(),
  approvedAt: timestamp('approved_at').notNull(),
}, table => [uniqueIndex('xm_supplier_opening_scope').on(table.storeId, table.supplierId)]);
