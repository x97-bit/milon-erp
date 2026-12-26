import { describe, expect, it, vi } from "vitest";
import { compareSchema, compareSchemaCompatibility, expectedSchema, readPhysicalSchema, readTargetedSchemaReadiness, type ExpectedTable, type PhysicalSchema } from "./schemaCompleteness";
import { assertSchemaVerificationTarget, requireMariaDbIgnoredMetadata, type SchemaMetadataEngine, type SchemaVerificationTarget } from "./schemaMetadata";
import { historicalKeys, legacyIndexPlan, readHistoricalIndexParts } from "./legacyIndexPlan";

const mysql: SchemaMetadataEngine = { kind: "mysql", version: "8.0.36", sqlMode: "STRICT_TRANS_TABLES" };
const tidb: SchemaMetadataEngine = { kind: "tidb", version: "5.7.25-TiDB-v7.5.1", sqlMode: "STRICT_TRANS_TABLES" };
const target: SchemaVerificationTarget = { kind: "mysql", version: mysql.version, database: "milon_schema_test" };
const expected: ExpectedTable = {
  name: "child", columns: ["id"], indexes: [{ name: "child_id_idx", columns: ["id"], unique: false }],
  definitions: [{ name: "id", sqlType: "int", nullable: false, defaultValue: undefined, autoIncrement: false }],
  primaryKey: ["id"], foreignKeys: [{ name: "child_fk", columns: ["id"], foreignTable: "parent", foreignColumns: ["id"], onDelete: "restrict", onUpdate: "restrict" }],
  checks: [{ name: "child_positive", expression: "`id` > 0" }], engine: "InnoDB",
};
function fixture(): PhysicalSchema {
  return {
    strictMetadata: true, metadataEngine: mysql,
    columns: [{ table: "child", column: "id", columnType: "int", nullable: "NO", defaultValue: null, extra: "" }],
    indexes: ["child_id_idx", "PRIMARY"].map(index => ({ table: "child", index, column: "id", seq: 1, nonUnique: index === "PRIMARY" ? 0 : 1, method: "BTREE", direction: "A", prefix: null, visible: "YES", expression: null })),
    tables: [{ table: "child", engine: "InnoDB", collation: "utf8mb4_bin" }],
    foreignKeys: expected.foreignKeys!.map(key => ({ ...key, table: "child", sameSchema: true })),
    checks: [{ table: "child", name: "child_positive", expression: "`id` > 0", enforced: "YES" }],
  };
}
const check = (physical: PhysicalSchema) => compareSchemaCompatibility([expected], physical);
function metadataConnection(engine = mysql, database = target.database) {
  const physical = fixture();
  return { query: vi.fn(async (sql: string): Promise<[unknown, unknown]> => {
    if (sql.startsWith("SELECT VERSION()")) return [[{ version: engine.version, versionComment: engine.kind === "tidb" ? "TiDB Server" : "MySQL Community Server - GPL", sqlMode: engine.sqlMode }], []];
    if (sql === "SELECT DATABASE() AS name") return [[{ name: database }], []];
    if (sql.includes("information_schema.columns")) return [physical.columns, []];
    if (sql.includes("information_schema.statistics")) return [physical.indexes, []];
    if (sql.includes("information_schema.tables")) return [physical.tables, []];
    if (sql.includes("referential_constraints")) return [[{ table: "child", name: "child_fk", column: "id", foreignTable: "parent", foreignColumn: "id", sameSchema: 1, seq: 1, onDelete: "RESTRICT", onUpdate: "RESTRICT" }], []];
    if (sql.includes("check_constraints")) return [physical.checks, []];
    throw new Error("Unexpected non-metadata query");
  }) };
}

