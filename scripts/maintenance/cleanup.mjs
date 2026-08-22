import mysql from 'mysql2/promise';
import dotenv from 'dotenv';
dotenv.config();
const conn = await mysql.createConnection(process.env.DATABASE_URL);

// Check existing inventory
const [inv] = await conn.query('SELECT * FROM inventory');
console.log('Existing inventory:', inv.length, 'items');

// Delete all inventory
await conn.query('DELETE FROM sale_items');
await conn.query('DELETE FROM inventory');
await conn.query('DELETE FROM sales');

console.log('Cleaned up database');
await conn.end();
