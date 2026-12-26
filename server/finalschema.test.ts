import { describe, expect, it, vi } from "vitest";
import { compareSchemaCompatibility, expectedSchema, normalizeSchemaDefault, readPhysicalSchema, type ExpectedTable, type PhysicalSchema } from "./schemaCompleteness";
import { historicalIndexQuery, historicalKeys, legacyIndexPlan, readHistoricalIndexParts } from "./legacyIndexPlan";
import { identifySchemaMetadataEngine, readSchemaMetadataEngine, schemaMetadataDefault, schemaMetadataRowsSignature, type SchemaMetadataEngine } from "./schemaMetadata";
import { readFileSync } from "node:fs";

const mysql: SchemaMetadataEngine = { kind: "mysql", version: "8.0.36", sqlMode: "STRICT_TRANS_TABLES" };
const maria: SchemaMetadataEngine = { kind: "mariadb", version: "10.11.7-MariaDB", sqlMode: "STRICT_TRANS_TABLES" };
const tidb: SchemaMetadataEngine = { kind: "tidb", version: "5.7.25-TiDB-v7.5.1", sqlMode: "STRICT_TRANS_TABLES" };
const connection = (rows: unknown) => ({ query: vi.fn(async (_sql: string): Promise<[unknown, unknown]> => [rows, []]) });
function compatibility(expectedDefault: unknown, actualDefault: unknown, engine = mysql, expression = false, type = "varchar(100)") {
  const table: ExpectedTable = {
    name: "metadata_unit", columns: ["color"], indexes: [], primaryKey: [], foreignKeys: [], checks: [], engine: "InnoDB",
    definitions: [{ name: "color", sqlType: type, nullable: true, defaultValue: expectedDefault, defaultIsExpression: expression, autoIncrement: false }],
  };
  const physical: PhysicalSchema = {
    metadataEngine: engine, columns: [{ table: table.name, column: "color", columnType: type, nullable: "YES", defaultValue: actualDefault, extra: "" }],
    indexes: [], foreignKeys: [], checks: [], tables: [{ table: table.name, engine: "InnoDB", collation: "utf8mb4_bin" }],
  };
  return compareSchemaCompatibility([table], physical);
}
const indexRows = () => historicalKeys.map(([tableName, columnName]) => ({
  tableName, columnName, indexName: `${tableName}_${columnName}_unique`, position: "1", nonUnique: "0",
  direction: "A", method: "BTREE", prefix: null, visible: "YES", expression: null,
}));
const mariaRows = () => indexRows().map(({ visible: _visible, expression: _expression, ...row }) => ({ ...row, ignored: "NO", generated: "NEVER", expression: "" }));

describe("final schema metadata engine identity", () => {
  it("upgrade26 row signatures ignore only uncontracted SELECT row ordering", () => {
    const rows = [{ table: "a", columns: ["store_id", "id"], prefix: null, visible: "YES" }, { table: "b", columns: ["id"], prefix: 32, visible: "NO" }];
    const snapshot = JSON.stringify(rows);
    expect(schemaMetadataRowsSignature(rows)).toBe(schemaMetadataRowsSignature([...rows].reverse()));
    expect(JSON.stringify(rows)).toBe(snapshot);
  });
  it("upgrade26 row signatures retain duplicates, raw defaults and composite-key order", () => {
    const row = { table: "a", columns: ["store_id", "id"], defaultValue: null, prefix: null, visible: "YES" };
    const signature = schemaMetadataRowsSignature([row]);
    for (const rows of [[row, row], [{ ...row, columns: ["id", "store_id"] }], [{ ...row, defaultValue: "NULL" }], [{ ...row, prefix: 32 }], [{ ...row, visible: "NO" }]]) {
      expect(schemaMetadataRowsSignature(rows)).not.toBe(signature);
    }
  });
  it.each([
    ["8.0.36", "MySQL Community Server - GPL", "mysql"],
    ["8.0.46-0ubuntu0.24.04.5", "(Ubuntu)", "mysql"],
    ["10.11.7-MariaDB", "mariadb.org binary distribution", "mariadb"],
    ["5.7.25-TiDB-v7.5.1", "TiDB Server", "tidb"],
  ])("identifies %s from actual server metadata", (version, comment, kind) => {
    expect(identifySchemaMetadataEngine(version, comment, "STRICT_TRANS_TABLES").kind).toBe(kind);
  });
  it.each([["garbage", "MySQL"], ["8.0.36", "unknown"], ["8.0.36", "Percona MySQL"], ["8.0.36", "Aurora MySQL"], ["8.0.46", "(Ubuntu)"], ["8.0.46-custom", "(Ubuntu)"], ["8.0.46-0ubuntu0.24.04.5", "Unknown Ubuntu compatible"]])("fails closed on unverified identity %s %s", (version, comment) => {
    expect(() => identifySchemaMetadataEngine(version, comment, "")).toThrow();
  });
  it("reads engine and SQL mode with one read-only query", async () => {
    const conn = connection([{ version: maria.version, versionComment: "MariaDB Server", sqlMode: "NO_BACKSLASH_ESCAPES" }]);
    expect(await readSchemaMetadataEngine(conn)).toEqual({ ...maria, sqlMode: "NO_BACKSLASH_ESCAPES" });
    expect(conn.query.mock.calls[0][0]).toMatch(/^SELECT VERSION\(\)/);
  });
  it.each([null, [], [{ version: maria.version }]])("rejects incomplete identity result %j", async rows => {
    await expect(readSchemaMetadataEngine(connection(rows))).rejects.toThrow();
  });
});

