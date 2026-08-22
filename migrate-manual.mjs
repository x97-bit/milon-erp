import mysql from 'mysql2/promise';
import dotenv from 'dotenv';
dotenv.config();

const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
  console.error("DATABASE_URL not set");
  process.exit(1);
}

async function main() {
  const connection = await mysql.createConnection(DATABASE_URL);
  
  // Helper to run SQL and ignore errors (for idempotent operations)
  async function run(sql, ignoreErrors = true) {
    try {
      await connection.execute(sql);
      console.log(`✓ ${sql.substring(0, 80)}...`);
    } catch (err) {
      if (ignoreErrors) {
        console.log(`⚠ Skipped (already exists/applied): ${err.message.substring(0, 80)}`);
      } else {
        throw err;
      }
    }
  }

  console.log("=== Starting schema migration ===\n");

  // 1. Alter inventory table - add missing columns
  await run(`ALTER TABLE inventory ADD COLUMN user_id varchar(255) NOT NULL DEFAULT 'admin'`);
  await run(`ALTER TABLE inventory ADD COLUMN purchase_id varchar(64)`);
  await run(`ALTER TABLE inventory ADD COLUMN product_type varchar(30) NOT NULL DEFAULT 'phone'`);
  await run(`ALTER TABLE inventory ADD COLUMN name varchar(255) NOT NULL DEFAULT ''`);
  await run(`ALTER TABLE inventory ADD COLUMN quantity int NOT NULL DEFAULT 1`);
  await run(`ALTER TABLE inventory ADD COLUMN min_quantity int DEFAULT 0`);
  await run(`ALTER TABLE inventory ADD COLUMN purchase_currency varchar(10) DEFAULT 'USD'`);
  await run(`ALTER TABLE inventory ADD COLUMN purchase_price_per_unit decimal(12,2) DEFAULT '0'`);
  await run(`ALTER TABLE inventory ADD COLUMN purchase_price_original decimal(12,2) DEFAULT '0'`);
  await run(`ALTER TABLE inventory ADD COLUMN exchange_rate_at_purchase decimal(10,2) DEFAULT '1480'`);
  await run(`ALTER TABLE inventory ADD COLUMN maintenance_cost_dinar int DEFAULT 0`);
  await run(`ALTER TABLE inventory ADD COLUMN parts_cost int DEFAULT 0`);
  await run(`ALTER TABLE inventory ADD COLUMN labor_cost int DEFAULT 0`);
  await run(`ALTER TABLE inventory ADD COLUMN total_cost_dinar int DEFAULT 0`);
  await run(`ALTER TABLE inventory ADD COLUMN sale_price_dinar int DEFAULT 0`);
  await run(`ALTER TABLE inventory ADD COLUMN sale_price_usd int DEFAULT 0`);
  await run(`ALTER TABLE inventory ADD COLUMN item_status varchar(30) DEFAULT 'new'`);
  await run(`ALTER TABLE inventory ADD COLUMN purchase_date varchar(10)`);
  await run(`ALTER TABLE inventory ADD COLUMN barcode varchar(100)`);
  await run(`ALTER TABLE inventory ADD COLUMN sku varchar(100)`);
  await run(`ALTER TABLE inventory ADD COLUMN category varchar(100)`);
  await run(`ALTER TABLE inventory ADD COLUMN updated_at timestamp DEFAULT CURRENT_TIMESTAMP`);
  
  // Update name from model for existing records
  await run(`UPDATE inventory SET name = model WHERE name = '' AND model IS NOT NULL AND model != ''`);
  // Update status from 'available' to 'in_stock'
  await run(`UPDATE inventory SET status = 'in_stock' WHERE status = 'available'`);
  
  // Modify columns that need type changes (varchar(21) -> varchar(64))
  await run(`ALTER TABLE inventory MODIFY COLUMN id varchar(64) NOT NULL`);
  await run(`ALTER TABLE inventory MODIFY COLUMN supplier_id varchar(64)`);
  await run(`ALTER TABLE inventory MODIFY COLUMN sold_to_sale_id varchar(64)`);
  await run(`ALTER TABLE inventory MODIFY COLUMN model varchar(255)`);
  await run(`ALTER TABLE inventory MODIFY COLUMN color varchar(100)`);
  await run(`ALTER TABLE inventory MODIFY COLUMN imei varchar(50)`);
  
  // Drop unique constraint on imei if exists
  await run(`ALTER TABLE inventory DROP INDEX inventory_imei_unique`);

  // 2. Alter sale_items table
  await run(`ALTER TABLE sale_items ADD COLUMN user_id varchar(255) NOT NULL DEFAULT 'admin'`);
  await run(`ALTER TABLE sale_items ADD COLUMN product_type varchar(30) NOT NULL DEFAULT 'phone'`);
  await run(`ALTER TABLE sale_items ADD COLUMN name varchar(255) NOT NULL DEFAULT ''`);
  await run(`ALTER TABLE sale_items ADD COLUMN quantity int NOT NULL DEFAULT 1`);
  await run(`ALTER TABLE sale_items ADD COLUMN purchase_cost_dinar int DEFAULT 0`);
  await run(`ALTER TABLE sale_items ADD COLUMN status varchar(20) NOT NULL DEFAULT 'sold'`);
  
  // Update name from model for existing records
  await run(`UPDATE sale_items SET name = model WHERE name = '' AND model IS NOT NULL AND model != ''`);
  
  await run(`ALTER TABLE sale_items MODIFY COLUMN id varchar(64) NOT NULL`);
  await run(`ALTER TABLE sale_items MODIFY COLUMN sale_id varchar(64) NOT NULL`);
  await run(`ALTER TABLE sale_items MODIFY COLUMN inventory_id varchar(64)`);
  await run(`ALTER TABLE sale_items MODIFY COLUMN model varchar(255)`);
  await run(`ALTER TABLE sale_items MODIFY COLUMN color varchar(100)`);
  await run(`ALTER TABLE sale_items MODIFY COLUMN imei varchar(50)`);
  await run(`ALTER TABLE sale_items MODIFY COLUMN storage varchar(50)`);

  // 3. Alter sales table - add new columns
  await run(`ALTER TABLE sales ADD COLUMN userId varchar(255) NOT NULL DEFAULT 'admin'`);
  await run(`ALTER TABLE sales ADD COLUMN sellerName text NOT NULL`);
  await run(`ALTER TABLE sales ADD COLUMN customerName text NOT NULL`);
  await run(`ALTER TABLE sales ADD COLUMN customerPhone varchar(20)`);
  await run(`ALTER TABLE sales ADD COLUMN saleDate varchar(10) NOT NULL DEFAULT ''`);
  await run(`ALTER TABLE sales ADD COLUMN invoiceNumber varchar(20)`);
  await run(`ALTER TABLE sales ADD COLUMN warrantyDays int DEFAULT 0`);
  await run(`ALTER TABLE sales ADD COLUMN warrantyNotes text`);
  await run(`ALTER TABLE sales ADD COLUMN totalPriceDinar int DEFAULT 0`);
  await run(`ALTER TABLE sales ADD COLUMN totalPriceUSD int DEFAULT 0`);
  await run(`ALTER TABLE sales ADD COLUMN updatedAt timestamp DEFAULT CURRENT_TIMESTAMP NOT NULL`);
  
  // Copy data from old columns to new columns
  await run(`UPDATE sales SET sellerName = seller_name WHERE sellerName IS NULL OR sellerName = ''`);
  await run(`UPDATE sales SET customerName = customer_name WHERE customerName IS NULL OR customerName = ''`);
  await run(`UPDATE sales SET customerPhone = customer_phone WHERE customerPhone IS NULL`);
  await run(`UPDATE sales SET saleDate = sale_date WHERE saleDate = ''`);
  await run(`UPDATE sales SET invoiceNumber = CAST(invoice_number AS CHAR) WHERE invoiceNumber IS NULL`);
  await run(`UPDATE sales SET totalPriceDinar = total_price_dinar WHERE totalPriceDinar = 0 AND total_price_dinar > 0`);
  await run(`UPDATE sales SET totalPriceUSD = CAST(total_price_usd AS SIGNED) WHERE totalPriceUSD = 0`);
  await run(`UPDATE sales SET warrantyNotes = warranty_notes WHERE warrantyNotes IS NULL`);
  await run(`UPDATE sales SET createdAt = created_at WHERE createdAt IS NULL`);
  
  await run(`ALTER TABLE sales MODIFY COLUMN id varchar(64) NOT NULL`);
  
  // Add unique constraint on invoiceNumber
  await run(`ALTER TABLE sales ADD UNIQUE INDEX sales_invoiceNumber_unique (invoiceNumber)`);

  // 4. Alter suppliers table
  await run(`ALTER TABLE suppliers ADD COLUMN user_id varchar(255) NOT NULL DEFAULT 'admin'`);
  await run(`ALTER TABLE suppliers ADD COLUMN preferred_currency varchar(10) DEFAULT 'USD'`);
  await run(`ALTER TABLE suppliers ADD COLUMN balance_usd decimal(12,2) DEFAULT '0'`);
  await run(`ALTER TABLE suppliers ADD COLUMN balance_iqd int DEFAULT 0`);
  await run(`ALTER TABLE suppliers ADD COLUMN updatedAt timestamp DEFAULT CURRENT_TIMESTAMP NOT NULL`);
  await run(`ALTER TABLE suppliers MODIFY COLUMN id varchar(64) NOT NULL`);
  await run(`ALTER TABLE suppliers RENAME COLUMN created_at TO createdAt`);

  // 5. Create supplier_purchases table if not exists
  await run(`CREATE TABLE IF NOT EXISTS supplier_purchases (
    id varchar(64) NOT NULL PRIMARY KEY,
    user_id varchar(255) NOT NULL DEFAULT 'admin',
    supplier_id varchar(64) NOT NULL,
    purchase_date varchar(10) NOT NULL,
    product_type varchar(30) NOT NULL DEFAULT 'phone',
    name varchar(255) NOT NULL,
    model varchar(255),
    color varchar(100),
    imei varchar(50),
    storage varchar(50),
    quantity int NOT NULL DEFAULT 1,
    purchase_currency varchar(10) NOT NULL DEFAULT 'USD',
    price_original decimal(12,2) NOT NULL DEFAULT '0',
    price_usd decimal(10,2) DEFAULT '0',
    price_iqd int DEFAULT 0,
    exchange_rate_at_purchase decimal(10,2) DEFAULT '1480',
    status varchar(30) NOT NULL DEFAULT 'in_stock',
    barcode varchar(100),
    notes text,
    created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);

  // 6. Create supplier_payments table if not exists
  await run(`CREATE TABLE IF NOT EXISTS supplier_payments (
    id varchar(64) NOT NULL PRIMARY KEY,
    supplier_id varchar(64) NOT NULL,
    payment_date varchar(10) NOT NULL,
    payment_currency varchar(10) NOT NULL DEFAULT 'USD',
    amount_original decimal(12,2) NOT NULL DEFAULT '0',
    amount_usd decimal(10,2),
    exchange_rate_at_payment decimal(10,2) DEFAULT '1480',
    exchange_rate_difference int DEFAULT 0,
    payment_method varchar(50),
    reference varchar(100),
    notes text,
    created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);

  // 7. Create maintenance table if not exists
  await run(`CREATE TABLE IF NOT EXISTS maintenance (
    id varchar(64) NOT NULL PRIMARY KEY,
    purchase_id varchar(64) NOT NULL,
    maintenance_date varchar(10) NOT NULL,
    description text,
    cost_dinar int NOT NULL DEFAULT 0,
    status varchar(20) NOT NULL DEFAULT 'pending',
    technician_name varchar(100),
    notes text,
    completed_at timestamp NULL,
    created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);

  // 8. Create maintenance_parts table if not exists
  await run(`CREATE TABLE IF NOT EXISTS maintenance_parts (
    id varchar(64) NOT NULL PRIMARY KEY,
    maintenance_id varchar(64) NOT NULL,
    inventory_id varchar(64) NOT NULL,
    part_name varchar(255) NOT NULL,
    quantity int NOT NULL DEFAULT 1,
    cost_dinar int NOT NULL DEFAULT 0,
    created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);

  // 9. Create returns table if not exists
  await run(`CREATE TABLE IF NOT EXISTS \`returns\` (
    id varchar(64) NOT NULL PRIMARY KEY,
    saleId varchar(64) NOT NULL,
    saleItemId varchar(64) NOT NULL,
    returnDate varchar(10) NOT NULL,
    reason text,
    refundAmountDinar int DEFAULT 0,
    refundAmountUSD int DEFAULT 0,
    quantity int NOT NULL DEFAULT 1,
    status varchar(20) NOT NULL DEFAULT 'completed',
    notes text,
    createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updatedAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);

  // 10. Create exchanges table if not exists
  await run(`CREATE TABLE IF NOT EXISTS exchanges (
    id varchar(64) NOT NULL PRIMARY KEY,
    saleId varchar(64) NOT NULL,
    originalItemId varchar(64) NOT NULL,
    newItemId varchar(64),
    exchangeDate varchar(10) NOT NULL,
    reason text,
    priceDifferenceDinar int DEFAULT 0,
    priceDifferenceUSD int DEFAULT 0,
    status varchar(20) NOT NULL DEFAULT 'completed',
    notes text,
    createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updatedAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);

  // 11. Create external_maintenance table if not exists
  await run(`CREATE TABLE IF NOT EXISTS external_maintenance (
    id varchar(64) NOT NULL PRIMARY KEY,
    customer_name varchar(255) NOT NULL,
    customer_phone varchar(50),
    device_model varchar(255) NOT NULL,
    device_color varchar(100),
    device_imei varchar(50),
    issue_description text,
    received_date varchar(10) NOT NULL,
    completed_date varchar(10),
    parts_cost int DEFAULT 0,
    labor_cost int DEFAULT 0,
    charge_amount int DEFAULT 0,
    status varchar(20) NOT NULL DEFAULT 'received',
    technician_name varchar(100),
    notes text,
    created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);

  // 12. Create external_maintenance_parts table if not exists
  await run(`CREATE TABLE IF NOT EXISTS external_maintenance_parts (
    id varchar(64) NOT NULL PRIMARY KEY,
    external_maintenance_id varchar(64) NOT NULL,
    inventory_id varchar(64) NOT NULL,
    part_name varchar(255) NOT NULL,
    quantity int NOT NULL DEFAULT 1,
    cost_dinar int NOT NULL DEFAULT 0,
    created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);

  // 13. Create exchange_rate_history table if not exists
  await run(`CREATE TABLE IF NOT EXISTS exchange_rate_history (
    id varchar(64) NOT NULL PRIMARY KEY,
    date varchar(10) NOT NULL,
    rate decimal(10,2) NOT NULL,
    notes text,
    created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);

  // 14. Create trash table if not exists
  await run(`CREATE TABLE IF NOT EXISTS trash (
    id varchar(64) NOT NULL PRIMARY KEY,
    user_id varchar(255) NOT NULL,
    item_type varchar(50) NOT NULL,
    original_id varchar(64) NOT NULL,
    item_data text NOT NULL,
    related_data text,
    deleted_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
    deleted_by varchar(255),
    expires_at timestamp NOT NULL
  )`);

  // 15. Create user_permissions table if not exists
  await run(`CREATE TABLE IF NOT EXISTS user_permissions (
    id varchar(64) NOT NULL PRIMARY KEY,
    user_id varchar(255) NOT NULL,
    sales_view boolean DEFAULT true,
    sales_add boolean DEFAULT true,
    sales_edit boolean DEFAULT true,
    sales_delete boolean DEFAULT false,
    inventory_view boolean DEFAULT true,
    inventory_manage boolean DEFAULT true,
    purchases_view boolean DEFAULT true,
    purchases_manage boolean DEFAULT true,
    suppliers_view boolean DEFAULT true,
    suppliers_manage boolean DEFAULT false,
    maintenance_view boolean DEFAULT true,
    maintenance_manage boolean DEFAULT true,
    reports_view boolean DEFAULT true,
    settings_manage boolean DEFAULT false,
    users_manage boolean DEFAULT false,
    created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp DEFAULT CURRENT_TIMESTAMP
  )`);

  // 16. Create product_categories table if not exists
  await run(`CREATE TABLE IF NOT EXISTS product_categories (
    id varchar(64) NOT NULL PRIMARY KEY,
    name varchar(255) NOT NULL,
    name_ar varchar(255),
    product_type varchar(30) NOT NULL DEFAULT 'accessory',
    description text,
    icon varchar(50),
    created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);

  // 17. Create expenses table if not exists
  await run(`CREATE TABLE IF NOT EXISTS expenses (
    id varchar(64) NOT NULL PRIMARY KEY,
    user_id varchar(255) NOT NULL DEFAULT 'admin',
    expense_date varchar(10) NOT NULL,
    category varchar(100) NOT NULL,
    description text,
    amount_dinar int DEFAULT 0,
    amount_usd decimal(10,2) DEFAULT '0',
    payment_method varchar(50),
    reference varchar(100),
    recurring boolean DEFAULT false,
    notes text,
    created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp DEFAULT CURRENT_TIMESTAMP
  )`);

  // 18. Create daily_financial_summary table if not exists
  await run(`CREATE TABLE IF NOT EXISTS daily_financial_summary (
    id varchar(64) NOT NULL PRIMARY KEY,
    user_id varchar(255) NOT NULL DEFAULT 'admin',
    summary_date varchar(10) NOT NULL,
    total_sales_dinar int DEFAULT 0,
    total_sales_usd int DEFAULT 0,
    total_purchases_dinar int DEFAULT 0,
    total_purchases_usd decimal(10,2) DEFAULT '0',
    total_expenses_dinar int DEFAULT 0,
    total_expenses_usd decimal(10,2) DEFAULT '0',
    total_maintenance_income int DEFAULT 0,
    total_maintenance_cost int DEFAULT 0,
    net_profit_dinar int DEFAULT 0,
    net_profit_usd decimal(10,2) DEFAULT '0',
    sales_count int DEFAULT 0,
    purchases_count int DEFAULT 0,
    expenses_count int DEFAULT 0,
    maintenance_count int DEFAULT 0,
    notes text,
    created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);

  // 19. Modify users table
  await run(`ALTER TABLE users ADD COLUMN username varchar(100)`);
  await run(`ALTER TABLE users ADD COLUMN password varchar(255)`);
  await run(`ALTER TABLE users ADD COLUMN display_name varchar(255)`);
  await run(`ALTER TABLE users ADD COLUMN is_active boolean DEFAULT true`);
  await run(`ALTER TABLE users ADD COLUMN last_login timestamp NULL`);
  await run(`ALTER TABLE users ADD COLUMN store_name varchar(255)`);
  await run(`ALTER TABLE users ADD COLUMN logoUrl varchar(500)`);
  await run(`ALTER TABLE users MODIFY COLUMN role varchar(20) NOT NULL DEFAULT 'user'`);

  // 20. Modify settings table
  await run(`ALTER TABLE settings MODIFY COLUMN id varchar(64) NOT NULL`);

  console.log("\n=== Migration completed successfully! ===");
  
  await connection.end();
}

main().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
