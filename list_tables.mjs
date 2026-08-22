import mysql from 'mysql2/promise';
import dotenv from 'dotenv';
dotenv.config();
const conn = await mysql.createConnection(process.env.DATABASE_URL);
const [tables] = await conn.query('SHOW TABLES');
console.log('Tables:', tables);
await conn.end();
