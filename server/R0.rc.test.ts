import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getTableConfig } from "drizzle-orm/mysql-core";
import * as schema from "../drizzle/schema";
import { customerGuestSales } from "../drizzle/customerGuests";
import { customerContractLinks } from "../drizzle/customerContractLinks";
import { compareSchema, expectedSchema, isComplete, requiredSchema, type PhysicalSchema } from "./schemaCompleteness";
import { SCHEMA_FEATURES, schemaFeatureEnabled } from "../scripts/schema-features.mjs";

const mocks = vi.hoisted(() => ({ createPool: vi.fn(), createConnection: vi.fn(), migrate: vi.fn(), execFileSync: vi.fn() }));
vi.mock("node:child_process", () => ({ execFileSync: mocks.execFileSync }));
vi.mock("mysql2/promise", () => ({ default: { createPool: mocks.createPool, createConnection: mocks.createConnection } }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: vi.fn(() => ({})) }));
vi.mock("drizzle-orm/mysql2/migrator", () => ({ migrate: mocks.migrate }));
// @ts-expect-error plain ESM bootstrap module
import { applyCompletionStage, bootstrapEmptyDatabase, COMPLETION_OBJECTS, COMPLETION_STAGE, loadCompletionStage, targetDatabase } from "../scripts/bootstrap-empty-database.mjs";
import { upgradeR0Schema, upgradeTarget } from "../scripts/upgrade-r0-schema.mts";

const root = path.resolve(import.meta.dirname, "..");
const all = expectedSchema();
const optional = new Set(SCHEMA_FEATURES.flatMap((feature) => feature.tables));
const core = all.filter((table) => !optional.has(table.name));
function physical(tables = core): PhysicalSchema {
  return {
    // Synthetic metadata, not an SQL proof. R0 must verify definitions, not only names.
    columns: tables.flatMap((table) => table.definitions!.map((column) => ({ table: table.name, column: column.name, columnType: column.sqlType, nullable: column.nullable ? "YES" : "NO", defaultValue: column.defaultValue ?? null, extra: [column.autoIncrement ? "auto_increment" : "", column.onUpdateNow ? "on update CURRENT_TIMESTAMP" : ""].filter(Boolean).join(" ") }))),
    indexes: tables.flatMap((table) => [
      ...table.indexes.flatMap((index) => index.columns.map((column, i) => ({ table: table.name, index: index.name, column, seq: i + 1, nonUnique: index.unique ? 0 : 1, method: "BTREE", direction: "A", prefix: null, visible: "YES", expression: null }))),
      ...table.primaryKey!.map((column, i) => ({ table: table.name, index: "PRIMARY", column, seq: i + 1, nonUnique: 0, method: "BTREE", direction: "A", prefix: null, visible: "YES", expression: null })),
    ]),
    tables: tables.map(table => ({ table: table.name, engine: table.engine || "InnoDB", collation: table.collation || "utf8mb4_general_ci" })),
    foreignKeys: tables.flatMap(table => table.foreignKeys!.map(key => ({ ...key, table: table.name, sameSchema: true }))),
    checks: tables.flatMap(table => table.checks!.map(check => ({ ...check, table: table.name, enforced: "YES" }))),
  };
}
function metadata(statement: string, found: PhysicalSchema): unknown[] | undefined {
  if (statement.includes("TABLE_NAME AS `table`, COLUMN_NAME")) return found.columns;
  if (statement.includes("INDEX_NAME AS `index`")) return found.indexes;
  if (statement.includes("ENGINE AS engine")) return found.tables;
  if (statement.includes("referential_constraints")) return found.foreignKeys!.flatMap(key => key.columns.map((column, i) => ({ ...key, column, foreignColumn: key.foreignColumns[i], seq: i + 1 })));
  if (statement.includes("check_constraints")) return found.checks;
  return undefined;
}
const sql = (file: string) => readFileSync(path.join(root, "deploy/compatibility", file), "utf8");
const target = "milon_r0_rehearsal_test";
const env = { NODE_ENV: "test", R0_UPGRADE_DATABASE_URL: `mysql://synthetic@127.0.0.1:9/${target}`, MILON_R0_UPGRADE_CONFIRM: target };

beforeEach(() => { vi.clearAllMocks(); vi.unstubAllEnvs(); });

