import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { compareSchema, compareSchemaCompatibility, expectedSchema, isCoverageComplete, readPhysicalSchema, requiredSchema, type ExpectedTable, type PhysicalSchema } from "./schemaCompleteness";
import { COMPATIBILITY_MANIFEST, COMPLETION_STAGE, requiredManifestTables, selectCompletionManifest } from "../scripts/v4schema-manifest.mjs";
import { SCHEMA_FEATURES } from "../scripts/schema-features.mjs";
import { prepareR0SchemaUpgrade } from "../scripts/upgrade-r0-schema.mts";
import { historicalKeys, legacyIndexPlan } from "./legacyIndexPlan";

const catalog = expectedSchema();
const expanded = expectedSchema({ includeExtensions: true });
const historicalMissing = ["platform_delegation_audit", "platform_delegation_grants", "platform_finance_agent_state", "platform_plan_decisions", "platform_plan_proposals", "platform_plan_versions", "platform_settlement_allocations", "platform_settlements", "platform_subscription_proposals", "renewal_request_events", "renewal_requests"];
const names = (tables: ExpectedTable[]) => tables.map(table => table.name);
/** A declared synthetic semantic fixture is not evidence of a real database. */
function fixture(tables = catalog): PhysicalSchema {
  return {
    columns: tables.flatMap(table => table.definitions!.map(column => ({ table: table.name, column: column.name, columnType: column.sqlType, nullable: column.nullable ? "YES" : "NO", defaultValue: column.defaultValue ?? null, extra: column.autoIncrement ? "auto_increment" : "" }))),
    indexes: tables.flatMap(table => [...table.indexes.flatMap(index => index.columns.map((column, i) => ({ table: table.name, index: index.name, column, seq: i + 1, nonUnique: index.unique ? 0 : 1 }))), ...table.primaryKey!.map((column, i) => ({ table: table.name, index: "PRIMARY", column, seq: i + 1, nonUnique: 0 }))]),
    tables: tables.map(table => ({ table: table.name, engine: table.engine || "InnoDB", collation: table.collation || "utf8mb4_general_ci" })),
    foreignKeys: tables.flatMap(table => table.foreignKeys!.map(key => ({ ...key, table: table.name }))),
    checks: tables.flatMap(table => table.checks!.map(check => ({ ...check, table: table.name }))),
  };
}
function r0Fixture() {
  const found = fixture(requiredSchema({ columns: [], indexes: [] }, {}));
  found.columns.push({ table: "__drizzle_migrations", column: "id" });
  return found;
}

describe("V4 schema: historical eleven-table gap and authoritative requirements", () => {
  const historical = fixture(catalog.filter(table => !historicalMissing.includes(table.name)));
  it("reproduces all eleven exact missing tables without discarding the full-catalog assertion", () => {
    expect(compareSchema(catalog, historical)).toEqual({ missingTables: historicalMissing, missingColumns: [], missingIndexes: [], indexMismatches: [] });
    expect(compareSchemaCompatibility(catalog, historical).compatible).toBe(false);
    expect(compareSchemaCompatibility(requiredSchema(historical, {}), historical).compatible).toBe(true);
    expect(names(requiredSchema(historical, {}))).toEqual(names(catalog.filter(table => !historicalMissing.includes(table.name))));
  });
  it.each(SCHEMA_FEATURES.filter(feature => ["renewals", "delegation", "settlements", "planApprovals"].includes(feature.id)))("keeps enabled $id completeness checks authoritative", feature => {
    const actual = compareSchema(requiredSchema(historical, { [feature.flag]: "1" }), historical);
    expect(actual.missingTables).toEqual([...feature.tables].sort());
    expect(isCoverageComplete(actual)).toBe(false);
    const stage = COMPATIBILITY_MANIFEST.find(entry => entry.feature === feature.id)!;
    expect(selectCompletionManifest({ [feature.flag]: "1" }).map(entry => entry.file)).toContain(stage.file);
    expect(stage.application).toBe("completion");
  });
  it.each(SCHEMA_FEATURES.filter(feature => feature.tables.length > 1))("requires full retained $id even if presence is reported only by base-table metadata", feature => {
    const found: PhysicalSchema = { columns: [], indexes: [], tables: [{ table: feature.tables[0], engine: "InnoDB", collation: "utf8mb4_general_ci" }] };
    const required = names(requiredSchema(found, {}));
    expect(required).toEqual(expect.arrayContaining(feature.tables));
    expect(compareSchema(requiredSchema(found, {}), found).missingTables).toEqual(expect.arrayContaining(feature.tables));
    if (feature.id === "customerWorkflow") expect(required).toContain("store_customers");
    if (feature.id === "partyVouchers") expect(required).toContain("xm_parties");
  });
  it("never treats receipts or identity directory as optional while every runtime flag is OFF", () => {
    const found = fixture(catalog.filter(table => !["xm_operation_receipts", "store_customers"].includes(table.name)));
    expect(compareSchema(requiredSchema(found, {}), found).missingTables).toEqual(["store_customers", "xm_operation_receipts"]);
    expect(selectCompletionManifest({}, { r0Only: true }).map(entry => entry.file)).toEqual(["r0_core_profiles_20261218.sql", "r0_customer_directory_20261218.sql", "rem24_operation_receipts.sql"]);
  });
});

