import mysql from 'mysql2/promise';
import dotenv from 'dotenv';
dotenv.config();
const conn = await mysql.createConnection(process.env.DATABASE_URL);

const [sales] = await conn.query('SELECT * FROM sales');
console.log('Sales:', sales.length);
if (sales.length > 0) console.log('First sale:', sales[0]);

const [items] = await conn.query('SELECT * FROM sale_items');
console.log('Sale items:', items.length);

const [inv] = await conn.query('SELECT * FROM inventory');
console.log('Inventory:', inv.length);

await conn.end();
