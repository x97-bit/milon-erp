import { mysqlTable, varchar, decimal, text, timestamp, index, uniqueIndex } from 'drizzle-orm/mysql-core';

export const freightDocuments = mysqlTable('xm_v2_freight_documents', {
  id: varchar('id', { length: 64 }).primaryKey(),
  storeId: varchar('store_id', { length: 64 }).notNull(),
  supplierId: varchar('supplier_id', { length: 64 }).notNull(),
  sourceRef: varchar('source_ref', { length: 160 }).notNull(),
  effectiveDate: varchar('effective_date', { length: 10 }).notNull(),
  currency: varchar('currency', { length: 3 }).notNull(),
  kind: varchar('kind', { length: 16 }).notNull(),
  reversesId: varchar('reverses_id', { length: 64 }),
  actorId: varchar('actor_id', { length: 128 }).notNull(),
  reason: varchar('reason', { length: 300 }).notNull(),
  payload: text('payload_json').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, t => [uniqueIndex('xm_v2_freight_source').on(t.storeId, t.supplierId, t.sourceRef), uniqueIndex('xm_v2_freight_reversal').on(t.storeId, t.reversesId), index('xm_v2_freight_date').on(t.storeId, t.effectiveDate)]);

export const freightAllocations = mysqlTable('xm_v2_freight_allocations', {
  id: varchar('id', { length: 64 }).primaryKey(),
  storeId: varchar('store_id', { length: 64 }).notNull(),
  documentId: varchar('document_id', { length: 64 }).notNull(),
  purchaseId: varchar('purchase_id', { length: 64 }).notNull(),
  inventoryId: varchar('inventory_id', { length: 64 }).notNull(),
  capitalizedUnits: decimal('capitalized_units', { precision: 20, scale: 0 }).notNull(),
  expenseUnits: decimal('expense_units', { precision: 20, scale: 0 }).notNull(),
  inventoryDeltaIQD: decimal('inventory_delta_iqd', { precision: 20, scale: 0 }).notNull(),
  snapshot: text('snapshot_json').notNull(),
}, t => [index('xm_v2_freight_purchase').on(t.storeId, t.purchaseId), index('xm_v2_freight_allocation_doc').on(t.storeId, t.documentId)]);

export const freightLiabilities = mysqlTable('xm_v2_freight_liabilities', {
  id: varchar('id', { length: 64 }).primaryKey(),
  storeId: varchar('store_id', { length: 64 }).notNull(),
  documentId: varchar('document_id', { length: 64 }).notNull(),
  partyId: varchar('party_id', { length: 64 }).notNull(),
  partyName: varchar('party_name', { length: 255 }).notNull(),
  partyKind: varchar('party_kind', { length: 16 }).notNull(),
  currency: varchar('currency', { length: 3 }).notNull(),
  amountUnits: decimal('amount_units', { precision: 20, scale: 0 }).notNull(),
  effectiveDate: varchar('effective_date', { length: 10 }).notNull(),
  evidenceRef: varchar('evidence_ref', { length: 160 }).notNull(),
}, t => [index('xm_v2_freight_party').on(t.storeId, t.partyId, t.currency), index('xm_v2_freight_liability_doc').on(t.storeId, t.documentId)]);
