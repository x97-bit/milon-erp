#!/usr/bin/env node
/**
 * TEST/CI ONLY: build a complete schema in a brand-new, EMPTY *_test database.
 * using the supported path only: scripts/bootstrap-empty-database.mjs
 * (historical migrations + pinned deploy/compatibility completion stage).
 * There is no test-only DDL, so CI proves the same schema a new install gets.
 * Refuses anything that is not a loopback milon_*_test database.
 */
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";
import { SCHEMA_FEATURES } from "../schema-features.mjs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const raw = process.env.TEST_DATABASE_BOOTSTRAP_URL || "";
const u = new URL(raw);
const name = decodeURIComponent(u.pathname.slice(1));
if (u.protocol !== "mysql:" || !["127.0.0.1", "localhost"].includes(u.hostname) || !/^milon_[a-z0-9_]*_test$/.test(name)) {
  throw new Error("prepare-test-database: TEST_DATABASE_BOOTSTRAP_URL must be a loopback milon_*_test database");
}
execFileSync(process.execPath, [path.join(root, "scripts/bootstrap-empty-database.mjs")], {
  stdio: "inherit",
  // CI audits the full declared catalog, not only currently enabled modules.
  // Set flags only for this child; runtime tests keep the caller's exact flags.
  env: { ...process.env, ...Object.fromEntries(SCHEMA_FEATURES.map((feature) => [feature.flag, "1"])), DATABASE_URL: raw, MILON_BOOTSTRAP_CONFIRM_EMPTY_DATABASE: name },
});
const conn = await mysql.createConnection({ uri: raw });
try {
  const [[row]] = await conn.query("SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = DATABASE()");
  console.log(`test schema ready: ${row.n} tables in ${name}`);
} finally {
  await conn.end();
}
