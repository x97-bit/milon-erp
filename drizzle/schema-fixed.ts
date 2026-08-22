import { mysqlTable, varchar, int, decimal, text, timestamp, boolean } from "drizzle-orm/mysql-core";

// Suppliers table
export const suppliers = mysqlTable("suppliers", {
  id: varchar("id", { length: 64 }).primaryKey(),
  name: varchar("name", { length: 255 }).notNull(),
  phone: varchar("phone", { length: 50 }),
  email: varchar("email", { length: 255 }),
  address: text("address"),
  notes: text("notes"),
  // Preferred currency for this supplier (USD or IQD)
  preferredCurrency: varchar("preferred_currency", { length: 10 }).default("USD"),
  // Balance tracking - stored in preferred currency
  balanceUSD: decimal("balance_usd", { precision: 12, scale: 2 }).default("0"),
  balanceIQD: int("balance_iqd").default(0),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull(),
});

// Supplier Purchases - SINGLE SOURCE OF TRUTH for item tracking
// Status field tracks the item location throughout its lifecycle
export const supplierPurchases = mysqlTable("supplier_purchases", {
  id: varchar("id", { length: 64 }).primaryKey(),
  supplierId: varchar("supplier_id", { length: 64 }).notNull(),
  purchaseDate: varchar("purchase_date", { length: 10 }).notNull(),
  model: varchar("model", { length: 255 }).notNull(),
  color: varchar("color", { length: 100 }).notNull(),
  imei: varchar("imei", { length: 50 }).notNull().unique(),
  storage: varchar("storage", { length: 50 }),
  // Currency used for this purchase (USD or IQD)
  purchaseCurrency: varchar("purchase_currency", { length: 10 }).default("USD").notNull(),
  // Price in original currency (the currency used for purchase)
  priceOriginal: decimal("price_original", { precision: 12, scale: 2 }).notNull(),
  // Legacy field - price in USD (kept for backward compatibility)
  priceUSD: decimal("price_usd", { precision: 10, scale: 2 }),
  // Exchange rate at time of purchase (1 USD = X IQD)
  exchangeRateAtPurchase: decimal("exchange_rate_at_purchase", { precision: 10, scale: 2 }).default("1480"),
  // Calculated price in IQD for profit calculations
  priceIQD: int("price_iqd").default(0),
  // CRITICAL: Single status field tracks item location
  // Values: pending_maintenance -> in_maintenance -> ready_for_stock -> in_inventory -> sold
  status: varchar("status", { length: 30 }).default("pending_maintenance").notNull(),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Supplier Payments - payments made to suppliers (supports USD or IQD)
export const supplierPayments = mysqlTable("supplier_payments", {
  id: varchar("id", { length: 64 }).primaryKey(),
  supplierId: varchar("supplier_id", { length: 64 }).notNull(),
  paymentDate: varchar("payment_date", { length: 10 }).notNull(),
  // Currency of payment (USD or IQD)
  paymentCurrency: varchar("payment_currency", { length: 10 }).default("USD").notNull(),
  // Amount in original currency
  amountOriginal: decimal("amount_original", { precision: 12, scale: 2 }).notNull(),
  // Legacy field - amount in USD (kept for backward compatibility)
  amountUSD: decimal("amount_usd", { precision: 10, scale: 2 }),
  // Exchange rate at time of payment (for tracking exchange rate differences)
  exchangeRateAtPayment: decimal("exchange_rate_at_payment", { precision: 10, scale: 2 }).default("1480"),
  // Exchange rate difference (profit/loss from rate change) - in IQD
  exchangeRateDifference: int("exchange_rate_difference").default(0),
  paymentMethod: varchar("payment_method", { length: 50 }), // cash, bank_transfer, etc.
  reference: varchar("reference", { length: 100 }), // receipt number, transfer ref, etc.
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Maintenance records - costs and details for items in maintenance
// Links to supplierPurchases.id (NOT inventory.id)
// Item location is tracked via supplierPurchases.status = "in_maintenance"
export const maintenance = mysqlTable("maintenance", {
  id: varchar("id", { length: 64 }).primaryKey(),
  purchaseId: varchar("purchase_id", { length: 64 }).notNull(), // links to supplier_purchases
  maintenanceDate: varchar("maintenance_date", { length: 10 }).notNull(),
  description: text("description"),
  costDinar: int("cost_dinar").default(0).notNull(),
  // Status: pending, in_progress, completed
  status: varchar("status", { length: 20 }).default("pending").notNull(),
  technicianName: varchar("technician_name", { length: 100 }),
  notes: text("notes"),
  completedAt: timestamp("completed_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Inventory table - DEPRECATED
// Use supplierPurchases.status instead for tracking item location
// This table is kept for backward compatibility but should not be used for new items
export const inventory = mysqlTable("inventory", {
  id: varchar("id", { length: 64 }).primaryKey(),
  purchaseId: varchar("purchase_id", { length: 64 }), // links to supplier_purchases
  model: varchar("model", { length: 255 }).notNull(),
  color: varchar("color", { length: 100 }).notNull(),
  imei: varchar("imei", { length: 50 }).notNull().unique(),
  storage: varchar("storage", { length: 50 }),
  supplierId: varchar("supplier_id", { length: 64 }),
  // Purchase currency tracking
  purchaseCurrency: varchar("purchase_currency", { length: 10 }).default("USD"),
  exchangeRateAtPurchase: decimal("exchange_rate_at_purchase", { precision: 10, scale: 2 }).default("1480"),
  // Costs in original currency
  purchasePriceOriginal: decimal("purchase_price_original", { precision: 12, scale: 2 }).default("0"),
  // Legacy fields (kept for backward compatibility)
  purchasePriceUSD: decimal("purchase_price_usd", { precision: 10, scale: 2 }).default("0"),
  purchasePriceDinar: int("purchase_price_dinar").default(0),
  maintenanceCostDinar: int("maintenance_cost_dinar").default(0),
  partsCost: int("parts_cost").default(0),
  laborCost: int("labor_cost").default(0),
  // Total cost in IQD for profit calculations
  totalCostDinar: int("total_cost_dinar").default(0),
  // Status: available, reserved, sold
  status: varchar("status", { length: 20 }).default("available").notNull(),
  // Item condition: new, needs_maintenance, in_maintenance, ready
  itemStatus: varchar("item_status", { length: 30 }).default("new"),
  saleId: varchar("sold_to_sale_id", { length: 64 }),
  purchaseDate: varchar("purchase_date", { length: 10 }),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Sales table
export const sales = mysqlTable("sales", {
  id: varchar("id", { length: 64 }).primaryKey(),
  userId: int("userId").notNull().default(1),
  sellerName: text("sellerName").notNull(),
  customerName: text("customerName").notNull(),
  customerPhone: varchar("customerPhone", { length: 20 }),
  saleDate: varchar("saleDate", { length: 10 }).notNull(),
  invoiceNumber: varchar("invoiceNumber", { length: 20 }).notNull().unique(),
  warrantyDays: int("warrantyDays").default(0),
  warrantyNotes: text("warrantyNotes"),
  totalPriceDinar: int("totalPriceDinar").default(0),
  totalPriceUSD: int("totalPriceUSD").default(0),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull(),
});

// Sale items table
export const saleItems = mysqlTable("sale_items", {
  id: varchar("id", { length: 64 }).primaryKey(),
  saleId: varchar("sale_id", { length: 64 }).notNull(),
  inventoryId: varchar("inventory_id", { length: 64 }),
  model: varchar("model", { length: 255 }).notNull(),
  color: varchar("color", { length: 100 }).notNull(),
  imei: varchar("imei", { length: 50 }).notNull(),
  storage: varchar("storage", { length: 50 }),
  priceDinar: int("price_dinar").default(0),
  priceUSD: int("price_usd").default(0),
  // Purchase cost tracking for profit calculation
  purchaseCostDinar: int("purchase_cost_dinar").default(0),
  status: varchar("status", { length: 20 }).default("sold").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Returns table
export const returns = mysqlTable("returns", {
  id: varchar("id", { length: 64 }).primaryKey(),
  saleId: varchar("saleId", { length: 64 }).notNull(),
  saleItemId: varchar("saleItemId", { length: 64 }).notNull(),
  returnDate: varchar("returnDate", { length: 10 }).notNull(),
  reason: text("reason"),
  refundAmountDinar: int("refundAmountDinar").default(0),
  refundAmountUSD: int("refundAmountUSD").default(0),
  status: varchar("status", { length: 20 }).default("completed").notNull(),
  notes: text("notes"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull(),
});

// Exchanges table
export const exchanges = mysqlTable("exchanges", {
  id: varchar("id", { length: 64 }).primaryKey(),
  saleId: varchar("saleId", { length: 64 }).notNull(),
  originalItemId: varchar("originalItemId", { length: 64 }).notNull(),
  newItemId: varchar("newItemId", { length: 64 }),
  exchangeDate: varchar("exchangeDate", { length: 10 }).notNull(),
  reason: text("reason"),
  priceDifferenceDinar: int("priceDifferenceDinar").default(0),
  priceDifferenceUSD: int("priceDifferenceUSD").default(0),
  status: varchar("status", { length: 20 }).default("completed").notNull(),
  notes: text("notes"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull(),
});

// External Maintenance - repairs for external customers (profit center)
export const externalMaintenance = mysqlTable("external_maintenance", {
  id: varchar("id", { length: 64 }).primaryKey(),
  // Customer info
  customerName: varchar("customer_name", { length: 255 }).notNull(),
  customerPhone: varchar("customer_phone", { length: 50 }),
  // Device info
  deviceModel: varchar("device_model", { length: 255 }).notNull(),
  deviceColor: varchar("device_color", { length: 100 }),
  deviceImei: varchar("device_imei", { length: 50 }),
  issueDescription: text("issue_description"),
  // Dates
  receivedDate: varchar("received_date", { length: 10 }).notNull(),
  completedDate: varchar("completed_date", { length: 10 }),
  // Costs (what we pay)
  partsCost: int("parts_cost").default(0),
  laborCost: int("labor_cost").default(0),
  // Revenue (what customer pays)
  chargeAmount: int("charge_amount").default(0),
  // Profit = chargeAmount - (partsCost + laborCost)
  // Status: received, in_progress, completed, delivered
  status: varchar("status", { length: 20 }).default("received").notNull(),
  technicianName: varchar("technician_name", { length: 100 }),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Exchange Rate History - track exchange rates over time
export const exchangeRateHistory = mysqlTable("exchange_rate_history", {
  id: varchar("id", { length: 64 }).primaryKey(),
  date: varchar("date", { length: 10 }).notNull(),
  rate: decimal("rate", { precision: 10, scale: 2 }).notNull(), // 1 USD = X IQD
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Settings table
export const settings = mysqlTable("settings", {
  id: varchar("id", { length: 64 }).primaryKey(),
  key: varchar("key", { length: 100 }).notNull().unique(),
  value: text("value"),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Types for TypeScript
export type Supplier = typeof suppliers.$inferSelect;
export type NewSupplier = typeof suppliers.$inferInsert;

export type SupplierPurchase = typeof supplierPurchases.$inferSelect;
export type NewSupplierPurchase = typeof supplierPurchases.$inferInsert;

export type SupplierPayment = typeof supplierPayments.$inferSelect;
export type NewSupplierPayment = typeof supplierPayments.$inferInsert;

export type Maintenance = typeof maintenance.$inferSelect;
export type NewMaintenance = typeof maintenance.$inferInsert;

export type InventoryItem = typeof inventory.$inferSelect;
export type NewInventoryItem = typeof inventory.$inferInsert;

export type Sale = typeof sales.$inferSelect;
export type NewSale = typeof sales.$inferInsert;

export type SaleItem = typeof saleItems.$inferSelect;
export type NewSaleItem = typeof saleItems.$inferInsert;

export type Setting = typeof settings.$inferSelect;
export type NewSetting = typeof settings.$inferInsert;

export type Return = typeof returns.$inferSelect;
export type NewReturn = typeof returns.$inferInsert;

export type Exchange = typeof exchanges.$inferSelect;
export type NewExchange = typeof exchanges.$inferInsert;

export type ExternalMaintenance = typeof externalMaintenance.$inferSelect;
export type NewExternalMaintenance = typeof externalMaintenance.$inferInsert;

export type ExchangeRateHistory = typeof exchangeRateHistory.$inferSelect;
export type NewExchangeRateHistory = typeof exchangeRateHistory.$inferInsert;
