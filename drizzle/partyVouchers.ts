import { mysqlTable, varchar, decimal, int, text, timestamp, uniqueIndex, index } from "drizzle-orm/mysql-core";

/** Append-only evidence. A reversal is another complete voucher, never an update/delete. */
export const partyVouchers = mysqlTable("xm_party_vouchers", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  partyKey: varchar("party_key", { length: 128 }).notNull(),
  partyName: varchar("party_name", { length: 255 }).notNull(),
  idempotencyKey: varchar("idempotency_key", { length: 96 }).notNull(),
  requestHash: varchar("request_hash", { length: 64 }).notNull(),
  kind: varchar("kind", { length: 16 }).notNull(),
  reversalOf: varchar("reversal_of", { length: 64 }),
  direction: varchar("direction", { length: 3 }).notNull(),
  currency: varchar("currency", { length: 3 }).notNull(),
  amount: decimal("amount", { precision: 12, scale: 2 }).notNull(),
  effectiveDate: varchar("effective_date", { length: 10 }).notNull(),
  description: text("description").notNull(),
  userId: varchar("user_id", { length: 255 }).notNull(),
  sessionId: varchar("session_id", { length: 64 }).notNull(),
  cashTransactionId: varchar("cash_transaction_id", { length: 64 }).notNull(),
  journalEntryId: varchar("journal_entry_id", { length: 64 }).notNull(),
  journalSequence: int("journal_sequence").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  uniqueIndex("xm_pv_store_request_uq").on(t.storeId, t.idempotencyKey),
  uniqueIndex("xm_pv_store_reversal_uq").on(t.storeId, t.reversalOf),
  uniqueIndex("xm_pv_store_cash_uq").on(t.storeId, t.cashTransactionId),
  uniqueIndex("xm_pv_store_journal_uq").on(t.storeId, t.journalEntryId),
  index("xm_pv_party_date_idx").on(t.storeId, t.partyKey, t.effectiveDate, t.id),
]);
export type PartyVoucher = typeof partyVouchers.$inferSelect;
