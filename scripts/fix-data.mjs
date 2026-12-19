import mysql from 'mysql2/promise';
import crypto from 'crypto';
import 'dotenv/config';

const uuidv4 = () => crypto.randomUUID();
const APPLY = process.argv.includes('--apply');
const CONFIRM_TEST_DATABASE = process.argv.includes('--confirm-test-database');

function requireExplicitTestDatabase() {
  if (!CONFIRM_TEST_DATABASE) {
    throw new Error('Refusing to modify data without --confirm-test-database');
  }
  if (process.env.NODE_ENV !== 'test') {
    throw new Error('Refusing to modify data unless NODE_ENV=test');
  }

  const database = process.env.DB_NAME;
  const host = process.env.DB_HOST || '';
  if (!database || !/(^|_)test$/i.test(database)) {
    throw new Error('Refusing to modify data unless DB_NAME names a *_test database');
  }
  if (/(^|[.-])(prod|production|live)([.-]|$)/i.test(host)) {
    throw new Error('Refusing to modify a production-like DB_HOST');
  }
}

if (!APPLY) {
  console.log('Dry run only: no database connection was opened. Re-run with --apply --confirm-test-database and NODE_ENV=test for an isolated *_test database.');
  process.exitCode = 0;
} else {
  requireExplicitTestDatabase();
}

let connection;

async function openTestDatabaseConnection() {
  return mysql.createConnection({
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    ssl: { rejectUnauthorized: false }
  });
}



