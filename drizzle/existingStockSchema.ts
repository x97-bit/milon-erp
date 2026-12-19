import { bigint, decimal, index, int, mysqlTable, text, timestamp, uniqueIndex, varchar } from "drizzle-orm/mysql-core";

/**
 * «إضافة مخزون موجود» evidence. ADDITIVE ONLY: four new tables; inventory,
 * supplier_purchases and journal_entries are not altered.
 * Production activation is the reviewed CREATE TABLE file
 * deploy/compatibility/existing_stock_20261125.sql, never a blind journal run.
 */
export const inventoryManualBatches = mysqlTable("inventory_manual_batches", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  idempotencyKey: varchar("idempotency_key", { length: 100 }).notNull(),
  contentHash: varchar("content_hash", { length: 64 }).notNull(),
  origin: varchar("origin", { length: 20 }).notNull(), // single | excel
  itemCount: int("item_count").notNull(),
  totalIqd: bigint("total_iqd", { mode: "number" }).notNull().default(0),
  totalUsd: decimal("total_usd", { precision: 14, scale: 2 }).notNull().default("0"),
  journalEntryId: varchar("journal_entry_id", { length: 64 }),
  status: varchar("status", { length: 20 }).notNull().default("active"),
  createdByUserId: varchar("created_by_user_id", { length: 255 }).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ([
  uniqueIndex("inventory_manual_batches_store_key_uq").on(table.storeId, table.idempotencyKey),
  index("inventory_manual_batches_store_hash_idx").on(table.storeId, table.contentHash, table.status),
]));

export const inventoryManualEntries = mysqlTable("inventory_manual_entries", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  batchId: varchar("batch_id", { length: 64 }).notNull(),
  purchaseId: varchar("purchase_id", { length: 64 }).notNull(),
  inventoryId: varchar("inventory_id", { length: 64 }),
  source: varchar("source", { length: 40 }).notNull(),
  reason: varchar("reason", { length: 30 }).notNull(),
  reasonNote: text("reason_note"),
  itemCondition: varchar("item_condition", { length: 30 }).notNull(),
  destination: varchar("destination", { length: 20 }).notNull(),
  productType: varchar("product_type", { length: 30 }).notNull(),
  name: varchar("name", { length: 255 }).notNull(),
  imei: varchar("imei", { length: 50 }),
  quantity: int("quantity").notNull(),
  unitCost: decimal("unit_cost", { precision: 14, scale: 2 }).notNull(),
  currency: varchar("currency", { length: 10 }).notNull(),
  totalCostIqd: bigint("total_cost_iqd", { mode: "number" }).notNull().default(0),
  totalCostUsd: decimal("total_cost_usd", { precision: 14, scale: 2 }).notNull().default("0"),
  journalEntryId: varchar("journal_entry_id", { length: 64 }),
  status: varchar("status", { length: 20 }).notNull().default("active"),
  voidReason: text("void_reason"),
  voidedAt: timestamp("voided_at"),
  voidedByUserId: varchar("voided_by_user_id", { length: 255 }),
  voidJournalEntryId: varchar("void_journal_entry_id", { length: 64 }),
  createdByUserId: varchar("created_by_user_id", { length: 255 }).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ([
  uniqueIndex("inventory_manual_entries_store_purchase_uq").on(table.storeId, table.purchaseId),
  index("inventory_manual_entries_store_created_idx").on(table.storeId, table.createdAt),
  index("inventory_manual_entries_batch_idx").on(table.batchId),
  index("inventory_manual_entries_store_source_idx").on(table.storeId, table.source, table.status),
]));

/** Append-only: the application has no update or delete path for this table. */
export const inventoryManualAudit = mysqlTable("inventory_manual_audit", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  batchId: varchar("batch_id", { length: 64 }),
  entryId: varchar("entry_id", { length: 64 }),
  action: varchar("action", { length: 20 }).notNull(),
  actorUserId: varchar("actor_user_id", { length: 255 }).notNull(),
  actorName: varchar("actor_name", { length: 255 }),
  reason: text("reason"),
  quantity: int("quantity").notNull().default(0),
  costIqd: bigint("cost_iqd", { mode: "number" }).notNull().default(0),
  costUsd: decimal("cost_usd", { precision: 14, scale: 2 }).notNull().default("0"),
  details: text("details"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ([
  index("inventory_manual_audit_store_created_idx").on(table.storeId, table.createdAt),
  index("inventory_manual_audit_entry_idx").on(table.entryId),
]));

/** Mutex rows: one per normalised IMEI, locked FOR UPDATE so two requests for one IMEI serialise. */
export const inventoryImeiLocks = mysqlTable("inventory_imei_locks", {
  imeiKey: varchar("imei_key", { length: 64 }).primaryKey(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});
