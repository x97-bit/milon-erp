import { mysqlTable, varchar, int, decimal, text, timestamp, boolean, mysqlEnum, index, uniqueIndex, bigint, double, json } from "drizzle-orm/mysql-core";

export { storeCustomers } from "./customerDirectorySchema";

// Suppliers table
export const suppliers = mysqlTable("suppliers", {
  id: varchar("id", { length: 64 }).primaryKey(),
  userId: varchar("user_id", { length: 255 }).default("admin").notNull(),
  storeId: varchar("store_id", { length: 64 }).notNull().default("default"),
  name: varchar("name", { length: 255 }).notNull(),
  phone: varchar("phone", { length: 50 }),
  email: varchar("email", { length: 255 }),
  address: text("address"),
  notes: text("notes"),
  // Preferred currency for this supplier (USD or IQD)
  preferredCurrency: varchar("preferred_currency", { length: 10 }).default("USD"),
  // Balance tracking
  balanceUSD: decimal("balance_usd", { precision: 12, scale: 2 }).default("0"),
  balanceIQD: int("balance_iqd").default(0),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull(),
}, (table) => ([
  index("suppliers_store_idx").on(table.storeId),
]));

// Supplier Purchases - items bought from suppliers (ALL types: phones, accessories, spare parts)
export const supplierPurchases = mysqlTable("supplier_purchases", {
  id: varchar("id", { length: 64 }).primaryKey(),
  userId: varchar("user_id", { length: 255 }).default("admin").notNull(),
  storeId: varchar("store_id", { length: 64 }).notNull().default("default"),
  supplierId: varchar("supplier_id", { length: 64 }).notNull(),
  purchaseDate: varchar("purchase_date", { length: 10 }).notNull(),
  // Product type: phone, accessory, spare_part, other
  productType: varchar("product_type", { length: 30 }).default("phone").notNull(),
  // Product details
  name: varchar("name", { length: 255 }).notNull(), // product name (model for phones, name for accessories)
  model: varchar("model", { length: 255 }), // kept for backward compat (same as name for phones)
  color: varchar("color", { length: 100 }),
  imei: varchar("imei", { length: 50 }), // only for phones (removed unique constraint, handled in app)
  storage: varchar("storage", { length: 50 }), // only for phones
  // Quantity - for accessories/spare parts (phones always = 1)
  quantity: int("quantity").default(1).notNull(),
  // Currency used for this purchase (USD or IQD)
  purchaseCurrency: varchar("purchase_currency", { length: 10 }).default("USD").notNull(),
  // Price per unit in original currency
  priceOriginal: decimal("price_original", { precision: 12, scale: 2 }).notNull(),
  // Legacy field - price in USD (kept for backward compatibility)
  priceUSD: decimal("price_usd", { precision: 10, scale: 2 }).default("0"),
  // Calculated price in IQD for profit calculations
  priceIQD: int("price_iqd").default(0),
  // Exchange rate at time of purchase (kept for legacy)
  exchangeRateAtPurchase: decimal("exchange_rate_at_purchase", { precision: 10, scale: 2 }).default("1480"),
  // Status: in_stock, sold, used (for spare parts used in maintenance)
  status: varchar("status", { length: 30 }).default("in_stock").notNull(),
  // Barcode/SKU for non-phone items
  barcode: varchar("barcode", { length: 100 }),
  // Product image URL
  imageUrl: text("image_url"),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ([
  index("supplier_purchases_store_supplier_idx").on(table.storeId, table.supplierId),
  index("supplier_purchases_store_date_idx").on(table.storeId, table.purchaseDate),
]));

// Supplier Payments - payments made to suppliers (supports USD or IQD)
export const supplierPayments = mysqlTable("supplier_payments", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull().default("default"),
  supplierId: varchar("supplier_id", { length: 64 }).notNull(),
  paymentDate: varchar("payment_date", { length: 10 }).notNull(),
  // Currency of payment (USD or IQD)
  paymentCurrency: varchar("payment_currency", { length: 10 }).default("USD").notNull(),
  // Amount in original currency
  amountOriginal: decimal("amount_original", { precision: 12, scale: 2 }).notNull(),
  // Legacy field
  amountUSD: decimal("amount_usd", { precision: 10, scale: 2 }),
  exchangeRateAtPayment: decimal("exchange_rate_at_payment", { precision: 10, scale: 2 }).default("1480"),
  exchangeRateDifference: int("exchange_rate_difference").default(0),
  paymentMethod: varchar("payment_method", { length: 50 }),
  reference: varchar("reference", { length: 100 }),
  cashTransactionId: varchar("cash_transaction_id", { length: 64 }),
  journalEntryId: varchar("journal_entry_id", { length: 64 }),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ([
  index("supplier_payments_store_supplier_idx").on(table.storeId, table.supplierId),
]));

// Maintenance records - internal maintenance for purchased phones
export const maintenance = mysqlTable("maintenance", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  purchaseId: varchar("purchase_id", { length: 64 }).notNull(), // links to supplier_purchases (phone)
  inventoryId: varchar("inventory_id", { length: 64 }), // populated when an existing inventory device is sent back to internal maintenance
  activePurchaseId: varchar("active_purchase_id", { length: 64 }), // equals purchaseId while active; null after completion/cancellation
  maintenanceDate: varchar("maintenance_date", { length: 10 }).notNull(),
  description: text("description"),
  costDinar: int("cost_dinar").default(0).notNull(), // labor cost
  // Status: pending, in_progress, completed
  status: varchar("status", { length: 20 }).default("pending").notNull(),
  technicianName: varchar("technician_name", { length: 100 }),
  assignedTechnicianEmployeeId: varchar("assigned_technician_employee_id", { length: 64 }),
  assignedTechnicianNameSnapshot: varchar("assigned_technician_name_snapshot", { length: 255 }),
  priority: varchar("priority", { length: 20 }).default("normal").notNull(), // low, normal, high, urgent
  startedAt: timestamp("started_at"),
  pausedAt: timestamp("paused_at"),
  totalPausedMinutes: int("total_paused_minutes").default(0).notNull(),
  laborMinutes: int("labor_minutes").default(0).notNull(),
  createdByUserId: varchar("created_by_user_id", { length: 255 }),
  createdByEmployeeId: varchar("created_by_employee_id", { length: 64 }),
  completedByUserId: varchar("completed_by_user_id", { length: 255 }),
  completedByEmployeeId: varchar("completed_by_employee_id", { length: 64 }),
  notes: text("notes"),
  completedAt: timestamp("completed_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ([
  uniqueIndex("maintenance_store_active_purchase_unique").on(table.storeId, table.activePurchaseId),
  index("maintenance_store_status_idx").on(table.storeId, table.status),
  index("maintenance_store_queue_idx").on(table.storeId, table.status, table.priority, table.assignedTechnicianEmployeeId),
  index("maintenance_inventory_idx").on(table.inventoryId),
]));