describe("SQL NULL and default values remain semantically distinct", () => {
  it("accepts only unquoted MariaDB SQL NULL for a missing default", () => {
    expect(compatibility(undefined, "NULL", maria).compatible).toBe(true);
    expect(compatibility(undefined, "null", maria).compatible).toBe(true);
    expect(compatibility(undefined, "'NULL'", maria).columnMismatches).toEqual(["metadata_unit.color: default"]);
    expect(compatibility(undefined, "NULL", mysql).compatible).toBe(false);
    expect(compatibility(undefined, "NULL", tidb).compatible).toBe(false);
    expect(compatibility(undefined, null, mysql).compatible).toBe(true);
  });
  it("retains a literal NULL string for MySQL and quoted MariaDB", () => {
    expect(compatibility("NULL", "NULL", mysql).compatible).toBe(true);
    expect(compatibility("NULL", "'NULL'", maria).compatible).toBe(true);
    expect(compatibility("NULL", "NULL", maria).compatible).toBe(false);
    expect(schemaMetadataDefault("NULL")).toBe("NULL");
  });
  it.each(["", "  ", " default ", "001", "'quoted'", "two''quotes", "أحمر"])('preserves the literal string %j', literal => {
    expect(compatibility(literal, literal, mysql).compatible).toBe(true);
    expect(compatibility(literal, `'${literal.replaceAll("'", "''")}'`, maria).compatible).toBe(true);
  });
  it("does not trim significant whitespace or remove MySQL literal quotes", () => {
    expect(compatibility(" ", "", mysql).compatible).toBe(false);
    expect(compatibility("'quoted'", "quoted", mysql).compatible).toBe(false);
    expect(compatibility("001", "1", mysql).compatible).toBe(false);
    expect(compatibility("IQD", "iqd", mysql, false, "enum('IQD','iqd')").compatible).toBe(false);
  });
  it("honours SQL mode when decoding MariaDB backslash literals", () => {
    expect(schemaMetadataDefault("'line\\nnext'", maria)).toBe("line\nnext");
    expect(schemaMetadataDefault("'line\\nnext'", { ...maria, sqlMode: "STRICT_TRANS_TABLES,NO_BACKSLASH_ESCAPES" })).toBe("line\\nnext");
    expect(schemaMetadataDefault("'O\\'Brien'", maria)).toBe("O'Brien");
    expect(schemaMetadataDefault("'a\\%b'", maria)).toBe("a\\%b");
  });
  it("normalizes SQL expressions without changing string defaults", () => {
    expect(compatibility("NULL", null, mysql, true).compatible).toBe(true);
    expect(compatibility("'default'", "default", mysql, true).compatible).toBe(true);
    expect(compatibility("current_timestamp()", "CURRENT_TIMESTAMP(0)", mysql, true, "timestamp").compatible).toBe(true);
    expect(compatibility("current_timestamp(3)", "CURRENT_TIMESTAMP(6)", maria, true, "timestamp(3)").compatible).toBe(false);
    expect(compatibility("0", "0.00", maria, false, "decimal(14,2)").compatible).toBe(true);
    expect(normalizeSchemaDefault("'default'", "varchar(100)")).toBe("default");
  });
  it("tracks real Drizzle SQL expressions in the registry", () => {
    const columns = expectedSchema().flatMap(table => table.definitions || []);
    expect(columns.some(column => column.defaultIsExpression === true)).toBe(true);
    expect(columns.find(column => column.defaultValue === "default")?.defaultIsExpression).toBe(false);
  });
  it("retains raw metadata and strict old-reader defaults without inventing identity", async () => {
    const conn = connection([]);
    const found = await readPhysicalSchema(conn, maria);
    expect(found.metadataEngine).toEqual(maria);
    expect(conn.query).toHaveBeenCalledTimes(5);
    expect(conn.query.mock.calls.every(([sql]) => /^SELECT /i.test(sql) && sql.includes("information_schema"))).toBe(true);
    const legacy = await readPhysicalSchema(connection([]));
    expect(Object.hasOwn(legacy, "metadataEngine")).toBe(false);
  });
});

