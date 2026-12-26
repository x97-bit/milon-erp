import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { localTestDatabase } from "./testSupport/localTestDatabase";
import { compareSchema, compareSchemaCompatibility, expectedSchema, isComplete, readPhysicalSchema as readPhysicalSchemaMetadata, requiredSchema } from "./schemaCompleteness";
import { legacyIndexPlan, readHistoricalIndexParts } from "./legacyIndexPlan";
import { readSchemaMetadataEngine, type SchemaMetadataEngine } from "./schemaMetadata";
/**
 * Real-SQL proof (DBP-01/02, BRN-01): the database built by the SUPPORTED path
 * (scripts/bootstrap-empty-database.mjs, run by scripts/ci/prepare-test-database.mjs)
 * contains every table, column and named index the application declares.
 * Reads information_schema only.
 */
const target = localTestDatabase(process.env.REPORTS_TEST_DATABASE_URL);
let conn: import("mysql2/promise").Connection;
let metadataEngine: SchemaMetadataEngine;
const readPhysicalSchema = (connection: import("mysql2/promise").Connection) => readPhysicalSchemaMetadata(connection, metadataEngine);
describe.skipIf(!target)("fresh bootstrap schema completeness on an isolated local MySQL", () => {
  beforeAll(async () => {
    const mysql = await import("mysql2/promise");
    conn = await mysql.createConnection({ uri: target!.url });
    await conn.query("SET SESSION TRANSACTION READ ONLY");
    const [identity] = await conn.query("SELECT DATABASE() AS name");
    expect((identity as Array<{ name: string }>)[0]?.name).toBe(target!.name);
    metadataEngine = await readSchemaMetadataEngine(conn);
  });
  afterAll(async () => {
    await conn?.end();
  });
  it("matches drizzle/schema.ts exactly: no missing tables, columns or indexes", async () => {
    // Deliberately full-catalog: do not replace this with requiredSchema to hide
    // the eleven disabled R0 modules. CI must use its all-feature bootstrap child.
    const gap = compareSchema(expectedSchema(), await readPhysicalSchema(conn));
    expect(gap).toEqual({ missingTables: [], missingColumns: [], missingIndexes: [], indexMismatches: [] });
    expect(isComplete(gap)).toBe(true);
  });
  it("verifies full completion definitions, primary keys, foreign keys, checks and engines", async () => {
    const compatibility = compareSchemaCompatibility(expectedSchema(), await readPhysicalSchema(conn));
    expect(compatibility).toEqual({ coverageComplete: true, compatible: true, columnMismatches: [], indexMismatches: [], primaryKeyMismatches: [], foreignKeyMismatches: [], checkMismatches: [], engineMismatches: [], unknownMetadata: [], supportedLegacyExceptions: [] });
  });
  it("verifies all eight historical index pairs without applying a rename or duplicate index", async () => {
    const parts = await readHistoricalIndexParts(conn, metadataEngine);
    const plan = legacyIndexPlan(parts);
    expect(plan).toHaveLength(8);
    // New bootstrap must already have canonical names; a historic-only name
    // remains a separately reviewed migration, never an implicit compatibility pass.
    expect(plan.every(item => item.actual === item.expected && item.sql === null)).toBe(true);
  });
  it.skipIf(process.env.SCHEMA_VERIFY_EXTENSIONS !== "1")("verifies independently reviewed active/manual and retained development extensions", async () => {
    const physical = await readPhysicalSchema(conn);
    const expected = requiredSchema(physical, process.env, { includeExtensions: true });
    expect(compareSchema(expected, physical)).toEqual({ missingTables: [], missingColumns: [], missingIndexes: [], indexMismatches: [] });
    expect(compareSchemaCompatibility(expected, physical).compatible).toBe(true);
  });
  it("contains the full-day approvals table with its unique day key", async () => {
    const [rows] = await conn.query(
      "SELECT COLUMN_NAME c FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'attendance_full_day_approvals' AND index_name = 'attendance_full_day_approvals_employee_day_uq' AND non_unique = 0 ORDER BY seq_in_index",
    );
    expect((rows as Array<{ c: string }>).map((r) => r.c)).toEqual(["store_id", "employee_id", "work_date"]);
  });
});
