import { mysqlTable, varchar, int, text, timestamp, uniqueIndex, decimal } from 'drizzle-orm/mysql-core';

export const stockOpenings = mysqlTable('xm_v2_stock_openings', {
  id: varchar('id', {length:64}).primaryKey(),
  storeId: varchar('store_id', {length:64}).notNull(),
  identity: varchar('identity', {length:128}).notNull(),
  businessDate: varchar('business_date', {length:10}).notNull(),
  actorId: varchar('actor_id', {length:255}).notNull(),
  reason: text('reason').notNull(),
  snapshot: text('snapshot_json').notNull(),
  baseline: text('baseline_json').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, t=>[uniqueIndex('xm_v2_stock_opening_scope').on(t.storeId,t.identity)]);

export const stockEvents = mysqlTable('xm_v2_stock_events', {
  id: varchar('id', {length:64}).primaryKey(),
  storeId: varchar('store_id', {length:64}).notNull(),
  identity: varchar('identity', {length:128}).notNull(),
  sourceKey: varchar('source_key', {length:160}).notNull(),
  sourceType: varchar('source_type', {length:60}).notNull(),
  sourceDocument: varchar('source_document', {length:128}).notNull(),
  businessDate: varchar('business_date', {length:10}).notNull(),
  ownedDelta: int('owned_delta').notNull(),
  physicalDelta: int('physical_delta').notNull(),
  reservedDelta: int('reserved_delta').notNull(),
  valueDelta: decimal('value_delta', {precision:24,scale:0}).notNull(),
  maintenanceDelta: decimal('maintenance_delta', {precision:24,scale:0}).notNull().default('0'),
  evidence: text('evidence_json').notNull(),
  reversalOf: varchar('reversal_of', {length:64}),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, t=>[uniqueIndex('xm_v2_stock_event_scope').on(t.storeId,t.sourceKey)]);

export const stockLinks = mysqlTable('xm_v2_stock_links', {
  id: varchar('id', {length:64}).primaryKey(),
  storeId: varchar('store_id', {length:64}).notNull(),
  legacyId: varchar('legacy_id', {length:64}).notNull(),
  inventoryId: varchar('inventory_id', {length:64}).notNull(),
  mode: varchar('mode', {length:30}).notNull(),
  businessDate: varchar('business_date', {length:10}).notNull(),
  actorId: varchar('actor_id', {length:255}).notNull(),
  reason: text('reason').notNull(),
  snapshot: text('snapshot_json').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, t=>[uniqueIndex('xm_v2_stock_link_scope').on(t.storeId,t.legacyId)]);

export const stockWriteOffs = mysqlTable('xm_v2_stock_writeoffs', {
  id: varchar('id', {length:64}).primaryKey(),
  storeId: varchar('store_id', {length:64}).notNull(),
  inventoryId: varchar('inventory_id', {length:64}).notNull(),
  businessDate: varchar('business_date', {length:10}).notNull(),
  actorId: varchar('actor_id', {length:255}).notNull(),
  reason: text('reason').notNull(),
  snapshot: text('snapshot_json').notNull(),
  movementId: varchar('movement_id', {length:64}).notNull(),
  reversalId: varchar('reversal_id', {length:64}),
  reversalDate: varchar('reversal_date', {length:10}),
  reversalReason: text('reversal_reason'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, t=>[uniqueIndex('xm_v2_stock_writeoff_movement').on(t.storeId,t.movementId)]);