describe("R0 feature-aware required schema", () => {
  it("accepts a complete core without disabled, absent staged modules", () => {
    const mandatory = all.filter(t => !optional.has(t.name) || t.name === "store_customers");
    expect(requiredSchema(physical(), {}).map(t => t.name)).toEqual(mandatory.map(t => t.name));
    expect(compareSchema(requiredSchema(physical(), {}), physical()).missingTables).toEqual(["store_customers"]);
    expect(isComplete(compareSchema(requiredSchema(physical(mandatory), {}), physical(mandatory)))).toBe(true);
    expect(all.map((table) => table.name)).toEqual(expect.arrayContaining(["customer_guest_sales", "customer_contract_links"]));
  });

  it.each(SCHEMA_FEATURES)("requires the entire enabled $id group using exact runtime flags", (feature) => {
    const flags = { [feature.flag]: "1", ...(feature.parent ? { [feature.parent]: "1" } : {}) };
    const gap = compareSchema(requiredSchema(physical(), flags), physical());
    expect(gap.missingTables).toEqual(expect.arrayContaining(feature.tables));
    expect(schemaFeatureEnabled(feature.id, { [feature.flag]: "true" })).toBe(false);
  });

  it("workflow needs directory reads and degraded mode cannot erase identity requirements", () => {
    expect(schemaFeatureEnabled("customerWorkflow", { MILON_CUSTOMER_WORKFLOW_ENABLED: "1" })).toBe(false);
    expect(() => requiredSchema(physical(), { MILON_CUSTOMER_DIRECTORY_DEGRADED: "1" })).toThrow(/requires/);
    const gap = compareSchema(requiredSchema(physical(), { MILON_CUSTOMER_DIRECTORY_ENABLED: "1", MILON_CUSTOMER_DIRECTORY_DEGRADED: "1" }), physical());
    expect(gap.missingTables).toContain("store_customers");
  });

  it.each(SCHEMA_FEATURES.filter((feature) => feature.tables.length > 1))("refuses a partial retained $id group even while OFF", (feature) => {
    const retained = physical([...core, all.find((table) => table.name === feature.tables[0])!]);
    const gap = compareSchema(requiredSchema(retained, {}), retained);
    expect(gap.missingTables).toEqual(expect.arrayContaining(feature.tables.slice(1)));
    if (feature.id === "customerWorkflow") expect(gap.missingTables).toContain("store_customers");
  });

  it("keeps all five core profile columns and indexes mandatory with directory OFF", () => {
    const actual = physical();
    actual.columns = actual.columns.filter((column) => column.column !== "customer_profile_id");
    actual.indexes = actual.indexes.filter((index) => !(COMPLETION_OBJECTS.indexes as Array<[string, string]>).some(([table, name]) => index.table === table && index.index === name));
    const gap = compareSchema(requiredSchema(actual, {}), actual);
    expect(gap.missingColumns).toEqual(["debts.customer_profile_id", "external_maintenance.customer_profile_id", "loyalty_customers.customer_profile_id", "points_transactions.customer_profile_id", "sales.customer_profile_id"]);
    expect(gap.missingIndexes).toHaveLength(5);
  });
});

