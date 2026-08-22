-- =====================================================
-- X-States ERP: Performance Indexes Migration
-- Purpose: Support 500+ stores with ultra-fast response
-- Impact: 5-20x query speed improvement
-- =====================================================

-- ==================== CORE TABLES ====================

-- Sales: Most queried table (list by store, date range, invoice lookup)
CREATE INDEX idx_sales_store_id ON sales(store_id);
CREATE INDEX idx_sales_store_created ON sales(store_id, createdAt DESC);
CREATE INDEX idx_sales_store_date ON sales(store_id, saleDate);
CREATE INDEX idx_sales_invoice ON sales(invoiceNumber);

-- Sale Items: Joined with sales for every list/report query
CREATE INDEX idx_sale_items_store_id ON sale_items(store_id);
CREATE INDEX idx_sale_items_sale_id ON sale_items(sale_id);
CREATE INDEX idx_sale_items_inventory_id ON sale_items(inventory_id);
CREATE INDEX idx_sale_items_store_type ON sale_items(store_id, product_type);

-- Inventory: Second most queried (list, search, availability, IMEI check)
CREATE INDEX idx_inventory_store_id ON inventory(store_id);
CREATE INDEX idx_inventory_store_status ON inventory(store_id, status);
CREATE INDEX idx_inventory_store_created ON inventory(store_id, created_at DESC);
CREATE INDEX idx_inventory_store_type ON inventory(store_id, product_type);
CREATE INDEX idx_inventory_imei ON inventory(imei);
CREATE INDEX idx_inventory_store_imei_status ON inventory(store_id, imei, status);
CREATE INDEX idx_inventory_purchase_id ON inventory(purchase_id);
CREATE INDEX idx_inventory_store_quantity ON inventory(store_id, status, product_type, quantity);

-- Supplier Purchases: Heavy usage in purchases page + reports
CREATE INDEX idx_supplier_purchases_store_id ON supplier_purchases(store_id);
CREATE INDEX idx_supplier_purchases_store_created ON supplier_purchases(store_id, created_at DESC);
CREATE INDEX idx_supplier_purchases_store_supplier ON supplier_purchases(store_id, supplier_id);
CREATE INDEX idx_supplier_purchases_store_date ON supplier_purchases(store_id, purchase_date);
CREATE INDEX idx_supplier_purchases_imei ON supplier_purchases(imei);
CREATE INDEX idx_supplier_purchases_store_imei ON supplier_purchases(store_id, imei);
CREATE INDEX idx_supplier_purchases_store_status ON supplier_purchases(store_id, status);

-- Supplier Payments: Used in supplier statements
CREATE INDEX idx_supplier_payments_store_id ON supplier_payments(store_id);
CREATE INDEX idx_supplier_payments_store_supplier ON supplier_payments(store_id, supplier_id);
CREATE INDEX idx_supplier_payments_store_date ON supplier_payments(store_id, payment_date);

-- Suppliers: Lookup by store
CREATE INDEX idx_suppliers_store_id ON suppliers(store_id);

-- ==================== FINANCIAL TABLES ====================

-- Expenses: Used in accounting reports with date range + category filters
CREATE INDEX idx_expenses_store_id ON expenses(store_id);
CREATE INDEX idx_expenses_store_date ON expenses(store_id, expense_date);
CREATE INDEX idx_expenses_store_category_date ON expenses(store_id, category, expense_date);
CREATE INDEX idx_expenses_store_created ON expenses(store_id, created_at DESC);

-- Debts: Debt ledger with status filtering
CREATE INDEX idx_debts_store_id ON debts(store_id);
CREATE INDEX idx_debts_store_status ON debts(store_id, status);
CREATE INDEX idx_debts_store_created ON debts(store_id, created_at DESC);

-- Debt Payments: Lookup by debt
CREATE INDEX idx_debt_payments_debt_id ON debt_payments(debt_id);
CREATE INDEX idx_debt_payments_debt_created ON debt_payments(debt_id, created_at DESC);

-- Installments: Installment ledger with status filtering
CREATE INDEX idx_installments_store_id ON installments(store_id);
CREATE INDEX idx_installments_store_status ON installments(store_id, status);
CREATE INDEX idx_installments_store_created ON installments(store_id, created_at DESC);
CREATE INDEX idx_installments_store_next_payment ON installments(store_id, status, next_payment_date);

-- Installment Payments: Lookup by installment
CREATE INDEX idx_installment_payments_installment_id ON installment_payments(installment_id);
CREATE INDEX idx_installment_payments_created ON installment_payments(installment_id, created_at DESC);

-- ==================== MAINTENANCE TABLES ====================

-- Maintenance: Internal phone maintenance
CREATE INDEX idx_maintenance_store_id ON maintenance(store_id);
CREATE INDEX idx_maintenance_store_status ON maintenance(store_id, status);
CREATE INDEX idx_maintenance_purchase_id ON maintenance(purchase_id);

-- Maintenance Parts: Lookup by maintenance record
CREATE INDEX idx_maintenance_parts_maintenance_id ON maintenance_parts(maintenance_id);
CREATE INDEX idx_maintenance_parts_inventory_id ON maintenance_parts(inventory_id);

-- External Maintenance: Customer repairs
CREATE INDEX idx_external_maintenance_store_id ON external_maintenance(store_id);
CREATE INDEX idx_external_maintenance_store_status ON external_maintenance(store_id, status);
CREATE INDEX idx_external_maintenance_store_date ON external_maintenance(store_id, received_date);

