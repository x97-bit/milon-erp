import mysql from 'mysql2/promise';

const conn = await mysql.createConnection({
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  port: parseInt(process.env.DB_PORT || '4000'),
  ssl: { rejectUnauthorized: false }
});

const [items] = await conn.query('SELECT id, model, price_dinar, status FROM sale_items');
console.log('Sale Items:', JSON.stringify(items, null, 2));

const [returns] = await conn.query('SELECT * FROM returns');
console.log('Returns:', JSON.stringify(returns, null, 2));

await conn.end();
