import { mysqlTable, varchar, decimal, text, timestamp, uniqueIndex, index } from 'drizzle-orm/mysql-core';

export const advancesFunds = mysqlTable('xm_v2_advances_funds', {
  id: varchar('id', {length:64}).primaryKey(),
  storeId: varchar('store_id', {length:64}).notNull(),
  supplierId: varchar('supplier_id', {length:64}).notNull(),
  kind: varchar('kind', {length:24}).notNull(),
  currency: varchar('currency', {length:3}).notNull(),
  amount: decimal('amount', {precision:14,scale:2}).notNull(),
  effectiveDate: varchar('effective_date', {length:10}).notNull(),
  sourceReference: varchar('source_reference', {length:128}).notNull(),
  partyAdvanceId: varchar('party_advance_id', {length:64}),
  partyId: varchar('party_id', {length:64}),
  cashTransactionId: varchar('cash_transaction_id', {length:64}),
  journalEntryId: varchar('journal_entry_id', {length:64}),
  reason: text('reason').notNull(),
  userId: varchar('user_id', {length:255}).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, t => [
  uniqueIndex('xm_v2_advances_source_uq').on(t.storeId,t.supplierId,t.kind,t.currency,t.sourceReference),
  uniqueIndex('xm_v2_advances_party_uq').on(t.storeId,t.partyAdvanceId),
  index('xm_v2_advances_supplier_idx').on(t.storeId,t.supplierId,t.effectiveDate),
]);

export const advancesEvents = mysqlTable('xm_v2_advances_events', {
  id: varchar('id', {length:64}).primaryKey(),
  storeId: varchar('store_id', {length:64}).notNull(),
  supplierId: varchar('supplier_id', {length:64}).notNull(),
  fundId: varchar('fund_id', {length:64}).notNull(),
  kind: varchar('kind', {length:24}).notNull(),
  currency: varchar('currency', {length:3}).notNull(),
  amount: decimal('amount', {precision:14,scale:2}).notNull(),
  effectiveDate: varchar('effective_date', {length:10}).notNull(),
  reversalOf: varchar('reversal_of', {length:64}),
  cashTransactionId: varchar('cash_transaction_id', {length:64}),
  journalEntryId: varchar('journal_entry_id', {length:64}),
  reason: text('reason').notNull(),
  userId: varchar('user_id', {length:255}).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, t => [
  uniqueIndex('xm_v2_advances_reversal_uq').on(t.storeId,t.reversalOf),
  index('xm_v2_advances_fund_idx').on(t.storeId,t.fundId,t.effectiveDate),
]);

export const advancesAllocations = mysqlTable('xm_v2_advances_allocations', {
  id: varchar('id', {length:64}).primaryKey(),
  storeId: varchar('store_id', {length:64}).notNull(),
  supplierId: varchar('supplier_id', {length:64}).notNull(),
  fundId: varchar('fund_id', {length:64}).notNull(),
  eventId: varchar('event_id', {length:64}).notNull(),
  purchaseId: varchar('purchase_id', {length:64}).notNull(),
  paymentId: varchar('payment_id', {length:64}).notNull(),
  currency: varchar('currency', {length:3}).notNull(),
  amount: decimal('amount', {precision:14,scale:2}).notNull(),
}, t => [
  uniqueIndex('xm_v2_advances_invoice_event_uq').on(t.storeId,t.eventId,t.purchaseId),
  uniqueIndex('xm_v2_advances_payment_uq').on(t.storeId,t.paymentId),
  index('xm_v2_advances_invoice_idx').on(t.storeId,t.purchaseId),
]);