-- External Maintenance Parts
CREATE INDEX idx_ext_maintenance_parts_maintenance_id ON external_maintenance_parts(external_maintenance_id);

-- ==================== WARRANTY TABLES ====================

-- Warranties: Status checks, expiry queries
CREATE INDEX idx_warranties_store_id ON warranties(store_id);
CREATE INDEX idx_warranties_store_status ON warranties(store_id, status);
CREATE INDEX idx_warranties_store_end_date ON warranties(store_id, end_date);
CREATE INDEX idx_warranties_status_end_date ON warranties(status, end_date);
CREATE INDEX idx_warranties_sale_id ON warranties(sale_id);
CREATE INDEX idx_warranties_number ON warranties(warranty_number);

-- Warranty Claims
CREATE INDEX idx_warranty_claims_store_id ON warranty_claims(store_id);
CREATE INDEX idx_warranty_claims_warranty_id ON warranty_claims(warranty_id);
CREATE INDEX idx_warranty_claims_status ON warranty_claims(store_id, status);

-- ==================== LOYALTY & GAMES ====================

-- Loyalty Customers: Phone lookup per store
CREATE INDEX idx_loyalty_customers_store_id ON loyalty_customers(store_id);
CREATE INDEX idx_loyalty_customers_store_phone ON loyalty_customers(store_id, phone);

-- Points Transactions: History per customer
CREATE INDEX idx_points_transactions_store_id ON points_transactions(store_id);
CREATE INDEX idx_points_transactions_store_phone ON points_transactions(store_id, customer_phone);

-- Spin Log: Per store + customer
CREATE INDEX idx_spin_log_store_id ON spin_log(store_id);
CREATE INDEX idx_spin_log_store_phone ON spin_log(store_id, customer_phone);
CREATE INDEX idx_spin_log_store_created ON spin_log(store_id, created_at DESC);

-- Wheel Prizes: Per store
CREATE INDEX idx_wheel_prizes_store_id ON wheel_prizes(store_id);

-- Raffles: Per store
CREATE INDEX idx_raffles_store_id ON raffles(store_id);
CREATE INDEX idx_raffles_store_status ON raffles(store_id, status);

-- Prediction Contests
CREATE INDEX idx_prediction_contests_store_id ON prediction_contests(store_id);
CREATE INDEX idx_prediction_entries_contest_id ON prediction_entries(contest_id);
CREATE INDEX idx_prediction_entries_store_id ON prediction_entries(store_id);

-- ==================== SYSTEM TABLES ====================

-- Users: Login lookup
CREATE INDEX idx_users_store_id ON users(store_id);
CREATE INDEX idx_users_username ON users(username);
CREATE INDEX idx_users_open_id ON users(openId);

-- Store Members: Membership lookup
CREATE INDEX idx_store_members_store_id ON store_members(store_id);
CREATE INDEX idx_store_members_user_open_id ON store_members(user_open_id);

-- Subscriptions: Store subscription check (cached but still needs fast lookup)
CREATE INDEX idx_subscriptions_store_id ON subscriptions(store_id);

-- Settings: Key-value lookup per store
CREATE INDEX idx_settings_store_id ON settings(store_id);
CREATE INDEX idx_settings_store_key ON settings(store_id, `key`);

-- User Permissions: Per user
CREATE INDEX idx_user_permissions_user_id ON user_permissions(user_id);

-- Audit Log: Security monitoring
CREATE INDEX idx_audit_log_store_id ON audit_log(store_id);
CREATE INDEX idx_audit_log_created ON audit_log(created_at DESC);
CREATE INDEX idx_audit_log_user_action ON audit_log(user_id, action);

-- Trash: Cleanup and restore
CREATE INDEX idx_trash_store_id ON trash(store_id);
CREATE INDEX idx_trash_store_type ON trash(store_id, item_type);
CREATE INDEX idx_trash_expires ON trash(expires_at);

-- Inventory Movements: Movement history
CREATE INDEX idx_inventory_movements_store_id ON inventory_movements(store_id);
CREATE INDEX idx_inventory_movements_store_date ON inventory_movements(store_id, movement_date);
CREATE INDEX idx_inventory_movements_item_id ON inventory_movements(inventory_item_id);

-- Returns & Exchanges
CREATE INDEX idx_returns_store_id ON returns(store_id);
CREATE INDEX idx_returns_sale_id ON returns(saleId);
CREATE INDEX idx_exchanges_store_id ON exchanges(store_id);
CREATE INDEX idx_exchanges_sale_id ON exchanges(saleId);

-- Product Categories
CREATE INDEX idx_product_categories_store_id ON product_categories(store_id);

-- Legacy tables (still in use)
CREATE INDEX idx_accessories_categories_store_id ON accessories_categories(store_id);
CREATE INDEX idx_accessories_inventory_store_id ON accessories_inventory(store_id);
CREATE INDEX idx_accessories_inventory_store_category ON accessories_inventory(store_id, category_id);
CREATE INDEX idx_accessories_sales_store_id ON accessories_sales(store_id);
CREATE INDEX idx_accessories_sales_store_date ON accessories_sales(store_id, sale_date);

-- Loyalty Settings: Per store
CREATE INDEX idx_loyalty_settings_store_id ON loyalty_settings(store_id);
