import { mysqlTable, varchar, decimal, text, timestamp, uniqueIndex, index } from "drizzle-orm/mysql-core";

// Additive only: no historical ownership is inferred from a contact snapshot.
export const partyObligations = mysqlTable("xm_party_obligations", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  partyId: varchar("party_id", { length: 64 }).notNull(),
  debtId: varchar("debt_id", { length: 64 }).notNull(),
  relationship: varchar("relationship", { length: 32 }).notNull(),
  sourceReference: varchar("source_reference", { length: 128 }).notNull(),
  reason: text("reason").notNull(),
  userId: varchar("user_id", { length: 255 }).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, t => [uniqueIndex("xm_po_debt_uq").on(t.storeId, t.debtId), index("xm_po_party_idx").on(t.storeId, t.partyId)]);

export const partyAdvances = mysqlTable("xm_party_advances", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  partyId: varchar("party_id", { length: 64 }).notNull(),
  direction: varchar("direction", { length: 3 }).notNull(),
  currency: varchar("currency", { length: 3 }).notNull(),
  amount: decimal("amount", { precision: 14, scale: 2 }).notNull(),
  remaining: decimal("remaining", { precision: 14, scale: 2 }).notNull(),
  voucherId: varchar("voucher_id", { length: 64 }).notNull(),
  effectiveDate: varchar("effective_date", { length: 10 }).notNull(),
  userId: varchar("user_id", { length: 255 }).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, t => [uniqueIndex("xm_pa_voucher_uq").on(t.storeId, t.voucherId), index("xm_pa_party_idx").on(t.storeId, t.partyId, t.currency)]);

export const partySettlements = mysqlTable("xm_party_settlements", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  partyId: varchar("party_id", { length: 64 }).notNull(),
  kind: varchar("kind", { length: 24 }).notNull(),
  currency: varchar("currency", { length: 3 }).notNull(),
  amount: decimal("amount", { precision: 14, scale: 2 }).notNull(),
  advanceId: varchar("advance_id", { length: 64 }),
  voucherId: varchar("voucher_id", { length: 64 }),
  reversalOf: varchar("reversal_of", { length: 64 }),
  effectiveDate: varchar("effective_date", { length: 10 }).notNull(),
  reason: text("reason").notNull(),
  userId: varchar("user_id", { length: 255 }).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, t => [uniqueIndex("xm_ps_reversal_uq").on(t.storeId, t.reversalOf), index("xm_ps_party_idx").on(t.storeId, t.partyId, t.effectiveDate)]);

export const partyAllocationLegs = mysqlTable("xm_party_allocation_legs", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  settlementId: varchar("settlement_id", { length: 64 }).notNull(),
  sourceType: varchar("source_type", { length: 16 }).notNull(),
  sourceId: varchar("source_id", { length: 64 }).notNull(),
  side: varchar("side", { length: 16 }).notNull(),
  amount: decimal("amount", { precision: 14, scale: 2 }).notNull(),
  paymentId: varchar("payment_id", { length: 64 }),
}, t => [uniqueIndex("xm_pal_source_uq").on(t.storeId, t.settlementId, t.sourceType, t.sourceId), index("xm_pal_parent_idx").on(t.storeId, t.settlementId)]);