describe("V4 schema: manual and development catalog cannot silently activate migrations", () => {
  it("classifies 31 assets as 16 completion, 7 manual extensions and 8 development assets", () => {
    expect(COMPATIBILITY_MANIFEST).toHaveLength(31);
    expect(COMPLETION_STAGE).toHaveLength(16);
    expect(COMPATIBILITY_MANIFEST.filter(entry => entry.application === "manual-review" && entry.requirement !== "development")).toHaveLength(7);
    expect(COMPATIBILITY_MANIFEST.filter(entry => entry.requirement === "development")).toHaveLength(8);
    expect(COMPATIBILITY_MANIFEST.find(entry => entry.file === "rem25purchase.sql")).toMatchObject({ application: "none", tables: [] });
    expect(Object.isFrozen(COMPATIBILITY_MANIFEST)).toBe(true);
    expect(COMPATIBILITY_MANIFEST.every(entry => Object.isFrozen(entry) && Object.isFrozen(entry.tables))).toBe(true);
  });
  it("reports active manual requirements but never applies them through bootstrap or R0 all", () => {
    const found = fixture(catalog);
    const missing = compareSchema(requiredSchema(found, {}, { includeExtensions: true }), found).missingTables;
    const active = COMPATIBILITY_MANIFEST.filter(entry => entry.application === "manual-review" && entry.requirement === "required").flatMap(entry => entry.tables).sort();
    expect(missing).toEqual(active);
    for (const entry of COMPATIBILITY_MANIFEST.filter(entry => entry.application !== "completion")) {
      expect(selectCompletionManifest({ NODE_ENV: "test", MILON_WARRANTY_COVERAGE_ENABLED: "1", MILON_PARTY_FINANCE: "1", XM_V2_DEVELOPMENT_GRANTS: '{"store-a":["ledger","bank","preturn","freight","advances","party","stock"]}' }, { all: true }).map(item => item.file)).not.toContain(entry.file);
    }
  });
  it.each(COMPATIBILITY_MANIFEST.filter(entry => entry.application === "manual-review" && entry.tables.length > 1))("retained $file requires the complete generation with every flag OFF", entry => {
    const found: PhysicalSchema = { columns: [{ table: entry.tables[0], column: "id" }], indexes: [] };
    const expected = requiredSchema(found, {}, { includeExtensions: true });
    expect(names(expected)).toEqual(expect.arrayContaining(entry.tables));
    expect(compareSchema(expected, found).missingTables).toEqual(expect.arrayContaining(entry.tables.slice(1)));
  });
  it.each(["1", "0", "true", undefined])("uses exact warranty flag %s, not truthiness", flag => {
    const required = requiredManifestTables(new Set(), { MILON_WARRANTY_COVERAGE_ENABLED: flag }, { includeExtensions: true });
    expect(required.has("xm_warranty_coverages")).toBe(flag === "1");
  });
  it.each(["production", "test", "development", undefined])("respects existing V2 environment gate %s without enabling any feature", NODE_ENV => {
    const env = { NODE_ENV, XM_V2_DEVELOPMENT_GRANTS: '{"store-a":["bank"]}' };
    const snapshot = { ...env };
    const found = requiredManifestTables(new Set(), env, { includeExtensions: true });
    expect(found.has("xm_v2_bank_accounts")).toBe(NODE_ENV === "test" || NODE_ENV === "development");
    expect(found.has("xm_v2_ledger_entries")).toBe(false);
    expect(env).toEqual(snapshot);
  });
  it.each(['bad', '[]', '{"*":["bank"]}', '{"store-a":["bank","unknown"]}', '{"store-a":"bank"}'])("malformed development grants %s cannot create requirements", grants => {
    expect(requiredManifestTables(new Set(), { NODE_ENV: "test", XM_V2_DEVELOPMENT_GRANTS: grants }, { includeExtensions: true }).has("xm_v2_bank_accounts")).toBe(false);
  });
  it("catalogues every standalone Drizzle definition rather than inventing tables", () => {
    expect(new Set(names(expanded)).size).toBe(expanded.length);
    for (const entry of COMPATIBILITY_MANIFEST) for (const table of entry.tables) {
      const declared = expanded.find(item => item.name === table);
      expect(declared, `${entry.file}:${table}`).toBeDefined();
      expect(declared!.definitions!.length).toBe(declared!.columns.length);
      expect(declared!.primaryKey).toBeDefined();
    }
  });
});

