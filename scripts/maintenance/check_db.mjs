import mysql from 'mysql2/promise';
import dotenv from 'dotenv';
dotenv.config();

const conn = await mysql.createConnection(process.env.DATABASE_URL);
const [rows] = await conn.query('SELECT COUNT(*) as count FROM sales');
console.log('Sales count:', rows[0].count);
const [rows2] = await conn.query('SELECT COUNT(*) as count FROM sale_items');
console.log('Sale items count:', rows2[0].count);
await conn.end();
