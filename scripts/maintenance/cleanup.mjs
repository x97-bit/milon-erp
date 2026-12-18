import mysql from 'mysql2/promise';
import dotenv from 'dotenv';
dotenv.config();
const APPLY = process.argv.includes('--apply');
const CONFIRM_TEST_DATABASE = process.argv.includes('--confirm-test-database');

function requireExplicitTestDatabase(databaseUrl) {
  if (!CONFIRM_TEST_DATABASE) {
    throw new Error('Refusing to delete data without --confirm-test-database');
  }
  if (process.env.NODE_ENV !== 'test') {
    throw new Error('Refusing to delete data unless NODE_ENV=test');
  }
  if (!databaseUrl) {
    throw new Error('Refusing to delete data without an explicit DATABASE_URL');
  }

  let target;
  try {
    target = new URL(databaseUrl);
  } catch {
    throw new Error('Refusing to delete data: DATABASE_URL is invalid');
  }
  if (!/^mysqls?:$/.test(target.protocol)) {
    throw new Error('Refusing to delete data unless DATABASE_URL is MySQL');
  }
  const database = target.pathname.replace(/^\//, '');
  if (!/(^|_)test$/i.test(database)) {
    throw new Error('Refusing to delete data unless DATABASE_URL names a *_test database');
  }
  if (/(^|[.-])(prod|production|live)([.-]|$)/i.test(target.hostname)) {
    throw new Error('Refusing to delete data on a production-like host');
  }
}

if (!APPLY) {
  console.log('Dry run only: no database connection was opened. Re-run with --apply --confirm-test-database and NODE_ENV=test for an isolated *_test database.');
} else {
  requireExplicitTestDatabase(process.env.DATABASE_URL);
  const conn = await mysql.createConnection(process.env.DATABASE_URL);
  try {
    const [inv] = await conn.query('SELECT COUNT(*) AS count FROM inventory');
    console.log('Existing inventory:', inv[0]?.count ?? 0, 'items');

    await conn.beginTransaction();
    await conn.query('DELETE FROM sale_items');
    await conn.query('DELETE FROM inventory');
    await conn.query('DELETE FROM sales');
    await conn.commit();
    console.log('Cleaned up isolated test database');
  } catch (error) {
    try { await conn.rollback(); } catch { /* preserve the original failure */ }
    throw error;
  } finally {
    await conn.end();
  }
}