describe("V4 R0 pure preflight retains fail-closed definitions and scope", () => {
  it("accepts only compatible existing metadata and never mutates caller flags or schema", () => {
    const found = r0Fixture();
    const env = { NODE_ENV: "test" };
    const snapshot = JSON.stringify(found);
    const plan = prepareR0SchemaUpgrade(found, env);
    expect(plan.before).toEqual({ missingTables: [], missingColumns: [], missingIndexes: [], indexMismatches: [] });
    expect(plan.compatibilityBefore.compatible).toBe(true);
    expect(env).toEqual({ NODE_ENV: "test" });
    expect(JSON.stringify(found)).toBe(snapshot);
  });
  it.each(["column-type", "column-nullability", "column-default", "auto-increment", "primary-key", "engine", "unknown-column", "unknown-foreign", "unknown-checks", "unknown-engine", "index-unique", "index-columns"])("rejects %s drift without substituting name coverage for semantic compatibility", fault => {
    const found = r0Fixture();
    const id = found.columns.find(column => column.table === "sales" && column.column === "id")!;
    if (fault === "column-type") id.columnType = "varchar(63)";
    if (fault === "column-nullability") id.nullable = "YES";
    if (fault === "column-default") id.defaultValue = "unexpected";
    if (fault === "auto-increment") id.extra = "auto_increment";
    if (fault === "primary-key") found.indexes = found.indexes.filter(index => index.table !== "sales" || index.index !== "PRIMARY");
    if (fault === "engine") found.tables!.find(table => table.table === "sales")!.engine = "MyISAM";
    if (fault === "unknown-column") delete id.columnType;
    if (fault === "unknown-foreign") delete found.foreignKeys;
    if (fault === "unknown-checks") delete found.checks;
    if (fault === "unknown-engine") delete found.tables;
    if (fault === "index-unique") found.indexes.find(index => index.table === "sales" && index.index === "sales_store_profile_date_idx")!.nonUnique = 0;
    if (fault === "index-columns") found.indexes.find(index => index.table === "sales" && index.index === "sales_store_profile_date_idx")!.column = "id";
    expect(() => prepareR0SchemaUpgrade(found, {})).toThrow(/incompatible/i);
  });
  it.each([{ method: "HASH" }, { direction: "D" }, { prefix: 32 }, { visible: "NO" }, { expression: "lower(store_id)" }])("rejects semantic index drift %j before additive DDL", fault => {
    const found = r0Fixture();
    found.indexes = found.indexes.map(index => ({ ...index, method: "BTREE", direction: "A", prefix: null, visible: "YES", expression: null }));
    Object.assign(found.indexes.find(index => index.table === "sales" && index.index === "sales_store_profile_date_idx")!, fault);
    expect(compareSchema(requiredSchema(found, {}), found).indexMismatches).toEqual([]);
    expect(() => prepareR0SchemaUpgrade(found, {})).toThrow(/Incompatible existing schema definitions; no DDL applied/);
  });
  it("does not repair unrelated missing tables, columns or indexes through the R0 allowlist", () => {
    for (const fault of ["table", "column", "index"]) {
      const found = r0Fixture();
      if (fault === "table") { found.columns = found.columns.filter(column => column.table !== "inventory"); found.tables = found.tables!.filter(table => table.table !== "inventory"); }
      if (fault === "column") found.columns = found.columns.filter(column => !(column.table === "sales" && column.column === "totalPriceDinar"));
      if (fault === "index") found.indexes = found.indexes.filter(index => index.table !== "sales" || index.index !== "sales_invoiceNumber_unique");
      expect(() => prepareR0SchemaUpgrade(found, {}), fault).toThrow(/Unrelated\/incompatible/);
    }
  });
  it("permits only missing additive identity columns and receipts, never incompatible present definitions", () => {
    const found = r0Fixture();
    found.columns = found.columns.filter(column => column.column !== "customer_profile_id" && column.table !== "xm_operation_receipts");
    found.tables = found.tables!.filter(table => table.table !== "xm_operation_receipts");
    const additiveIndexes = new Set(["sales_store_profile_date_idx", "ext_maint_store_profile_created_idx", "debts_store_profile_account_idx", "loyalty_store_profile_unique", "points_store_profile_idx"]);
    found.indexes = found.indexes.filter(index => !additiveIndexes.has(index.index));
    const plan = prepareR0SchemaUpgrade(found, {});
    expect(plan.before.missingColumns).toHaveLength(5);
    expect(plan.before.missingIndexes).toHaveLength(5);
    expect(plan.before.missingTables).toEqual(["xm_operation_receipts"]);
    expect(plan.compatibilityBefore.compatible).toBe(false);
    expect(plan.compatibilityBefore.unknownMetadata).toEqual([]);
  });
  it("upgrade26 resumes a committed profile column without replaying it or mutating metadata", () => {
    const found = r0Fixture();
    found.columns = found.columns.filter(column => column.column !== "customer_profile_id" || column.table === "sales");
    const additiveIndexes = new Set(["sales_store_profile_date_idx", "ext_maint_store_profile_created_idx", "debts_store_profile_account_idx", "loyalty_store_profile_unique", "points_store_profile_idx"]);
    found.indexes = found.indexes.filter(index => !additiveIndexes.has(index.index));
    const before = JSON.stringify(found);
    const plan = prepareR0SchemaUpgrade(found, {});
    expect(plan.before.missingColumns).toHaveLength(4);
    expect(plan.before.missingColumns).not.toContain("sales.customer_profile_id");
    expect(plan.before.missingIndexes).toHaveLength(5);
    expect(plan.compatibilityBefore.columnMismatches).toEqual([]);
    expect(plan.compatibilityBefore.unknownMetadata).toEqual([]);
    expect(JSON.stringify(found)).toBe(before);
  });
  it("retained workflow selects its parent without changing runtime settings", () => {
    const found = r0Fixture();
    const guest = fixture([catalog.find(table => table.name === "customer_guest_sales")!]);
    found.columns.push(...guest.columns); found.indexes.push(...guest.indexes); found.tables!.push(...guest.tables!);
    const env = { MILON_CUSTOMER_DIRECTORY_ENABLED: "0", MILON_CUSTOMER_WORKFLOW_ENABLED: "0" };
    const plan = prepareR0SchemaUpgrade(found, env);
    expect(plan.effective).toMatchObject({ MILON_CUSTOMER_DIRECTORY_ENABLED: "1", MILON_CUSTOMER_WORKFLOW_ENABLED: "1" });
    expect(env).toEqual({ MILON_CUSTOMER_DIRECTORY_ENABLED: "0", MILON_CUSTOMER_WORKFLOW_ENABLED: "0" });
    expect(selectCompletionManifest(plan.effective, { r0Only: true }).map(entry => entry.file)).toContain("r0_customer_workflow_20261218.sql");
  });
});

