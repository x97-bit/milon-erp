import { decimal, index, mysqlTable, timestamp, uniqueIndex, varchar } from "drizzle-orm/mysql-core";
/**
 * Payment terms chosen when a purchase was recorded: cash, credit or partial,
 * plus an optional due date for what remains owed.
 *
 * Additive only: no existing table changes. A purchase without a row keeps the
 * old meaning (supplier purchases = credit, customer purchases = their own
 * settlement). The money itself still lives in supplier_payments / debts /
 * cash transactions; this row links the purchase to them and keeps the due date.
 *
 * Production activation is a single reviewed CREATE TABLE
 * (deploy/compatibility/purchase_payment_terms_20261125.sql), never a blind
 * Drizzle journal run.
 */
export const purchasePaymentTerms = mysqlTable("purchase_payment_terms", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  purchaseId: varchar("purchase_id", { length: 64 }).notNull(),
  /** supplier | customer */
  sourceType: varchar("source_type", { length: 12 }).notNull(),
  /** cash | credit | partial */
  method: varchar("method", { length: 10 }).notNull(),
  currency: varchar("currency", { length: 10 }).notNull(),
  totalAmount: decimal("total_amount", { precision: 14, scale: 2 }).notNull(),
  paidNow: decimal("paid_now", { precision: 14, scale: 2 }).default("0").notNull(),
  /** Optional YYYY-MM-DD for the unpaid remainder. */
  dueDate: varchar("due_date", { length: 10 }),
  /** cash (till) | bank_transfer; null when nothing was paid now. */
  paymentChannel: varchar("payment_channel", { length: 20 }),
  paymentReference: varchar("payment_reference", { length: 100 }),
  supplierPaymentId: varchar("supplier_payment_id", { length: 64 }),
  cashTransactionId: varchar("cash_transaction_id", { length: 64 }),
  journalEntryId: varchar("journal_entry_id", { length: 64 }),
  createdByUserId: varchar("created_by_user_id", { length: 255 }).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => [
  uniqueIndex("purchase_payment_terms_store_purchase_uq").on(table.storeId, table.purchaseId),
  index("purchase_payment_terms_store_due_idx").on(table.storeId, table.dueDate),
]);
