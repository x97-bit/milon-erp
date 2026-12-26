import { mysqlTable, varchar, text, int, decimal, timestamp, index, uniqueIndex } from 'drizzle-orm/mysql-core';

export const preturnDocuments = mysqlTable('xm_v2_preturn_documents', {
  id: varchar('id', { length: 64 }).primaryKey(), storeId: varchar('store_id', { length: 64 }).notNull(),
  supplierId: varchar('supplier_id', { length: 64 }).notNull(), purchaseId: varchar('purchase_id', { length: 64 }).notNull(),
  effectiveDate: varchar('effective_date', { length: 10 }).notNull(), currency: varchar('currency', { length: 3 }).notNull(),
  quantity: int('quantity').notNull(), supplierUnits: decimal('supplier_units', { precision: 20, scale: 0 }).notNull(),
  inventoryCostIqd: decimal('inventory_cost_iqd', { precision: 20, scale: 0 }).notNull(),
  reduceUnits: decimal('reduce_units', { precision: 20, scale: 0 }).notNull(), refundUnits: decimal('refund_units', { precision: 20, scale: 0 }).notNull(),
  futureUnits: decimal('future_units', { precision: 20, scale: 0 }).notNull(), status: varchar('status', { length: 20 }).notNull(),
  supplierReference: varchar('supplier_reference', { length: 120 }).notNull(), reason: text('reason').notNull(),
  snapshotJson: text('snapshot_json').notNull(), actorId: varchar('actor_id', { length: 255 }).notNull(),
  cashId: varchar('cash_id', { length: 64 }), journalId: varchar('journal_id', { length: 64 }), settlementDate: varchar('settlement_date', { length: 10 }),
  reversalId: varchar('reversal_id', { length: 64 }), reversalDate: varchar('reversal_date', { length: 10 }), reversalReason: text('reversal_reason'),
  reversalActor: varchar('reversal_actor', { length: 255 }), reversalCashId: varchar('reversal_cash_id', { length: 64 }), reversalJournalId: varchar('reversal_journal_id', { length: 64 }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, t => [index('xm_v2_preturn_documents_source').on(t.storeId, t.purchaseId), index('xm_v2_preturn_documents_party').on(t.storeId, t.supplierId, t.effectiveDate)]);

export const preturnLines = mysqlTable('xm_v2_preturn_lines', {
  id: varchar('id', { length: 64 }).primaryKey(), storeId: varchar('store_id', { length: 64 }).notNull(), documentId: varchar('document_id', { length: 64 }).notNull(),
  purchaseId: varchar('purchase_id', { length: 64 }).notNull(), inventoryId: varchar('inventory_id', { length: 64 }).notNull(), quantity: int('quantity').notNull(),
  supplierUnits: decimal('supplier_units', { precision: 20, scale: 0 }).notNull(), inventoryCostIqd: decimal('inventory_cost_iqd', { precision: 20, scale: 0 }).notNull(),
  identityJson: text('identity_json').notNull(), movementId: varchar('movement_id', { length: 64 }).notNull(), reversalMovementId: varchar('reversal_movement_id', { length: 64 }),
}, t => [uniqueIndex('xm_v2_preturn_lines_doc_inventory').on(t.storeId, t.documentId, t.inventoryId)]);

export const preturnCredits = mysqlTable('xm_v2_preturn_credits', {
  id: varchar('id', { length: 64 }).primaryKey(), storeId: varchar('store_id', { length: 64 }).notNull(), supplierId: varchar('supplier_id', { length: 64 }).notNull(),
  documentId: varchar('document_id', { length: 64 }).notNull(), currency: varchar('currency', { length: 3 }).notNull(),
  totalUnits: decimal('total_units', { precision: 20, scale: 0 }).notNull(), allocatedUnits: decimal('allocated_units', { precision: 20, scale: 0 }).default('0').notNull(),
  status: varchar('status', { length: 20 }).default('active').notNull(),
}, t => [uniqueIndex('xm_v2_preturn_credits_doc').on(t.storeId, t.documentId), index('xm_v2_preturn_credits_party').on(t.storeId, t.supplierId)]);

export const preturnAllocations = mysqlTable('xm_v2_preturn_allocations', {
  id: varchar('id', { length: 64 }).primaryKey(), storeId: varchar('store_id', { length: 64 }).notNull(), creditId: varchar('credit_id', { length: 64 }).notNull(),
  purchaseId: varchar('purchase_id', { length: 64 }).notNull(), units: decimal('units', { precision: 20, scale: 0 }).notNull(),
  effectiveDate: varchar('effective_date', { length: 10 }).notNull(), actorId: varchar('actor_id', { length: 255 }).notNull(),
  journalId: varchar('journal_id', { length: 64 }).notNull(), reversalId: varchar('reversal_id', { length: 64 }), reversalDate: varchar('reversal_date', { length: 10 }), reversalReason: text('reversal_reason'),
}, t => [index('xm_v2_preturn_allocations_credit').on(t.storeId, t.creditId)]);

export const preturnEntries = mysqlTable('xm_v2_preturn_entries', {
  id: varchar('id', { length: 64 }).primaryKey(), storeId: varchar('store_id', { length: 64 }).notNull(), postingId: varchar('posting_id', { length: 64 }).notNull(),
  account: varchar('account', { length: 40 }).notNull(), currency: varchar('currency', { length: 3 }).notNull(),
  debitUnits: decimal('debit_units', { precision: 20, scale: 0 }).notNull(), creditUnits: decimal('credit_units', { precision: 20, scale: 0 }).notNull(),
  effectiveDate: varchar('effective_date', { length: 10 }).notNull(), reversalOf: varchar('reversal_of', { length: 64 }),
}, t => [index('xm_v2_preturn_entries_posting').on(t.storeId, t.postingId)]);
