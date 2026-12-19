#!/usr/bin/env node
/**
 * Bootstrap a BRAND-NEW, EMPTY Milon database. Never run on an existing store.
 * Historical SQL stays immutable; four exact defects are normalized in a
 * disposable copy. The operator must confirm the exact target database name.
 * A failed MySQL DDL migration may leave a partial schema: do not rerun it;
 * create another new database, diagnose, then rehearse again.
 * After the journal, a pinned completion stage applies the standalone additive
 * DDL in deploy/compatibility so the result matches the running application.
 */
import { createHash } from "node:crypto";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { migrate } from "drizzle-orm/mysql2/migrator";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { SCHEMA_FEATURES, assertSchemaFeatureConfiguration, schemaFeatureEnabled } from "./schema-features.mjs";

const source = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../drizzle/migrations");
const migrations = [
  {
    file: "0029_black_blue_marvel.sql",
    sha256: "6ca0a3d19f070620a4828f26b1f76fede6ab4b73d36ba2aa6c1d55b22b739194",
    old: "--> statement-breakpoint\nALTER TABLE `debt_transactions` ADD `external_maintenance_id` varchar(64);\n",
    replacement: "",
  },
  {
    file: "0030_red_jimmy_woo.sql",
    sha256: "ae8f2a785aabb011542f44d85845f250c66c14005a0fad2ec7cd1f2619ca5728",
    old: "ALTER TABLE `sale_items` ADD `returned_quantity` int NOT NULL DEFAULT 0;\n\nUPDATE",
    replacement: "ALTER TABLE `sale_items` ADD `returned_quantity` int NOT NULL DEFAULT 0;--> statement-breakpoint\nUPDATE",
  },
  {
    file: "0034_nosy_lifeguard.sql",
    sha256: "c07faa898c5a9c82f55a36cca08b6458d410ec516720bae65ca84d995205bce9",
    old: "ALTER TABLE `external_maintenance` ADD `expected_completion_date` varchar(10);\nCREATE INDEX",
    replacement: "CREATE INDEX",
  },
  {
    file: "0037_calm_hammerhead.sql",
    sha256: "230171fcc35f97e1954bca5f14fbb97e4d87d0c0ba118c0d6d26dc60814928c1",
    old: "ALTER TABLE `sales` ADD `status` varchar(20) NOT NULL DEFAULT 'posted';--> statement-breakpoint\n",
    replacement: "",
  },
];

/**
 * Completion stage (DBP-01/02, BRN-01). Objects the runtime needs that are
 * activated by standalone additive DDL instead of the Drizzle journal. Applied
 * in order after the historical migrations, only on the new empty database.
 * Each file is pinned: a changed file stops the bootstrap before it runs.
 */
