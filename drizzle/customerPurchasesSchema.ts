import { decimal, index, int, mysqlTable, text, timestamp, uniqueIndex, varchar } from "drizzle-orm/mysql-core";
/**
 * «شراء من زبون» evidence for one supplier_purchases row.
 *
 * Additive only: no existing table changes. The stock, cost and maintenance
 * flow stays on supplier_purchases / inventory; this row records who sold the
 * device, its declared condition and how the store settled the price (cash
 * out of the till, or a payable «علينا» debt in the seller's statement).
 *
 * Production activation is a single reviewed CREATE TABLE
 * (deploy/compatibility/customer_purchases_20261124.sql), never a blind
 * Drizzle journal run.
 */
export const customerPurchases = mysqlTable("customer_purchases", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  purchaseId: varchar("purchase_id", { length: 64 }).notNull(),
  sellerName: varchar("seller_name", { length: 255 }).notNull(),
  sellerPhone: varchar("seller_phone", { length: 50 }).notNull(),
  sellerIdNumber: varchar("seller_id_number", { length: 100 }),
  /** Private storage key under customer-purchase-private/; never a public URL. */
  idPhotoKey: varchar("id_photo_key", { length: 255 }),
  /** excellent | good | needs_maintenance */
  deviceCondition: varchar("device_condition", { length: 30 }).notNull(),
  batteryHealth: int("battery_health"),
  conditionNotes: text("condition_notes"),
  /** cash | payable */
  settlement: varchar("settlement", { length: 20 }).notNull(),
  currency: varchar("currency", { length: 10 }).notNull(),
  amount: decimal("amount", { precision: 14, scale: 2 }).notNull(),
  cashTransactionId: varchar("cash_transaction_id", { length: 64 }),
  journalEntryId: varchar("journal_entry_id", { length: 64 }),
  debtId: varchar("debt_id", { length: 64 }),
  debtTransactionId: varchar("debt_transaction_id", { length: 64 }),
  /** Snapshot of the store's earlier sales of this IMEI shown at purchase time. */
  imeiHistoryJson: text("imei_history_json"),
  /** active | voided */
  status: varchar("status", { length: 20 }).default("active").notNull(),
  voidReason: text("void_reason"),
  voidedAt: timestamp("voided_at"),
  voidedByUserId: varchar("voided_by_user_id", { length: 255 }),
  reversalId: varchar("reversal_id", { length: 64 }),
  createdByUserId: varchar("created_by_user_id", { length: 255 }).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => [
  uniqueIndex("customer_purchases_store_purchase_uq").on(table.storeId, table.purchaseId),
  index("customer_purchases_store_created_idx").on(table.storeId, table.createdAt),
  index("customer_purchases_store_phone_idx").on(table.storeId, table.sellerPhone),
]);
