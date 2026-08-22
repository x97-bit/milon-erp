import mysql from 'mysql2/promise';

const conn = await mysql.createConnection({
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  ssl: { rejectUnauthorized: true }
});

const [rows] = await conn.query('DESCRIBE inventory');
console.log('Inventory columns:');
rows.forEach(r => console.log(`- ${r.Field}: ${r.Type}`));

await conn.end();