describe("R0 versioned additive SQL", () => {
  it("pins every shipped R0 file, loads mandatory core only with flags OFF and all assets on explicit request", async () => {
    const off = await loadCompletionStage({}, { r0Only: true });
    expect(off.map((stage: { file: string }) => stage.file)).toEqual(["r0_core_profiles_20261218.sql", "r0_customer_directory_20261218.sql", "rem24_operation_receipts.sql"]);
    const enabled = await loadCompletionStage({ MILON_CUSTOMER_DIRECTORY_ENABLED: "1", MILON_CUSTOMER_WORKFLOW_ENABLED: "1" }, { r0Only: true });
    expect(enabled.map((stage: { file: string }) => stage.file)).toEqual(["r0_core_profiles_20261218.sql", "r0_customer_directory_20261218.sql", "r0_customer_workflow_20261218.sql", "rem24_operation_receipts.sql"]);
    const stages = await loadCompletionStage({}, { r0Only: true, all: true });
    expect(stages.map((stage: { file: string }) => stage.file)).toEqual(COMPLETION_STAGE.filter((item: { r0: boolean }) => item.r0).map((item: { file: string }) => item.file));
    expect(stages).toHaveLength(10);
    for (const stage of COMPLETION_STAGE.filter((item: { file: string }) => item.file.startsWith("r0_"))) {
      expect(createHash("sha256").update(sql(stage.file)).digest("hex")).toBe(stage.sha256);
      const uncommented = sql(stage.file).replace(/^--.*$/gm, "");
      expect(uncommented).not.toMatch(/\b(DROP|DELETE|TRUNCATE|UPDATE|REPLACE|INSERT)\b/i);
    }
  });

  it("exactly creates every staged column and index from the actual Drizzle declarations", () => {
    const files = COMPLETION_STAGE.filter((item: { file: string; feature?: string }) => item.feature).map((item: { file: string }) => sql(item.file)).join("\n");
    for (const table of [...Object.values(schema), customerGuestSales, customerContractLinks]) {
      let config: ReturnType<typeof getTableConfig>;
      try { config = getTableConfig(table as any); } catch { continue; }
      if (!optional.has(config.name)) continue;
      const block = files.match(new RegExp("CREATE TABLE IF NOT EXISTS `" + config.name + "` \\(([\\s\\S]*?)\\n\\) ENGINE=InnoDB;"))?.[1];
      expect(block, config.name).toBeDefined();
      for (const column of config.columns) expect(block, `${config.name}.${column.name}`).toContain(`\`${column.name}\` ${column.getSQLType()}${column.notNull ? " NOT NULL" : " NULL"}`);
      for (const index of config.indexes) expect(block).toContain(`${index.config.unique ? "UNIQUE " : ""}KEY \`${index.config.name}\` (${index.config.columns.map((column: any) => `\`${column.name}\``).join(", ")})`);
      for (const check of config.checks) expect(block).toContain(`CONSTRAINT \`${check.name}\` CHECK (`);
      for (const foreign of config.foreignKeys) expect(block).toContain(`CONSTRAINT \`${foreign.getName()}\` FOREIGN KEY`);
      if (config.primaryKeys.length) expect(block).toContain("PRIMARY KEY (`store_id`,");
    }
  });

  it("adds five nullable core columns and tenant indexes without backfilling or altering existing definitions", () => {
    const migration = sql("r0_core_profiles_20261218.sql");
    expect(migration.match(/ADD COLUMN `customer_profile_id` varchar\(64\) NULL/g)).toHaveLength(5);
    expect(migration.match(/CREATE (?:UNIQUE )?INDEX/g)).toHaveLength(5);
    expect(migration.match(/^PREPARE milon_r0_stmt/gm)).toHaveLength(10);
    expect(migration).toContain("WHERE table_schema = DATABASE()");
    expect(migration).not.toMatch(/\b(MODIFY|CHANGE|RENAME)\b/);
  });
});

