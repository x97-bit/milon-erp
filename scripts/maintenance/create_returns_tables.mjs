import mysql from 'mysql2/promise';
import dotenv from 'dotenv';
dotenv.config();
const conn = await mysql.createConnection(process.env.DATABASE_URL);

// Create returns table
await conn.query(`
  CREATE TABLE IF NOT EXISTS returns (
    id VARCHAR(64) PRIMARY KEY,
    saleId VARCHAR(64) NOT NULL,
    saleItemId VARCHAR(64) NOT NULL,
    returnDate VARCHAR(10) NOT NULL,
    reason TEXT,
    refundAmountDinar INT DEFAULT 0,
    refundAmountUSD INT DEFAULT 0,
    status VARCHAR(20) DEFAULT 'completed',
    notes TEXT,
    createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  )
`);
console.log('Returns table created!');

// Create exchanges table
await conn.query(`
  CREATE TABLE IF NOT EXISTS exchanges (
    id VARCHAR(64) PRIMARY KEY,
    saleId VARCHAR(64) NOT NULL,
    originalItemId VARCHAR(64) NOT NULL,
    newItemId VARCHAR(64),
    exchangeDate VARCHAR(10) NOT NULL,
    reason TEXT,
    priceDifferenceDinar INT DEFAULT 0,
    priceDifferenceUSD INT DEFAULT 0,
    status VARCHAR(20) DEFAULT 'completed',
    notes TEXT,
    createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  )
`);
console.log('Exchanges table created!');

await conn.end();
console.log('Done!');
