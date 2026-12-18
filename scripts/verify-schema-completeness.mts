/**
 * Read-only schema readiness check (DBP-01/02, BRN-01).
 * Compares drizzle/schema.ts with the target database using information_schema
 * metadata ONLY. Never reads business rows and never issues DDL or DML.
 *
 *   SCHEMA_VERIFY_DATABASE_URL=mysql://... pnpm db:verify-schema
 *
 * A loopback milon_*_test database runs freely. Any other target additionally
 * requires MILON_SCHEMA_VERIFY_CONFIRM=<database name>, and running it against
 * production needs owner approval first. Output never includes the URL.
 */
import mysql from "mysql2/promise";
import { compareSchema, expectedSchema, isComplete, readPhysicalSchema } from "../server/schemaCompleteness";

const raw = process.env.SCHEMA_VERIFY_DATABASE_URL || "";
let url: URL;
try {
  url = new URL(raw);
} catch {
  console.error("SCHEMA_VERIFY_DATABASE_URL is required");
  process.exit(2);
}
const name = decodeURIComponent(url.pathname.slice(1));
const loopbackTest = ["127.0.0.1", "localhost"].includes(url.hostname) && /^milon_[a-z0-9_]*_test$/.test(name);
if (url.protocol !== "mysql:" || !name || (!loopbackTest && process.env.MILON_SCHEMA_VERIFY_CONFIRM !== name)) {
  console.error("Refusing: not a loopback milon_*_test database and MILON_SCHEMA_VERIFY_CONFIRM does not name the target");
  process.exit(2);
}
const conn = await mysql.createConnection({ uri: raw, connectTimeout: 10_000 });
try {
  // Belt and braces: this session cannot write even by mistake.
  await conn.query("SET SESSION TRANSACTION READ ONLY");
  const expected = expectedSchema();
  const gap = compareSchema(expected, await readPhysicalSchema(conn));
  console.log(JSON.stringify({ database: name, expectedTables: expected.length, complete: isComplete(gap), ...gap }, null, 2));
  process.exitCode = isComplete(gap) ? 0 : 1;
} finally {
  await conn.end();
}
