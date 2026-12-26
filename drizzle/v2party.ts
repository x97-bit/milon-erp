import { mysqlTable, varchar, decimal, int, text, timestamp, uniqueIndex, index } from 'drizzle-orm/mysql-core';
const id = () => varchar('id', {length:64}).primaryKey();
const store = () => varchar('store_id', {length:64}).notNull();
const party = () => varchar('party_id', {length:64}).notNull();
const money = (name:string) => decimal(name,{precision:14,scale:2}).notNull();
const actor = () => varchar('user_id',{length:255}).notNull();
const date = () => varchar('effective_date',{length:10}).notNull();
const created = () => timestamp('created_at').defaultNow().notNull();
export const v2PartyVouchers = mysqlTable('xm_v2_party_vouchers', {
  id:id(), storeId:store(), partyKey:varchar('party_key',{length:128}).notNull(), partyName:varchar('party_name',{length:255}).notNull(),
  idempotencyKey:varchar('idempotency_key',{length:96}).notNull(), requestHash:varchar('request_hash',{length:64}).notNull(),
  kind:varchar('kind',{length:16}).notNull(), reversalOf:varchar('reversal_of',{length:64}), direction:varchar('direction',{length:3}).notNull(),
  currency:varchar('currency',{length:3}).notNull(), amount:money('amount'), effectiveDate:date(), description:text('description').notNull(), userId:actor(),
  sessionId:varchar('session_id',{length:64}).notNull(), cashTransactionId:varchar('cash_transaction_id',{length:64}).notNull(),
  journalEntryId:varchar('journal_entry_id',{length:64}).notNull(), journalSequence:int('journal_sequence').notNull(), createdAt:created(),
}, t=>[uniqueIndex('xm_v2_party_voucher_request').on(t.storeId,t.idempotencyKey),uniqueIndex('xm_v2_party_voucher_reversal').on(t.storeId,t.reversalOf),uniqueIndex('xm_v2_party_voucher_cash').on(t.storeId,t.cashTransactionId),uniqueIndex('xm_v2_party_voucher_journal').on(t.storeId,t.journalEntryId)]);
export const v2PartyAdvances = mysqlTable('xm_v2_party_advances', {
  id:id(),storeId:store(),partyId:party(),direction:varchar('direction',{length:3}).notNull(),currency:varchar('currency',{length:3}).notNull(),
  amount:money('amount'),remaining:money('remaining'),voucherId:varchar('voucher_id',{length:64}).notNull(),effectiveDate:date(),userId:actor(),createdAt:created(),
},t=>[uniqueIndex('xm_v2_party_advance_voucher').on(t.storeId,t.voucherId),index('xm_v2_party_advance_party').on(t.storeId,t.partyId)]);
export const v2PartySettlements = mysqlTable('xm_v2_party_settlements',{
  id:id(),storeId:store(),partyId:party(),kind:varchar('kind',{length:24}).notNull(),currency:varchar('currency',{length:3}).notNull(),amount:money('amount'),
  advanceId:varchar('advance_id',{length:64}),voucherId:varchar('voucher_id',{length:64}),reversalOf:varchar('reversal_of',{length:64}),
  effectiveDate:date(),reason:text('reason').notNull(),userId:actor(),createdAt:created(),
},t=>[uniqueIndex('xm_v2_party_settlement_reversal').on(t.storeId,t.reversalOf),index('xm_v2_party_settlement_party').on(t.storeId,t.partyId,t.effectiveDate)]);
export const v2PartyLegs = mysqlTable('xm_v2_party_legs',{
  id:id(),storeId:store(),settlementId:varchar('settlement_id',{length:64}).notNull(),sourceType:varchar('source_type',{length:24}).notNull(),
  sourceId:varchar('source_id',{length:64}).notNull(),currency:varchar('currency',{length:3}).notNull(),side:varchar('side',{length:16}).notNull(),
  amount:money('amount'),paymentId:varchar('payment_id',{length:64}).notNull(),
},t=>[uniqueIndex('xm_v2_party_leg_source').on(t.storeId,t.settlementId,t.sourceType,t.sourceId,t.currency),index('xm_v2_party_leg_parent').on(t.storeId,t.settlementId)]);
