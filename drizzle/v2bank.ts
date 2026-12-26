import { mysqlTable, varchar, decimal, text, timestamp, index, uniqueIndex } from 'drizzle-orm/mysql-core';

export const bankAccounts = mysqlTable('xm_v2_bank_accounts', {
  id: varchar('id', {length:64}).primaryKey(),
  storeId: varchar('store_id', {length:64}).notNull(),
  name: varchar('name', {length:120}).notNull(),
  kind: varchar('kind', {length:16}).notNull(),
  currency: varchar('currency', {length:3}).notNull(),
  openingAmount: decimal('opening_amount', {precision:14,scale:2}).notNull(),
  openingDate: varchar('opening_date', {length:10}).notNull(),
  openingReference: varchar('opening_reference', {length:100}).notNull(),
  overdraftPolicy: varchar('overdraft_policy', {length:16}).notNull().default('forbid'),
  approvedBy: varchar('approved_by', {length:255}).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, t => [uniqueIndex('xm_v2_bank_account_name_uq').on(t.storeId,t.name), index('xm_v2_bank_account_store_idx').on(t.storeId)]);

export const bankOperations = mysqlTable('xm_v2_bank_operations', {
  id: varchar('id', {length:64}).primaryKey(),
  storeId: varchar('store_id', {length:64}).notNull(),
  kind: varchar('kind', {length:32}).notNull(),
  currency: varchar('currency', {length:3}).notNull(),
  amount: decimal('amount', {precision:14,scale:2}).notNull(),
  effectiveDate: varchar('effective_date', {length:10}).notNull(),
  reference: varchar('reference', {length:100}).notNull(),
  sourceType: varchar('source_type', {length:32}).notNull(),
  sourceId: varchar('source_id', {length:64}).notNull(),
  journalEntryId: varchar('journal_entry_id', {length:64}).notNull(),
  reversalOf: varchar('reversal_of', {length:64}),
  reason: text('reason').notNull(),
  actorId: varchar('actor_id', {length:255}).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, t => [uniqueIndex('xm_v2_bank_reference_uq').on(t.storeId,t.reference), uniqueIndex('xm_v2_bank_source_uq').on(t.storeId,t.sourceType,t.sourceId), uniqueIndex('xm_v2_bank_reversal_uq').on(t.storeId,t.reversalOf), index('xm_v2_bank_operation_date_idx').on(t.storeId,t.effectiveDate)]);

export const bankMovements = mysqlTable('xm_v2_bank_movements', {
  id: varchar('id', {length:64}).primaryKey(),
  storeId: varchar('store_id', {length:64}).notNull(),
  accountId: varchar('account_id', {length:64}).notNull(),
  operationId: varchar('operation_id', {length:64}).notNull(),
  signedAmount: decimal('signed_amount', {precision:14,scale:2}).notNull(),
  effectiveDate: varchar('effective_date', {length:10}).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, t => [uniqueIndex('xm_v2_bank_leg_uq').on(t.storeId,t.operationId,t.accountId), index('xm_v2_bank_movement_account_idx').on(t.storeId,t.accountId,t.effectiveDate)]);

export const bankReconciliations = mysqlTable('xm_v2_bank_reconciliations', {
  id: varchar('id', {length:64}).primaryKey(),
  storeId: varchar('store_id', {length:64}).notNull(),
  accountId: varchar('account_id', {length:64}).notNull(),
  dateFrom: varchar('date_from', {length:10}).notNull(),
  dateTo: varchar('date_to', {length:10}).notNull(),
  statementReference: varchar('statement_reference', {length:100}).notNull(),
  statementOpening: decimal('statement_opening', {precision:14,scale:2}).notNull(),
  statementClosing: decimal('statement_closing', {precision:14,scale:2}).notNull(),
  statementLines: text('statement_lines').notNull(),
  result: text('result').notNull(),
  actorId: varchar('actor_id', {length:255}).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, t => [uniqueIndex('xm_v2_bank_statement_uq').on(t.storeId,t.accountId,t.statementReference), index('xm_v2_bank_review_account_idx').on(t.storeId,t.accountId,t.dateTo)]);