const compatibility = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../deploy/compatibility");
export const COMPLETION_STAGE = [
  { file: "hr_checkout_20261026.sql", sha256: "9e2068325f46c17606cfd5c6f4bfc76741ab14acecfd35296fa8f5cb2a64e87b" },
  { file: "customer_purchases_20261124.sql", sha256: "454f614a759001bdb07a66fc53a95c8c16bc046c59a683dcf4250e43815c6a49" },
  { file: "purchase_payment_terms_20261125.sql", sha256: "bbd0c8ba0c1196307a2013616a421ceb31d116fcb7dbb2f81798e3a74341a895" },
  { file: "existing_stock_20261125.sql", sha256: "59c1a0b4ad3ccc3b1c496eac31456f628e625fbfaeaa7118fee27e83fdcd9ddf" },
  { file: "attendance_full_day_approvals_20261126.sql", sha256: "fd32a9ac227c3ae12958e8ced476afeeb4d02fa7c16f548eced722d19be9e7a8" },
  { file: "performance_indexes_20261126.sql", sha256: "475488d4d2ee5abc738b08698b39352cddb75b11416d909ce38d7a4f351ce75b" },
  { file: "r0_core_profiles_20261218.sql", sha256: "f6c91a288b51e8dc04e8f6b6a75eb65183491ccd76a792f772d8422cdaa6beb9" },
  { file: "r0_customer_directory_20261218.sql", feature: "customerDirectory", sha256: "7f9410dca20b1c83e22f5b8674066d0c94145e6ae1c5b4dae286cc3e90d09c05" },
  { file: "r0_customer_workflow_20261218.sql", feature: "customerWorkflow", sha256: "10209ecf9ee00cb871285696e58a0d5e7127a2c953930d27c07f45cda3b8d459" },
  { file: "r0_renewals_20261218.sql", feature: "renewals", sha256: "0b67e84b2434fbb7427b98fc77102b2896a4a2c937ce6bb7cc5473d956e93e07" },
  { file: "r0_delegation_20261218.sql", feature: "delegation", sha256: "e138eaeff283c8b38dd3b74d5db7e3fd1b10a5399cbc32df76d2461e1e2b6523" },
  { file: "r0_settlements_20261218.sql", feature: "settlements", sha256: "5d55f49327a490a59e2f89e39ae2b23104480e02be5d2d2b26b348ddc39a69e1" },
  { file: "r0_plan_approvals_20261218.sql", feature: "planApprovals", sha256: "ab11722a5fe0a2ac8aced432238d821411f7380812a588a761c42867be8f8cff" },
];
/** What the completion stage must leave behind (checked via information_schema only). */
export const COMPLETION_OBJECTS = {
  tables: [
    "attendance_checkout_corrections", "attendance_full_day_approvals", "customer_purchases",
    "inventory_imei_locks", "inventory_manual_audit", "inventory_manual_batches",
    "inventory_manual_entries", "purchase_payment_terms",
    ...SCHEMA_FEATURES.flatMap((feature) => feature.tables),
  ],
  columns: [["hr_payroll", "calculation_snapshot"], ...["sales", "external_maintenance", "debts", "loyalty_customers", "points_transactions"].map((table) => [table, "customer_profile_id"])],
  indexes: [
    ["sales", "sales_store_profile_date_idx", ["store_id", "customer_profile_id", "saleDate"], false],
    ["external_maintenance", "ext_maint_store_profile_created_idx", ["store_id", "customer_profile_id", "created_at", "id"], false],
    ["debts", "debts_store_profile_account_idx", ["store_id", "customer_profile_id", "direction", "currency", "status"], false],
    ["loyalty_customers", "loyalty_store_profile_unique", ["store_id", "customer_profile_id"], true],
    ["points_transactions", "points_store_profile_idx", ["store_id", "customer_profile_id"], false],
  ],
};
export async function loadCompletionStage(env = process.env, { r0Only = false, all = false } = {}) {
  assertSchemaFeatureConfiguration(env);
  const out = [];
  for (const { file, sha256, feature } of COMPLETION_STAGE) {
    if (r0Only && !file.startsWith("r0_")) continue;
    const text = await readFile(path.join(compatibility, file), "utf8");
    if (createHash("sha256").update(text).digest("hex") !== sha256) {
      throw new Error(`Completion-stage file changed; stop and review: ${file}`);
    }
    if (!feature || feature === "customerDirectory" || all || schemaFeatureEnabled(feature, env)) {
      out.push({ file, feature, sql: text.replaceAll("--> statement-breakpoint", "") });
    }
  }
  return out;
}
export async function applyCompletionStage(raw, stage) {
  const conn = await mysql.createConnection({ uri: raw, multipleStatements: true, connectTimeout: 10_000 });
  try {
    for (const { sql } of stage) await conn.query(sql);
    const [tables] = await conn.query(
      "SELECT TABLE_NAME AS t FROM information_schema.tables WHERE table_schema = DATABASE()",
    );
    const present = new Set(tables.map((row) => row.t));
    const optional = new Set(SCHEMA_FEATURES.flatMap((feature) => feature.tables));
    const selected = new Set(stage.map((item) => item.feature));
    const required = COMPLETION_OBJECTS.tables.filter((table) => !optional.has(table) ||
      SCHEMA_FEATURES.some((feature) => selected.has(feature.id) && feature.tables.includes(table)));
    const missing = required.filter((t) => !present.has(t));
    for (const [table, column] of COMPLETION_OBJECTS.columns) {
      const [rows] = await conn.query(
        "SELECT 1 FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?",
        [table, column],
      );
      if (!rows.length) missing.push(`${table}.${column}`);
    }
    for (const [table, index, columns, unique] of COMPLETION_OBJECTS.indexes) {
      const [rows] = await conn.query(
        "SELECT COLUMN_NAME AS c, NON_UNIQUE AS n FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = ? AND index_name = ? ORDER BY SEQ_IN_INDEX",
        [table, index],
      );
      if (rows.map((row) => row.c).join(",") !== columns.join(",") || rows.some((row) => (Number(row.n) === 0) !== unique)) {
        missing.push(`${table}.${index}`);
      }
    }
    if (missing.length) throw new Error(`Completion stage incomplete: ${missing.join(", ")}`);
  } finally {
    await conn.end();
  }
}
export function targetDatabase(env = process.env) {
  const raw = env.DATABASE_URL;
  if (!raw) throw new Error("DATABASE_URL is required for a new, empty database");
  let url, dbName;
  try { url = new URL(raw); dbName = decodeURIComponent(url.pathname.slice(1)); }
  catch { throw new Error("A valid mysql DATABASE_URL is required; connection details withheld"); }
  if (url.protocol !== "mysql:" || !/^milon_[a-z0-9_]{6,}$/.test(dbName) || dbName.length > 64 ||
      env.MILON_BOOTSTRAP_CONFIRM_EMPTY_DATABASE !== dbName || env.NODE_ENV === "production") {
    throw new Error("Bootstrap requires an explicitly confirmed, named milon_* database");
  }
  return { raw, dbName };
}

