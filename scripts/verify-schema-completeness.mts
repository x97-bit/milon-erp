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
import { compareSchema, compareSchemaCompatibility, expectedSchema, isComplete, readPhysicalSchema, requiredSchema } from "../server/schemaCompleteness";
import { readSchemaMetadataEngine } from "../server/schemaMetadata";
import { assertSchemaFeatureConfiguration } from "./schema-features.mjs";
import { COMPATIBILITY_MANIFEST } from "./v4schema-manifest.mjs";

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
assertSchemaFeatureConfiguration();
const conn = await mysql.createConnection({ uri: raw, connectTimeout: 10_000 });
try {
  // Belt and braces: this session cannot write even by mistake.
  await conn.query("SET SESSION TRANSACTION READ ONLY");
  const metadataEngine = await readSchemaMetadataEngine(conn);
  const physical = await readPhysicalSchema(conn, metadataEngine);
  const options = { includeExtensions: true };
  const all = expectedSchema(options);
  const expected = process.env.SCHEMA_VERIFY_ALL === "1" ? all : requiredSchema(physical, process.env, options);
  const required = new Set(expected.map((table) => table.name));
  const optionalTables = all.filter((table) => !required.has(table.name)).map((table) => table.name);
  const gap = compareSchema(expected, physical);
  const compatibility = compareSchemaCompatibility(expected, physical);
  const manualReviewFiles = COMPATIBILITY_MANIFEST.filter(entry => entry.application === "manual-review" && entry.tables.some(table => required.has(table))).map(entry => entry.file);
  console.log(JSON.stringify({ database: name, metadataEngine, mode: process.env.SCHEMA_VERIFY_ALL === "1" ? "all" : "enabled-or-retained", expectedTables: expected.length, optionalTables, manualReviewFiles, complete: compatibility.compatible, coverageComplete: isComplete(gap), compatibility, ...gap }, null, 2));
  process.exitCode = compatibility.compatible ? 0 : 1;
} finally {
  await conn.end();
}
