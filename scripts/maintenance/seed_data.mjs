import mysql from 'mysql2/promise';
import dotenv from 'dotenv';
import { nanoid } from 'nanoid';

dotenv.config();

const items = [
  {model: "iPhone 13 Pro Max 256GB", color: "green", imei: "358408877007990", priceDinar: 640000},
  {model: "iPhone 13 Pro Max 256GB", color: "blue", imei: "356514411753965", priceDinar: 640000},
  {model: "iPhone 13 Pro Max 256GB", color: "green", imei: "353869226363506", priceDinar: 640000},
  {model: "iPhone 13 Pro Max 256GB", color: "green", imei: "354106778398054", priceDinar: 640000},
  {model: "iPhone 13 Pro Max 256GB", color: "green", imei: "355365664442892", priceDinar: 640000},
  {model: "iPhone 13 Pro Max 256GB", color: "green", imei: "352396471872693", priceDinar: 640000},
  {model: "iPhone 13 Pro Max 256GB", color: "blue", imei: "353869226703479", priceDinar: 640000},
  {model: "iPhone 13 Pro Max 256GB", color: "blue", imei: "350750727343226", priceDinar: 640000},
  {model: "iPhone 13 Pro Max 256GB", color: "blue", imei: "352114959078828", priceDinar: 640000},
  {model: "iPhone 13 Pro Max 256GB", color: "blue", imei: "350750721734537", priceDinar: 640000},
  {model: "iPhone 13 Pro Max 256GB", color: "gray", imei: "358800352528575", priceDinar: 640000},
  {model: "iPhone 13 Pro Max 256GB", color: "gray", imei: "358677235435230", priceDinar: 640000},
];

async function seedData() {
  const conn = await mysql.createConnection(process.env.DATABASE_URL);
  
  console.log('Adding inventory items...');
  
  const inventoryIds = [];
  
  for (const item of items) {
    const id = nanoid();
    inventoryIds.push(id);
    
    // Use snake_case column names as shown in DESCRIBE
    await conn.query(
      `INSERT INTO inventory (id, model, color, imei, storage, purchase_price_dinar, purchase_price_usd, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
      [id, item.model, item.color, item.imei, '256GB', 0, 0, 'sold']
    );
    console.log(`Added: ${item.model} - ${item.color} - ${item.imei}`);
  }
  
  console.log('\\nCreating sale...');
  
  // Get next invoice number - sales table uses camelCase
  const [rows] = await conn.query('SELECT COUNT(*) as cnt FROM sales');
  const invoiceNumber = `SN${String(rows[0].cnt + 1).padStart(4, '0')}`;
  
  const saleId = nanoid();
  const totalDinar = 7680000;
  
  // Sales table uses camelCase based on DESCRIBE output
  await conn.query(
    `INSERT INTO sales (id, userId, sellerName, customerName, customerPhone, saleDate, invoiceNumber, warrantyDays, totalPriceDinar, totalPriceUSD, createdAt, updatedAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())`,
    [saleId, 1, 'حيدر احمد', 'مركز ماكس', '07844400045', '2026-01-06', invoiceNumber, 20, totalDinar, 0]
  );
  
  console.log(`Created sale ${invoiceNumber}`);
  
  // Add sale items - uses snake_case
  for (let i = 0; i < items.length; i++) {
    const itemId = nanoid();
    await conn.query(
      `INSERT INTO sale_items (id, sale_id, inventory_id, model, color, imei, storage, price_dinar, price_usd, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
      [itemId, saleId, inventoryIds[i], items[i].model, items[i].color, items[i].imei, '256GB', items[i].priceDinar, 0]
    );
  }
  
  // Update inventory items to link to sale - uses snake_case
  for (const invId of inventoryIds) {
    await conn.query(
      `UPDATE inventory SET sold_to_sale_id = ? WHERE id = ?`,
      [saleId, invId]
    );
  }
  
  console.log('\\n✅ Done! Added 12 items and created sale.');
  console.log(`Invoice Number: ${invoiceNumber}`);
  console.log(`Total: 7,680,000 IQD`);
  
  await conn.end();
}

seedData().catch(console.error);