describe("XM-13-04 fail-closed schema compatibility", () => {
  it("accepts a fully proven synthetic schema without claiming SQL execution", () => {
    expect(check(fixture())).toMatchObject({ compatible: true, coverageComplete: true, indexMismatches: [], unknownMetadata: [] });
  });
  it.each([
    { method: "HASH" }, { visible: "NO" }, { prefix: 1 }, { direction: "D" }, { expression: "id + 1" }, { seq: 2 }, { nonUnique: 0 },
  ])("rejects an incompatible ordinary index despite matching names: %j", patch => {
    const physical = fixture(); Object.assign(physical.indexes[0], patch);
    expect(check(physical).compatible).toBe(false);
    expect(check(physical).indexMismatches).not.toEqual([]);
  });
  it.each(["method", "visible", "prefix", "direction", "expression"] as const)("blocks missing %s instead of inventing a default", field => {
    const physical = fixture(); delete physical.indexes[0][field];
    expect(check(physical).unknownMetadata).toContain("child.child_id_idx: index metadata");
    expect(check(physical).compatible).toBe(false);
  });
  it("keeps name coverage distinct while rejecting hidden, nonunique or HASH primary keys", () => {
    for (const patch of [{ visible: "NO" }, { nonUnique: 1 }, { method: "HASH" }]) {
      const physical = fixture(); Object.assign(physical.indexes[1], patch);
      expect(compareSchema([expected], physical).missingIndexes).toEqual([]);
      expect(check(physical).compatible).toBe(false);
    }
  });
  it.each(["NO", undefined, "UNKNOWN"])("rejects CHECK enforcement %s", enforced => {
    const physical = fixture(); physical.checks![0].enforced = enforced;
    expect(check(physical).checkMismatches).toContain("child.child_positive: not proven enforced");
    expect(check(physical).compatible).toBe(false);
  });
  it.each([false, undefined])("rejects FK to an unproven or external database %s", sameSchema => {
    const physical = fixture(); physical.foreignKeys![0].sameSchema = sameSchema;
    expect(check(physical).compatible).toBe(false);
    expect(check(physical).foreignKeyMismatches).toContain("child.child_fk: referenced schema");
  });
  it.each(["UNKNOWN", "", undefined])("rejects unknown nullability %s", nullable => {
    const physical = fixture(); physical.columns[0].nullable = nullable;
    expect(check(physical).compatible).toBe(false);
    expect(check(physical).unknownMetadata).toContain("child.id");
  });
  it.each(["VIRTUAL GENERATED", "STORED GENERATED", "INVISIBLE", "on update CURRENT_TIMESTAMP"])("rejects unexpected column behavior %s", extra => {
    const physical = fixture(); physical.columns[0].extra = extra;
    expect(check(physical).compatible).toBe(false);
  });
  it("requires a declared ON UPDATE timestamp and exact fractional precision", () => {
    const table: ExpectedTable = { ...expected, definitions: [{ ...expected.definitions![0], sqlType: "timestamp(3)", onUpdateNow: true }] };
    const physical = fixture(); physical.columns[0].columnType = "timestamp(3)";
    physical.columns[0].extra = "on update CURRENT_TIMESTAMP(3)";
    expect(compareSchemaCompatibility([table], physical).compatible).toBe(true);
    physical.columns[0].extra = "on update CURRENT_TIMESTAMP(6)";
    expect(compareSchemaCompatibility([table], physical).compatible).toBe(false);
    physical.columns[0].extra = "";
    expect(compareSchemaCompatibility([table], physical).compatible).toBe(false);
    expect(expectedSchema().flatMap(t => t.definitions || []).some(c => c.name === "updated_at" && c.onUpdateNow)).toBe(true);
  });
  it("does not conflate NULL, text NULL or literal and expression defaults", () => {
    const physical = fixture(); physical.columns[0].defaultValue = "NULL";
    expect(check(physical).compatible).toBe(false);
    physical.columns[0].defaultValue = undefined;
    expect(check(physical).unknownMetadata).toContain("child.id");
    const table: ExpectedTable = { ...expected, definitions: [{ ...expected.definitions![0], defaultValue: 1 }] };
    physical.columns[0].defaultValue = 1; physical.columns[0].extra = "DEFAULT_GENERATED";
    expect(compareSchemaCompatibility([table], physical).compatible).toBe(false);
  });
});

