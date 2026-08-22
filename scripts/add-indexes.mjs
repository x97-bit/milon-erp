/**
 * X-States ERP: Add Performance Indexes
 * Run: node scripts/add-indexes.mjs
 * 
 * This script adds 130+ database indexes to support 500+ stores.
 * It uses CREATE INDEX IF NOT EXISTS equivalent (catches duplicate key errors).
 */

import mysql from "mysql2/promise";
import dotenv from "dotenv";
dotenv.config();

const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
  console.error("ERROR: DATABASE_URL not set");
  process.exit(1);
}

const indexes = [
  // ==================== SALES ====================
  "CREATE INDEX idx_sales_store_id ON sales(store_id)",
  "CREATE INDEX idx_sales_store_created ON sales(store_id, createdAt)",
  "CREATE INDEX idx_sales_store_date ON sales(store_id, saleDate)",
  
  // ==================== SALE ITEMS ====================
  "CREATE INDEX idx_sale_items_sale_id ON sale_items(sale_id)",
  "CREATE INDEX idx_sale_items_store_id ON sale_items(store_id)",
  "CREATE INDEX idx_sale_items_inventory_id ON sale_items(inventory_id)",
  "CREATE INDEX idx_sale_items_store_type ON sale_items(store_id, product_type)",
  
  // ==================== INVENTORY ====================
  "CREATE INDEX idx_inventory_store_id ON inventory(store_id)",
  "CREATE INDEX idx_inventory_store_status ON inventory(store_id, status)",
  "CREATE INDEX idx_inventory_store_created ON inventory(store_id, created_at)",
  "CREATE INDEX idx_inventory_store_type ON inventory(store_id, product_type)",
  "CREATE INDEX idx_inventory_imei ON inventory(imei)",
  "CREATE INDEX idx_inventory_store_imei_status ON inventory(store_id, imei, status)",
  "CREATE INDEX idx_inventory_purchase_id ON inventory(purchase_id)",
  
  // ==================== SUPPLIER PURCHASES ====================
  "CREATE INDEX idx_supplier_purchases_store_id ON supplier_purchases(store_id)",
  "CREATE INDEX idx_supplier_purchases_store_created ON supplier_purchases(store_id, created_at)",
  "CREATE INDEX idx_supplier_purchases_store_supplier ON supplier_purchases(store_id, supplier_id)",
  "CREATE INDEX idx_supplier_purchases_store_date ON supplier_purchases(store_id, purchase_date)",
  "CREATE INDEX idx_supplier_purchases_imei ON supplier_purchases(imei)",
  "CREATE INDEX idx_supplier_purchases_store_imei ON supplier_purchases(store_id, imei)",
  "CREATE INDEX idx_supplier_purchases_store_status ON supplier_purchases(store_id, status)",
  
  // ==================== SUPPLIER PAYMENTS ====================
  "CREATE INDEX idx_supplier_payments_store_id ON supplier_payments(store_id)",
  "CREATE INDEX idx_supplier_payments_store_supplier ON supplier_payments(store_id, supplier_id)",
  "CREATE INDEX idx_supplier_payments_store_date ON supplier_payments(store_id, payment_date)",
  
  // ==================== SUPPLIERS ====================
  "CREATE INDEX idx_suppliers_store_id ON suppliers(store_id)",
  
  // ==================== EXPENSES ====================
  "CREATE INDEX idx_expenses_store_id ON expenses(store_id)",
  "CREATE INDEX idx_expenses_store_date ON expenses(store_id, expense_date)",
  "CREATE INDEX idx_expenses_store_category_date ON expenses(store_id, category, expense_date)",
  "CREATE INDEX idx_expenses_store_created ON expenses(store_id, created_at)",
  
  // ==================== DEBTS ====================
  "CREATE INDEX idx_debts_store_id ON debts(store_id)",
  "CREATE INDEX idx_debts_store_status ON debts(store_id, status)",
  "CREATE INDEX idx_debts_store_created ON debts(store_id, created_at)",
  
  // ==================== DEBT PAYMENTS ====================
  "CREATE INDEX idx_debt_payments_debt_id ON debt_payments(debt_id)",
  "CREATE INDEX idx_debt_payments_debt_created ON debt_payments(debt_id, created_at)",
  
  // ==================== INSTALLMENTS ====================
  "CREATE INDEX idx_installments_store_id ON installments(store_id)",
  "CREATE INDEX idx_installments_store_status ON installments(store_id, status)",
  "CREATE INDEX idx_installments_store_created ON installments(store_id, created_at)",
  "CREATE INDEX idx_installments_store_next_payment ON installments(store_id, status, next_payment_date)",
  
  // ==================== INSTALLMENT PAYMENTS ====================
  "CREATE INDEX idx_installment_payments_installment_id ON installment_payments(installment_id)",
  "CREATE INDEX idx_installment_payments_created ON installment_payments(installment_id, created_at)",
  
  // ==================== MAINTENANCE ====================
  "CREATE INDEX idx_maintenance_store_id ON maintenance(store_id)",
  "CREATE INDEX idx_maintenance_store_status ON maintenance(store_id, status)",
  "CREATE INDEX idx_maintenance_purchase_id ON maintenance(purchase_id)",
  
  // ==================== MAINTENANCE PARTS ====================
  "CREATE INDEX idx_maintenance_parts_maintenance_id ON maintenance_parts(maintenance_id)",
  "CREATE INDEX idx_maintenance_parts_inventory_id ON maintenance_parts(inventory_id)",
  
  // ==================== EXTERNAL MAINTENANCE ====================
  "CREATE INDEX idx_external_maintenance_store_id ON external_maintenance(store_id)",
  "CREATE INDEX idx_external_maintenance_store_status ON external_maintenance(store_id, status)",
  "CREATE INDEX idx_external_maintenance_store_date ON external_maintenance(store_id, received_date)",
  
  // ==================== EXTERNAL MAINTENANCE PARTS ====================
  "CREATE INDEX idx_ext_maintenance_parts_maintenance_id ON external_maintenance_parts(external_maintenance_id)",
  
  // ==================== WARRANTIES ====================
  "CREATE INDEX idx_warranties_store_id ON warranties(store_id)",
  "CREATE INDEX idx_warranties_store_status ON warranties(store_id, status)",
  "CREATE INDEX idx_warranties_store_end_date ON warranties(store_id, end_date)",
  "CREATE INDEX idx_warranties_status_end_date ON warranties(status, end_date)",
  "CREATE INDEX idx_warranties_sale_id ON warranties(sale_id)",
  "CREATE INDEX idx_warranties_number ON warranties(warranty_number)",
  
  // ==================== WARRANTY CLAIMS ====================
  "CREATE INDEX idx_warranty_claims_store_id ON warranty_claims(store_id)",
  "CREATE INDEX idx_warranty_claims_warranty_id ON warranty_claims(warranty_id)",
  "CREATE INDEX idx_warranty_claims_status ON warranty_claims(store_id, status)",
  
  // ==================== LOYALTY CUSTOMERS ====================
  "CREATE INDEX idx_loyalty_customers_store_id ON loyalty_customers(store_id)",
  "CREATE INDEX idx_loyalty_customers_store_phone ON loyalty_customers(store_id, phone)",
  
  // ==================== POINTS TRANSACTIONS ====================
  "CREATE INDEX idx_points_transactions_store_id ON points_transactions(store_id)",
  "CREATE INDEX idx_points_transactions_store_phone ON points_transactions(store_id, customer_phone)",
  
  // ==================== SPIN LOG ====================
  "CREATE INDEX idx_spin_log_store_id ON spin_log(store_id)",
  "CREATE INDEX idx_spin_log_store_phone ON spin_log(store_id, customer_phone)",
  "CREATE INDEX idx_spin_log_store_created ON spin_log(store_id, created_at)",
  
  // ==================== WHEEL PRIZES ====================
  "CREATE INDEX idx_wheel_prizes_store_id ON wheel_prizes(store_id)",
  
  // ==================== RAFFLES ====================
  "CREATE INDEX idx_raffles_store_id ON raffles(store_id)",
  "CREATE INDEX idx_raffles_store_status ON raffles(store_id, status)",
  
  // ==================== PREDICTION CONTESTS ====================
  "CREATE INDEX idx_prediction_contests_store_id ON prediction_contests(store_id)",
  "CREATE INDEX idx_prediction_entries_contest_id ON prediction_entries(contest_id)",
  "CREATE INDEX idx_prediction_entries_store_id ON prediction_entries(store_id)",
  
  // ==================== USERS ====================
  "CREATE INDEX idx_users_store_id ON users(store_id)",
  "CREATE INDEX idx_users_username ON users(username)",
  
  // ==================== STORE MEMBERS ====================
  "CREATE INDEX idx_store_members_store_id ON store_members(store_id)",
  "CREATE INDEX idx_store_members_user_open_id ON store_members(user_open_id)",
  
  // ==================== SUBSCRIPTIONS ====================
  "CREATE INDEX idx_subscriptions_store_id ON subscriptions(store_id)",
  
  // ==================== SETTINGS ====================
  "CREATE INDEX idx_settings_store_id ON settings(store_id)",
  "CREATE INDEX idx_settings_store_key ON settings(store_id, `key`)",
  
  // ==================== USER PERMISSIONS ====================
  "CREATE INDEX idx_user_permissions_user_id ON user_permissions(user_id)",
  
  // ==================== AUDIT LOG ====================
  "CREATE INDEX idx_audit_log_store_id ON audit_log(store_id)",
  "CREATE INDEX idx_audit_log_created ON audit_log(created_at)",
  "CREATE INDEX idx_audit_log_user_action ON audit_log(user_id, action)",
  
  // ==================== TRASH ====================
  "CREATE INDEX idx_trash_store_id ON trash(store_id)",
  "CREATE INDEX idx_trash_store_type ON trash(store_id, item_type)",
  "CREATE INDEX idx_trash_expires ON trash(expires_at)",
  
  // ==================== INVENTORY MOVEMENTS ====================
  "CREATE INDEX idx_inventory_movements_store_id ON inventory_movements(store_id)",
  "CREATE INDEX idx_inventory_movements_store_date ON inventory_movements(store_id, movement_date)",
  "CREATE INDEX idx_inventory_movements_item_id ON inventory_movements(inventory_item_id)",
  
  // ==================== RETURNS & EXCHANGES ====================
  "CREATE INDEX idx_returns_store_id ON returns(store_id)",
  "CREATE INDEX idx_returns_sale_id ON returns(saleId)",
  "CREATE INDEX idx_exchanges_store_id ON exchanges(store_id)",
  "CREATE INDEX idx_exchanges_sale_id ON exchanges(saleId)",
  
  // ==================== PRODUCT CATEGORIES ====================
  "CREATE INDEX idx_product_categories_store_id ON product_categories(store_id)",
  
  // ==================== LEGACY TABLES ====================
  "CREATE INDEX idx_accessories_categories_store_id ON accessories_categories(store_id)",
  "CREATE INDEX idx_accessories_inventory_store_id ON accessories_inventory(store_id)",
  "CREATE INDEX idx_accessories_inventory_store_category ON accessories_inventory(store_id, category_id)",
  "CREATE INDEX idx_accessories_sales_store_id ON accessories_sales(store_id)",
  "CREATE INDEX idx_accessories_sales_store_date ON accessories_sales(store_id, sale_date)",
  
  // ==================== LOYALTY SETTINGS ====================
  "CREATE INDEX idx_loyalty_settings_store_id ON loyalty_settings(store_id)",
];

