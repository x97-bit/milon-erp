import 'dotenv/config';
import mysql from 'mysql2/promise';

const DATABASE_URL = process.env.DATABASE_URL;

async function main() {
  const connection = await mysql.createConnection(DATABASE_URL);
  
  try {
    // Add image_url to inventory table
    await connection.execute(`ALTER TABLE inventory ADD COLUMN image_url TEXT NULL`);
    console.log('Added image_url to inventory table');
  } catch (e) {
    if (e.code === 'ER_DUP_FIELDNAME') {
      console.log('image_url already exists in inventory');
    } else {
      console.error('Error adding to inventory:', e.message);
    }
  }
  
  try {
    // Add image_url to supplier_purchases table
    await connection.execute(`ALTER TABLE supplier_purchases ADD COLUMN image_url TEXT NULL`);
    console.log('Added image_url to supplier_purchases table');
  } catch (e) {
    if (e.code === 'ER_DUP_FIELDNAME') {
      console.log('image_url already exists in supplier_purchases');
    } else {
      console.error('Error adding to supplier_purchases:', e.message);
    }
  }
  
  await connection.end();
  console.log('Migration complete!');
}

main().catch(console.error);