describe("R0 bootstrap and upgrade execution safety without any DB", () => {
  it("CI prepares every staged module only inside the mocked bootstrap child environment", async () => {
    const raw = `mysql://synthetic@127.0.0.1:9/${target}`;
    vi.stubEnv("TEST_DATABASE_BOOTSTRAP_URL", raw);
    for (const feature of SCHEMA_FEATURES) vi.stubEnv(feature.flag, "0");
    const end = vi.fn();
    mocks.createConnection.mockResolvedValue({ query: vi.fn().mockResolvedValue([[{ n: 125 }]]), end });
    const output = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      // @ts-expect-error plain ESM CI wrapper; mocked I/O only
      await import("../scripts/ci/prepare-test-database.mjs");
      expect(mocks.execFileSync).toHaveBeenCalledOnce();
      const [node, args, options] = mocks.execFileSync.mock.calls[0];
      expect(node).toBe(process.execPath);
      expect(args).toEqual([path.join(root, "scripts/bootstrap-empty-database.mjs")]);
      expect(options.env).toMatchObject({ DATABASE_URL: raw, MILON_BOOTSTRAP_CONFIRM_EMPTY_DATABASE: target });
      for (const feature of SCHEMA_FEATURES) {
        expect(options.env[feature.flag]).toBe("1");
        expect(process.env[feature.flag]).toBe("0");
      }
      expect(end).toHaveBeenCalledOnce();
    } finally { output.mockRestore(); }
  });

  it("rejects production, non-MySQL and invalid targets before connection creation", async () => {
    expect(() => targetDatabase({ DATABASE_URL: `postgres://synthetic@localhost/${target}`, MILON_BOOTSTRAP_CONFIRM_EMPTY_DATABASE: target })).toThrow(/explicitly confirmed/);
    expect(() => targetDatabase({ DATABASE_URL: "mysql://secret-invalid-url/%", MILON_BOOTSTRAP_CONFIRM_EMPTY_DATABASE: target })).toThrow(/withheld/);
    for (const bad of ["mysql://synthetic@remote.example/milon_r0_rehearsal_test", "mysql://synthetic@localhost/milon_production", "mysql://synthetic@localhost/%"]) {
      expect(() => upgradeTarget({ ...env, R0_UPGRADE_DATABASE_URL: bad })).toThrow();
    }
    await expect(upgradeR0Schema({ ...env, NODE_ENV: "production" })).rejects.toThrow(/production/);
    expect(mocks.createConnection).not.toHaveBeenCalled();
  });

  it("refuses an existing bootstrap database without executing migrations or completion SQL", async () => {
    vi.stubEnv("DATABASE_URL", `mysql://synthetic@127.0.0.1:9/${target}`);
    vi.stubEnv("MILON_BOOTSTRAP_CONFIRM_EMPTY_DATABASE", target);
    const query = vi.fn().mockResolvedValueOnce([[{ database_name: target }]]).mockResolvedValueOnce([[{ total: 1 }]]);
    const end = vi.fn();
    mocks.createPool.mockReturnValue({ query, end });
    await expect(bootstrapEmptyDatabase()).rejects.toThrow(/nonempty/);
    expect(mocks.migrate).not.toHaveBeenCalled();
    expect(mocks.createConnection).not.toHaveBeenCalled();
    expect(end).toHaveBeenCalledOnce();
  });

  it("detects an existing wrong profile index rather than silently claiming completion", async () => {
    const coreStage = await loadCompletionStage({}, { r0Only: true });
    const query = vi.fn(async (statement: string) => {
      if (statement.includes("TABLE_NAME AS t")) return [COMPLETION_OBJECTS.tables.map((t: string) => ({ t }))];
      if (statement.includes("SELECT 1")) return [[{ 1: 1 }]];
      if (statement.includes("COLUMN_NAME AS c")) return [[{ c: "wrong_column", n: 1 }]];
      return [[]];
    });
    const end = vi.fn();
    mocks.createConnection.mockResolvedValue({ query, end });
    await expect(applyCompletionStage("synthetic-mocked-only", coreStage)).rejects.toThrow(/ext_maint_store_profile_created_idx/);
    expect(end).toHaveBeenCalledOnce();
  });

  it("does not certify a retained partial workflow after completion with its flags OFF", async () => {
    const stage = await loadCompletionStage({}, { r0Only: true });
    const query = vi.fn(async (statement: string, params?: string[]) => {
      if (statement.includes("TABLE_NAME AS t")) return [COMPLETION_OBJECTS.tables.filter((table: string) => table !== "customer_contract_links").map((t: string) => ({ t }))];
      if (statement.includes("SELECT 1")) return [[{ 1: 1 }]];
      if (statement.includes("COLUMN_NAME AS c")) {
        const index = COMPLETION_OBJECTS.indexes.find(([table, name]: string[]) => table === params?.[0] && name === params?.[1]);
        return [index[2].map((c: string) => ({ c, n: index[3] ? 0 : 1 }))];
      }
      return [[]];
    });
    const end = vi.fn();
    mocks.createConnection.mockResolvedValue({ query, end });
    await expect(applyCompletionStage("synthetic-mocked-only", stage)).rejects.toThrow(/customer_contract_links/);
    expect(stage.some((item: { file: string }) => item.file === "r0_customer_workflow_20261218.sql")).toBe(false);
    expect(end).toHaveBeenCalledOnce();
  });

  it.each(["index", "column", "partial-module"])("rejects incompatible %s metadata before any additive DDL", async (fault) => {
    const before = physical();
    before.columns.push({ table: "__drizzle_migrations", column: "id" });
    if (fault === "index") before.indexes = before.indexes.map((row) => row.index === "sales_store_profile_date_idx" ? { ...row, nonUnique: 0 } : row);
    if (fault === "column") before.columns = before.columns.map(row => row.table === "sales" && row.column === "customer_profile_id" ? { ...row, columnType: "varchar(63)" } : row);
    if (fault === "partial-module") {
      const partial = physical([all.find(table => table.name === "store_customers")!]);
      before.columns.push(...partial.columns.filter(column => column.column === "id"));
      before.indexes.push(...partial.indexes);
      before.tables!.push(...partial.tables!);
    }
    const query = vi.fn(async (statement: string) => {
      if (statement.includes("SELECT DATABASE()")) return [[{ name: target }]];
      if (statement.includes("GET_LOCK")) return [[{ acquired: 1 }]];
      const rows = metadata(statement, before);
      if (rows) return [rows];
      return [[]];
    });
    const end = vi.fn();
    mocks.createConnection.mockResolvedValue({ query, end });
    await expect(upgradeR0Schema(env)).rejects.toThrow(fault === "column" ? /sales.customer_profile_id: type\/length\/precision\/scale/ : fault === "index" ? /sales.sales_store_profile_date_idx/ : /store_customers\./);
    expect(query.mock.calls.some(([statement]) => /ADD COLUMN|CREATE TABLE IF NOT EXISTS|SET @milon_r0_has/.test(statement))).toBe(false);
    expect(query.mock.calls.some(([statement]) => statement.includes("RELEASE_LOCK"))).toBe(true);
    expect(end).toHaveBeenCalledOnce();
  });

  it("refuses a concurrent upgrade before reading schema or issuing DDL", async () => {
    const query = vi.fn().mockResolvedValueOnce([[{ name: target }]]).mockResolvedValueOnce([[{ acquired: 0 }]]);
    const end = vi.fn();
    mocks.createConnection.mockResolvedValue({ query, end });
    await expect(upgradeR0Schema(env)).rejects.toThrow(/in progress/);
    expect(query).toHaveBeenCalledTimes(2);
    expect(end).toHaveBeenCalledOnce();
  });

  it("prepares a missing retained workflow companion even with every runtime flag OFF", async () => {
    const retained = physical([...core, all.find((table) => table.name === "customer_guest_sales")!]);
    retained.columns.push({ table: "__drizzle_migrations", column: "id" });
    const after = physical([...core, ...all.filter((table) => ["store_customers", "customer_guest_sales", "customer_contract_links"].includes(table.name))]);
    let columnReads = 0;
    let found = retained;
    const query = vi.fn(async (statement: string) => {
      if (statement.includes("SELECT DATABASE()")) return [[{ name: target }]];
      if (statement.includes("GET_LOCK")) return [[{ acquired: 1 }]];
      if (statement.includes("TABLE_NAME AS `table`, COLUMN_NAME")) found = columnReads++ === 0 ? retained : after;
      const rows = metadata(statement, found);
      if (rows) return [rows];
      return [[]];
    });
    mocks.createConnection.mockResolvedValue({ query, end: vi.fn() });
    const output = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await upgradeR0Schema(env);
      expect(JSON.parse(output.mock.calls[0][0] as string)).toMatchObject({ complete: true, compatible: true, files: ["r0_core_profiles_20261218.sql", "r0_customer_directory_20261218.sql", "r0_customer_workflow_20261218.sql", "rem24_operation_receipts.sql"] });
      expect(env).not.toHaveProperty("MILON_CUSTOMER_DIRECTORY_ENABLED");
    } finally { output.mockRestore(); }
  });

  it("executes the mandatory additive upgrade and verifies an all-flags-OFF historical fixture", async () => {
    const before = physical();
    before.columns.push({ table: "__drizzle_migrations", column: "id" });
    before.columns = before.columns.filter((column) => column.column !== "customer_profile_id");
    before.indexes = before.indexes.filter((index) => !(COMPLETION_OBJECTS.indexes as Array<[string, string]>).some(([table, name]) => index.table === table && index.index === name));
    const after = physical([...core, all.find(t => t.name === "store_customers")!]);
    let columnReads = 0;
    let found = before;
    const query = vi.fn(async (statement: string) => {
      if (statement.includes("SELECT DATABASE()")) return [[{ name: target }]];
      if (statement.includes("GET_LOCK")) return [[{ acquired: 1 }]];
      if (statement.includes("TABLE_NAME AS `table`, COLUMN_NAME")) found = columnReads++ === 0 ? before : after;
      const rows = metadata(statement, found);
      if (rows) return [rows];
      return [[]];
    });
    const end = vi.fn();
    mocks.createConnection.mockResolvedValue({ query, end });
    const output = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await upgradeR0Schema(env);
      expect(query.mock.calls.filter(([statement]) => statement.includes("ADD COLUMN `customer_profile_id`"))).toHaveLength(1);
      expect(query.mock.calls.some(([statement]) => statement.includes("CREATE TABLE IF NOT EXISTS `renewal_requests`"))).toBe(false);
      expect(query.mock.calls.some(([statement]) => statement.includes("RELEASE_LOCK"))).toBe(true);
      expect(JSON.parse(output.mock.calls[0][0] as string)).toMatchObject({ complete: true, compatible: true, files: ["r0_core_profiles_20261218.sql", "r0_customer_directory_20261218.sql", "rem24_operation_receipts.sql"] });
      expect(end).toHaveBeenCalledOnce();
    } finally { output.mockRestore(); }
  });
});