export async function bootstrapEmptyDatabase() {
  const { raw, dbName } = targetDatabase();
  assertSchemaFeatureConfiguration();
  const pool = mysql.createPool({ uri: raw, connectionLimit: 2, connectTimeout: 10_000 });
  let temporary;
  try {
    const [[identity]] = await pool.query("SELECT DATABASE() AS database_name");
    if (identity.database_name !== dbName) throw new Error("Bootstrap connected to an unexpected database");
    const [[count]] = await pool.query("SELECT COUNT(*) AS total FROM information_schema.tables WHERE table_schema = DATABASE()");
    if (Number(count.total) !== 0) {
      throw new Error("Refusing bootstrap on a nonempty database. Never rerun after partial DDL failure.");
    }

    // Check the known bad migrations and the pinned completion stage BEFORE issuing the first DDL statement.
    const stage = await loadCompletionStage();
    const corrected = new Map();
    for (const { file, sha256, old, replacement } of migrations) {
      const text = await readFile(path.join(source, file), "utf8");
      const actual = createHash("sha256").update(text).digest("hex");
      if (actual !== sha256 || text.split(old).length !== 2) {
        throw new Error(`Historical migration changed; stop and review: ${file}`);
      }
      corrected.set(file, text.replace(old, replacement));
    }
    temporary = await mkdtemp(path.join(tmpdir(), "milon-empty-bootstrap-"));
    await cp(source, temporary, { recursive: true });
    for (const [file, text] of corrected) await writeFile(path.join(temporary, file), text);
    const journal = JSON.parse(await readFile(path.join(temporary, "meta/_journal.json"), "utf8"));
    const loaded = readMigrationFiles({ migrationsFolder: temporary });
    if (loaded.length !== journal.entries.length || loaded.length < 60 ||
        loaded.some((migration) => migration.sql.some((sql) => !sql.trim()))) {
      throw new Error("Temporary migration copy does not match its journal");
    }

    await migrate(drizzle(pool), { migrationsFolder: temporary });
    const [[result]] = await pool.query("SELECT COUNT(*) AS total FROM __drizzle_migrations");
    if (Number(result.total) !== loaded.length) throw new Error("Bootstrap journal count mismatch");
    await applyCompletionStage(raw, stage);
    const [[tableCount]] = await pool.query("SELECT COUNT(*) AS total FROM information_schema.tables WHERE table_schema = DATABASE()");
    console.log(`Fresh schema bootstrap complete: ${loaded.length} migrations, ${stage.length} completion files and ${Number(tableCount.total)} tables, including the Drizzle journal.`);
    return { migrations: loaded.length, completionFiles: stage.length, tables: Number(tableCount.total) };
  } finally {
    await pool.end();
    if (temporary) await rm(temporary, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  bootstrapEmptyDatabase().catch((error) => {
    // Never print connection URLs or SQL rows from an operator's environment.
    console.error(error instanceof Error ? error.message : "Fresh bootstrap failed");
    process.exitCode = 1;
  });
}