describe("historical indexes: true visibility metadata, no fallback or DDL", () => {
  it("keeps MySQL 8 IS_VISIBLE and EXPRESSION assertions exactly", async () => {
    const conn = connection(indexRows());
    const parts = await readHistoricalIndexParts(conn, mysql);
    expect(conn.query).toHaveBeenCalledWith(historicalIndexQuery);
    expect(legacyIndexPlan(parts)).toHaveLength(8);
    expect(legacyIndexPlan(parts).every(item => item.actual === item.expected && item.sql === null)).toBe(true);
  });
  it("keeps TiDB on explicit IS_VISIBLE metadata without claiming MySQL qualification", async () => {
    const conn = connection(indexRows());
    await readHistoricalIndexParts(conn, tidb);
    expect(conn.query).toHaveBeenCalledWith(historicalIndexQuery);
  });
  it("derives MariaDB visibility from actual IGNORED metadata", async () => {
    const conn = connection(mariaRows());
    const parts = await readHistoricalIndexParts(conn, maria);
    const sql = conn.query.mock.calls[0][0];
    expect(sql).toContain("IGNORED AS ignored");
    expect(sql).not.toContain("IS_VISIBLE");
    expect(sql).toContain("c.GENERATION_EXPRESSION AS expression");
    expect(sql).toContain("c.IS_GENERATED AS generated");
    expect(sql).toContain("LEFT JOIN information_schema.COLUMNS");
    expect(sql).not.toMatch(/NULL AS|YES.*AS visible|ALTER|CREATE|DROP/i);
    expect(legacyIndexPlan(parts).every(item => item.sql === null)).toBe(true);
  });
  it.each([mysql, tidb])("rejects invisible indexes on %j", async engine => {
    const rows = indexRows(); rows[0].visible = "NO";
    expect(() => legacyIndexPlan(rows.map(row => ({ ...row, position: 1, nonUnique: 0 })))).toThrow("rejected");
    expect(() => legacyIndexPlan([])).toThrow();
    const parts = await readHistoricalIndexParts(connection(rows), engine);
    expect(() => legacyIndexPlan(parts)).toThrow("rejected");
  });
  it("rejects ignored MariaDB indexes rather than fabricating YES", async () => {
    const rows = mariaRows(); rows[0].ignored = "YES";
    const parts = await readHistoricalIndexParts(connection(rows), maria);
    expect(parts[0].visible).toBe("NO");
    expect(() => legacyIndexPlan(parts)).toThrow("rejected");
  });
  it("rejects a generated key even if its column name looks canonical", async () => {
    const rows = mariaRows(); rows[0].expression = "lcase(`username`)"; rows[0].generated = "ALWAYS";
    await expect(readHistoricalIndexParts(connection(rows), maria)).rejects.toThrow("generated-column");
  });
  it("blocks missing MariaDB generation expression", async () => {
    const rows = mariaRows(); delete (rows[0] as Record<string, unknown>).expression;
    await expect(readHistoricalIndexParts(connection(rows), maria)).rejects.toThrow("expression metadata");
  });
  it("accepts SQL NULL for expression only with explicit NEVER generation metadata", async () => {
    const rows = mariaRows(); (rows[0] as Record<string, unknown>).expression = null;
    const parts = await readHistoricalIndexParts(connection(rows), maria);
    expect(parts[0].expression).toBeNull();
    expect(legacyIndexPlan(parts).every(item => item.sql === null)).toBe(true);
  });
  it.each([undefined, null, "ALWAYS", "UNKNOWN"])("blocks unproved MariaDB generation metadata %s", async generated => {
    const rows = mariaRows(); (rows[0] as Record<string, unknown>).generated = generated;
    await expect(readHistoricalIndexParts(connection(rows), maria)).rejects.toThrow("generated-column");
  });
  it.each([undefined, null, "UNKNOWN"])("blocks unknown MariaDB ignored metadata %s", async ignored => {
    const rows = mariaRows(); (rows[0] as Record<string, unknown>).ignored = ignored;
    await expect(readHistoricalIndexParts(connection(rows), maria)).rejects.toThrow("IGNORED");
  });
  it.each(["visible", "expression", "prefix"])("blocks missing MySQL metadata %s", async name => {
    const rows = indexRows(); delete (rows[0] as Record<string, unknown>)[name];
    await expect(readHistoricalIndexParts(connection(rows), mysql)).rejects.toThrow();
  });
  it.each([
    { nonUnique: "1" }, { direction: "D" }, { method: "HASH" }, { position: "2" },
    { prefix: 1 }, { columnName: "other" }, { expression: "lower(name)" },
  ])("retains all strict MySQL index guards %j", async patch => {
    const rows = indexRows(); Object.assign(rows[0], patch);
    const parts = await readHistoricalIndexParts(connection(rows), mysql);
    expect(() => legacyIndexPlan(parts)).toThrow("rejected");
  });
  it("does not grant an expression exemption on MariaDB", async () => {
    const rows = mariaRows(); rows[0].columnName = "lower(referral_code)";
    await expect(readHistoricalIndexParts(connection(rows), maria)).rejects.toThrow("functional");
  });
  it("rejects an old MariaDB instead of assigning all indexes visible", async () => {
    const conn = connection(mariaRows());
    await expect(readHistoricalIndexParts(conn, { ...maria, version: "10.5.25-MariaDB" })).rejects.toThrow("IGNORED");
    expect(conn.query).not.toHaveBeenCalled();
  });
  it("never retries a failed MySQL metadata query with guessed MariaDB metadata", async () => {
    const conn = { query: vi.fn(async (): Promise<[unknown, unknown]> => { throw new Error("Unknown column IS_VISIBLE"); }) };
    await expect(readHistoricalIndexParts(conn, mysql)).rejects.toThrow("IS_VISIBLE");
    expect(conn.query).toHaveBeenCalledTimes(1);
  });
  it("rejects duplicate historical aliases and never executes a rename", async () => {
    const rows = indexRows();
    const conn = connection([...rows, { ...rows[0], indexName: rows[0].columnName }]);
    expect(() => legacyIndexPlan(rows.slice(1).map(row => ({ ...row, position: 1, nonUnique: 0 })))).toThrow();
    const parts = await readHistoricalIndexParts(conn, mysql);
    expect(() => legacyIndexPlan(parts)).toThrow("rejected");
    expect(conn.query.mock.calls.every(([sql]) => /^SELECT /i.test(sql))).toBe(true);
  });
});

