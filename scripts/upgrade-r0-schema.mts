#!/usr/bin/env node
/** R0 additive upgrade rehearsal. Does not replay or mutate the historical journal.
 * Requires an existing, explicitly confirmed loopback milon_*_test database.
 * MySQL DDL autocommits: stop application writes and take a verified backup first.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import mysql, { type RowDataPacket } from "mysql2/promise";
import { compareSchema, compareSchemaCompatibility, isComplete, readPhysicalSchema, requiredSchema, type PhysicalSchema } from "../server/schemaCompleteness";
import { SCHEMA_FEATURES, assertSchemaFeatureConfiguration } from "./schema-features.mjs";
// @ts-expect-error plain ESM bootstrap module
import { COMPLETION_OBJECTS, loadCompletionStage } from "./bootstrap-empty-database.mjs";

export function upgradeTarget(env: Record<string, string | undefined> = process.env) {
  const raw = env.R0_UPGRADE_DATABASE_URL || "";
  let url: URL;
  try { url = new URL(raw); }
  catch { throw new Error("R0_UPGRADE_DATABASE_URL must identify an isolated loopback test database"); }
  let name: string;
  try { name = decodeURIComponent(url.pathname.slice(1)); }
  catch { throw new Error("R0 upgrade target name is invalid; connection details withheld"); }
  if (env.NODE_ENV === "production" || url.protocol !== "mysql:" || !["127.0.0.1", "localhost"].includes(url.hostname) ||
      !/^milon_[a-z0-9_]+_test$/.test(name) || name.length > 64 || env.MILON_R0_UPGRADE_CONFIRM !== name) {
    throw new Error("R0 upgrade refused: requires an explicitly confirmed loopback milon_*_test database; production is prohibited");
  }
  assertSchemaFeatureConfiguration(env);
  return { raw, name };
}

/** Pure preflight: no connection, SQL, schema repair, runtime flag mutation or legacy exemption.
 * A missing additive object is distinct from an incompatible existing definition. */
export function prepareR0SchemaUpgrade(physical: PhysicalSchema, env: Record<string, string | undefined> = process.env, all = false) {
  assertSchemaFeatureConfiguration(env);
  const present = new Set([...physical.columns.map(column => column.table), ...(physical.tables || []).map(table => table.table)]);
  if (!present.has("__drizzle_migrations") || !present.has("sales") || !present.has("external_maintenance")) {
    throw new Error("Existing bootstrap schema required; use bootstrap only on a separately created EMPTY database");
  }
  const effective = { ...env };
  for (const feature of SCHEMA_FEATURES) {
    if (all || feature.tables.some(table => present.has(table))) {
      effective[feature.flag] = "1";
      if (feature.parent) effective[feature.parent] = "1";
    }
  }
  const expected = requiredSchema(physical, effective);
  const before = compareSchema(expected, physical);
  const compatibilityBefore = compareSchemaCompatibility(expected, physical);
  if ([compatibilityBefore.columnMismatches, compatibilityBefore.indexMismatches, compatibilityBefore.primaryKeyMismatches, compatibilityBefore.foreignKeyMismatches, compatibilityBefore.checkMismatches, compatibilityBefore.engineMismatches, compatibilityBefore.unknownMetadata].some(gaps => gaps.length)) {
    throw new Error(`Incompatible existing schema definitions; no DDL applied: ${JSON.stringify(compatibilityBefore)}`);
  }
  const allowedTables = new Set([...SCHEMA_FEATURES.flatMap(feature => feature.tables), "xm_operation_receipts"]);
  const allowedColumns = new Set((COMPLETION_OBJECTS.columns as string[][]).filter(([, column]) => column === "customer_profile_id").map(parts => parts.join(".")));
  const allowedIndexes = new Set((COMPLETION_OBJECTS.indexes as Array<[string, string]>).map(([table, index]) => `${table}.${index}`));
  if (before.indexMismatches.length || before.missingTables.some(table => !allowedTables.has(table)) || before.missingColumns.some(column => !allowedColumns.has(column)) || before.missingIndexes.some(index => !allowedIndexes.has(index))) {
    throw new Error(`Unrelated/incompatible schema gaps; resolve separately before R0: ${JSON.stringify(before)}`);
  }
  return { expected, effective, before, compatibilityBefore };
}

export async function upgradeR0Schema(env: Record<string, string | undefined> = process.env) {
  const { raw, name } = upgradeTarget(env);
  // Verify all pinned R0 assets before connecting. --all is never inferred from identity.
  const all = env.MILON_R0_SCHEMA_ALL === "1";
  await loadCompletionStage(env, { r0Only: true, all });
  const conn = await mysql.createConnection({ uri: raw, multipleStatements: true, connectTimeout: 10_000 });
  const lockName = createHash("sha256").update(`milon-r0:${name}`).digest("hex");
  let locked = false;
  try {
    const [[identity]] = await conn.query<RowDataPacket[]>("SELECT DATABASE() AS name");
    if (identity.name !== name) throw new Error("R0 upgrade connected to an unexpected database");
    const [[lock]] = await conn.query<RowDataPacket[]>("SELECT GET_LOCK(?, 0) AS acquired", [lockName]);
    if (Number(lock.acquired) !== 1) throw new Error("Another R0 schema upgrade is in progress");
    locked = true;
    const physical = await readPhysicalSchema(conn);
    const { expected, effective, before } = prepareR0SchemaUpgrade(physical, env, all);
    const [profileColumns] = await conn.query<RowDataPacket[]>(
      "SELECT TABLE_NAME AS t, DATA_TYPE AS type, CHARACTER_MAXIMUM_LENGTH AS size, IS_NULLABLE AS nullable FROM information_schema.columns WHERE table_schema = DATABASE() AND column_name = 'customer_profile_id' AND table_name IN ('sales','external_maintenance','debts','loyalty_customers','points_transactions')",
    );
    if (profileColumns.some((column) => column.type !== "varchar" || Number(column.size) !== 64 || column.nullable !== "YES")) {
      throw new Error("Existing profile column definition is incompatible; no DDL was applied");
    }
    const stage = await loadCompletionStage(effective, { r0Only: true, all });
    for (const { sql } of stage) await conn.query(sql);
    const physicalAfter = await readPhysicalSchema(conn);
    const after = compareSchema(expected, physicalAfter);
    const compatibilityAfter = compareSchemaCompatibility(expected, physicalAfter);
    if (!isComplete(after) || !compatibilityAfter.compatible) throw new Error(`R0 schema verification failed; retain schema and diagnose: ${JSON.stringify({ after, compatibilityAfter })}`);
    console.log(JSON.stringify({ database: name, version: "20261218", files: stage.map(({ file }: { file: string }) => file), complete: true, coverageComplete: true, compatible: true, before, after, compatibilityAfter }, null, 2));
  } finally {
    try { if (locked) await conn.query("SELECT RELEASE_LOCK(?)", [lockName]); }
    finally { await conn.end(); }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  upgradeR0Schema().catch((error: unknown) => {
    // Never echo driver errors: they can contain connection details or business values.
    const message = error instanceof Error && !('sql' in error) && !('code' in error) ? error.message : "R0 upgrade failed; inspect the isolated database metadata and retain all records";
    console.error(message);
    process.exitCode = 1;
  });
}
