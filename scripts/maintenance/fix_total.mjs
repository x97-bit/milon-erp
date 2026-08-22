import mysql from 'mysql2/promise';

const conn = await mysql.createConnection({
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  port: parseInt(process.env.DB_PORT || '4000'),
  ssl: { rejectUnauthorized: false }
});

// Get the sale
const [sales] = await conn.query('SELECT * FROM sales');
console.log('Sales:', JSON.stringify(sales, null, 2));

// Update the total to correct value
if (sales.length > 0) {
  const saleId = sales[0].id;
  await conn.query('UPDATE sales SET totalPriceDinar = 7680000 WHERE id = ?', [saleId]);
  console.log('Updated sale', saleId, 'to 7680000 IQD');
}

await conn.end();
