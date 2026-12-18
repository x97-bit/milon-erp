#!/usr/bin/env node
/**
 * Run every server/*.mysql.test.ts against ONE fresh loopback *_test database.
 * Required variable: TEST_DATABASE_BOOTSTRAP_URL = mysql://user:pass@127.0.0.1:PORT/milon_<run>_test
 * The database must be EMPTY; the schema is built by prepare-test-database.mjs.
 *
 * The suites skip themselves when no test database is configured. This runner
 * always configures one, then fails if any suite file did not actually execute
 * tests, so the money-path SQL suites cannot be skipped silently in CI (TST-03).
 */
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const url = process.env.TEST_DATABASE_BOOTSTRAP_URL;
if (!url) throw new Error("TEST_DATABASE_BOOTSTRAP_URL is required");

execFileSync(process.execPath, [path.join(root, "scripts/ci/prepare-test-database.mjs")], { stdio: "inherit", env: process.env });

const files = readdirSync(path.join(root, "server"))
  .filter(f => f.endsWith(".mysql.test.ts"))
  .map(f => `server/${f}`)
  .sort();
const childEnv = { ...process.env, REPORTS_TEST_DATABASE_URL: url, MILON_INVENTORY_MYSQL_URL: url };
delete childEnv.DATABASE_URL;

const outFile = "mysql-suites.json";
const result = spawnSync(
  process.execPath,
  ["node_modules/vitest/vitest.mjs", "run", "--no-file-parallelism", "--reporter=json", `--outputFile=${outFile}`, ...files],
  { cwd: root, stdio: "inherit", env: childEnv },
);
if (result.status !== 0) process.exit(result.status ?? 1);

const report = JSON.parse(readFileSync(path.join(root, outFile), "utf8"));
const skipped = report.testResults.filter(
  r => r.assertionResults.length === 0 || r.assertionResults.every(a => a.status === "skipped" || a.status === "pending"),
);
if (report.testResults.length !== files.length || skipped.length > 0) {
  console.error(
    `mysql suites: expected ${files.length} executed files, got ${report.testResults.length}; ` +
      `fully skipped: ${skipped.map(s => path.basename(s.name)).join(", ") || "none"}`,
  );
  process.exit(1);
}
console.log(`mysql suites: ${report.numPassedTests} passed in ${files.length} files`);