async function fixData() {
  try {
    // Get supplier ID
    const [suppliers] = await connection.execute('SELECT id FROM suppliers LIMIT 1');
    const supplierId = suppliers[0]?.id || uuidv4();
    
    // If no supplier, create one
    if (!suppliers[0]) {
      await connection.execute(`
        INSERT INTO suppliers (id, name, phone, balance_usd, createdAt, updatedAt)
        VALUES (?, 'المورد الرئيسي', '07700000000', 0, NOW(), NOW())
      `, [supplierId]);
      console.log('Created supplier:', supplierId);
    }

    // Clear existing data
    await connection.execute('SET FOREIGN_KEY_CHECKS = 0');
    await connection.execute('TRUNCATE TABLE sale_items');
    await connection.execute('TRUNCATE TABLE sales');
    await connection.execute('TRUNCATE TABLE inventory');
    await connection.execute('TRUNCATE TABLE supplier_purchases');
    await connection.execute('TRUNCATE TABLE maintenance');
    await connection.execute('TRUNCATE TABLE returns');
    await connection.execute('SET FOREIGN_KEY_CHECKS = 1');
    console.log('Cleared existing data');

    // iPhone 12 Pro Max purchases (3 units @ $315)
    const iphone12Purchases = [
      { imei: '356728113445411', color: 'Blue', status: 'sold' },
      { imei: '356728113445412', color: 'Blue', status: 'in_stock' },
      { imei: '356728113445413', color: 'Blue', status: 'in_stock' },
    ];

    for (const item of iphone12Purchases) {
      const purchaseId = uuidv4();
      await connection.execute(`
        INSERT INTO supplier_purchases (id, supplier_id, purchase_date, model, color, imei, storage, price_usd, status, notes, created_at)
        VALUES (?, ?, '2026-01-05', 'iPhone 12 Pro Max', ?, ?, '256GB', 315.00, ?, 'مشتريات iPhone 12', NOW())
      `, [purchaseId, supplierId, item.color, item.imei, item.status]);
      
      // Add to inventory if in_stock
      if (item.status === 'in_stock') {
        const inventoryId = uuidv4();
        await connection.execute(`
          INSERT INTO inventory (id, purchase_id, model, color, imei, storage, supplier_id, purchase_price_usd, purchase_price_dinar, maintenance_cost_dinar, total_cost_dinar, status, item_status, purchase_date, created_at)
          VALUES (?, ?, 'iPhone 12 Pro Max', ?, ?, '256GB', ?, 315.00, 472500, 0, 472500, 'available', 'ready', '2026-01-05', NOW())
        `, [inventoryId, purchaseId, item.color, item.imei, supplierId]);
      }
    }
    console.log('Added iPhone 12 Pro Max purchases (3 units)');

    // iPhone 13 Pro Max purchases (11 units @ $415) - all in stock
    const iphone13Imeis = [
      '352396471872694', '352114959078829', '350750727343227', '353869226365070',
      '358408877007991', '355365644428920', '354106778398055', '352653449061648',
      '353869226703480', '350750721734538', '356514411753966'
    ];

    for (const imei of iphone13Imeis) {
      const purchaseId = uuidv4();
      const inventoryId = uuidv4();
      
      await connection.execute(`
        INSERT INTO supplier_purchases (id, supplier_id, purchase_date, model, color, imei, storage, price_usd, status, notes, created_at)
        VALUES (?, ?, '2026-01-05', 'iPhone 13 Pro Max', 'Green', ?, '256GB', 415.00, 'in_stock', 'مشتريات iPhone 13', NOW())
      `, [purchaseId, supplierId, imei]);
      
      await connection.execute(`
        INSERT INTO inventory (id, purchase_id, model, color, imei, storage, supplier_id, purchase_price_usd, purchase_price_dinar, maintenance_cost_dinar, total_cost_dinar, status, item_status, purchase_date, created_at)
        VALUES (?, ?, 'iPhone 13 Pro Max', 'Green', ?, '256GB', ?, 415.00, 622500, 0, 622500, 'available', 'ready', '2026-01-05', NOW())
      `, [inventoryId, purchaseId, imei, supplierId]);
    }
    console.log('Added iPhone 13 Pro Max purchases (11 units)');

    // Create Sale 1: iPhone 13 Pro Max - 12 units @ 640,000 IQD each
    const sale1Id = uuidv4();
    await connection.execute(`
      INSERT INTO sales (id, userId, sellerName, customerName, customerPhone, saleDate, invoiceNumber, warrantyDays, totalPriceDinar, totalPriceUSD, createdAt, updatedAt)
      VALUES (?, 1, 'البائع', 'زبون 1', '07700000001', '2026-01-06', 'INV-20260106-001', 30, 7680000, 0, NOW(), NOW())
    `, [sale1Id]);

    // Sale 1 items - 12 iPhone 13 Pro Max
    const sale1Items = [
      { imei: '352396471872693', color: 'Green' },
      { imei: '352114959078828', color: 'Blue' },
      { imei: '350750727343226', color: 'Blue' },
      { imei: '35386922636506', color: 'Green' },
      { imei: '358408877007990', color: 'Green' },
      { imei: '35536564442892', color: 'Green' },
      { imei: '354106778398054', color: 'Green' },
      { imei: '352653449061647', color: 'Gray' },
      { imei: '353869226703479', color: 'Blue' },
      { imei: '350750721734537', color: 'Blue' },
      { imei: '356514411753965', color: 'Blue' },
      { imei: '358677235435230', color: 'Gray' },
    ];

    for (const item of sale1Items) {
      const saleItemId = uuidv4();
      await connection.execute(`
        INSERT INTO sale_items (id, sale_id, model, color, imei, storage, price_dinar, price_usd, status, created_at)
        VALUES (?, ?, 'iPhone 13 Pro Max', ?, ?, '256GB', 640000, 0, 'sold', NOW())
      `, [saleItemId, sale1Id, item.color, item.imei]);
    }
    console.log('Added Sale 1: 12 iPhone 13 Pro Max @ 640,000 IQD');

    // Create Sale 2: iPhone 12 Pro Max - 1 unit @ 475,000 IQD
    const sale2Id = uuidv4();
    await connection.execute(`
      INSERT INTO sales (id, userId, sellerName, customerName, customerPhone, saleDate, invoiceNumber, warrantyDays, totalPriceDinar, totalPriceUSD, createdAt, updatedAt)
      VALUES (?, 1, 'البائع', 'زبون 2', '07700000002', '2026-01-08', 'INV-20260108-001', 30, 475000, 0, NOW(), NOW())
    `, [sale2Id]);

    const saleItem2Id = uuidv4();
    await connection.execute(`
      INSERT INTO sale_items (id, sale_id, model, color, imei, storage, price_dinar, price_usd, status, created_at)
      VALUES (?, ?, 'iPhone 12 Pro Max', 'Blue', '356728113445411', '256GB', 475000, 0, 'sold', NOW())
    `, [saleItem2Id, sale2Id]);
    console.log('Added Sale 2: 1 iPhone 12 Pro Max @ 475,000 IQD');

    console.log('\n=== Summary ===');
    console.log('Purchases:');
    console.log('  - iPhone 12 Pro Max: 3 units @ $315 (1 sold, 2 in stock)');
    console.log('  - iPhone 13 Pro Max: 11 units @ $415 (all in stock)');
    console.log('\nSales:');
    console.log('  - Sale 1: 12 iPhone 13 Pro Max @ 640,000 IQD = 7,680,000 IQD');
    console.log('  - Sale 2: 1 iPhone 12 Pro Max @ 475,000 IQD = 475,000 IQD');
    console.log('  - Total Sales: 8,155,000 IQD');
    console.log('\nInventory:');
    console.log('  - iPhone 12 Pro Max: 2 units');
    console.log('  - iPhone 13 Pro Max: 11 units');

    await connection.end();
    console.log('\nData fixed successfully!');
  } catch (error) {
    console.error('Error:', error);
    await connection.end();
    process.exit(1);
  }
}

if (APPLY) {
  connection = await openTestDatabaseConnection();
  await fixData();
}