// Maintenance Parts - spare parts consumed from inventory during maintenance
export const maintenanceParts = mysqlTable("maintenance_parts", {
  id: varchar("id", { length: 64 }).primaryKey(),
  maintenanceId: varchar("maintenance_id", { length: 64 }).notNull(),
  inventoryId: varchar("inventory_id", { length: 64 }).notNull(), // links to inventory (spare_part)
  partName: varchar("part_name", { length: 255 }).notNull(),
  quantity: int("quantity").default(1).notNull(),
  costDinar: int("cost_dinar").default(0).notNull(), // cost per unit
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Unified Inventory - ALL products in the shop (phones, accessories, spare parts, everything)
export const inventory = mysqlTable("inventory", {
  id: varchar("id", { length: 64 }).primaryKey(),
  userId: varchar("user_id", { length: 255 }).default("admin").notNull(),
  storeId: varchar("store_id", { length: 64 }).notNull().default("default"),
  purchaseId: varchar("purchase_id", { length: 64 }), // links to supplier_purchases
  // Product type: phone, accessory, spare_part, other
  productType: varchar("product_type", { length: 30 }).default("phone").notNull(),
  // Product details
  name: varchar("name", { length: 255 }).notNull(), // product name
  model: varchar("model", { length: 255 }), // for backward compat (phones)
  color: varchar("color", { length: 100 }),
  imei: varchar("imei", { length: 50 }), // only for phones (removed .unique() - handled in app)
  storage: varchar("storage", { length: 50 }), // only for phones
  // Quantity tracking - phones always 1, accessories/spare parts can be > 1
  quantity: int("quantity").default(1).notNull(),
  reservedQuantity: int("reserved_quantity").default(0).notNull(),
  minQuantity: int("min_quantity").default(0), // alert threshold for low stock
  // Supplier info
  supplierId: varchar("supplier_id", { length: 64 }),
  // Purchase pricing
  purchaseCurrency: varchar("purchase_currency", { length: 10 }).default("USD"),
  purchasePricePerUnit: decimal("purchase_price_per_unit", { precision: 12, scale: 2 }).default("0"),
  // Legacy fields (kept for backward compatibility)
  purchasePriceOriginal: decimal("purchase_price_original", { precision: 12, scale: 2 }).default("0"),
  purchasePriceUSD: decimal("purchase_price_usd", { precision: 10, scale: 2 }).default("0"),
  purchasePriceDinar: int("purchase_price_dinar").default(0),
  exchangeRateAtPurchase: decimal("exchange_rate_at_purchase", { precision: 10, scale: 2 }).default("1480"),
  // Costs
  maintenanceCostDinar: int("maintenance_cost_dinar").default(0),
  partsCost: int("parts_cost").default(0),
  laborCost: int("labor_cost").default(0),
  totalCostDinar: int("total_cost_dinar").default(0),
  // Sale price (for accessories/spare parts - preset selling price)
  salePriceDinar: int("sale_price_dinar").default(0),
  salePriceUSD: int("sale_price_usd").default(0),
  // Status: in_stock, reserved, sold, used (spare parts used in maintenance)
  status: varchar("status", { length: 20 }).default("in_stock").notNull(),
  // Item condition: new, needs_maintenance, in_maintenance, ready
  itemStatus: varchar("item_status", { length: 30 }).default("new"),
  saleId: varchar("sold_to_sale_id", { length: 64 }),
  purchaseDate: varchar("purchase_date", { length: 10 }),
  // Barcode/SKU
  barcode: varchar("barcode", { length: 100 }),
  sku: varchar("sku", { length: 100 }),
  // Category for accessories/spare parts
  category: varchar("category", { length: 100 }),
  // Product image URL
  imageUrl: text("image_url"),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => ([
  index("inventory_store_status_idx").on(table.storeId, table.status),
  index("inventory_store_type_idx").on(table.storeId, table.productType),
  index("inventory_store_item_status_idx").on(table.storeId, table.itemStatus),
  // DBP-07: tenant inventory pages are ordered newest first.
  index("inventory_store_created_idx").on(table.storeId, table.createdAt),
]));

// Sales table - unified sales (phones + accessories + anything)
export const sales = mysqlTable("sales", {
  id: varchar("id", { length: 64 }).primaryKey(),
  userId: varchar("userId", { length: 255 }).default("admin").notNull(),
  performedByEmployeeId: varchar("performed_by_employee_id", { length: 64 }),
  storeId: varchar("store_id", { length: 64 }).notNull().default("default"),
  sellerName: text("sellerName").notNull(),
  customerName: text("customerName").notNull(),
  customerPhone: varchar("customerPhone", { length: 20 }),
  // Nullable provenance only; never backfill from legacy name/phone.
  customerProfileId: varchar("customer_profile_id", { length: 64 }),
  saleDate: varchar("saleDate", { length: 10 }).notNull(),
  invoiceNumber: varchar("invoiceNumber", { length: 20 }).notNull().unique(),
  warrantyDays: int("warrantyDays").default(0),
  warrantyNotes: text("warrantyNotes"),
  totalPriceDinar: int("totalPriceDinar").default(0),
  totalPriceUSD: int("totalPriceUSD").default(0),
  subtotalDinar: int("subtotalDinar").default(0), // Original total before discount
  discountType: varchar("discountType", { length: 20 }), // "percentage" or "fixed"
  discountValue: int("discountValue").default(0), // Discount value (percentage or fixed amount)
  discountAmount: int("discountAmount").default(0), // Actual discount amount in Dinar
  // Payment & Sale Type
  paymentMethod: varchar("payment_method", { length: 30 }).default("cash"), // cash, card, transfer, zain_cash, electronic
  saleType: varchar("sale_type", { length: 30 }).default("cash"), // cash, credit, installment, delivery
  // Linked records (auto-created based on saleType)
  linkedInstallmentId: varchar("linked_installment_id", { length: 64 }),
  linkedDebtId: varchar("linked_debt_id", { length: 64 }),
  linkedDeliveryId: varchar("linked_delivery_id", { length: 64 }),
  // Delivery info
  deliveryCompanyId: varchar("delivery_company_id", { length: 64 }),
  deliveryFee: int("delivery_fee").default(0),
  // Electronic payment reference
  paymentReference: varchar("payment_reference", { length: 100 }),
  // Posted sales are immutable source events. Cancellation preserves the
  // original values below and reverses operational/financial effects.
  status: varchar("status", { length: 20 }).default("posted").notNull(), // posted, voided
  voidedAt: timestamp("voided_at"),
  voidedBy: varchar("voided_by", { length: 255 }),
  voidReason: text("void_reason"),
  voidedTotalDinar: int("voided_total_dinar"),
  voidedTotalUSD: int("voided_total_usd"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull(),
}, (table) => ([
  index("sales_store_date_idx").on(table.storeId, table.saleDate),
  index("sales_store_invoice_idx").on(table.storeId, table.invoiceNumber),
  index("sales_store_status_idx").on(table.storeId, table.status),
  // DBP-07: tenant sales pages are ordered by (createdAt, id) newest first.
  index("sales_store_created_idx").on(table.storeId, table.createdAt, table.id),
  index("sales_store_profile_date_idx").on(table.storeId, table.customerProfileId, table.saleDate),
]));

// Sale items table - supports all product types
export const saleItems = mysqlTable("sale_items", {
  id: varchar("id", { length: 64 }).primaryKey(),
  userId: varchar("user_id", { length: 255 }).default("admin").notNull(),
  storeId: varchar("store_id", { length: 64 }).notNull().default("default"),
  saleId: varchar("sale_id", { length: 64 }).notNull(),
  inventoryId: varchar("inventory_id", { length: 64 }).notNull(),
  // Product type: phone, accessory, spare_part, other
  productType: varchar("product_type", { length: 30 }).default("phone").notNull(),
  // Product details
  name: varchar("name", { length: 255 }).notNull(),
  model: varchar("model", { length: 255 }),
  color: varchar("color", { length: 100 }),
  imei: varchar("imei", { length: 50 }),
  storage: varchar("storage", { length: 50 }),
  // Quantity (phones = 1, accessories can be > 1)
  quantity: int("quantity").default(1).notNull(),
  // Returned units remain traceable on the original sale item for partial-return reporting.
  returnedQuantity: int("returned_quantity").default(0).notNull(),
  // Pricing per unit
  priceDinar: int("price_dinar").default(0),
  priceUSD: int("price_usd").default(0),
  // Purchase cost tracking for profit calculation (per unit)
  purchaseCostDinar: int("purchase_cost_dinar").default(0),
  status: varchar("status", { length: 20 }).default("sold").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ([
  index("sale_items_sale_id_idx").on(table.saleId),
  index("sale_items_store_type_idx").on(table.storeId, table.productType),
]));

// Returns table
export const returns = mysqlTable("returns", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull().default("default"),
  saleId: varchar("saleId", { length: 64 }).notNull(),
  saleItemId: varchar("saleItemId", { length: 64 }).notNull(),
  returnDate: varchar("returnDate", { length: 10 }).notNull(),
  reason: text("reason"),
  refundAmountDinar: int("refundAmountDinar").default(0),
  refundAmountUSD: int("refundAmountUSD").default(0),
  quantity: int("quantity").default(1).notNull(), // how many units returned
  status: varchar("status", { length: 20 }).default("completed").notNull(),
  notes: text("notes"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull(),
}, (table) => ([
  index("returns_store_date_idx").on(table.storeId, table.returnDate),
  index("returns_sale_id_idx").on(table.saleId),
]));

// Exchanges table
export const exchanges = mysqlTable("exchanges", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull().default("default"),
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
  storeId: varchar("store_id", { length: 64 }).notNull().default("default"),
  customerName: varchar("customer_name", { length: 255 }).notNull(),
  customerPhone: varchar("customer_phone", { length: 50 }),
  // Explicit directory owner; NULL is an unassigned/legacy repair, never inferred.
  customerProfileId: varchar("customer_profile_id", { length: 64 }),
  appointmentId: varchar("appointment_id", { length: 64 }),
  businessAccountId: varchar("business_account_id", { length: 64 }),
  serviceAgreementId: varchar("service_agreement_id", { length: 64 }),
  serviceAgreementSnapshot: text("service_agreement_snapshot"),
  workflowTemplateId: varchar("workflow_template_id", { length: 64 }),
  workflowTemplateVersion: int("workflow_template_version"),
  workflowTemplateSnapshot: text("workflow_template_snapshot"),
  deviceModel: varchar("device_model", { length: 255 }).notNull(),
  deviceColor: varchar("device_color", { length: 100 }),
  deviceImei: varchar("device_imei", { length: 50 }),
  issueDescription: text("issue_description"),
  intakeScreenCondition: varchar("intake_screen_condition", { length: 30 }), // good, scratched, cracked, unknown
  intakeBodyCondition: varchar("intake_body_condition", { length: 30 }), // good, scratched, dented, damaged, unknown
  intakePowersOn: boolean("intake_powers_on"),
  intakeLiquidDamage: boolean("intake_liquid_damage").default(false).notNull(),
  intakeAccessories: text("intake_accessories"), // JSON array of received physical accessories
  intakeNotes: text("intake_notes"),
  privacyAcknowledged: boolean("privacy_acknowledged").default(false).notNull(),
  privacyAcknowledgedAt: timestamp("privacy_acknowledged_at"),
  backupConfirmed: boolean("backup_confirmed").default(false).notNull(),
  simRemovedConfirmed: boolean("sim_removed_confirmed").default(false).notNull(),
  repairModeConfirmed: boolean("repair_mode_confirmed").default(false).notNull(),
  deviceLockRemovedConfirmed: boolean("device_lock_removed_confirmed").default(false).notNull(),
  receivedDate: varchar("received_date", { length: 10 }).notNull(),
  expectedCompletionDate: varchar("expected_completion_date", { length: 10 }),
  completedDate: varchar("completed_date", { length: 10 }),
  partsCost: int("parts_cost").default(0),
  laborCost: int("labor_cost").default(0),
  chargeAmount: int("charge_amount").default(0),
  status: varchar("status", { length: 20 }).default("received").notNull(),
  qaStatus: varchar("qa_status", { length: 20 }).default("not_started").notNull(), // not_started, pending, passed, failed, overridden, legacy_passed
  qaInspectionId: varchar("qa_inspection_id", { length: 64 }),
  qaPassedAt: timestamp("qa_passed_at"),
  qaPassedByUserId: varchar("qa_passed_by_user_id", { length: 255 }),
  qaPassedByEmployeeId: varchar("qa_passed_by_employee_id", { length: 64 }),
  technicianName: varchar("technician_name", { length: 100 }),
  assignedTechnicianEmployeeId: varchar("assigned_technician_employee_id", { length: 64 }),
  assignedTechnicianNameSnapshot: varchar("assigned_technician_name_snapshot", { length: 255 }),
  priority: varchar("priority", { length: 20 }).default("normal").notNull(), // low, normal, high, urgent
  pausedAt: timestamp("paused_at"),
  totalPausedMinutes: int("total_paused_minutes").default(0).notNull(),
  laborMinutes: int("labor_minutes").default(0).notNull(),
  receivedByUserId: varchar("received_by_user_id", { length: 255 }),
  receivedByEmployeeId: varchar("received_by_employee_id", { length: 64 }),
  startedByUserId: varchar("started_by_user_id", { length: 255 }),
  startedByEmployeeId: varchar("started_by_employee_id", { length: 64 }),
  startedAt: timestamp("started_at"),
  completedByUserId: varchar("completed_by_user_id", { length: 255 }),
  completedByEmployeeId: varchar("completed_by_employee_id", { length: 64 }),
  paymentMethod: varchar("payment_method", { length: 20 }), // cash, card, credit
  // Operational effects created on delivery. The repair record remains the source event.
  linkedDebtId: varchar("linked_debt_id", { length: 64 }),
  cashTransactionId: varchar("cash_transaction_id", { length: 64 }),
  journalEntryId: varchar("journal_entry_id", { length: 64 }),
  deliveredAt: timestamp("delivered_at"),
  deliveredBy: varchar("delivered_by", { length: 255 }),
  deliveredByUserId: varchar("delivered_by_user_id", { length: 255 }),
  deliveredByEmployeeId: varchar("delivered_by_employee_id", { length: 64 }),
  cancellationReason: text("cancellation_reason"),
  cancelledAt: timestamp("cancelled_at"),
  cancelledByUserId: varchar("cancelled_by_user_id", { length: 255 }),
  cancelledByEmployeeId: varchar("cancelled_by_employee_id", { length: 64 }),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ([
  index("ext_maint_store_profile_created_idx").on(table.storeId, table.customerProfileId, table.createdAt, table.id),
  index("ext_maint_store_status_idx").on(table.storeId, table.status),
  index("ext_maint_store_queue_idx").on(table.storeId, table.status, table.priority, table.assignedTechnicianEmployeeId),
  index("ext_maint_store_completed_idx").on(table.storeId, table.completedDate),
  index("ext_maint_store_expected_completion_idx").on(table.storeId, table.expectedCompletionDate),
  index("ext_maint_store_phone_idx").on(table.storeId, table.customerPhone),
  index("ext_maint_store_business_idx").on(table.storeId, table.businessAccountId, table.status),
  index("ext_maint_store_appointment_idx").on(table.storeId, table.appointmentId),
]));

// External Maintenance Parts - spare parts used from inventory for external repairs
export const externalMaintenanceParts = mysqlTable("external_maintenance_parts", {
  id: varchar("id", { length: 64 }).primaryKey(),
  externalMaintenanceId: varchar("external_maintenance_id", { length: 64 }).notNull(),
  inventoryId: varchar("inventory_id", { length: 64 }).notNull(),
  partName: varchar("part_name", { length: 255 }).notNull(),
  quantity: int("quantity").default(1).notNull(),
  costDinar: int("cost_dinar").default(0).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Private evidence photos for customer-device repairs. Keys are never served by the public storage proxy.
export const externalMaintenancePhotos = mysqlTable("external_maintenance_photos", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  externalMaintenanceId: varchar("external_maintenance_id", { length: 64 }).notNull(),
  category: varchar("category", { length: 20 }).notNull(), // intake, diagnosis, completion, qa
  fileKey: varchar("file_key", { length: 500 }).notNull(),
  contentType: varchar("content_type", { length: 100 }).notNull(),
  sizeBytes: int("size_bytes").notNull(),
  createdByUserId: varchar("created_by_user_id", { length: 255 }),
  createdByEmployeeId: varchar("created_by_employee_id", { length: 64 }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ([
  index("external_maintenance_photos_store_record_idx").on(table.storeId, table.externalMaintenanceId, table.createdAt),
]));

// Immutable operational history for internal and customer-device repairs.
export const maintenanceEvents = mysqlTable("maintenance_events", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  maintenanceType: varchar("maintenance_type", { length: 20 }).notNull(), // internal, external
  maintenanceId: varchar("maintenance_id", { length: 64 }).notNull(),
  eventType: varchar("event_type", { length: 40 }).notNull(),
  fromStatus: varchar("from_status", { length: 30 }),
  toStatus: varchar("to_status", { length: 30 }),
  reason: text("reason"),
  metadata: text("metadata"),
  performedByUserId: varchar("performed_by_user_id", { length: 255 }),
  performedByEmployeeId: varchar("performed_by_employee_id", { length: 64 }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ([
  index("maintenance_events_store_record_idx").on(table.storeId, table.maintenanceType, table.maintenanceId, table.createdAt),
  index("maintenance_events_store_type_idx").on(table.storeId, table.eventType, table.createdAt),
]));

// Immutable, versioned technical diagnoses for customer-device repairs.
export const maintenanceDiagnoses = mysqlTable("maintenance_diagnoses", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  externalMaintenanceId: varchar("external_maintenance_id", { length: 64 }).notNull(),
  version: int("version").notNull(),
  symptomSummary: text("symptom_summary").notNull(),
  findings: text("findings").notNull(),
  rootCause: text("root_cause"),
  proposedWork: text("proposed_work").notNull(),
  riskNotes: text("risk_notes"),
  beforeChecks: text("before_checks").notNull(), // JSON checklist before repair
  afterChecks: text("after_checks"), // JSON checklist after repair, completed before QA
  diagnosedByUserId: varchar("diagnosed_by_user_id", { length: 255 }),
  diagnosedByEmployeeId: varchar("diagnosed_by_employee_id", { length: 64 }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ([
  uniqueIndex("maintenance_diagnoses_record_version_uq").on(table.storeId, table.externalMaintenanceId, table.version),
  index("maintenance_diagnoses_record_idx").on(table.storeId, table.externalMaintenanceId, table.createdAt),
]));

// Versioned customer estimates. An approved version is immutable and any material change requires a new version.
export const maintenanceEstimates = mysqlTable("maintenance_estimates", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  externalMaintenanceId: varchar("external_maintenance_id", { length: 64 }).notNull(),
  diagnosisId: varchar("diagnosis_id", { length: 64 }).notNull(),
  version: int("version").notNull(),
  status: varchar("status", { length: 20 }).default("draft").notNull(), // draft, sent, approved, rejected, superseded, expired
  scopeSummary: text("scope_summary").notNull(),
  partsTotal: int("parts_total").default(0).notNull(),
  laborTotal: int("labor_total").default(0).notNull(),
  otherTotal: int("other_total").default(0).notNull(),
  discountAmount: int("discount_amount").default(0).notNull(),
  totalAmount: int("total_amount").default(0).notNull(),
  currency: varchar("currency", { length: 10 }).default("IQD").notNull(),
  validUntil: varchar("valid_until", { length: 10 }).notNull(),
  expectedDurationDays: int("expected_duration_days").notNull(),
  sentAt: timestamp("sent_at"),
  decidedAt: timestamp("decided_at"),
  decisionCustomerName: varchar("decision_customer_name", { length: 255 }),
  decisionEvidence: text("decision_evidence"),
  rejectionReason: text("rejection_reason"),
  createdByUserId: varchar("created_by_user_id", { length: 255 }),
  createdByEmployeeId: varchar("created_by_employee_id", { length: 64 }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ([
  uniqueIndex("maintenance_estimates_record_version_uq").on(table.storeId, table.externalMaintenanceId, table.version),
  index("maintenance_estimates_record_status_idx").on(table.storeId, table.externalMaintenanceId, table.status),
]));

export const maintenanceEstimateItems = mysqlTable("maintenance_estimate_items", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  estimateId: varchar("estimate_id", { length: 64 }).notNull(),
  itemType: varchar("item_type", { length: 20 }).notNull(), // part, labor, other
  inventoryId: varchar("inventory_id", { length: 64 }),
  description: varchar("description", { length: 500 }).notNull(),
  quantity: int("quantity").default(1).notNull(),
  unitPrice: int("unit_price").default(0).notNull(),
  lineTotal: int("line_total").default(0).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ([
  index("maintenance_estimate_items_estimate_idx").on(table.storeId, table.estimateId),
]));

// Operational part requests created from approved estimates or explicit special orders.
export const maintenancePartRequests = mysqlTable("maintenance_part_requests", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  externalMaintenanceId: varchar("external_maintenance_id", { length: 64 }).notNull(),
  estimateId: varchar("estimate_id", { length: 64 }),
  estimateItemId: varchar("estimate_item_id", { length: 64 }),
  inventoryId: varchar("inventory_id", { length: 64 }),
  supplierId: varchar("supplier_id", { length: 64 }),
  requestType: varchar("request_type", { length: 20 }).notNull(), // inventory, special_order
  status: varchar("status", { length: 20 }).default("requested").notNull(), // requested, reserved, ordered, received, issued, cancelled, returned
  description: varchar("description", { length: 500 }).notNull(),
  quantity: int("quantity").default(1).notNull(),
  expectedDate: varchar("expected_date", { length: 10 }),
  supplierReference: varchar("supplier_reference", { length: 120 }),
  actualUnitCost: int("actual_unit_cost").default(0).notNull(),
  depositAmount: int("deposit_amount").default(0).notNull(),
  depositPaymentMethod: varchar("deposit_payment_method", { length: 20 }), // cash, electronic
  depositReference: varchar("deposit_reference", { length: 120 }),
  depositCashTransactionId: varchar("deposit_cash_transaction_id", { length: 64 }),
  depositJournalEntryId: varchar("deposit_journal_entry_id", { length: 64 }),
  depositReceivedAt: timestamp("deposit_received_at"),
  depositRefundAmount: int("deposit_refund_amount").default(0).notNull(),
  depositRefundPaymentMethod: varchar("deposit_refund_payment_method", { length: 20 }),
  depositRefundReference: varchar("deposit_refund_reference", { length: 120 }),
  depositRefundCashTransactionId: varchar("deposit_refund_cash_transaction_id", { length: 64 }),
  depositRefundJournalEntryId: varchar("deposit_refund_journal_entry_id", { length: 64 }),
  depositRefundedAt: timestamp("deposit_refunded_at"),
  depositRefundedByUserId: varchar("deposit_refunded_by_user_id", { length: 255 }),
  depositRefundedByEmployeeId: varchar("deposit_refunded_by_employee_id", { length: 64 }),
  requestedByUserId: varchar("requested_by_user_id", { length: 255 }),
  requestedByEmployeeId: varchar("requested_by_employee_id", { length: 64 }),
  orderedAt: timestamp("ordered_at"),
  receivedAt: timestamp("received_at"),
  issuedAt: timestamp("issued_at"),
  cancelledAt: timestamp("cancelled_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ([
  uniqueIndex("maintenance_part_requests_estimate_item_uq").on(table.storeId, table.estimateItemId),
  index("maintenance_part_requests_record_status_idx").on(table.storeId, table.externalMaintenanceId, table.status),
  index("maintenance_part_requests_inventory_status_idx").on(table.storeId, table.inventoryId, table.status),
]));

// Immutable QA attempts. Failed attempts remain visible; the repair stores only the current accepted attempt.
export const maintenanceQaInspections = mysqlTable("maintenance_qa_inspections", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  externalMaintenanceId: varchar("external_maintenance_id", { length: 64 }).notNull(),
  result: varchar("result", { length: 20 }).notNull(), // passed, failed, overridden
  checklist: text("checklist").notNull(),
  notes: text("notes"),
  failureReason: text("failure_reason"),
  inspectedByUserId: varchar("inspected_by_user_id", { length: 255 }),
  inspectedByEmployeeId: varchar("inspected_by_employee_id", { length: 64 }),
  overrideReason: text("override_reason"),
  overriddenByUserId: varchar("overridden_by_user_id", { length: 255 }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ([
  index("maintenance_qa_record_created_idx").on(table.storeId, table.externalMaintenanceId, table.createdAt),
]));

// Short-lived opaque sessions used by the public repair tracker. Raw tokens are never persisted.
export const maintenanceTrackingSessions = mysqlTable("maintenance_tracking_sessions", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  externalMaintenanceId: varchar("external_maintenance_id", { length: 64 }).notNull(),
  tokenHash: varchar("token_hash", { length: 64 }).notNull(),
  createdIpHash: varchar("created_ip_hash", { length: 64 }).notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  revokedAt: timestamp("revoked_at"),
  lastAccessedAt: timestamp("last_accessed_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ([
  uniqueIndex("maintenance_tracking_sessions_token_uq").on(table.tokenHash),
  index("maintenance_tracking_sessions_record_idx").on(table.storeId, table.externalMaintenanceId, table.expiresAt),
]));

// Immutable privacy/security trail for successful and failed public tracker access.
export const maintenanceTrackingAccesses = mysqlTable("maintenance_tracking_accesses", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }),
  externalMaintenanceId: varchar("external_maintenance_id", { length: 64 }),
  sessionId: varchar("session_id", { length: 64 }),
  repairLookupHash: varchar("repair_lookup_hash", { length: 64 }).notNull(),
  ipHash: varchar("ip_hash", { length: 64 }).notNull(),
  userAgentHash: varchar("user_agent_hash", { length: 64 }),
  action: varchar("action", { length: 30 }).notNull(), // verify, view, estimate_approve, estimate_reject
  outcome: varchar("outcome", { length: 30 }).notNull(), // success, denied, expired, rate_limited
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ([
  index("maintenance_tracking_access_ip_idx").on(table.ipHash, table.createdAt),
  index("maintenance_tracking_access_record_idx").on(table.storeId, table.externalMaintenanceId, table.createdAt),
]));

// Provider-neutral communication outbox/history. Provider credentials are intentionally not stored here.
export const maintenanceCommunications = mysqlTable("maintenance_communications", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  externalMaintenanceId: varchar("external_maintenance_id", { length: 64 }).notNull(),
  estimateId: varchar("estimate_id", { length: 64 }),
  eventType: varchar("event_type", { length: 30 }).notNull(), // estimate, status, parts, ready, reminder
  channel: varchar("channel", { length: 20 }).notNull(), // whatsapp, sms, manual
  provider: varchar("provider", { length: 50 }).default("manual").notNull(),
  recipientMasked: varchar("recipient_masked", { length: 80 }).notNull(),
  messageBody: text("message_body").notNull(),
  status: varchar("status", { length: 20 }).default("prepared").notNull(), // prepared, sent, delivered, failed
  attemptCount: int("attempt_count").default(1).notNull(),
  providerMessageId: varchar("provider_message_id", { length: 160 }),
  failureCode: varchar("failure_code", { length: 80 }),
  failureMessage: text("failure_message"),
  retryOfCommunicationId: varchar("retry_of_communication_id", { length: 64 }),
  preparedByUserId: varchar("prepared_by_user_id", { length: 255 }),
  preparedByEmployeeId: varchar("prepared_by_employee_id", { length: 64 }),
  confirmedByUserId: varchar("confirmed_by_user_id", { length: 255 }),
  confirmedByEmployeeId: varchar("confirmed_by_employee_id", { length: 64 }),
  sentAt: timestamp("sent_at"),
  failedAt: timestamp("failed_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ([
  index("maintenance_communications_record_idx").on(table.storeId, table.externalMaintenanceId, table.createdAt),
  index("maintenance_communications_status_idx").on(table.storeId, table.status, table.createdAt),
]));

// Store-specific thresholds; hours are measured from the lifecycle event that starts each stage.
export const maintenanceSlaPolicies = mysqlTable("maintenance_sla_policies", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  enabled: boolean("enabled").default(true).notNull(),
  diagnosisHours: int("diagnosis_hours").default(24).notNull(),
  approvalHours: int("approval_hours").default(48).notNull(),
  partsHours: int("parts_hours").default(72).notNull(),
  repairHours: int("repair_hours").default(72).notNull(),
  qaHours: int("qa_hours").default(24).notNull(),
  pickupHours: int("pickup_hours").default(72).notNull(),
  expectedDateGraceHours: int("expected_date_grace_hours").default(24).notNull(),
  updatedByUserId: varchar("updated_by_user_id", { length: 255 }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ([
  uniqueIndex("maintenance_sla_policies_store_uq").on(table.storeId),
]));

export const maintenanceSlaAlerts = mysqlTable("maintenance_sla_alerts", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  externalMaintenanceId: varchar("external_maintenance_id", { length: 64 }).notNull(),
  alertKey: varchar("alert_key", { length: 64 }).notNull(),
  ruleKey: varchar("rule_key", { length: 40 }).notNull(),
  stageStatus: varchar("stage_status", { length: 30 }).notNull(),
  thresholdHours: int("threshold_hours").notNull(),
  elapsedHours: int("elapsed_hours").notNull(),
  sourceStartedAt: timestamp("source_started_at").notNull(),
  status: varchar("status", { length: 20 }).default("active").notNull(), // active, resolved
  storeNotificationId: varchar("store_notification_id", { length: 64 }),
  detectedAt: timestamp("detected_at").defaultNow().notNull(),
  resolvedAt: timestamp("resolved_at"),
  resolvedByUserId: varchar("resolved_by_user_id", { length: 255 }),
}, (table) => ([
  uniqueIndex("maintenance_sla_alerts_key_uq").on(table.alertKey),
  index("maintenance_sla_alerts_store_status_idx").on(table.storeId, table.status, table.detectedAt),
  index("maintenance_sla_alerts_record_idx").on(table.storeId, table.externalMaintenanceId, table.ruleKey),
]));

// Project-level deterministic Heartbeat ownership. Scheduled handlers resolve work by task UID only.
export const maintenanceSlaSchedulers = mysqlTable("maintenance_sla_schedulers", {
  id: varchar("id", { length: 64 }).primaryKey(),
  scheduleCronTaskUid: varchar("schedule_cron_task_uid", { length: 65 }),
  enabled: boolean("enabled").default(true).notNull(),
  lastRunAt: timestamp("last_run_at"),
  lastResult: text("last_result"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ([
  uniqueIndex("maintenance_sla_scheduler_task_uq").on(table.scheduleCronTaskUid),
]));

// Store-managed intake calendar. Times are persisted as UTC timestamps.
export const maintenanceAppointments = mysqlTable("maintenance_appointments", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  appointmentNumber: varchar("appointment_number", { length: 30 }).notNull(),
  customerName: varchar("customer_name", { length: 255 }).notNull(),
  customerPhone: varchar("customer_phone", { length: 50 }).notNull(),
  deviceModel: varchar("device_model", { length: 255 }).notNull(),
  issueSummary: text("issue_summary").notNull(),
  scheduledStartAt: timestamp("scheduled_start_at").notNull(),
  durationMinutes: int("duration_minutes").default(30).notNull(),
  status: varchar("status", { length: 20 }).default("scheduled").notNull(), // scheduled, confirmed, checked_in, converted, cancelled, no_show
  assignedTechnicianEmployeeId: varchar("assigned_technician_employee_id", { length: 64 }),
  businessAccountId: varchar("business_account_id", { length: 64 }),
  serviceAgreementId: varchar("service_agreement_id", { length: 64 }),
  workflowTemplateId: varchar("workflow_template_id", { length: 64 }),
  convertedMaintenanceId: varchar("converted_maintenance_id", { length: 64 }),
  notes: text("notes"),
  cancellationReason: text("cancellation_reason"),
  createdByUserId: varchar("created_by_user_id", { length: 255 }),
  createdByEmployeeId: varchar("created_by_employee_id", { length: 64 }),
  updatedByUserId: varchar("updated_by_user_id", { length: 255 }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ([
  uniqueIndex("maintenance_appointments_store_number_uq").on(table.storeId, table.appointmentNumber),
  index("maintenance_appointments_store_time_idx").on(table.storeId, table.scheduledStartAt, table.status),
  index("maintenance_appointments_store_phone_idx").on(table.storeId, table.customerPhone, table.scheduledStartAt),
]));

export const maintenanceBusinessAccounts = mysqlTable("maintenance_business_accounts", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  accountCode: varchar("account_code", { length: 40 }).notNull(),
  legalName: varchar("legal_name", { length: 255 }).notNull(),
  displayName: varchar("display_name", { length: 255 }).notNull(),
  contactName: varchar("contact_name", { length: 255 }).notNull(),
  contactPhone: varchar("contact_phone", { length: 50 }).notNull(),
  contactEmail: varchar("contact_email", { length: 255 }),
  billingAddress: text("billing_address"),
  taxNumber: varchar("tax_number", { length: 100 }),
  billingCycle: varchar("billing_cycle", { length: 20 }).default("per_repair").notNull(),
  creditLimitDinar: int("credit_limit_dinar").default(0).notNull(),
  active: boolean("active").default(true).notNull(),
  createdByUserId: varchar("created_by_user_id", { length: 255 }),
  updatedByUserId: varchar("updated_by_user_id", { length: 255 }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ([
  uniqueIndex("maintenance_business_accounts_store_code_uq").on(table.storeId, table.accountCode),
  index("maintenance_business_accounts_store_active_idx").on(table.storeId, table.active, table.displayName),
]));

export const maintenanceServiceAgreements = mysqlTable("maintenance_service_agreements", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  businessAccountId: varchar("business_account_id", { length: 64 }).notNull(),
  version: int("version").notNull(),
  status: varchar("status", { length: 20 }).default("draft").notNull(),
  title: varchar("title", { length: 255 }).notNull(),
  effectiveFrom: varchar("effective_from", { length: 10 }).notNull(),
  effectiveUntil: varchar("effective_until", { length: 10 }),
  responseHours: int("response_hours").notNull(),
  diagnosisHours: int("diagnosis_hours").notNull(),
  repairHours: int("repair_hours").notNull(),
  pickupHours: int("pickup_hours").notNull(),
  defaultPriority: varchar("default_priority", { length: 20 }).default("high").notNull(),
  laborDiscountBps: int("labor_discount_bps").default(0).notNull(),
  partsDiscountBps: int("parts_discount_bps").default(0).notNull(),
  billingTermsDays: int("billing_terms_days").default(0).notNull(),
  terms: text("terms"),
  createdByUserId: varchar("created_by_user_id", { length: 255 }),
  approvedByUserId: varchar("approved_by_user_id", { length: 255 }),
  approvedAt: timestamp("approved_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ([
  uniqueIndex("maintenance_service_agreements_version_uq").on(table.storeId, table.businessAccountId, table.version),
  index("maintenance_service_agreements_active_idx").on(table.storeId, table.businessAccountId, table.status, table.effectiveFrom),
]));

export const maintenanceWorkflowTemplates = mysqlTable("maintenance_workflow_templates", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  seriesId: varchar("series_id", { length: 64 }).notNull(),
  version: int("version").notNull(),
  status: varchar("status", { length: 20 }).default("draft").notNull(),
  name: varchar("name", { length: 255 }).notNull(),
  deviceCategory: varchar("device_category", { length: 80 }).default("any").notNull(),
  faultCategory: varchar("fault_category", { length: 80 }).default("any").notNull(),
  intakeChecklist: text("intake_checklist").notNull(),
  diagnosisChecklist: text("diagnosis_checklist").notNull(),
  repairChecklist: text("repair_checklist").notNull(),
  qaChecklist: text("qa_checklist").notNull(),
  expectedLaborMinutes: int("expected_labor_minutes").default(60).notNull(),
  createdByUserId: varchar("created_by_user_id", { length: 255 }),
  activatedByUserId: varchar("activated_by_user_id", { length: 255 }),
  activatedAt: timestamp("activated_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ([
  uniqueIndex("maintenance_workflow_templates_version_uq").on(table.storeId, table.seriesId, table.version),
  index("maintenance_workflow_templates_active_idx").on(table.storeId, table.status, table.deviceCategory, table.faultCategory),
]));

// Source-store-only custody package. It documents readiness but never writes into the destination store.
export const maintenanceBranchTransferPackages = mysqlTable("maintenance_branch_transfer_packages", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  externalMaintenanceId: varchar("external_maintenance_id", { length: 64 }).notNull(),
  destinationStoreId: varchar("destination_store_id", { length: 64 }).notNull(),
  destinationStoreNameSnapshot: varchar("destination_store_name_snapshot", { length: 255 }).notNull(),
  status: varchar("status", { length: 20 }).default("ready").notNull(),
  readinessSnapshot: text("readiness_snapshot").notNull(),
  manifestHash: varchar("manifest_hash", { length: 64 }).notNull(),
  custodyReference: varchar("custody_reference", { length: 120 }),
  acknowledgementReference: varchar("acknowledgement_reference", { length: 120 }),
  cancellationReason: text("cancellation_reason"),
  createdByUserId: varchar("created_by_user_id", { length: 255 }),
  dispatchedByUserId: varchar("dispatched_by_user_id", { length: 255 }),
  acknowledgedByUserId: varchar("acknowledged_by_user_id", { length: 255 }),
  dispatchedAt: timestamp("dispatched_at"),
  acknowledgedAt: timestamp("acknowledged_at"),
  cancelledAt: timestamp("cancelled_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ([
  index("maintenance_branch_transfer_record_idx").on(table.storeId, table.externalMaintenanceId, table.createdAt),
  index("maintenance_branch_transfer_destination_idx").on(table.storeId, table.destinationStoreId, table.status),
]));

// Exchange Rate History - track exchange rates over time (legacy, kept for data)
export const exchangeRateHistory = mysqlTable("exchange_rate_history", {
  id: varchar("id", { length: 64 }).primaryKey(),
  date: varchar("date", { length: 10 }).notNull(),
  rate: decimal("rate", { precision: 10, scale: 2 }).notNull(),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Users table
export const users = mysqlTable("users", {
  id: int("id").primaryKey().autoincrement(),
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  storeId: varchar("store_id", { length: 64 }).notNull().default("default"),
  // Optional one-to-one link to the HR record. System/owner accounts may remain unlinked.
  employeeId: varchar("employee_id", { length: 64 }),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  role: varchar("role", { length: 20 }).default("user").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
  username: varchar("username", { length: 100 }),
  password: varchar("password", { length: 255 }),
  displayName: varchar("display_name", { length: 255 }),
  isActive: boolean("is_active").default(true),
  lastLogin: timestamp("last_login"),
  storeName: varchar("store_name", { length: 255 }),
  logoUrl: varchar("logoUrl", { length: 500 }),
}, (table) => ([
  uniqueIndex("users_username_unique_idx").on(table.username),
  uniqueIndex("users_employee_unique_idx").on(table.employeeId),
  index("users_store_employee_idx").on(table.storeId, table.employeeId),
]));

// Settings table
export const settings = mysqlTable("settings", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull().default("default"),
  key: varchar("key", { length: 100 }).notNull(),
  value: text("value"),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Trash/Recycle Bin table
export const trash = mysqlTable("trash", {
  id: varchar("id", { length: 64 }).primaryKey(),
  userId: varchar("user_id", { length: 255 }).notNull(),
  storeId: varchar("store_id", { length: 64 }).notNull().default("default"),
  itemType: varchar("item_type", { length: 50 }).notNull(),
  originalId: varchar("original_id", { length: 64 }).notNull(),
  itemData: text("item_data").notNull(),
  relatedData: text("related_data"),
  deletedAt: timestamp("deleted_at").defaultNow().notNull(),
  deletedBy: varchar("deleted_by", { length: 255 }),
  expiresAt: timestamp("expires_at").notNull(),
});

// User Permissions table
export const userPermissions = mysqlTable("user_permissions", {
  id: varchar("id", { length: 64 }).primaryKey(),
  userId: varchar("user_id", { length: 255 }).notNull(),
  salesView: boolean("sales_view").default(true),
  salesAdd: boolean("sales_add").default(true),
  salesEdit: boolean("sales_edit").default(true),
  salesDelete: boolean("sales_delete").default(false),
  inventoryView: boolean("inventory_view").default(true),
  inventoryManage: boolean("inventory_manage").default(true),
  purchasesView: boolean("purchases_view").default(true),
  purchasesManage: boolean("purchases_manage").default(true),
  suppliersView: boolean("suppliers_view").default(true),
  suppliersManage: boolean("suppliers_manage").default(false),
  maintenanceView: boolean("maintenance_view").default(true),
  maintenanceManage: boolean("maintenance_manage").default(true),
  maintenanceReceive: boolean("maintenance_receive").default(false),
  maintenanceDiagnose: boolean("maintenance_diagnose").default(false),
  maintenanceParts: boolean("maintenance_parts").default(false),
  maintenancePrice: boolean("maintenance_price").default(false),
  maintenanceComplete: boolean("maintenance_complete").default(false),
  maintenanceQa: boolean("maintenance_qa").default(false),
  maintenanceFinancialDelivery: boolean("maintenance_financial_delivery").default(false),
  maintenanceCancel: boolean("maintenance_cancel").default(false),
  reportsView: boolean("reports_view").default(true),
  accountingView: boolean("accounting_view").default(true),
  accountingManage: boolean("accounting_manage").default(false),
  // Separate ledger visibility so a branch manager can run daily accounting
  // operations without seeing the sequential general journal.
  journalView: boolean("journal_view").default(false),
  // Open/close today's till by counting cash, without accounting access
  // (no balances, movements, deposits or withdrawals). Owner-granted only.
  cashRegisterOperate: boolean("cash_register_operate").default(false),
  accessoriesView: boolean("accessories_view").default(true),
  accessoriesManage: boolean("accessories_manage").default(false),
  returnsView: boolean("returns_view").default(true),
  returnsManage: boolean("returns_manage").default(false),
  settingsAccess: boolean("settings_access").default(false),
  trashAccess: boolean("trash_access").default(false),
  debtsView: boolean("debts_view").default(true),
  debtsManage: boolean("debts_manage").default(false),
  installmentsView: boolean("installments_view").default(true),
  installmentsManage: boolean("installments_manage").default(false),
  loyaltyView: boolean("loyalty_view").default(true),
  loyaltyManage: boolean("loyalty_manage").default(false),
  gamesView: boolean("games_view").default(true),
  gamesManage: boolean("games_manage").default(false),
  usersView: boolean("users_view").default(false),
  usersManage: boolean("users_manage").default(false),
  backupAccess: boolean("backup_access").default(false),
  // Granular HR Permissions
  hrView: boolean("hr_view").default(true),
  hrManage: boolean("hr_manage").default(false),
  hrEmployeesView: boolean("hr_employees_view").default(true),
  hrEmployeesManage: boolean("hr_employees_manage").default(false),
  hrAttendanceView: boolean("hr_attendance_view").default(true),
  hrAttendanceManage: boolean("hr_attendance_manage").default(false),
  hrLeavesView: boolean("hr_leaves_view").default(true),
  hrLeavesManage: boolean("hr_leaves_manage").default(false),
  hrAdvancesView: boolean("hr_advances_view").default(true),
  hrAdvancesManage: boolean("hr_advances_manage").default(false),
  hrPayrollView: boolean("hr_payroll_view").default(false),
  hrPayrollManage: boolean("hr_payroll_manage").default(false),
  hrShiftsView: boolean("hr_shifts_view").default(true),
  hrShiftsManage: boolean("hr_shifts_manage").default(false),
  hrRewardsView: boolean("hr_rewards_view").default(true),
  hrRewardsManage: boolean("hr_rewards_manage").default(false),
  hrHolidaysView: boolean("hr_holidays_view").default(true),
  hrHolidaysManage: boolean("hr_holidays_manage").default(false),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Product Categories - for organizing accessories and spare parts
export const productCategories = mysqlTable("product_categories", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull().default("default"),
  name: varchar("name", { length: 255 }).notNull(),
  nameAr: varchar("name_ar", { length: 255 }),
  // Type: accessory, spare_part, other
  type: varchar("type", { length: 30 }).notNull(),
  description: text("description"),
  icon: varchar("icon", { length: 50 }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Expenses table
export const expenses = mysqlTable("expenses", {
  id: varchar("id", { length: 64 }).primaryKey(),
  userId: varchar("user_id", { length: 255 }).default("admin").notNull(),
  storeId: varchar("store_id", { length: 64 }).notNull().default("default"),
  category: varchar("category", { length: 100 }).notNull(),
  description: text("description"),
  amountDinar: int("amount_dinar").default(0).notNull(),
  amountUSD: decimal("amount_usd", { precision: 10, scale: 2 }).default("0"),
  expenseDate: varchar("expense_date", { length: 10 }).notNull(),
  paymentMethod: varchar("payment_method", { length: 50 }).default("cash"),
  reference: varchar("reference", { length: 100 }),
  isRecurring: boolean("is_recurring").default(false),
  recurringPeriod: varchar("recurring_period", { length: 20 }),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ([
  index("expenses_store_date_idx").on(table.storeId, table.expenseDate),
  index("expenses_store_category_idx").on(table.storeId, table.category),
]));

// Daily Financial Summary
export const dailyFinancialSummary = mysqlTable("daily_financial_summary", {
  id: varchar("id", { length: 64 }).primaryKey(),
  summaryDate: varchar("summary_date", { length: 10 }).notNull().unique(),
  phoneSalesRevenueDinar: int("phone_sales_revenue_dinar").default(0),
  phoneSalesRevenueUSD: decimal("phone_sales_revenue_usd", { precision: 10, scale: 2 }).default("0"),
  accessoriesSalesRevenueDinar: int("accessories_sales_revenue_dinar").default(0),
  externalMaintenanceRevenueDinar: int("external_maintenance_revenue_dinar").default(0),
  phonePurchaseCostDinar: int("phone_purchase_cost_dinar").default(0),
  accessoriesPurchaseCostDinar: int("accessories_purchase_cost_dinar").default(0),
  maintenanceCostDinar: int("maintenance_cost_dinar").default(0),
  expensesTotalDinar: int("expenses_total_dinar").default(0),
  grossProfitDinar: int("gross_profit_dinar").default(0),
  netProfitDinar: int("net_profit_dinar").default(0),
  phoneSalesCount: int("phone_sales_count").default(0),
  accessoriesSalesCount: int("accessories_sales_count").default(0),
  externalMaintenanceCount: int("external_maintenance_count").default(0),
  exchangeRate: decimal("exchange_rate", { precision: 10, scale: 2 }).default("1480"),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// ==================== DEBT LEDGER (دفتر ديون) ====================

// Debts table - track customer debts/credit
export const debts = mysqlTable("debts", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull().default("default"),
  userId: varchar("user_id", { length: 255 }).default("admin").notNull(),
  customerName: varchar("customer_name", { length: 255 }).notNull(),
  customerPhone: varchar("customer_phone", { length: 50 }),
  // Legacy ownership stays null; only new explicitly profiled accounts.
  customerProfileId: varchar("customer_profile_id", { length: 64 }),
  description: text("description"),
  // Who owes whom: "receivable" = the party owes the store (لنا),
  // "payable" = the store owes the party (علينا). Existing rows are receivables.
  direction: varchar("direction", { length: 12 }).default("receivable").notNull(),
  // Multi-currency support
  currency: varchar("currency", { length: 10 }).default("IQD").notNull(), // IQD or USD
  totalAmount: decimal("total_amount", { precision: 14, scale: 2 }).default("0").notNull(),
  paidAmount: decimal("paid_amount", { precision: 14, scale: 2 }).default("0").notNull(),
  remainingAmount: decimal("remaining_amount", { precision: 14, scale: 2 }).default("0").notNull(),
  // Captured once when a pre-ledger account receives its first evidenced
  // increase. It is an undated opening seed, never a fabricated transaction.
  legacyOpeningTotalAmount: decimal("legacy_opening_total_amount", { precision: 14, scale: 2 }),
  dueDate: varchar("due_date", { length: 10 }), // optional due date
  // Status: active, paid, overdue
  status: varchar("status", { length: 20 }).default("active").notNull(),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ([
  index("debts_store_status_idx").on(table.storeId, table.status),
  index("debts_store_customer_idx").on(table.storeId, table.customerPhone),
  index("debts_store_direction_status_idx").on(table.storeId, table.direction, table.status),
  index("debts_store_profile_account_idx").on(table.storeId, table.customerProfileId, table.direction, table.currency, table.status),
]));

// Serializes external-maintenance receivable updates per store/customer key.
// The key is a server-generated hash; no customer name or phone is stored here.
export const maintenanceReceivableLocks = mysqlTable("maintenance_receivable_locks", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  customerKey: varchar("customer_key", { length: 64 }).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ([
  uniqueIndex("maintenance_receivable_locks_store_customer_unique_idx").on(table.storeId, table.customerKey),
]));

// Debt Payments - individual payments made against a debt
export const debtPayments = mysqlTable("debt_payments", {
  id: varchar("id", { length: 64 }).primaryKey(),
  debtId: varchar("debt_id", { length: 64 }).notNull(),
  amount: decimal("amount", { precision: 14, scale: 2 }).notNull(),
  paymentDate: varchar("payment_date", { length: 10 }).notNull(),
  paymentMethod: varchar("payment_method", { length: 50 }).default("cash"),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ([
  // DBP-07: payments are always read per debt (statements, corrections, daily money).
  index("debt_payments_debt_idx").on(table.debtId),
]));

// Debt Transactions - track each purchase/addition to a debt (history of how debt grew)
export const debtTransactions = mysqlTable("debt_transactions", {
  id: varchar("id", { length: 64 }).primaryKey(),
  debtId: varchar("debt_id", { length: 64 }).notNull(),
  type: varchar("type", { length: 30 }).default("purchase").notNull(), // purchase, addition, adjustment
  amount: decimal("amount", { precision: 14, scale: 2 }).notNull(),
  description: text("description"),
  transactionDate: varchar("transaction_date", { length: 10 }).notNull(),
  saleId: varchar("sale_id", { length: 64 }), // linked sale if from credit sale
  externalMaintenanceId: varchar("external_maintenance_id", { length: 64 }),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ([
  index("debt_transactions_debt_id_idx").on(table.debtId),
]));

// ==================== INSTALLMENT LEDGER (دفتر أقساط) ====================

// Installments table - track installment payment plans
export const installments = mysqlTable("installments", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull().default("default"),
  userId: varchar("user_id", { length: 255 }).default("admin").notNull(),
  customerName: varchar("customer_name", { length: 255 }).notNull(),
  customerPhone: varchar("customer_phone", { length: 50 }),
  itemDescription: text("item_description").notNull(), // what was sold on installment
  // Multi-currency support
  currency: varchar("currency", { length: 10 }).default("IQD").notNull(), // IQD or USD
  totalPrice: decimal("total_price", { precision: 14, scale: 2 }).default("0").notNull(),
  downPayment: decimal("down_payment", { precision: 14, scale: 2 }).default("0").notNull(),
  monthlyPayment: decimal("monthly_payment", { precision: 14, scale: 2 }).default("0").notNull(),
  numberOfMonths: int("number_of_months").default(1).notNull(),
  paidMonths: int("paid_months").default(0).notNull(),
  paidAmount: decimal("paid_amount", { precision: 14, scale: 2 }).default("0").notNull(),
  remainingAmount: decimal("remaining_amount", { precision: 14, scale: 2 }).default("0").notNull(),
  startDate: varchar("start_date", { length: 10 }).notNull(),
  nextPaymentDate: varchar("next_payment_date", { length: 10 }),
  // Status: active, completed, overdue, cancelled
  status: varchar("status", { length: 20 }).default("active").notNull(),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Installment Payments - individual payments made for an installment plan
export const installmentPayments = mysqlTable("installment_payments", {
  id: varchar("id", { length: 64 }).primaryKey(),
  installmentId: varchar("installment_id", { length: 64 }).notNull(),
  amount: decimal("amount", { precision: 14, scale: 2 }).notNull(),
  paymentDate: varchar("payment_date", { length: 10 }).notNull(),
  monthNumber: int("month_number"), // which month this payment covers
  paymentMethod: varchar("payment_method", { length: 50 }).default("cash"),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Installment Transactions - non-payment adjustments that keep contract history auditable.
export const installmentTransactions = mysqlTable("installment_transactions", {
  id: varchar("id", { length: 64 }).primaryKey(),
  installmentId: varchar("installment_id", { length: 64 }).notNull(),
  type: varchar("type", { length: 30 }).notNull(), // adjustment, return, exchange
  amount: decimal("amount", { precision: 14, scale: 2 }).notNull(), // signed effect on contract total
  transactionDate: varchar("transaction_date", { length: 10 }).notNull(),
  saleId: varchar("sale_id", { length: 64 }),
  returnId: varchar("return_id", { length: 64 }),
  exchangeId: varchar("exchange_id", { length: 64 }),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ([
  index("installment_transactions_installment_idx").on(table.installmentId),
]));

// ==================== LEGACY TABLES (kept for data migration) ====================
// These tables are deprecated - data should be migrated to unified inventory

// Accessories Categories (DEPRECATED - use productCategories)
export const accessoriesCategories = mysqlTable("accessories_categories", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull().default("default"),
  name: varchar("name", { length: 255 }).notNull(),
  nameAr: varchar("name_ar", { length: 255 }),
  description: text("description"),
  icon: varchar("icon", { length: 50 }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Accessories Inventory (DEPRECATED - use inventory with productType='accessory')
export const accessoriesInventory = mysqlTable("accessories_inventory", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull().default("default"),
  userId: varchar("user_id", { length: 255 }).default("admin").notNull(),
  categoryId: varchar("category_id", { length: 64 }).notNull(),
  name: varchar("name", { length: 255 }).notNull(),
  brand: varchar("brand", { length: 255 }),
  model: varchar("model", { length: 255 }),
  color: varchar("color", { length: 100 }),
  quantity: int("quantity").default(0).notNull(),
  minQuantity: int("min_quantity").default(5),
  purchasePriceDinar: int("purchase_price_dinar").default(0).notNull(),
  salePriceDinar: int("sale_price_dinar").default(0).notNull(),
  supplierId: varchar("supplier_id", { length: 64 }),
  barcode: varchar("barcode", { length: 100 }),
  sku: varchar("sku", { length: 100 }),
  status: varchar("status", { length: 20 }).default("active").notNull(),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Accessories Sales (DEPRECATED - use saleItems with productType='accessory')
export const accessoriesSales = mysqlTable("accessories_sales", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull().default("default"),
  userId: varchar("user_id", { length: 255 }).default("admin").notNull(),
  saleId: varchar("sale_id", { length: 64 }),
  inventoryItemId: varchar("inventory_item_id", { length: 64 }).notNull(),
  quantity: int("quantity").default(1).notNull(),
  unitPrice: int("unit_price").default(0).notNull(),
  totalPrice: int("total_price").default(0).notNull(),
  discount: int("discount").default(0),
  customerName: varchar("customer_name", { length: 255 }),
  sellerName: varchar("seller_name", { length: 255 }),
  saleDate: varchar("sale_date", { length: 10 }).notNull(),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Store Members table - links users to stores with roles
export const storeMembers = mysqlTable("store_members", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  userOpenId: varchar("user_open_id", { length: 64 }).notNull(),
  role: varchar("role", { length: 30 }).default("member").notNull(), // owner, admin, member, viewer
  displayName: varchar("display_name", { length: 255 }),
  isActive: boolean("is_active").default(true),
  invitedBy: varchar("invited_by", { length: 64 }),
  joinedAt: timestamp("joined_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Subscriptions table - track store subscription plans
export const subscriptions = mysqlTable("subscriptions", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  plan: varchar("plan", { length: 50 }).default("free").notNull(), // free, basic, pro, enterprise
  status: varchar("status", { length: 30 }).default("active").notNull(), // active, expired, suspended, cancelled
  startDate: timestamp("start_date").defaultNow().notNull(),
  endDate: timestamp("end_date"),
  maxUsers: int("max_users").default(3),
  maxProducts: int("max_products").default(100),
  maxMonthlySales: int("max_monthly_sales").default(500),
  storageQuotaMB: int("storage_quota_mb").default(100),
  features: text("features"), // JSON array of enabled features
  amount: decimal("amount", { precision: 10, scale: 2 }).default("0"),
  currency: varchar("currency", { length: 10 }).default("USD"),
  paymentMethod: varchar("payment_method", { length: 50 }),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Subscription plan catalog - the sole approved source for agent-resold subscriptions.
// Agents can quote and sell only active approved plans; super-admin changes are versioned below.
export const subscriptionPlans = mysqlTable("subscription_plans", {
  id: varchar("id", { length: 64 }).primaryKey(),
  planKey: varchar("plan_key", { length: 50 }).notNull().unique(),
  name: varchar("name", { length: 100 }).notNull(),
  status: varchar("status", { length: 20 }).default("draft").notNull(), // draft, approved, retired
  annualAmountIQD: int("annual_amount_iqd").notNull(),
  maxUsers: int("max_users").notNull(),
  maxProducts: int("max_products").notNull(),
  maxMonthlySales: int("max_monthly_sales").notNull(),
  storageQuotaMB: int("storage_quota_mb").notNull(),
  effectiveFrom: timestamp("effective_from").defaultNow().notNull(),
  effectiveUntil: timestamp("effective_until"),
  approvedBy: varchar("approved_by", { length: 64 }),
  approvedAt: timestamp("approved_at"),
  createdBy: varchar("created_by", { length: 64 }).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ([
  index("subscription_plans_status_window_idx").on(table.status, table.effectiveFrom, table.effectiveUntil),
]));

// Immutable business audit of each subscription-plan lifecycle action.
export const subscriptionPlanRevisions = mysqlTable("subscription_plan_revisions", {
  id: varchar("id", { length: 64 }).primaryKey(),
  planId: varchar("plan_id", { length: 64 }).notNull(),
  action: varchar("action", { length: 20 }).notNull(), // created, updated, approved, retired
  snapshot: text("snapshot").notNull(),
  reason: text("reason"),
  changedBy: varchar("changed_by", { length: 64 }).notNull(),
  processedBy: varchar("processed_by", { length: 64 }),
  processedAt: timestamp("processed_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ([
  index("subscription_plan_revisions_plan_idx").on(table.planId, table.createdAt),
]));

// Backup manifest: operational metadata only; encrypted snapshot bytes remain in object storage.
export const backupRuns = mysqlTable("backup_runs", {
  id: varchar("id", { length: 64 }).primaryKey(),
  backupKey: varchar("backup_key", { length: 500 }).notNull().unique(),
  status: varchar("status", { length: 20 }).default("succeeded").notNull(), // succeeded, failed, expired
  encryption: varchar("encryption", { length: 30 }).notNull(),
  tableCount: int("table_count").notNull(),
  totalRows: int("total_rows").notNull(),
  sizeBytes: int("size_bytes").notNull(),
  retentionUntil: timestamp("retention_until").notNull(),
  integrityCheckedAt: timestamp("integrity_checked_at"),
  restoreDrillStatus: varchar("restore_drill_status", { length: 30 }).default("pending").notNull(), // pending, passed, failed, not_configured
  restoreDrillAt: timestamp("restore_drill_at"),
  restoreDrillSummary: text("restore_drill_summary"),
  expiresAt: timestamp("expires_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ([
  index("backup_runs_retention_idx").on(table.status, table.retentionUntil),
  index("backup_runs_restore_idx").on(table.restoreDrillStatus, table.createdAt),
]));

// Stores table - each mobile shop is a store
export const stores = mysqlTable("stores", {
  id: varchar("id", { length: 64 }).primaryKey(),
  name: varchar("name", { length: 255 }).notNull(),
  slug: varchar("slug", { length: 100 }).notNull().unique(),
  ownerOpenId: varchar("owner_open_id", { length: 64 }).notNull(),
  logoUrl: varchar("logo_url", { length: 500 }),
  phone: varchar("phone", { length: 50 }),
  email: varchar("email", { length: 255 }),
  address: text("address"),
  city: varchar("city", { length: 100 }),
  country: varchar("country", { length: 100 }),
  currency: varchar("currency", { length: 10 }).default("IQD"),
  secondaryCurrency: varchar("secondary_currency", { length: 10 }).default("USD"),
  exchangeRate: decimal("exchange_rate", { precision: 10, scale: 2 }).default("1480"),
  taxNumber: varchar("tax_number", { length: 100 }),
  isActive: boolean("is_active").default(true),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Audit Log - track security events
export const auditLog = mysqlTable("audit_log", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }),
  userId: varchar("user_id", { length: 64 }),
  action: varchar("action", { length: 100 }).notNull(), // login, login_failed, data_access, data_modify, etc.
  resource: varchar("resource", { length: 100 }), // table/entity name
  resourceId: varchar("resource_id", { length: 64 }),
  details: text("details"), // JSON with extra info
  ipAddress: varchar("ip_address", { length: 45 }),
  userAgent: text("user_agent"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// ==================== INVENTORY MOVEMENTS LOG ====================

// ==================== DELIVERY COMPANIES ====================

// Delivery Companies - companies that handle delivery and hold pending balances
export const deliveryCompanies = mysqlTable("delivery_companies", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull().default("default"),
  name: varchar("name", { length: 255 }).notNull(),
  phone: varchar("phone", { length: 50 }),
  contactPerson: varchar("contact_person", { length: 255 }),
  // Running balance (money they owe us)
  pendingBalanceDinar: int("pending_balance_dinar").default(0),
  pendingBalanceUSD: int("pending_balance_usd").default(0),
  totalDeliveries: int("total_deliveries").default(0),
  notes: text("notes"),
  isActive: boolean("is_active").default(true),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ([
  index("delivery_companies_store_idx").on(table.storeId),
]));

// Delivery Transactions - track each delivery sale and settlements
export const deliveryTransactions = mysqlTable("delivery_transactions", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull().default("default"),
  deliveryCompanyId: varchar("delivery_company_id", { length: 64 }).notNull(),
  saleId: varchar("sale_id", { length: 64 }), // linked sale (null for settlements)
  // Transaction type: sale (money owed to us) or settlement (money received from them)
  transactionType: varchar("transaction_type", { length: 20 }).notNull(), // "sale" or "settlement"
  amountDinar: int("amount_dinar").default(0),
  amountUSD: int("amount_usd").default(0),
  deliveryFee: int("delivery_fee").default(0),
  transactionDate: varchar("transaction_date", { length: 10 }).notNull(),
  reference: varchar("reference", { length: 100 }), // settlement reference number
  cashTransactionId: varchar("cash_transaction_id", { length: 64 }),
  journalEntryId: varchar("journal_entry_id", { length: 64 }),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ([
  index("delivery_tx_store_company_idx").on(table.storeId, table.deliveryCompanyId),
  index("delivery_tx_store_date_idx").on(table.storeId, table.transactionDate),
]));

// Track all inventory movements (in/out/transfer/adjustment)
export const inventoryMovements = mysqlTable("inventory_movements", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull().default("default"),
  inventoryItemId: varchar("inventory_item_id", { length: 64 }), // linked inventory item
  // Movement type: in (purchase/return), out (sale/transfer), adjustment, maintenance_in, maintenance_out
  movementType: varchar("movement_type", { length: 30 }).notNull(),
  // Quantity moved (positive for in, negative for out)
  quantity: int("quantity").default(1).notNull(),
  // Product info (denormalized for history)
  productName: varchar("product_name", { length: 255 }).notNull(),
  productType: varchar("product_type", { length: 30 }),
  imei: varchar("imei", { length: 50 }),
  // Source/destination
  source: varchar("source", { length: 100 }), // e.g., "supplier:ABC", "maintenance", "return"
  destination: varchar("destination", { length: 100 }), // e.g., "inventory", "sold:customer", "maintenance"
  // Reference to related record
  referenceType: varchar("reference_type", { length: 30 }), // purchase, sale, maintenance, adjustment
  referenceId: varchar("reference_id", { length: 64 }),
  // Who performed the action
  performedBy: varchar("performed_by", { length: 255 }),
  performedByUserId: varchar("performed_by_user_id", { length: 255 }),
  performedByEmployeeId: varchar("performed_by_employee_id", { length: 64 }),
  notes: text("notes"),
  movementDate: varchar("movement_date", { length: 10 }).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ([
  // DBP-07: stock-count history filters store + type + date range, ordered by date then time.
  index("inv_mov_store_type_date_idx").on(table.storeId, table.movementType, table.movementDate, table.createdAt),
]));

// ==================== TYPE EXPORTS ====================

export type Supplier = typeof suppliers.$inferSelect;
export type NewSupplier = typeof suppliers.$inferInsert;

export type SupplierPurchase = typeof supplierPurchases.$inferSelect;
export type NewSupplierPurchase = typeof supplierPurchases.$inferInsert;

export type SupplierPayment = typeof supplierPayments.$inferSelect;
export type NewSupplierPayment = typeof supplierPayments.$inferInsert;

export type Maintenance = typeof maintenance.$inferSelect;
export type NewMaintenance = typeof maintenance.$inferInsert;

export type MaintenancePart = typeof maintenanceParts.$inferSelect;
export type NewMaintenancePart = typeof maintenanceParts.$inferInsert;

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

export type ExternalMaintenancePart = typeof externalMaintenanceParts.$inferSelect;
export type NewExternalMaintenancePart = typeof externalMaintenanceParts.$inferInsert;

export type ExchangeRateHistory = typeof exchangeRateHistory.$inferSelect;
export type NewExchangeRateHistory = typeof exchangeRateHistory.$inferInsert;

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;

export type Trash = typeof trash.$inferSelect;
export type NewTrash = typeof trash.$inferInsert;

export type UserPermission = typeof userPermissions.$inferSelect;
export type NewUserPermission = typeof userPermissions.$inferInsert;

export type ProductCategory = typeof productCategories.$inferSelect;
export type NewProductCategory = typeof productCategories.$inferInsert;

export type Expense = typeof expenses.$inferSelect;
export type NewExpense = typeof expenses.$inferInsert;

export type DailyFinancialSummary = typeof dailyFinancialSummary.$inferSelect;
export type NewDailyFinancialSummary = typeof dailyFinancialSummary.$inferInsert;

// Legacy types (deprecated)
export type AccessoryCategory = typeof accessoriesCategories.$inferSelect;
export type NewAccessoryCategory = typeof accessoriesCategories.$inferInsert;

export type AccessoryInventory = typeof accessoriesInventory.$inferSelect;
export type NewAccessoryInventory = typeof accessoriesInventory.$inferInsert;

export type AccessorySale = typeof accessoriesSales.$inferSelect;
export type NewAccessorySale = typeof accessoriesSales.$inferInsert;

export type Store = typeof stores.$inferSelect;
export type NewStore = typeof stores.$inferInsert;

export type AuditLog = typeof auditLog.$inferSelect;
export type NewAuditLog = typeof auditLog.$inferInsert;

export type StoreMember = typeof storeMembers.$inferSelect;
export type NewStoreMember = typeof storeMembers.$inferInsert;

export type Subscription = typeof subscriptions.$inferSelect;
export type NewSubscription = typeof subscriptions.$inferInsert;

export type Debt = typeof debts.$inferSelect;
export type NewDebt = typeof debts.$inferInsert;

export type DebtPayment = typeof debtPayments.$inferSelect;
export type NewDebtPayment = typeof debtPayments.$inferInsert;
export type DebtTransaction = typeof debtTransactions.$inferSelect;
export type NewDebtTransaction = typeof debtTransactions.$inferInsert;

export type Installment = typeof installments.$inferSelect;
export type NewInstallment = typeof installments.$inferInsert;

export type InstallmentPayment = typeof installmentPayments.$inferSelect;
export type NewInstallmentPayment = typeof installmentPayments.$inferInsert;

export type InventoryMovement = typeof inventoryMovements.$inferSelect;
export type NewInventoryMovement = typeof inventoryMovements.$inferInsert;


// ===== LOYALTY & REWARDS SYSTEM =====

// Loyalty Settings - one configuration per store/account. Keep the historical
// id=1 column unchanged: production does not support changing it to AUTO_INCREMENT.
// The server supplies a collision-retried ID for new rows.
export const loyaltySettings = mysqlTable("loyalty_settings", {
  id: int("id").primaryKey().default(1),
  userId: varchar("user_id", { length: 255 }).default("admin").notNull(),
  storeId: varchar("store_id", { length: 64 }).notNull().default("default"),
  // Points: every 1000 IQD spent = X points
  pointsPer1000Iqd: int("points_per_1000_iqd").default(1).notNull(),
  // How many points needed for 1000 IQD discount
  pointsFor1000Discount: int("points_for_1000_discount").default(8).notNull(),
  // Max discount percentage of invoice value (e.g., 0.03 = 3%)
  maxDiscountPct: decimal("max_discount_pct", { precision: 5, scale: 4 }).default("0.0300").notNull(),
  // Minimum invoice value (IQD) to qualify for spin wheel
  minInvoiceForSpin: int("min_invoice_for_spin").default(25000).notNull(),
  // Raffle budget as percentage of monthly profit (e.g., 0.05 = 5%)
  raffleBudgetPct: decimal("raffle_budget_pct", { precision: 5, scale: 4 }).default("0.0500").notNull(),
  // Max loyalty cost as percentage of invoice profit (e.g., 0.40 = 40%)
  maxLoyaltyCostPct: decimal("max_loyalty_cost_pct", { precision: 5, scale: 4 }).default("0.4000").notNull(),
  // Is the loyalty system active?
  isActive: boolean("is_active").default(true).notNull(),
  // Is the customer-facing game page active? (admin toggle)
  gameEnabled: boolean("game_enabled").default(false).notNull(),
  // Custom message shown when game is disabled
  gameDisabledMessage: varchar("game_disabled_message", { length: 500 }).default("اللعبة غير متاحة حالياً - ترقب!"),
  // Daily spin limit per customer (0 = unlimited)
  spinLimitPerDay: int("spin_limit_per_day").default(1).notNull(),
  // Unique game token - changes when game is regenerated/stopped
  gameToken: varchar("game_token", { length: 64 }),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ([
  uniqueIndex("loyalty_settings_store_user_unique").on(table.storeId, table.userId),
]));

// Loyalty Customers - customer loyalty profiles
export const loyaltyCustomers = mysqlTable("loyalty_customers", {
  id: int("id").autoincrement().primaryKey(),
  userId: varchar("user_id", { length: 255 }).default("admin").notNull(),
  storeId: varchar("store_id", { length: 64 }).notNull().default("default"),
  // Null is a historical phone bucket, never automatically claimed by a profile.
  customerProfileId: varchar("customer_profile_id", { length: 64 }),
  phone: varchar("phone", { length: 50 }).notNull(),
  name: varchar("name", { length: 255 }),
  totalPoints: int("total_points").default(0).notNull(),
  lifetimePoints: int("lifetime_points").default(0).notNull(),
  membershipLevel: varchar("membership_level", { length: 20 }).default("bronze").notNull(),
  lastVisit: timestamp("last_visit").defaultNow(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ([
  index("loyalty_store_phone_idx").on(table.storeId, table.phone),
  uniqueIndex("loyalty_store_profile_unique").on(table.storeId, table.customerProfileId),
]));

// Points Transactions - audit log of all point changes
export const pointsTransactions = mysqlTable("points_transactions", {
  id: int("id").autoincrement().primaryKey(),
  userId: varchar("user_id", { length: 255 }).default("admin").notNull(),
  storeId: varchar("store_id", { length: 64 }).notNull().default("default"),
  customerProfileId: varchar("customer_profile_id", { length: 64 }),
  customerPhone: varchar("customer_phone", { length: 50 }).notNull(),
  invoiceId: varchar("invoice_id", { length: 64 }),
  pointsAdded: int("points_added").default(0).notNull(),
  pointsDeducted: int("points_deducted").default(0).notNull(),
  reason: varchar("reason", { length: 50 }).notNull(), // purchase, spin_reward, discount_used, manual_add, manual_deduct, referral
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ([
  index("points_store_profile_idx").on(table.storeId, table.customerProfileId),
]));

// Spin Log - record of all wheel spins
export const spinLog = mysqlTable("spin_log", {
  id: int("id").autoincrement().primaryKey(),
  userId: varchar("user_id", { length: 255 }).default("admin").notNull(),
  storeId: varchar("store_id", { length: 64 }).notNull().default("default"),
  customerPhone: varchar("customer_phone", { length: 50 }).notNull(),
  invoiceId: varchar("invoice_id", { length: 64 }).notNull(),
  prizeName: varchar("prize_name", { length: 100 }).notNull(),
  prizeCost: decimal("prize_cost", { precision: 10, scale: 4 }).default("0").notNull(),
  prizeType: varchar("prize_type", { length: 30 }).notNull(), // nothing, bonus_points, discount_next, free_item
  prizeValue: varchar("prize_value", { length: 50 }),
  isRedeemed: boolean("is_redeemed").default(false).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Wheel Prizes - configurable prize slots
export const wheelPrizes = mysqlTable("wheel_prizes", {
  id: int("id").autoincrement().primaryKey(),
  userId: varchar("user_id", { length: 255 }).default("admin").notNull(),
  storeId: varchar("store_id", { length: 64 }).notNull().default("default"),
  name: varchar("name", { length: 100 }).notNull(),
  nameAr: varchar("name_ar", { length: 100 }).notNull(),
  realCost: decimal("real_cost", { precision: 10, scale: 4 }).notNull(),
  probability: decimal("probability", { precision: 5, scale: 4 }).notNull(),
  prizeType: varchar("prize_type", { length: 30 }).notNull(), // nothing, bonus_points, discount_next, discount_fixed, free_item, inventory_item
  prizeValue: varchar("prize_value", { length: 50 }),
  inventoryId: varchar("inventory_id", { length: 64 }), // link to inventory item (null for non-inventory prizes)
  color: varchar("color", { length: 20 }).default("#3b82f6"), // wheel segment color
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Raffles - monthly draws
export const raffles = mysqlTable("raffles", {
  id: int("id").autoincrement().primaryKey(),
  userId: varchar("user_id", { length: 255 }).default("admin").notNull(),
  storeId: varchar("store_id", { length: 64 }).notNull().default("default"),
  title: varchar("title", { length: 200 }).notNull(),
  prizeDescription: varchar("prize_description", { length: 500 }),
  prizeCost: decimal("prize_cost", { precision: 10, scale: 2 }).default("0"),
  inventoryId: varchar("inventory_id", { length: 64 }), // link to inventory item (null for non-inventory prizes)
  budgetSourceMonth: varchar("budget_source_month", { length: 10 }), // YYYY-MM
  winnerPhone: varchar("winner_phone", { length: 50 }),
  winnerName: varchar("winner_name", { length: 255 }),
  status: varchar("status", { length: 20 }).default("upcoming").notNull(), // upcoming, active, completed
  drawDate: varchar("draw_date", { length: 10 }),
  // Unique raffle token - for public raffle link
  raffleToken: varchar("raffle_token", { length: 64 }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Prediction Contests - event prediction games (e.g. football match results)
export const predictionContests = mysqlTable("prediction_contests", {
  id: int("id").autoincrement().primaryKey(),
  userId: varchar("user_id", { length: 255 }).default("admin").notNull(),
  storeId: varchar("store_id", { length: 64 }).notNull().default("default"),
  title: varchar("title", { length: 300 }).notNull(), // e.g. "توقع نتيجة مباراة ريال مدريد vs برشلونة"
  description: text("description"), // additional details
  // Options as JSON array string: ["ريال مدريد", "تعادل", "برشلونة"]
  options: text("options").notNull(),
  correctOption: varchar("correct_option", { length: 200 }), // set when contest closes
  // Prize info
  prizeDescription: varchar("prize_description", { length: 500 }).notNull(),
  prizeCost: decimal("prize_cost", { precision: 10, scale: 2 }).default("0"),
  inventoryId: varchar("inventory_id", { length: 64 }), // optional inventory prize
  // Timing
  deadline: timestamp("deadline").notNull(), // last time to submit prediction
  // Status: active, closed, completed
  status: varchar("status", { length: 20 }).default("active").notNull(),
  // Unique token for public link
  contestToken: varchar("contest_token", { length: 64 }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Prediction Entries - customer submissions
export const predictionEntries = mysqlTable("prediction_entries", {
  id: int("id").autoincrement().primaryKey(),
  contestId: int("contest_id").notNull(),
  storeId: varchar("store_id", { length: 64 }).notNull().default("default"),
  customerPhone: varchar("customer_phone", { length: 50 }).notNull(),
  customerName: varchar("customer_name", { length: 255 }),
  selectedOption: varchar("selected_option", { length: 200 }).notNull(),
  isWinner: boolean("is_winner").default(false).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Type exports
export type LoyaltySettings = typeof loyaltySettings.$inferSelect;
export type NewLoyaltySettings = typeof loyaltySettings.$inferInsert;

export type LoyaltyCustomer = typeof loyaltyCustomers.$inferSelect;
export type NewLoyaltyCustomer = typeof loyaltyCustomers.$inferInsert;

export type PointsTransaction = typeof pointsTransactions.$inferSelect;
export type NewPointsTransaction = typeof pointsTransactions.$inferInsert;

export type SpinLogEntry = typeof spinLog.$inferSelect;
export type NewSpinLogEntry = typeof spinLog.$inferInsert;

export type WheelPrize = typeof wheelPrizes.$inferSelect;
export type NewWheelPrize = typeof wheelPrizes.$inferInsert;

export type Raffle = typeof raffles.$inferSelect;
export type NewRaffle = typeof raffles.$inferInsert;

export type PredictionContest = typeof predictionContests.$inferSelect;
export type NewPredictionContest = typeof predictionContests.$inferInsert;

export type PredictionEntry = typeof predictionEntries.$inferSelect;
export type NewPredictionEntry = typeof predictionEntries.$inferInsert;

// ==================== WARRANTY MANAGEMENT ====================
// Warranties - tracks warranty for each sold item
export const warranties = mysqlTable("warranties", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull().default("default"),
  // Link to sale
  saleId: varchar("sale_id", { length: 64 }).notNull(),
  saleItemId: varchar("sale_item_id", { length: 64 }),
  // Warranty number (auto-generated: WR-2026-0001)
  warrantyNumber: varchar("warranty_number", { length: 30 }).notNull(),
  // Customer info (denormalized for quick access)
  customerName: varchar("customer_name", { length: 255 }).notNull(),
  customerPhone: varchar("customer_phone", { length: 50 }),
  // Device info (denormalized)
  deviceName: varchar("device_name", { length: 255 }).notNull(),
  deviceModel: varchar("device_model", { length: 255 }),
  deviceColor: varchar("device_color", { length: 100 }),
  deviceImei: varchar("device_imei", { length: 50 }),
  deviceStorage: varchar("device_storage", { length: 50 }),
  // Warranty details
  warrantyType: varchar("warranty_type", { length: 50 }).notNull().default("comprehensive"),
  startDate: varchar("start_date", { length: 10 }).notNull(),
  durationDays: int("duration_days").notNull().default(30),
  endDate: varchar("end_date", { length: 10 }).notNull(),
  // Conditions/exclusions
  conditions: text("conditions"),
  exclusions: text("exclusions"),
  notes: text("notes"),
  // Status: active, expired, voided, claimed
  status: varchar("status", { length: 20 }).notNull().default("active"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ([
  index("warranties_store_status_idx").on(table.storeId, table.status),
  index("warranties_store_phone_idx").on(table.storeId, table.customerPhone),
]));

// Warranty Claims - when customer comes back with a problem
export const warrantyClaims = mysqlTable("warranty_claims", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull().default("default"),
  warrantyId: varchar("warranty_id", { length: 64 }).notNull(),
  claimNumber: varchar("claim_number", { length: 30 }).notNull(),
  problemDescription: text("problem_description").notNull(),
  problemCategory: varchar("problem_category", { length: 50 }).notNull(),
  decision: varchar("decision", { length: 20 }).notNull().default("pending"),
  decisionReason: text("decision_reason"),
  resolution: varchar("resolution", { length: 30 }),
  resolutionNotes: text("resolution_notes"),
  resolutionEvidence: text("resolution_evidence"),
  costDinar: int("cost_dinar").default(0),
  resolutionInventoryId: varchar("resolution_inventory_id", { length: 64 }),
  refundAmount: int("refund_amount").default(0),
  refundPaymentMethod: varchar("refund_payment_method", { length: 20 }),
  refundReference: varchar("refund_reference", { length: 255 }),
  cashTransactionId: varchar("cash_transaction_id", { length: 64 }),
  journalEntryId: varchar("journal_entry_id", { length: 64 }),
  resolvedByUserId: varchar("resolved_by_user_id", { length: 64 }),
  resolvedByEmployeeId: varchar("resolved_by_employee_id", { length: 64 }),
  technicianName: varchar("technician_name", { length: 100 }),
  claimDate: varchar("claim_date", { length: 10 }).notNull(),
  resolvedDate: varchar("resolved_date", { length: 10 }),
  status: varchar("status", { length: 20 }).notNull().default("open"),
  // Link to external maintenance (auto-created when claim is approved)
  maintenanceId: varchar("maintenance_id", { length: 64 }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ([
  index("warranty_claims_store_status_idx").on(table.storeId, table.status),
  index("warranty_claims_store_maintenance_idx").on(table.storeId, table.maintenanceId),
]));

// Type exports for warranties
export type Warranty = typeof warranties.$inferSelect;
export type NewWarranty = typeof warranties.$inferInsert;
export type WarrantyClaim = typeof warrantyClaims.$inferSelect;
export type NewWarrantyClaim = typeof warrantyClaims.$inferInsert;

// ==================== TRIAL REGISTRATIONS ====================
// Trial accounts - visitors who register for 7-day free trial from landing page
export const trialRegistrations = mysqlTable("trial_registrations", {
  id: varchar("id", { length: 64 }).primaryKey(),
  // Contact info
  fullName: varchar("full_name", { length: 255 }).notNull(),
  storeName: varchar("store_name", { length: 255 }).notNull(),
  phone: varchar("phone", { length: 50 }).notNull(),
  email: varchar("email", { length: 255 }),
  city: varchar("city", { length: 100 }),
  // Trial period
  trialStartDate: timestamp("trial_start_date").defaultNow().notNull(),
  trialEndDate: timestamp("trial_end_date").notNull(),
  // Status: pending, active, expired, converted (became paying customer)
  status: varchar("status", { length: 30 }).default("pending").notNull(),
  // If converted to a full store account
  convertedStoreId: varchar("converted_store_id", { length: 64 }),
  // Notes from admin
  adminNotes: text("admin_notes"),
  // Tracking
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Type exports for trial registrations
export type TrialRegistration = typeof trialRegistrations.$inferSelect;
export type NewTrialRegistration = typeof trialRegistrations.$inferInsert;

// ==================== AGENTS (RESELLERS) ====================
// Agents/Resellers who sell the system and earn commissions
export const agents = mysqlTable("agents", {
  id: varchar("id", { length: 64 }).primaryKey(),
  name: varchar("name", { length: 255 }).notNull(),
  phone: varchar("phone", { length: 50 }).notNull(),
  city: varchar("city", { length: 100 }),
  username: varchar("username", { length: 100 }).notNull().unique(),
  password: varchar("password", { length: 255 }).notNull(), // bcrypt hashed
  commissionRate: decimal("commission_rate", { precision: 5, scale: 2 }).default("20").notNull(), // percentage (e.g. 20 = 20%)
  fixedCommission: decimal("fixed_commission", { precision: 12, scale: 2 }), // fixed amount per sale (e.g. 15000 IQD)
  commissionType: varchar("commission_type", { length: 20 }).default("fixed").notNull(), // 'fixed' or 'percentage'
  maxStores: int("max_stores"), // null = unlimited
  isActive: boolean("is_active").default(true).notNull(),
  notes: text("notes"),
  referralCode: varchar("referral_code", { length: 50 }).unique(), // for future referral links
  totalEarnings: decimal("total_earnings", { precision: 12, scale: 2 }).default("0").notNull(),
  pendingBalance: decimal("pending_balance", { precision: 12, scale: 2 }).default("0").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Agent Commissions - track each commission earned by an agent
export const agentCommissions = mysqlTable("agent_commissions", {
  id: varchar("id", { length: 64 }).primaryKey(),
  agentId: varchar("agent_id", { length: 64 }).notNull(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  subscriptionId: varchar("subscription_id", { length: 64 }),
  // Financial details
  saleAmount: decimal("sale_amount", { precision: 12, scale: 2 }).notNull(), // total sale price (e.g. 75000)
  commissionAmount: decimal("commission_amount", { precision: 12, scale: 2 }).notNull(), // agent's cut (e.g. 15000)
  ownerAmount: decimal("owner_amount", { precision: 12, scale: 2 }).notNull(), // owner's cut (e.g. 60000)
  currency: varchar("currency", { length: 10 }).default("IQD").notNull(),
  // Payment tracking
  status: varchar("status", { length: 30 }).default("pending").notNull(), // pending, settled, cancelled
  settledAt: timestamp("settled_at"),
  settledBy: varchar("settled_by", { length: 64 }), // admin who marked as settled
  settlementNotes: text("settlement_notes"),
  // Context
  storeName: varchar("store_name", { length: 255 }),
  planName: varchar("plan_name", { length: 50 }),
  type: varchar("type", { length: 30 }).default("new_subscription").notNull(), // new_subscription, renewal
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Agent Notifications - in-app notifications for agents
export const agentNotifications = mysqlTable("agent_notifications", {
  id: varchar("id", { length: 64 }).primaryKey(),
  agentId: varchar("agent_id", { length: 64 }).notNull(),
  type: varchar("type", { length: 50 }).notNull(), // commission_settled, trial_converted, referral_registered
  title: varchar("title", { length: 255 }).notNull(),
  message: text("message").notNull(),
  // Related data for navigation
  relatedId: varchar("related_id", { length: 64 }), // commission ID or store ID
  amount: decimal("amount", { precision: 12, scale: 2 }),
  // Read status
  isRead: boolean("is_read").default(false).notNull(),
  readAt: timestamp("read_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Type exports for agents
export type Agent = typeof agents.$inferSelect;
export type NewAgent = typeof agents.$inferInsert;
export type AgentCommission = typeof agentCommissions.$inferSelect;
export type NewAgentCommission = typeof agentCommissions.$inferInsert;
export type AgentNotification = typeof agentNotifications.$inferSelect;
export type NewAgentNotification = typeof agentNotifications.$inferInsert;

// ═══════════════════════════════════════════════════════════════════════
// HR / Employee Management Module
// ═══════════════════════════════════════════════════════════════════════

// Departments - organizational units within a store
export const hrDepartments = mysqlTable("hr_departments", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  name: varchar("name", { length: 255 }).notNull(),
  description: text("description"),
  headEmployeeId: varchar("head_employee_id", { length: 64 }),
  isArchived: boolean("is_archived").default(false).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ([
  index("hr_departments_store_idx").on(table.storeId, table.isArchived),
]));

// Employees - staff members belonging to a store
export const hrEmployees = mysqlTable("hr_employees", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  // Basic info
  name: varchar("name", { length: 255 }).notNull(),
  phone: varchar("phone", { length: 50 }),
  email: varchar("email", { length: 255 }),
  avatarUrl: text("avatar_url"),
  // Job info
  departmentId: varchar("department_id", { length: 64 }),
  jobTitle: varchar("job_title", { length: 255 }),
  employmentType: varchar("employment_type", { length: 30 }).default("full_time").notNull(), // full_time, part_time, contract
  hireDate: varchar("hire_date", { length: 10 }).notNull(),
  endDate: varchar("end_date", { length: 10 }),
  // Shift assignment
  shiftId: varchar("shift_id", { length: 64 }),
  // Salary
  baseSalary: int("base_salary").default(0).notNull(), // monthly salary in IQD
  salaryCurrency: varchar("salary_currency", { length: 10 }).default("IQD").notNull(),
  // Personal info
  dateOfBirth: varchar("date_of_birth", { length: 10 }),
  gender: varchar("gender", { length: 10 }), // male, female
  nationalId: varchar("national_id", { length: 50 }),
  address: text("address"),
  // Emergency contact
  emergencyContactName: varchar("emergency_contact_name", { length: 255 }),
  emergencyContactPhone: varchar("emergency_contact_phone", { length: 50 }),
  emergencyContactRelation: varchar("emergency_contact_relation", { length: 100 }),
  // Status
  status: varchar("status", { length: 20 }).default("active").notNull(), // active, inactive, terminated
  notes: text("notes"),
  isArchived: boolean("is_archived").default(false).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ([
  index("hr_employees_store_status_idx").on(table.storeId, table.status, table.isArchived),
  index("hr_employees_store_dept_idx").on(table.storeId, table.departmentId),
]));

// Attendance - daily check-in/check-out records
export const hrAttendance = mysqlTable("hr_attendance", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  employeeId: varchar("employee_id", { length: 64 }).notNull(),
  date: varchar("date", { length: 10 }).notNull(), // YYYY-MM-DD
  status: varchar("status", { length: 20 }).default("present").notNull(), // present, absent, late, half_day, holiday, day_off
  checkInTime: varchar("check_in_time", { length: 5 }), // HH:MM
  checkOutTime: varchar("check_out_time", { length: 5 }), // HH:MM
  workingHours: decimal("working_hours", { precision: 4, scale: 1 }),
  overtimeHours: decimal("overtime_hours", { precision: 4, scale: 1 }).default("0"),
  notes: text("notes"),
  markedBy: varchar("marked_by", { length: 64 }), // who recorded this
  /** Live rows are punch-engine projections. "manual" is retained only for pre-tracking archive compatibility; no manual-entry API exists. */
  source: varchar("source", { length: 10 }).default("manual").notNull(),
  /** Exact minutes from the punch engine; legacy pre-tracking archive rows may have null. */
  lateMinutes: int("late_minutes"),
  earlyLeaveMinutes: int("early_leave_minutes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ([
  index("hr_attendance_store_date_idx").on(table.storeId, table.date),
  index("hr_attendance_employee_date_idx").on(table.employeeId, table.date),
  uniqueIndex("hr_attendance_employee_day_unique_idx").on(table.storeId, table.employeeId, table.date),
]));

// Leave Types - configurable leave types per store
export const hrLeaveTypes = mysqlTable("hr_leave_types", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  name: varchar("name", { length: 100 }).notNull(), // e.g. "إجازة سنوية", "إجازة مرضية"
  color: varchar("color", { length: 20 }).default("#3b82f6"),
  maxDaysPerYear: int("max_days_per_year").default(0), // 0 = unlimited
  isPaid: boolean("is_paid").default(true).notNull(),
  requiresApproval: boolean("requires_approval").default(true).notNull(),
  isActive: boolean("is_active").default(true).notNull(),
  sortOrder: int("sort_order").default(0).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ([
  index("hr_leave_types_store_idx").on(table.storeId, table.isActive),
]));

// Leave Applications - employee leave requests
export const hrLeaveApplications = mysqlTable("hr_leave_applications", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  employeeId: varchar("employee_id", { length: 64 }).notNull(),
  leaveTypeId: varchar("leave_type_id", { length: 64 }).notNull(),
  startDate: varchar("start_date", { length: 10 }).notNull(),
  endDate: varchar("end_date", { length: 10 }).notNull(),
  totalDays: int("total_days").default(1).notNull(),
  reason: text("reason"),
  status: varchar("status", { length: 20 }).default("pending").notNull(), // pending, approved, rejected, cancelled
  approvedBy: varchar("approved_by", { length: 64 }),
  approverComment: text("approver_comment"),
  approvedAt: timestamp("approved_at"),
  rejectedAt: timestamp("rejected_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ([
  index("hr_leaves_store_status_idx").on(table.storeId, table.status),
  index("hr_leaves_employee_idx").on(table.employeeId, table.status),
]));

// Leave Balances - track allocated/used leave per employee per year
export const hrLeaveBalances = mysqlTable("hr_leave_balances", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  employeeId: varchar("employee_id", { length: 64 }).notNull(),
  leaveTypeId: varchar("leave_type_id", { length: 64 }).notNull(),
  year: int("year").notNull(),
  allocated: int("allocated").default(0).notNull(), // days allocated
  used: int("used").default(0).notNull(), // days used
  carried: int("carried").default(0).notNull(), // days carried from previous year
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ([
  index("hr_leave_balances_employee_year_idx").on(table.employeeId, table.year),
  index("hr_leave_balances_store_idx").on(table.storeId, table.year),
]));

// Advances (سلف) - money advanced to employees, deducted from salary
export const hrAdvances = mysqlTable("hr_advances", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  employeeId: varchar("employee_id", { length: 64 }).notNull(),
  amount: int("amount").notNull(), // amount in IQD
  currency: varchar("currency", { length: 10 }).default("IQD").notNull(),
  requestDate: varchar("request_date", { length: 10 }).notNull(),
  reason: text("reason"),
  status: varchar("status", { length: 20 }).default("pending").notNull(), // pending, approved, rejected, deducted
  approvedBy: varchar("approved_by", { length: 64 }),
  approvedAt: timestamp("approved_at"),
  // Installment tracking
  numberOfInstallments: int("number_of_installments").default(1).notNull(),
  monthlyInstallment: int("monthly_installment").default(0).notNull(),
  totalPaid: int("total_paid").default(0).notNull(),
  remainingAmount: int("remaining_amount").default(0).notNull(),
  startInstallmentDate: varchar("start_installment_date", { length: 10 }),
  // Deduction tracking (legacy)
  deductedFromPayrollId: varchar("deducted_from_payroll_id", { length: 64 }),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ([
  index("hr_advances_store_status_idx").on(table.storeId, table.status),
  index("hr_advances_employee_idx").on(table.employeeId, table.status),
]));

// Payroll - monthly salary records
export const hrPayroll = mysqlTable("hr_payroll", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  employeeId: varchar("employee_id", { length: 64 }).notNull(),
  // Period
  month: int("month").notNull(), // 1-12
  year: int("year").notNull(),
  // Salary breakdown
  baseSalary: int("base_salary").notNull(), // base monthly salary
  overtimePay: int("overtime_pay").default(0).notNull(),
  bonuses: int("bonuses").default(0).notNull(),
  deductions: int("deductions").default(0).notNull(), // penalties, absences
  advancesDeducted: int("advances_deducted").default(0).notNull(), // سلف مخصومة
  netSalary: int("net_salary").notNull(), // final amount
  currency: varchar("currency", { length: 10 }).default("IQD").notNull(),
  // Status
  status: varchar("status", { length: 20 }).default("draft").notNull(), // draft, confirmed, paid
  paidAt: timestamp("paid_at"),
  paidBy: varchar("paid_by", { length: 64 }),
  paymentMethod: varchar("payment_method", { length: 30 }), // cash, bank_transfer
  paymentReference: varchar("payment_reference", { length: 120 }), // transfer or bank reference
  cashTransactionId: varchar("cash_transaction_id", { length: 64 }),
  journalEntryId: varchar("journal_entry_id", { length: 64 }),
  // Notes
  bonusNotes: text("bonus_notes"),
  deductionNotes: text("deduction_notes"),
  notes: text("notes"),
  // Versioned automatic-calculation baseline. Human notes remain independent
  // so a manager note cannot silently disable safe attendance refresh.
  calculationSnapshot: json("calculation_snapshot").$type<{
    version: 1;
    baseSalary: number;
    overtimePay: number;
    bonuses: number;
    deductions: number;
    advancesDeducted: number;
    netSalary: number;
    currency: string;
    bonusNotes: string | null;
    deductionNotes: string | null;
    preserveHumanCalculationNotes: boolean;
  }>(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ([
  index("hr_payroll_store_period_idx").on(table.storeId, table.year, table.month),
  index("hr_payroll_employee_period_idx").on(table.employeeId, table.year, table.month),
]));

// Type exports for HR module
export type HrDepartment = typeof hrDepartments.$inferSelect;
export type NewHrDepartment = typeof hrDepartments.$inferInsert;
export type HrEmployee = typeof hrEmployees.$inferSelect;
export type NewHrEmployee = typeof hrEmployees.$inferInsert;
export type HrAttendanceRecord = typeof hrAttendance.$inferSelect;
export type NewHrAttendanceRecord = typeof hrAttendance.$inferInsert;
export type HrLeaveType = typeof hrLeaveTypes.$inferSelect;
export type HrLeaveApplication = typeof hrLeaveApplications.$inferSelect;
export type HrLeaveBalance = typeof hrLeaveBalances.$inferSelect;
export type HrAdvance = typeof hrAdvances.$inferSelect;
export type HrPayrollRecord = typeof hrPayroll.$inferSelect;

// ============================================================
// HR ENHANCEMENT TABLES
// ============================================================

// Shifts - work schedules with timing rules
export const hrShifts = mysqlTable("hr_shifts", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  name: varchar("name", { length: 255 }).notNull(),
  // Timing
  startTime: varchar("start_time", { length: 5 }).notNull(), // HH:MM
  endTime: varchar("end_time", { length: 5 }).notNull(), // HH:MM
  // Rules
  allowedDelayMinutes: int("allowed_delay_minutes").default(0).notNull(), // grace period
  overtimeStartAfterMinutes: int("overtime_start_after_minutes").default(0).notNull(), // minutes after endTime to start counting OT
  overtimePricePerHour: int("overtime_price_per_hour").default(0).notNull(), // IQD per OT hour
  lateDeductionPerMinute: int("late_deduction_per_minute").default(0).notNull(), // IQD per late minute
  earlyLeaveDeductionPerMinute: int("early_leave_deduction_per_minute").default(0).notNull(),
  absentDeductionDays: decimal("absent_deduction_days", { precision: 3, scale: 1 }).default("1").notNull(), // days deducted for absence
  // Working hours
  officialHours: decimal("official_hours", { precision: 4, scale: 1 }).default("8").notNull(),
  // Break
  breakDurationMinutes: int("break_duration_minutes").default(0).notNull(),
  // Status
  isActive: boolean("is_active").default(true).notNull(),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ([
  index("hr_shifts_store_idx").on(table.storeId, table.isActive),
]));

// Shift Days - per-day configuration for shifts (which days are work days)
export const hrShiftDays = mysqlTable("hr_shift_days", {
  id: varchar("id", { length: 64 }).primaryKey(),
  shiftId: varchar("shift_id", { length: 64 }).notNull(),
  dayOfWeek: int("day_of_week").notNull(), // 0=Sunday, 1=Monday, ..., 6=Saturday
  isWorkDay: boolean("is_work_day").default(true).notNull(),
  // Optional custom times for this day (overrides shift defaults)
  customStartTime: varchar("custom_start_time", { length: 5 }), // HH:MM
  customEndTime: varchar("custom_end_time", { length: 5 }), // HH:MM
  customOfficialHours: decimal("custom_official_hours", { precision: 4, scale: 1 }),
}, (table) => ([
  index("hr_shift_days_shift_idx").on(table.shiftId),
]));

// Rewards & Penalties - financial rewards or deductions for employees
export const hrRewardsPenalties = mysqlTable("hr_rewards_penalties", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  employeeId: varchar("employee_id", { length: 64 }).notNull(),
  type: varchar("type", { length: 20 }).notNull(), // reward, penalty
  amount: int("amount").notNull(), // amount in IQD
  reason: text("reason"),
  date: varchar("date", { length: 10 }).notNull(), // YYYY-MM-DD
  performedBy: varchar("performed_by", { length: 64 }),
  // Link to payroll if already included
  payrollId: varchar("payroll_id", { length: 64 }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ([
  index("hr_rp_store_date_idx").on(table.storeId, table.date),
  index("hr_rp_employee_idx").on(table.employeeId, table.date),
]));

// Advance Installments - track installment payments for advances
export const hrAdvanceInstallments = mysqlTable("hr_advance_installments", {
  id: varchar("id", { length: 64 }).primaryKey(),
  advanceId: varchar("advance_id", { length: 64 }).notNull(),
  installmentNumber: int("installment_number").notNull(),
  amount: int("amount").notNull(), // amount per installment in IQD
  dueDate: varchar("due_date", { length: 10 }).notNull(), // YYYY-MM-DD
  isPaid: boolean("is_paid").default(false).notNull(),
  paidDate: varchar("paid_date", { length: 10 }),
  payrollId: varchar("payroll_id", { length: 64 }), // linked payroll record
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ([
  index("hr_installments_advance_idx").on(table.advanceId),
  index("hr_installments_due_idx").on(table.dueDate, table.isPaid),
]));

// Official Holidays - company-wide holidays
export const hrHolidays = mysqlTable("hr_holidays", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  name: varchar("name", { length: 255 }).notNull(),
  date: varchar("date", { length: 10 }).notNull(), // YYYY-MM-DD
  // Recurring yearly (e.g., New Year) or one-time
  isRecurring: boolean("is_recurring").default(false).notNull(),
  // If recurring, store month-day only for matching
  recurringMonthDay: varchar("recurring_month_day", { length: 5 }), // MM-DD
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ([
  index("hr_holidays_store_date_idx").on(table.storeId, table.date),
]));

// HR Notifications - internal notification system
export const hrNotifications = mysqlTable("hr_notifications", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  recipientId: varchar("recipient_id", { length: 64 }).notNull(), // user who receives it
  type: varchar("type", { length: 50 }).notNull(), // leave_approved, leave_rejected, advance_approved, attendance_alert, etc.
  title: varchar("title", { length: 255 }).notNull(),
  message: text("message"),
  relatedEntityId: varchar("related_entity_id", { length: 64 }), // link to leave/advance/etc
  isRead: boolean("is_read").default(false).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ([
  index("hr_notifications_recipient_idx").on(table.recipientId, table.isRead),
  index("hr_notifications_store_idx").on(table.storeId, table.createdAt),
]));

// Type exports for new HR tables
export type HrShift = typeof hrShifts.$inferSelect;
export type NewHrShift = typeof hrShifts.$inferInsert;
export type HrShiftDay = typeof hrShiftDays.$inferSelect;
export type HrRewardPenalty = typeof hrRewardsPenalties.$inferSelect;
export type HrAdvanceInstallment = typeof hrAdvanceInstallments.$inferSelect;
export type HrHoliday = typeof hrHolidays.$inferSelect;
export type HrNotification = typeof hrNotifications.$inferSelect;


// ============================================
// SUPPORT TICKET SYSTEM
// ============================================

// Support Tickets - store owners can open tickets for help
export const supportTickets = mysqlTable("support_tickets", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  storeName: varchar("store_name", { length: 255 }).notNull(),
  openedBy: varchar("opened_by", { length: 255 }).notNull(), // user openId who created
  openedByName: varchar("opened_by_name", { length: 255 }).notNull(),
  subject: varchar("subject", { length: 500 }).notNull(),
  category: varchar("category", { length: 50 }).notNull(), // technical, billing, feature_request, general
  priority: varchar("priority", { length: 20 }).default("normal").notNull(), // low, normal, high, urgent
  status: varchar("status", { length: 20 }).default("open").notNull(), // open, in_progress, resolved, closed
  lastReplyAt: timestamp("last_reply_at"),
  lastReplyBy: varchar("last_reply_by", { length: 20 }), // 'store' or 'admin'
  storeLastReadAt: timestamp("store_last_read_at"),
  adminLastReadAt: timestamp("admin_last_read_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
  closedAt: timestamp("closed_at"),
}, (table) => ([
  index("support_tickets_store_idx").on(table.storeId, table.status),
  index("support_tickets_status_idx").on(table.status, table.createdAt),
]));

// Support Replies - messages within a ticket (chat-like)
export const supportReplies = mysqlTable("support_replies", {
  id: varchar("id", { length: 64 }).primaryKey(),
  ticketId: varchar("ticket_id", { length: 64 }).notNull(),
  senderId: varchar("sender_id", { length: 255 }).notNull(), // openId of sender
  senderName: varchar("sender_name", { length: 255 }).notNull(),
  senderRole: varchar("sender_role", { length: 20 }).notNull(), // 'store' or 'admin'
  message: text("message").notNull(),
  attachments: text("attachments"), // JSON array of URLs
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ([
  index("support_replies_ticket_idx").on(table.ticketId, table.createdAt),
]));

// Type exports for support system
export type SupportTicket = typeof supportTickets.$inferSelect;
export type NewSupportTicket = typeof supportTickets.$inferInsert;
export type SupportReply = typeof supportReplies.$inferSelect;
export type NewSupportReply = typeof supportReplies.$inferInsert;


// ============ UNIFIED STORE NOTIFICATIONS ============
// Central notification system for all store events
export const storeNotifications = mysqlTable("store_notifications", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  recipientId: varchar("recipient_id", { length: 64 }), // specific user, null = all store users
  type: varchar("type", { length: 50 }).notNull(),
  // Types: installment_overdue, low_stock, warranty_expiring, maintenance_ready,
  //        debt_overdue, subscription_expiring, support_reply, daily_summary,
  //        hr_leave_approved, hr_leave_rejected, hr_advance_approved, hr_advance_rejected, hr_attendance_alert
  category: varchar("category", { length: 30 }).notNull(),
  // Categories: finance, inventory, warranty, maintenance, hr, support, system
  title: varchar("title", { length: 255 }).notNull(),
  message: text("message"),
  // Navigation data
  relatedEntityId: varchar("related_entity_id", { length: 64 }),
  relatedEntityType: varchar("related_entity_type", { length: 50 }), // installment, inventory_item, warranty, maintenance, debt, subscription, support_ticket
  actionUrl: varchar("action_url", { length: 255 }), // frontend route to navigate to
  // Priority
  priority: varchar("priority", { length: 20 }).default("normal").notNull(), // low, normal, high, urgent
  // Read status
  isRead: boolean("is_read").default(false).notNull(),
  readAt: timestamp("read_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ([
  index("store_notif_store_idx").on(table.storeId, table.isRead, table.createdAt),
  index("store_notif_recipient_idx").on(table.recipientId, table.isRead),
  index("store_notif_type_idx").on(table.storeId, table.category),
]));

// Notification Preferences - per-store settings
export const notificationPreferences = mysqlTable("notification_preferences", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  // Toggle each notification type
  installmentOverdue: boolean("installment_overdue").default(true).notNull(),
  lowStock: boolean("low_stock").default(true).notNull(),
  warrantyExpiring: boolean("warranty_expiring").default(true).notNull(),
  maintenanceReady: boolean("maintenance_ready").default(true).notNull(),
  debtOverdue: boolean("debt_overdue").default(true).notNull(),
  subscriptionExpiring: boolean("subscription_expiring").default(true).notNull(),
  supportReply: boolean("support_reply").default(true).notNull(),
  dailySummary: boolean("daily_summary").default(true).notNull(),
  hrNotifications: boolean("hr_notifications").default(true).notNull(),
  // Thresholds
  lowStockThreshold: int("low_stock_threshold").default(5).notNull(),
  installmentOverdueDays: int("installment_overdue_days").default(1).notNull(),
  debtOverdueDays: int("debt_overdue_days").default(7).notNull(),
  updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
});

// Type exports for notifications
export type StoreNotification = typeof storeNotifications.$inferSelect;
export type NewStoreNotification = typeof storeNotifications.$inferInsert;
export type NotificationPreference = typeof notificationPreferences.$inferSelect;
export type NewNotificationPreference = typeof notificationPreferences.$inferInsert;

// ============ CASH REGISTER (القاصة) ============
export const cashRegisterSessions = mysqlTable("cash_register_sessions", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  openedBy: varchar("opened_by", { length: 255 }).notNull(),
  openedByUserId: varchar("opened_by_user_id", { length: 255 }),
  openedByEmployeeId: varchar("opened_by_employee_id", { length: 64 }),
  closedBy: varchar("closed_by", { length: 255 }),
  closedByUserId: varchar("closed_by_user_id", { length: 255 }),
  closedByEmployeeId: varchar("closed_by_employee_id", { length: 64 }),
  sessionDate: varchar("session_date", { length: 10 }).notNull(),
  status: varchar("status", { length: 20 }).notNull().default("open"), // open, closed
  // Opening balances
  openingBalanceIQD: int("opening_balance_iqd").default(0).notNull(),
  openingBalanceUSD: decimal("opening_balance_usd", { precision: 12, scale: 2 }).default("0").notNull(),
  // Closing balances (actual counted)
  closingBalanceIQD: int("closing_balance_iqd"),
  closingBalanceUSD: decimal("closing_balance_usd", { precision: 12, scale: 2 }),
  // Expected balances (calculated from transactions)
  expectedBalanceIQD: int("expected_balance_iqd").default(0),
  expectedBalanceUSD: decimal("expected_balance_usd", { precision: 12, scale: 2 }).default("0"),
  // Difference (surplus/deficit)
  differenceIQD: int("difference_iqd").default(0),
  differenceUSD: decimal("difference_usd", { precision: 12, scale: 2 }).default("0"),
  notes: text("notes"),
  openedAt: timestamp("opened_at").defaultNow().notNull(),
  closedAt: timestamp("closed_at"),
}, (table) => ([
  index("cash_sessions_store_idx").on(table.storeId),
  index("cash_sessions_date_idx").on(table.sessionDate),
]));

export const cashRegisterTransactions = mysqlTable("cash_register_transactions", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  sessionId: varchar("session_id", { length: 64 }).notNull(),
  userId: varchar("user_id", { length: 255 }).notNull(),
  employeeId: varchar("employee_id", { length: 64 }),
  // Transaction details
  transactionType: varchar("transaction_type", { length: 30 }).notNull(), // sale, expense, supplier_payment, debt_collection, installment_collection, delivery_settlement, deposit, withdrawal
  direction: varchar("direction", { length: 10 }).notNull(), // in, out
  amountIQD: int("amount_iqd").default(0).notNull(),
  amountUSD: decimal("amount_usd", { precision: 12, scale: 2 }).default("0").notNull(),
  currency: varchar("currency", { length: 10 }).notNull().default("IQD"), // IQD, USD
  // Reference to source
  referenceType: varchar("reference_type", { length: 50 }), // sale, expense, supplier_payment, debt_payment, installment_payment, delivery_settlement, manual
  referenceId: varchar("reference_id", { length: 64 }),
  description: text("description"),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ([
  index("cash_txn_store_idx").on(table.storeId),
  index("cash_txn_session_idx").on(table.sessionId),
  index("cash_txn_type_idx").on(table.transactionType),
  // DBP-07: source lookups (sale/exchange/payment -> its till rows).
  index("cash_txn_store_ref_idx").on(table.storeId, table.referenceType, table.referenceId),
]));

// ============ JOURNAL (دفتر اليومية) ============
export const journalEntries = mysqlTable("journal_entries", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  userId: varchar("user_id", { length: 255 }).notNull(),
  employeeId: varchar("employee_id", { length: 64 }),
  sequenceNumber: int("sequence_number").notNull(),
  entryDate: varchar("entry_date", { length: 10 }).notNull(),
  entryType: varchar("entry_type", { length: 50 }).notNull(), // sale, purchase, expense, debt, installment, delivery, supplier_payment, salary, return, exchange, maintenance, deposit, withdrawal
  description: text("description").notNull(),
  debitAmountIQD: int("debit_amount_iqd").default(0),
  creditAmountIQD: int("credit_amount_iqd").default(0),
  debitAmountUSD: decimal("debit_amount_usd", { precision: 12, scale: 2 }).default("0"),
  creditAmountUSD: decimal("credit_amount_usd", { precision: 12, scale: 2 }).default("0"),
  referenceType: varchar("reference_type", { length: 50 }),
  referenceId: varchar("reference_id", { length: 64 }),
  relatedParty: varchar("related_party", { length: 255 }), // customer name, supplier name, employee name
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ([
  index("journal_store_idx").on(table.storeId),
  index("journal_date_idx").on(table.entryDate),
  index("journal_type_idx").on(table.entryType),
  // DBP-07: correlated source lookups (sale -> its down-payment journal rows).
  index("journal_store_ref_idx").on(table.storeId, table.referenceType, table.referenceId),
  // One sequence number per store. Numbers are issued by journal_sequences
  // (row-locked counter); this constraint is the final guard.
  uniqueIndex("journal_store_seq_unique").on(table.storeId, table.sequenceNumber),
]));
// Per-store journal numbering counter. addJournalEntry increments the row
// inside the posting transaction, so concurrent postings serialise on the
// store's row and can never receive the same sequence number.
export const journalSequences = mysqlTable("journal_sequences", {
  storeId: varchar("store_id", { length: 64 }).primaryKey(),
  lastSequence: int("last_sequence").notNull().default(0),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Financial reversals preserve approved source events and record their exact
// reversing effects. A source event may be reversed once per store/type pair.
export const financialReversals = mysqlTable("financial_reversals", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  sourceType: varchar("source_type", { length: 50 }).notNull(), // supplier_payment, cash_transaction, payroll_payment, delivery_settlement
  sourceId: varchar("source_id", { length: 64 }).notNull(),
  reversalDate: varchar("reversal_date", { length: 10 }).notNull(),
  reason: text("reason").notNull(),
  amountIQD: int("amount_iqd").default(0).notNull(),
  amountUSD: decimal("amount_usd", { precision: 12, scale: 2 }).default("0").notNull(),
  sourceCashTransactionId: varchar("source_cash_transaction_id", { length: 64 }),
  sourceJournalEntryId: varchar("source_journal_entry_id", { length: 64 }),
  reversalCashTransactionId: varchar("reversal_cash_transaction_id", { length: 64 }),
  reversalJournalEntryId: varchar("reversal_journal_entry_id", { length: 64 }),
  reversedBy: varchar("reversed_by", { length: 255 }).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ([
  uniqueIndex("financial_reversals_source_unique_idx").on(table.storeId, table.sourceType, table.sourceId),
  index("financial_reversals_store_date_idx").on(table.storeId, table.reversalDate),
]));

// Accounting periods provide an auditable lock boundary for finalized dates.
export const accountingPeriods = mysqlTable("accounting_periods", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  periodStart: varchar("period_start", { length: 10 }).notNull(),
  periodEnd: varchar("period_end", { length: 10 }).notNull(),
  status: varchar("status", { length: 20 }).default("open").notNull(), // open, closed
  closingNotes: text("closing_notes"),
  closedAt: timestamp("closed_at"),
  closedBy: varchar("closed_by", { length: 255 }),
  reopenedAt: timestamp("reopened_at"),
  reopenedBy: varchar("reopened_by", { length: 255 }),
  reopenReason: text("reopen_reason"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ([
  uniqueIndex("accounting_periods_store_range_unique_idx").on(table.storeId, table.periodStart, table.periodEnd),
  index("accounting_periods_store_status_idx").on(table.storeId, table.status),
]));

// Type exports for cash register and journal
export type CashRegisterSession = typeof cashRegisterSessions.$inferSelect;
export type NewCashRegisterSession = typeof cashRegisterSessions.$inferInsert;
export type CashRegisterTransaction = typeof cashRegisterTransactions.$inferSelect;
export type NewCashRegisterTransaction = typeof cashRegisterTransactions.$inferInsert;
export type JournalEntry = typeof journalEntries.$inferSelect;
export type NewJournalEntry = typeof journalEntries.$inferInsert;

// ==================== SMART ATTENDANCE (engine ported from Dawam) ====================
// Epoch-millisecond columns are BIGINT; every row is scoped by store_id.

/** One row per store: the single work location (fence) and the punch rules. */
export const attendanceSettings = mysqlTable("attendance_settings", {
  storeId: varchar("store_id", { length: 64 }).primaryKey(),
  enabled: boolean("enabled").default(false).notNull(),
  locationName: varchar("location_name", { length: 160 }),
  lat: double("lat"),
  lng: double("lng"),
  radiusM: int("radius_m").default(100).notNull(),
  maxAccuracyM: int("max_accuracy_m").default(50).notNull(),
  faceMatchEnabled: boolean("face_match_enabled").default(true).notNull(),
  faceMatchThreshold: double("face_match_threshold").default(0.5).notNull(),
  faceLiveness: boolean("face_liveness").default(true).notNull(),
  graceMinutes: int("grace_minutes").default(10).notNull(),
  lateCountMode: varchar("late_count_mode", { length: 12 }).default("after_grace").notNull(),
  halfDayLateMinutes: int("half_day_late_minutes").default(240).notNull(),
  earlyLeaveGraceMinutes: int("early_leave_grace_minutes").default(5).notNull(),
  overtimeMinMinutes: int("overtime_min_minutes").default(30).notNull(),
  missingOutAfterHours: int("missing_out_after_hours").default(4).notNull(),
  weekendDays: json("weekend_days").$type<number[]>(),
  /** First Baghdad business day the punch engine may mark absences (YYYY-MM-DD). */
  trackingStartDate: varchar("tracking_start_date", { length: 10 }),
  updatedBy: varchar("updated_by", { length: 64 }),
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
  updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
});

/** Single-use enrollment links (only the SHA-256 hash of the token is stored). */
export const attendanceEnrollments = mysqlTable("attendance_enrollments", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  employeeId: varchar("employee_id", { length: 64 }).notNull(),
  tokenHash: varchar("token_hash", { length: 64 }).notNull(),
  expiresAt: bigint("expires_at", { mode: "number" }).notNull(),
  usedAt: bigint("used_at", { mode: "number" }),
  revokedAt: bigint("revoked_at", { mode: "number" }),
  createdBy: varchar("created_by", { length: 64 }).notNull(),
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
}, (table) => ([
  uniqueIndex("attendance_enrollments_token_unique_idx").on(table.tokenHash),
  index("attendance_enrollments_store_employee_idx").on(table.storeId, table.employeeId),
]));

/** WebAuthn passkeys (Face ID / fingerprint) bound to one employee's phone. */
export const attendanceDevices = mysqlTable("attendance_devices", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  employeeId: varchar("employee_id", { length: 64 }).notNull(),
  credentialId: varchar("credential_id", { length: 512 }).notNull(),
  publicKey: text("public_key").notNull(),
  counter: bigint("counter", { mode: "number" }).default(0).notNull(),
  transports: json("transports").$type<string[] | null>(),
  deviceType: varchar("device_type", { length: 32 }),
  backedUp: boolean("backed_up").default(false).notNull(),
  label: varchar("label", { length: 160 }),
  rpId: varchar("rp_id", { length: 255 }).notNull(),
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
  lastUsedAt: bigint("last_used_at", { mode: "number" }),
  revokedAt: bigint("revoked_at", { mode: "number" }),
}, (table) => ([
  uniqueIndex("attendance_devices_credential_unique_idx").on(table.credentialId),
  index("attendance_devices_store_employee_idx").on(table.storeId, table.employeeId),
]));

/** Single-use WebAuthn challenges (2 minutes). */
export const attendanceChallenges = mysqlTable("attendance_challenges", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  challenge: varchar("challenge", { length: 255 }).notNull(),
  purpose: varchar("purpose", { length: 20 }).notNull(), // register | punch
  subjectId: varchar("subject_id", { length: 64 }).notNull(), // hr employee id
  rpId: varchar("rp_id", { length: 255 }).notNull(),
  origin: varchar("origin", { length: 255 }).notNull(),
  expiresAt: bigint("expires_at", { mode: "number" }).notNull(),
  consumedAt: bigint("consumed_at", { mode: "number" }),
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
}, (table) => ([
  uniqueIndex("attendance_challenges_challenge_unique_idx").on(table.challenge),
  index("attendance_challenges_expires_idx").on(table.expiresAt),
]));

/** Per-employee biometric reference. The face template is AES-256-GCM encrypted and never sent to a client. */
export const attendanceProfiles = mysqlTable("attendance_profiles", {
  employeeId: varchar("employee_id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  referencePhotoKey: varchar("reference_photo_key", { length: 255 }),
  faceTemplate: text("face_template"),
  faceEnrolledAt: bigint("face_enrolled_at", { mode: "number" }),
  biometricConsentAt: bigint("biometric_consent_at", { mode: "number" }),
  updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
}, (table) => ([
  index("attendance_profiles_store_idx").on(table.storeId),
]));

/** Every punch attempt: accepted punches count; rejected attempts are kept (without images) for the owner. */
export const attendancePunches = mysqlTable("attendance_punches", {
  id: varchar("id", { length: 64 }).primaryKey(),
  storeId: varchar("store_id", { length: 64 }).notNull(),
  employeeId: varchar("employee_id", { length: 64 }).notNull(),
  kind: varchar("kind", { length: 3 }).notNull(), // in | out
  status: varchar("status", { length: 10 }).notNull(), // accepted | rejected
  rejectReason: varchar("reject_reason", { length: 40 }),
  serverTime: bigint("server_time", { mode: "number" }).notNull(),
  workDate: varchar("work_date", { length: 10 }).notNull(),
  lat: double("lat"),
  lng: double("lng"),
  accuracyM: double("accuracy_m"),
  distanceM: double("distance_m"),
  withinFence: boolean("within_fence").default(false).notNull(),
  selfieKey: varchar("selfie_key", { length: 255 }),
  challengeKey: varchar("challenge_key", { length: 255 }),
  faceResult: varchar("face_result", { length: 16 }),
  faceDistance: double("face_distance"),
  livenessOk: boolean("liveness_ok"),
  flags: json("flags").$type<string[]>(),
  ip: varchar("ip", { length: 64 }),
  userAgent: varchar("user_agent", { length: 255 }),
  deviceId: varchar("device_id", { length: 64 }),
  createdAt: bigint("created_at", { mode: "number" }).notNull(),
}, (table) => ([
  index("attendance_punches_store_employee_time_idx").on(table.storeId, table.employeeId, table.serverTime),
  index("attendance_punches_store_date_idx").on(table.storeId, table.workDate),
]));

export type AttendanceSettingsRow = typeof attendanceSettings.$inferSelect;
export type AttendanceDevice = typeof attendanceDevices.$inferSelect;
export type AttendanceProfile = typeof attendanceProfiles.$inferSelect;
export type AttendancePunch = typeof attendancePunches.$inferSelect;
// Audited administrative overlay; this table is not a biometric punch source.
export { attendanceCheckoutCorrections } from "./attendanceCorrectionsSchema";

// Immutable administrative day/late-waiver decisions, never biometric punches.
export { attendanceFullDayApprovals } from "./attendanceFullDayApprovalsSchema";
export { customerPurchases } from "./customerPurchasesSchema";
export { purchasePaymentTerms } from "./purchasePaymentTermsSchema";
export { inventoryManualBatches, inventoryManualEntries, inventoryManualAudit, inventoryImeiLocks } from "./existingStockSchema";

// Batch 2 source-only request ledger; no migration is applied by this export.
export { renewalRequests, renewalRequestEvents } from "./renewalRequestsSchema";

// Batch 6 source-only financial ledger; owner approval precedes schema activation.
export { platformFinanceAgentState, platformSettlements, platformSettlementAllocations, platformPlanVersions, platformPlanProposals, platformPlanDecisions } from "./platformFinanceSchema";

// B5 optional platform delegation schema; source only, no automatic migration.
export { platformDelegationGrants, platformDelegationAudit, platformSubscriptionProposals } from "./platformDelegationSchema";
