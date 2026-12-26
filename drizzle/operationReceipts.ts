import { mysqlTable, varchar, timestamp, text, uniqueIndex } from 'drizzle-orm/mysql-core';

/** This table is part of the same transaction as the document, never a client-side lock. */
export const operationReceipts = mysqlTable('xm_operation_receipts', {
  id: varchar('id',{length:36}).primaryKey(),
  storeId: varchar('store_id',{length:128}).notNull(),
  kind: varchar('operation_type',{length:96}).notNull(),
  requestId: varchar('request_id',{length:128}).notNull(),
  actorId: varchar('actor_id',{length:128}).notNull(),
  fingerprint: varchar('fingerprint',{length:64}).notNull(),
  result: text('result_json'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, t=>[uniqueIndex('xm_operation_receipt_scope').on(t.storeId,t.kind,t.requestId)]);
