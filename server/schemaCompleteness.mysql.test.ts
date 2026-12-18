import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { localTestDatabase } from "./testSupport/localTestDatabase";
import { compareSchema, expectedSchema, isComplete, readPhysicalSchema } from "./schemaCompleteness";
/**
 * Real-SQL proof (DBP-01/02, BRN-01): the database built by the SUPPORTED path
 * (scripts/bootstrap-empty-database.mjs, run by scripts/ci/prepare-test-database.mjs)
 * contains every table, column and named index the application declares.
 * Reads information_schema only.
 */
const target = localTestDatabase(process.env.REPORTS_TEST_DATABASE_URL);
let conn: import("mysql2/promise").Connection;
describe.skipIf(!target)("fresh bootstrap schema completeness on an isolated local MySQL", () => {
  beforeAll(async () => {
    const mysql = await import("mysql2/promise");
    conn = await mysql.createConnection({ uri: target!.url });
  });
  afterAll(async () => {
    await conn?.end();
  });
  it("matches drizzle/schema.ts exactly: no missing tables, columns or indexes", async () => {
    const gap = compareSchema(expectedSchema(), await readPhysicalSchema(conn));
    expect(gap).toEqual({ missingTables: [], missingColumns: [], missingIndexes: [], indexMismatches: [] });
    expect(isComplete(gap)).toBe(true);
  });
  it("contains the full-day approvals table with its unique day key", async () => {
    const [rows] = await conn.query(
      "SELECT COLUMN_NAME c FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'attendance_full_day_approvals' AND index_name = 'attendance_full_day_approvals_employee_day_uq' AND non_unique = 0 ORDER BY seq_in_index",
    );
    expect((rows as Array<{ c: string }>).map((r) => r.c)).toEqual(["store_id", "employee_id", "work_date"]);
  });
});