describe("V4 metadata and historic index proof boundaries", () => {
  it("reads only five metadata SELECTs and groups composite foreign keys in ordinal order", async () => {
    const foreign = [2, 1].map(seq => ({ table: "synthetic", name: "fk", column: `child${seq}`, sameSchema: 1, foreignTable: "parent", foreignColumn: `parent${seq}`, seq, onDelete: "RESTRICT", onUpdate: "CASCADE" }));
    const query = vi.fn(async (sql: string): Promise<[unknown, unknown]> => [sql.includes("referential_constraints") ? foreign : [], []]);
    const found = await readPhysicalSchema({ query });
    expect(query).toHaveBeenCalledTimes(5);
    expect(query.mock.calls.every(([sql]) => sql.startsWith("SELECT ") && sql.includes("information_schema"))).toBe(true);
    expect(found.foreignKeys).toEqual([{ table: "synthetic", name: "fk", columns: ["child1", "child2"], sameSchema: true, foreignTable: "parent", foreignColumns: ["parent1", "parent2"], onDelete: "RESTRICT", onUpdate: "CASCADE" }]);
  });
  it.each([0, 1, 2, 3, 4])("rejects malformed metadata response %s rather than inventing an empty proof", async position => {
    let call = 0;
    const query = vi.fn(async (): Promise<[unknown, unknown]> => [call++ === position ? {} : [], []]);
    await expect(readPhysicalSchema({ query })).rejects.toThrow(/Invalid .*metadata/);
  });
  it("retains all eight historical equivalences as explicit preflight only, not an alias exemption", () => {
    const original = historicalKeys.map(([tableName, columnName]) => ({ tableName, columnName, indexName: columnName, position: 1, nonUnique: 0, direction: "A", method: "BTREE", prefix: null, visible: "YES", expression: null }));
    const plan = legacyIndexPlan(original);
    expect(plan).toHaveLength(8);
    expect(plan.every(item => item.actual !== item.expected && item.sql?.includes("RENAME INDEX"))).toBe(true);
    expect(legacyIndexPlan(original.map((row, i) => ({ ...row, indexName: plan[i].expected }))).every(item => item.sql === null)).toBe(true);
    const found = fixture();
    for (const item of plan) found.indexes = found.indexes.map(index => index.table === item.table && index.index === item.expected ? { ...index, index: item.actual } : index);
    expect(compareSchema(catalog, found).missingIndexes).toEqual(plan.map(item => `${item.table}.${item.expected}`).sort());
    expect(compareSchemaCompatibility(catalog, found).compatible).toBe(false);
    for (const fault of [{ nonUnique: 1 }, { prefix: 1 }, { visible: "NO" }, { direction: "D" }, { expression: "id + 0" }]) expect(() => legacyIndexPlan([{ ...original[0], ...fault }, ...original.slice(1)])).toThrow(/rejected/);
  });
  it("leaves the MySQL acceptance path strict and read-only instead of masking eleven absent modules", () => {
    const source = readFileSync(new URL("./schemaCompleteness.mysql.test.ts", import.meta.url), "utf8");
    expect(source).toContain("compareSchema(expectedSchema(), await readPhysicalSchema(conn))");
    expect(source).toContain("SET SESSION TRANSACTION READ ONLY");
    expect(source).toContain("compareSchemaCompatibility(expectedSchema()");
    expect(source).not.toMatch(/conn\.(?:query|execute)\(\s*["'`]\s*(?:CREATE|ALTER|DROP|INSERT|UPDATE|DELETE|TRUNCATE)/i);
  });
});
