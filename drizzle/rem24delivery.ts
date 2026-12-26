import { mysqlTable, varchar, int, text, timestamp, index, uniqueIndex } from "drizzle-orm/mysql-core";

// Additive only. Historical sales/fees/aggregate settlements are never backfilled.
export const deliveryFees = mysqlTable("xm_delivery_fees", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  settlementId: varchar("settlement_id", { length: 64 }).notNull(),
  companyId: varchar("company_id", { length: 64 }).notNull(),
  feeDinar: int("fee_dinar").notNull(),
  feeReason: text("fee_reason").notNull(),
  expenseId: varchar("expense_id", { length: 64 }).notNull(),
  journalEntryId: varchar("journal_entry_id", { length: 64 }).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, t => [uniqueIndex("xm_delivery_fee_settlement").on(t.storeId, t.settlementId)]);

export const deliveryShipments = mysqlTable("xm_delivery_shipments", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  saleId: varchar("sale_id", { length: 64 }).notNull(),
  companyId: varchar("company_id", { length: 64 }).notNull(),
  state: varchar("state", { length: 30 }).notNull(),
  eventDate: varchar("event_date", { length: 10 }).notNull(),
  expectedDinar: int("expected_dinar").notNull(),
  collectedDinar: int("collected_dinar").notNull().default(0),
  settledDinar: int("settled_dinar").notNull().default(0),
  version: int("version").notNull().default(1),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, t => [uniqueIndex("xm_delivery_shipment_sale").on(t.storeId, t.saleId), index("xm_delivery_shipment_company").on(t.storeId, t.companyId)]);

export const deliveryShipmentEvents = mysqlTable("xm_delivery_shipment_events", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  shipmentId: varchar("shipment_id", { length: 64 }).notNull(),
  fromState: varchar("from_state", { length: 30 }),
  toState: varchar("to_state", { length: 30 }).notNull(),
  version: int("version").notNull(),
  eventDate: varchar("event_date", { length: 10 }).notNull(),
  collectedDinar: int("collected_dinar").notNull().default(0),
  reason: text("reason").notNull(),
  actorId: varchar("actor_id", { length: 255 }).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, t => [index("xm_delivery_shipment_history").on(t.storeId, t.shipmentId)]);

export const deliveryAllocations = mysqlTable("xm_delivery_allocations", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  settlementId: varchar("settlement_id", { length: 64 }).notNull(),
  shipmentId: varchar("shipment_id", { length: 64 }).notNull(),
  amountDinar: int("amount_dinar").notNull(),
}, t => [uniqueIndex("xm_delivery_allocation_shipment").on(t.storeId, t.settlementId, t.shipmentId)]);
