import { mysqlTable, varchar, int, decimal, text, timestamp, uniqueIndex, index } from "drizzle-orm/mysql-core";

/** Append-only postings. Deliberately no FK to mutable/deletable operational inventory. */
export const rem24InventoryLedger = mysqlTable("xm_inventory_ledger", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  inventoryIdentity: varchar("inventory_identity", { length: 128 }).notNull(),
  postingId: varchar("posting_id", { length: 64 }).notNull(),
  eventType: varchar("event_type", { length: 40 }).notNull(),
  trackingType: varchar("tracking_type", { length: 20 }).notNull(),
  signedDelta: int("signed_delta").notNull(),
  ownershipDelta: int("ownership_delta").notNull(),
  physicalDelta: int("physical_delta").notNull(),
  reservationDelta: int("reservation_delta").notNull().default(0),
  quantityBefore: int("quantity_before").notNull(),
  quantityAfter: int("quantity_after").notNull(),
  unitCostDinar: int("unit_cost_dinar").notNull(),
  valuationDeltaDinar: decimal("valuation_delta_dinar", { precision: 24, scale: 0 }).notNull(),
  currency: varchar("currency", { length: 3 }).notNull().default("IQD"),
  sourceType: varchar("source_type", { length: 40 }).notNull(),
  sourceDocument: varchar("source_document", { length: 128 }).notNull(),
  businessDate: varchar("business_date", { length: 10 }).notNull(),
  reversalOf: varchar("reversal_of", { length: 64 }),
  actorId: varchar("actor_id", { length: 255 }).notNull(),
  snapshot: text("snapshot_json").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, t => [uniqueIndex("xm_stock_posting_scope").on(t.storeId, t.postingId), index("xm_stock_identity_date").on(t.storeId, t.inventoryIdentity, t.businessDate)]);

/** Explicit operator-approved identity reconciliation, never name-based merging. */
export const rem24AccessoryReconciliations = mysqlTable("xm_accessory_reconciliations", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  legacyId: varchar("legacy_id", { length: 64 }).notNull(),
  inventoryId: varchar("inventory_id", { length: 64 }).notNull(),
  mode: varchar("mode", { length: 30 }).notNull(),
  quantity: int("quantity").notNull(),
  actorId: varchar("actor_id", { length: 255 }).notNull(),
  snapshot: text("snapshot_json").notNull(),
  reason: text("reason").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, t => [uniqueIndex("xm_accessory_reconcile_identity").on(t.storeId, t.legacyId)]);