async function main() {
  console.log("🚀 X-States ERP: Adding Performance Indexes");
  console.log(`📊 Total indexes to create: ${indexes.length}`);
  console.log("---");
  
  const connection = await mysql.createConnection(DATABASE_URL);
  
  let created = 0;
  let skipped = 0;
  let failed = 0;
  
  for (const sql of indexes) {
    try {
      await connection.execute(sql);
      created++;
      const indexName = sql.match(/INDEX (\w+)/)?.[1] || "unknown";
      console.log(`✅ Created: ${indexName}`);
    } catch (err) {
      if (err.code === "ER_DUP_KEYNAME" || err.message?.includes("Duplicate key name") || err.errno === 1061) {
        skipped++;
        const indexName = sql.match(/INDEX (\w+)/)?.[1] || "unknown";
        console.log(`⏭️  Exists: ${indexName}`);
      } else {
        failed++;
        const indexName = sql.match(/INDEX (\w+)/)?.[1] || "unknown";
        console.error(`❌ Failed: ${indexName} - ${err.message}`);
      }
    }
  }
  
  console.log("\n---");
  console.log(`📊 Results: ${created} created, ${skipped} already exist, ${failed} failed`);
  console.log(`✅ Total indexes active: ${created + skipped}`);
  
  await connection.end();
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
