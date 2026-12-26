import { mysqlTable, varchar, text, timestamp, uniqueIndex, index } from 'drizzle-orm/mysql-core';

export const ledgerConfigs = mysqlTable('xm_v2_ledger_configs', {
  storeId: varchar('store_id', {length:64}).primaryKey(),
  mode: varchar('mode', {length:16}).notNull(),
  cutoverDate: varchar('cutover_date', {length:10}).notNull(),
  policyRef: varchar('policy_ref', {length:255}).notNull(),
  approvedBy: varchar('approved_by', {length:255}).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});
export const ledgerAccounts = mysqlTable('xm_v2_ledger_accounts', {
  id: varchar('id', {length:128}).primaryKey(), storeId: varchar('store_id', {length:64}).notNull(),
  code: varchar('code', {length:64}).notNull(), name: varchar('name', {length:255}).notNull(),
  category: varchar('category', {length:24}).notNull(), currency: varchar('currency', {length:3}).notNull(),
  control: varchar('control', {length:64}).notNull(), approvalRef: varchar('approval_ref', {length:255}).notNull(),
}, t=>[uniqueIndex('xm_v2_ledger_account_code_uq').on(t.storeId,t.code,t.currency)]);
export const ledgerMappings = mysqlTable('xm_v2_ledger_mappings', {
  id: varchar('id', {length:128}).primaryKey(), storeId: varchar('store_id', {length:64}).notNull(),
  eventKey: varchar('event_key', {length:100}).notNull(), currency: varchar('currency', {length:3}).notNull(),
  debitAccountId: varchar('debit_account_id', {length:128}).notNull(), creditAccountId: varchar('credit_account_id', {length:128}).notNull(),
  approvalRef: varchar('approval_ref', {length:255}).notNull(),
}, t=>[uniqueIndex('xm_v2_ledger_mapping_uq').on(t.storeId,t.eventKey,t.currency)]);
export const ledgerEntries = mysqlTable('xm_v2_ledger_entries', {
  id: varchar('id', {length:128}).primaryKey(), storeId: varchar('store_id', {length:64}).notNull(),
  sourceType: varchar('source_type', {length:40}).notNull(), sourceId: varchar('source_id', {length:128}).notNull(),
  sourceFingerprint: varchar('source_fingerprint', {length:64}).notNull(), effectiveDate: varchar('effective_date', {length:10}).notNull(),
  periodId: varchar('period_id', {length:64}).notNull(), kind: varchar('kind', {length:40}).notNull(),
  reversalOf: varchar('reversal_of', {length:128}), sourceSnapshot: text('source_snapshot').notNull(),
  approvalRef: varchar('approval_ref', {length:255}).notNull(), postedBy: varchar('posted_by', {length:255}).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
},t=>[uniqueIndex('xm_v2_ledger_source_uq').on(t.storeId,t.sourceType,t.sourceId),uniqueIndex('xm_v2_ledger_reversal_uq').on(t.storeId,t.reversalOf),index('xm_v2_ledger_date_idx').on(t.storeId,t.effectiveDate)]);
export const ledgerLines = mysqlTable('xm_v2_ledger_lines', {
  id: varchar('id', {length:128}).primaryKey(), storeId: varchar('store_id', {length:64}).notNull(),
  entryId: varchar('entry_id', {length:128}).notNull(), accountId: varchar('account_id', {length:128}).notNull(),
  currency: varchar('currency', {length:3}).notNull(), debitMinor: varchar('debit_minor', {length:30}).notNull(), creditMinor: varchar('credit_minor', {length:30}).notNull(),
  sourceRowRef: varchar('source_row_ref', {length:255}).notNull(), mappingSnapshot: text('mapping_snapshot').notNull(),
  reversesLineId: varchar('reverses_line_id', {length:128}),
},t=>[index('xm_v2_ledger_line_entry_idx').on(t.storeId,t.entryId),index('xm_v2_ledger_line_account_idx').on(t.storeId,t.accountId)]);