it("keeps isolated MySQL suite guards and exact null/default assertions", () => {
  const stock = readFileSync(new URL("./existingStock.mysql.test.ts", import.meta.url), "utf8");
  expect(stock).toContain("!process.env.DATABASE_URL");
  expect(stock).toContain('columnType: "varchar(100)", isNullable: "YES", columnDefault: null');
  expect(stock).toContain('columnType: "varchar(100)", isNullable: "NO", columnDefault: null');
  const complete = readFileSync(new URL("./schemaCompleteness.mysql.test.ts", import.meta.url), "utf8");
  expect(complete).toContain("localTestDatabase(process.env.REPORTS_TEST_DATABASE_URL)");
  expect(complete).toContain("SET SESSION TRANSACTION READ ONLY");
  expect(complete).toContain("supportedLegacyExceptions: []");
  expect(complete).toContain("item.actual === item.expected && item.sql === null");
});


describe('MariaDB metadata with physical proof',()=>{
  it('requires the binary JSON alias and the exact column CHECK on the correct table',()=>{
    const expected:ExpectedTable={name:'devices',columns:['flags'],indexes:[],primaryKey:[],foreignKeys:[],checks:[],engine:'InnoDB',definitions:[{name:'flags',sqlType:'json',nullable:true,defaultValue:null,autoIncrement:false}]};
    const schema:PhysicalSchema={metadataEngine:maria,columns:[{table:'devices',column:'flags',columnType:'longtext',dataType:'longtext',columnCollation:'utf8mb4_bin',nullable:'YES',defaultValue:null,extra:''}],indexes:[],tables:[{table:'devices',engine:'InnoDB',collation:'utf8mb4_bin'}],foreignKeys:[],checks:[{table:'devices',name:'flags',expression:'json_valid(`flags`)'}]};
    const accepts=(p:Partial<PhysicalSchema>)=>compareSchemaCompatibility([expected],{...schema,...p}).compatible;
    expect(accepts({})).toBe(true);
    for(const metadataEngine of [mysql,tidb,undefined])expect(accepts({metadataEngine})).toBe(false);
    expect(accepts({checks:[]})).toBe(false);
    expect(accepts({checks:[{...schema.checks![0],table:'unrelated'}]})).toBe(false);
    expect(accepts({checks:[{...schema.checks![0],expression:'json_valid(`flags`) or 1'}]})).toBe(false);
    expect(accepts({columns:[{...schema.columns[0],columnCollation:'utf8mb4_general_ci'}]})).toBe(false);
  });
  it('requires the actual MariaDB precision declared by defaultNow, not any timestamp',()=>{
    expect(compatibility('(now())','current_timestamp(3)',maria,true,'timestamp(3)').compatible).toBe(true);
    expect(compatibility('(now())','current_timestamp(6)',maria,true,'timestamp(3)').compatible).toBe(false);
    expect(compatibility('(now())','current_timestamp(3)',mysql,true,'timestamp(3)').compatible).toBe(false);
  });
});