describe("exact engine-targeted SELECT-only readiness", () => {
  it.each([mysql, tidb])("reads detailed metadata without DDL/DML for %j", async engine => {
    const conn = metadataConnection(engine);
    const result = await readTargetedSchemaReadiness(conn, { ...target, kind: engine.kind as "mysql" | "tidb", version: engine.version }, [expected]);
    expect(result.compatibility.compatible).toBe(true);
    expect(conn.query).toHaveBeenCalledTimes(7);
    expect(conn.query.mock.calls.every(([sql]) => sql.startsWith("SELECT "))).toBe(true);
    expect(conn.query.mock.calls.find(([sql]) => sql.includes("information_schema.statistics"))![0]).toContain("INDEX_TYPE AS method");
    expect(conn.query.mock.calls.find(([sql]) => sql.includes("check_constraints"))![0]).toContain("t.ENFORCED AS enforced");
  });
  it("refuses a different server version before reading the schema", async () => {
    const conn = metadataConnection();
    await expect(readTargetedSchemaReadiness(conn, { ...target, version: "8.0.37" }, [expected])).rejects.toThrow("engine/version");
    expect(conn.query).toHaveBeenCalledTimes(1);
  });
  it("refuses a different database before reading the schema", async () => {
    const conn = metadataConnection(mysql, "milon_other_test");
    await expect(readTargetedSchemaReadiness(conn, target, [expected])).rejects.toThrow("database");
    expect(conn.query).toHaveBeenCalledTimes(2);
  });
  it("does not grant MariaDB or old MySQL qualification for a MySQL 8 target", () => {
    expect(() => assertSchemaVerificationTarget({ ...mysql, kind: "mariadb" }, target)).toThrow();
    expect(() => assertSchemaVerificationTarget({ ...mysql, version: "5.7.44" }, { ...target, version: "5.7.44" })).toThrow("MySQL 8");
    expect(() => requireMariaDbIgnoredMetadata({ ...mysql, kind: "mariadb", version: "invalid" })).toThrow();
  });
  it("rejects unsupported metadata queries without fallback", async () => {
    const query = vi.fn(async (sql: string): Promise<[unknown, unknown]> => {
      if (sql.includes("statistics")) throw new Error("Unknown column IS_VISIBLE");
      return [[], []];
    });
    await expect(readPhysicalSchema({ query }, tidb)).rejects.toThrow("IS_VISIBLE");
    expect(query).toHaveBeenCalledTimes(2);
  });
  it.each([{ nonUnique: null }, { nonUnique: "" }, { seq: true }, { prefix: "" }])("rejects malformed general-index SQL metadata %j", async patch => {
    const conn = metadataConnection();
    const query = async (sql: string): Promise<[unknown, unknown]> => {
      if (sql.includes("information_schema.statistics")) return [[{ ...fixture().indexes[0], ...patch }], []];
      return conn.query(sql);
    };
    await expect(readPhysicalSchema({ query }, mysql)).rejects.toThrow("metadata");
  });
  it("preserves external-schema FK evidence rather than accepting the same table name", async () => {
    const conn = metadataConnection();
    const query = async (sql: string): Promise<[unknown, unknown]> => {
      const [rows, fields] = await conn.query(sql);
      return sql.includes("referential_constraints") ? [(rows as object[]).map(row => ({ ...row, sameSchema: 0 })), fields] : [rows, fields];
    };
    expect(check(await readPhysicalSchema({ query }, mysql)).compatible).toBe(false);
  });
});

describe("historical index metadata cannot be coerced into proof", () => {
  const rows = () => historicalKeys.map(([tableName, columnName]) => ({ tableName, columnName, indexName: `${tableName}_${columnName}_unique`, position: "1", nonUnique: "0", direction: "A", method: "BTREE", prefix: null, visible: "YES", expression: null }));
  it.each([{ nonUnique: null }, { nonUnique: "" }, { position: true }, { prefix: "" }, { prefix: false }, { method: null }])("rejects malformed raw metadata %j", async patch => {
    const values = rows(); Object.assign(values[0], patch);
    await expect(readHistoricalIndexParts({ query: async () => [values, []] }, mysql)).rejects.toThrow("metadata");
  });
  it("accepts proven canonical keys without issuing a rename", async () => {
    const query = vi.fn(async (): Promise<[unknown, unknown]> => [rows(), []]);
    const plan = legacyIndexPlan(await readHistoricalIndexParts({ query }, mysql));
    expect(plan).toHaveLength(8); expect(plan.every(item => item.sql === null)).toBe(true);
    expect(query).toHaveBeenCalledTimes(1);
  });
});
