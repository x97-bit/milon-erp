import { checkSignature as normalizeCheck } from "./v4checkExpression";
/** Read-only schema registry and compatibility checks. No business rows, DDL or repair.
 * Coverage (names/indexes) is deliberately distinct from semantic compatibility. */
import { MySqlDialect, getTableConfig, type MySqlTable } from "drizzle-orm/mysql-core";
import { getTableName, SQL } from "drizzle-orm";
import * as schema from "../drizzle/schema";
import { customerGuestSales } from "../drizzle/customerGuests";
import { customerContractLinks } from "../drizzle/customerContractLinks";
import * as parties from "../drizzle/partyDirectory";
import { partyVouchers } from "../drizzle/partyVouchers";
import { operationReceipts } from "../drizzle/operationReceipts";
import { COMPATIBILITY_MANIFEST, requiredManifestTables } from "../scripts/v4schema-manifest.mjs";
import * as rem24delivery from "../drizzle/rem24delivery";
import * as rem24hr from "../drizzle/rem24hr";
import * as rem24inventory from "../drizzle/rem24inventory";
import * as rem24opening from "../drizzle/rem24opening";
import * as rem24party from "../drizzle/rem24party";
import * as rem24return from "../drizzle/rem24return";
import * as rem24warranty from "../drizzle/rem24warranty";
import * as v2advances from "../drizzle/v2advances";
import * as v2bank from "../drizzle/v2bank";
import * as v2freight from "../drizzle/v2freight";
import * as v2ledger from "../drizzle/v2ledger";
import * as v2party from "../drizzle/v2party";
import * as v2preturn from "../drizzle/v2preturn";
import * as v2stock from "../drizzle/v2stock";
import { assertSchemaVerificationTarget, readSchemaMetadataEngine, requireMariaDbIgnoredMetadata, schemaMetadataDefault, type SchemaMetadataEngine, type SchemaVerificationTarget } from "./schemaMetadata";

export type ExpectedIndex = { name: string; columns: string[]; unique: boolean };
export type ExpectedColumn = { name: string; sqlType: string; nullable: boolean; defaultValue: unknown; defaultIsExpression?: boolean; autoIncrement: boolean; onUpdateNow?: boolean };
export type ExpectedForeignKey = { name: string; columns: string[]; foreignTable: string; foreignColumns: string[]; onDelete: string; onUpdate: string };
export type ExpectedTable = { name: string; columns: string[]; indexes: ExpectedIndex[]; definitions?: ExpectedColumn[]; primaryKey?: string[]; foreignKeys?: ExpectedForeignKey[]; checks?: Array<{ name: string; expression: string }>; engine?: string; collation?: string };
export type PhysicalSchema = {
  metadataEngine?: SchemaMetadataEngine;
  /** Set by the SQL reader; bare synthetic fixtures are not runtime qualification. */
  strictMetadata?: boolean;
  columns: Array<{ table: string; column: string; columnType?: string; dataType?: string; columnCollation?: string; nullable?: string; defaultValue?: unknown; extra?: string; maxLength?: number | null; precision?: number | null; scale?: number | null }>;
  indexes: Array<{ table: string; index: string; column: string; seq: number; nonUnique: number; method?: string; direction?: string; prefix?: number | null; visible?: string; expression?: string | null }>;
  tables?: Array<{ table: string; engine: string; collation: string }>;
  foreignKeys?: Array<ExpectedForeignKey & { table: string; sameSchema?: boolean }>;
  checks?: Array<{ table: string; name: string; expression: string; enforced?: string }>;
};
export type SchemaGap = { missingTables: string[]; missingColumns: string[]; missingIndexes: string[]; indexMismatches: string[] };
export type SchemaCompatibility = { coverageComplete: boolean; compatible: boolean; columnMismatches: string[]; indexMismatches: string[]; primaryKeyMismatches: string[]; foreignKeyMismatches: string[]; checkMismatches: string[]; engineMismatches: string[]; unknownMetadata: string[]; supportedLegacyExceptions: string[] };
const dialect = new MySqlDialect();
function isTable(value: unknown): value is MySqlTable {
  if (!value || typeof value !== "object") return false;
  try { getTableConfig(value as MySqlTable); return true; } catch { return false; }
}
const columnName = (column: unknown) => String((column as { name?: string })?.name ?? "");
const expression = (value: unknown): unknown => value instanceof SQL ? dialect.sqlToQuery(value).sql : value;

/** One runtime registry, including standalone parties and durable operation receipts. */
export type SchemaRegistryOptions = { includeExtensions?: boolean };
const extensions = { rem24delivery, rem24hr, rem24inventory, rem24opening, rem24party, rem24return, rem24warranty, v2advances, v2bank, v2freight, v2ledger, v2party, v2preturn, v2stock };
export function expectedSchema({ includeExtensions = false }: SchemaRegistryOptions = {}): ExpectedTable[] {
  const seen = new Map<string, ExpectedTable>();
  const extra = includeExtensions ? Object.values(extensions).flatMap(module => Object.values(module)) : [];
  for (const value of [...Object.values(schema), customerGuestSales, customerContractLinks, ...Object.values(parties), partyVouchers, operationReceipts, ...extra]) {
    if (!isTable(value)) continue;
    const columnsSymbol = Symbol.for("drizzle:Columns");
    const originalColumns = (value as any)[columnsSymbol];
    // Runtime legacy projections hide profile fields from normal ORM reads;
    // readiness still describes the canonical physical identity column.
    const profile = (value as any).customerProfileId;
    // getTableConfig executes the index callback with canonical columns. Use a
    // shallow table view, never mutate the shared runtime table projection.
    const canonical = Object.assign(Object.create(Object.getPrototypeOf(value)), value);
    canonical[columnsSymbol] = profile ? { ...originalColumns, customerProfileId: profile } : originalColumns;
    const config = getTableConfig(canonical);
    if (seen.has(config.name)) continue;
    const indexes: ExpectedIndex[] = config.indexes.map(index => ({ name: String(index.config.name), columns: index.config.columns.map(columnName), unique: Boolean(index.config.unique) }));
    for (const unique of config.uniqueConstraints ?? []) indexes.push({ name: unique.getName() || `${config.name}_${unique.columns.map(columnName).join("_")}_unique`, columns: unique.columns.map(columnName), unique: true });
    for (const column of config.columns) if (column.isUnique) indexes.push({ name: column.uniqueName || `${config.name}_${column.name}_unique`, columns: [column.name], unique: true });
    const uniqueIndexes = [...new Map(indexes.map(index => [index.name, index])).values()];
    const primaryKey = config.primaryKeys.length ? config.primaryKeys.flatMap(key => key.columns.map(columnName)) : config.columns.filter(column => column.primary).map(columnName);
    seen.set(config.name, {
      name: config.name, columns: config.columns.map(column => column.name).sort(), indexes: uniqueIndexes.sort((a, b) => a.name.localeCompare(b.name)),
      definitions: config.columns.map(column => ({ name: column.name, sqlType: column.getSQLType(), nullable: !column.notNull, defaultValue: expression(column.default), defaultIsExpression: column.default instanceof SQL, autoIncrement: Boolean((column as unknown as { autoIncrement?: boolean }).autoIncrement), ...((column as unknown as { hasOnUpdateNow?: boolean }).hasOnUpdateNow ? { onUpdateNow: true } : {}) })),
      primaryKey,
      foreignKeys: config.foreignKeys.map(key => { const reference = key.reference(); return { name: key.getName(), columns: reference.columns.map(columnName), foreignTable: getTableName(reference.foreignTable), foreignColumns: reference.foreignColumns.map(columnName), onDelete: key.onDelete || "no action", onUpdate: key.onUpdate || "no action" }; }),
      checks: config.checks.map(check => ({ name: check.name, expression: String(expression(check.value)) })), engine: "InnoDB",
      ...(["xm_operation_receipts", "xm_party_vouchers"].includes(config.name) ? { collation: "utf8mb4_bin" } : {}),
    });
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Disabled and genuinely absent generations remain optional; retained/partial groups are mandatory.
 * Operation receipts are core: dropping them would allow old financial requests to execute twice. */
export function requiredSchema(physical: PhysicalSchema, env: Record<string, string | undefined> = process.env, options: SchemaRegistryOptions = {}): ExpectedTable[] {
  const present = new Set([...physical.columns.map(column => column.table), ...(physical.tables || []).map(table => table.table)]);
  const conditional = new Set(COMPATIBILITY_MANIFEST.filter(entry => entry.requirement !== "required").flatMap(entry => entry.tables));
  const required = requiredManifestTables(present, env, options);
  return expectedSchema(options).filter(table => !conditional.has(table.name) || required.has(table.name));
}

/** Name/index coverage only. Use compareSchemaCompatibility for release readiness. */
export function compareSchema(expected: ExpectedTable[], physical: PhysicalSchema): SchemaGap {
  const tables = new Set(physical.columns.map(column => column.table));
  const columns = new Set(physical.columns.map(column => `${column.table}.${column.column}`));
  const indexes = new Map<string, { unique: boolean; columns: string[] }>();
  for (const row of [...physical.indexes].sort((a, b) => a.seq - b.seq)) {
    const key = `${row.table}.${row.index}`, entry = indexes.get(key) ?? { unique: Number(row.nonUnique) === 0, columns: [] };
    entry.columns.push(row.column); indexes.set(key, entry);
  }
  const gap: SchemaGap = { missingTables: [], missingColumns: [], missingIndexes: [], indexMismatches: [] };
  for (const table of expected) {
    if (!tables.has(table.name)) { gap.missingTables.push(table.name); continue; }
    for (const column of table.columns) if (!columns.has(`${table.name}.${column}`)) gap.missingColumns.push(`${table.name}.${column}`);
    for (const index of table.indexes) {
      const found = indexes.get(`${table.name}.${index.name}`);
      if (!found) gap.missingIndexes.push(`${table.name}.${index.name}`);
      else if (found.unique !== index.unique || found.columns.join(",") !== index.columns.join(",")) gap.indexMismatches.push(`${table.name}.${index.name}: expected ${index.unique ? "unique " : ""}(${index.columns.join(",")}), found ${found.unique ? "unique " : ""}(${found.columns.join(",")})`);
    }
  }
  return gap;
}
export function isCoverageComplete(gap: SchemaGap): boolean { return !Object.values(gap).some(items => items.length); }
/** @deprecated Name/index coverage only; never asserts DDL compatibility. Retained for callers. */
export const isComplete = isCoverageComplete;

export function normalizeSqlType(value: string): string {
  // Enum literals are case-sensitive application values, not SQL keywords.
  return value.split(/('(?:[^']|'')*')/).map((part, index) => index % 2 ? part : part.toLowerCase().replace(/\s+/g, " ").replace(/\b(integer|int)\(\d+\)/g, "int").replace(/\binteger\b/g, "int").replace(/\b(bigint|smallint|mediumint)\(\d+\)/g, "$1").replace(/^boolean$/, "tinyint(1)").replace(/\b(timestamp|datetime)\(0\)/g, "$1").replace(/\s*,\s*/g, ",")).join("").trim();
}
export function normalizeSchemaDefault(value: unknown, sqlType?: string, quotedLiteral = true): string | null {
  if (value === null || value === undefined) return null;
  // MySQL string defaults and Drizzle literal defaults are values, not SQL text.
  if (!quotedLiteral && sqlType && /^(varchar|char|text|enum|set)/i.test(sqlType)) return String(value);
  let text = String(value).trim();
  if (sqlType && /^(varchar|char|text|enum|set)/i.test(sqlType)) return /^'.*'$/.test(text) ? text.slice(1, -1).replace(/''/g, "'") : text;
  // MySQL/TiDB represent CURRENT_TIMESTAMP with/without parentheses and precision 0.
  if (/^\(*(?:current_timestamp|now)(?:\(0?\))?\)*$/i.test(text)) return "current_timestamp";
  const timestamp = text.match(/^\(*(?:current_timestamp|now)\(([1-6])\)\)*$/i);
  if (timestamp) return `current_timestamp(${timestamp[1]})`;
  if (/^'.*'$/.test(text)) text = text.slice(1, -1).replace(/''/g, "'");
  if (text === "true") return "1"; if (text === "false") return "0";
  if (/^-?\d+(?:\.\d+)?$/.test(text)) return text.replace(/^(\-?)0+(?=\d)/, "$1").replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
  return text;
}
const action = (value: string) => value.toLowerCase() === "no action" ? "restrict" : value.toLowerCase();

/** Unknown metadata is blocking, not an inferred pass. No implicit legacy exemptions. */
export function compareSchemaCompatibility(expected: ExpectedTable[], physical: PhysicalSchema): SchemaCompatibility {
  const result: SchemaCompatibility = { coverageComplete: isCoverageComplete(compareSchema(expected, physical)), compatible: false, columnMismatches: [], indexMismatches: [], primaryKeyMismatches: [], foreignKeyMismatches: [], checkMismatches: [], engineMismatches: [], unknownMetadata: [], supportedLegacyExceptions: [] };
  const columns = new Map(physical.columns.map(column => [`${column.table}.${column.column}`, column]));
  for (const table of expected) {
    if (!physical.columns.some(column => column.table === table.name)) continue;
    if (!table.definitions) { result.unknownMetadata.push(`${table.name}.expected definitions`); continue; }
    for (const expectedColumn of table.definitions) {
      const name = `${table.name}.${expectedColumn.name}`, found = columns.get(name);
      if (!found) continue;
      if (!found.columnType || !["YES", "NO"].includes(found.nullable || "") || !Object.hasOwn(found, "defaultValue") || found.defaultValue === undefined || typeof found.extra !== "string") { result.unknownMetadata.push(name); continue; }
      const maria = physical.metadataEngine?.kind === 'mariadb';
      // JSON in MariaDB is a binary-collated, JSON_VALID-checked LONGTEXT.
      // Never treat arbitrary text, another column's CHECK or MySQL text as JSON.
      const jsonAlias = maria && normalizeSqlType(expectedColumn.sqlType) === 'json'
        && found.columnType.toLowerCase() === 'longtext' && found.dataType === 'longtext'
        && found.columnCollation === 'utf8mb4_bin' && /^[a-zA-Z0-9_]+$/.test(found.column)
        && physical.checks?.some(c => c.table === table.name && c.name === found.column
          && c.expression === 'json_valid(`' + found.column + '`)');
      if (!jsonAlias && normalizeSqlType(expectedColumn.sqlType) !== normalizeSqlType(found.columnType)) result.columnMismatches.push(`${name}: type/length/precision/scale`);
      if (expectedColumn.nullable !== (found.nullable === "YES")) result.columnMismatches.push(`${name}: nullability`);
      let expectedDefault = expectedColumn.defaultIsExpression && /^NULL$/i.test(String(expectedColumn.defaultValue).trim()) ? null : expectedColumn.defaultValue;
      // MariaDB canonicalizes the (now()) generated by Drizzle defaultNow()
      // to current_timestamp(fsp) on fractional temporal columns. Do not
      // normalize explicit precision, a literal string or another engine.
      const precision = /^(?:timestamp|datetime)\(([1-6])\)$/i.exec(expectedColumn.sqlType);
      if (maria && precision && expectedColumn.defaultIsExpression && /^(?:\(now\(\)\)|now\(\))$/i.test(String(expectedDefault))) {
        expectedDefault = `current_timestamp(${precision[1]})`;
      }
      if (normalizeSchemaDefault(expectedDefault, expectedColumn.sqlType, expectedColumn.defaultIsExpression === true) !== normalizeSchemaDefault(schemaMetadataDefault(found.defaultValue, physical.metadataEngine), expectedColumn.sqlType, false)) result.columnMismatches.push(`${name}: default`);
      if (expectedColumn.autoIncrement !== /auto_increment/i.test(found.extra)) result.columnMismatches.push(`${name}: auto_increment`);
      if (/\b(?:virtual|stored) generated\b|\binvisible\b/i.test(found.extra)) result.columnMismatches.push(`${name}: generated/invisible column`);
      const update = /\bon update\s+(.+)$/i.exec(found.extra);
      if (physical.strictMetadata || update) {
        const fsp = /^(?:timestamp|datetime)\(([1-6])\)$/i.exec(expectedColumn.sqlType)?.[1];
        const wanted = expectedColumn.onUpdateNow ? `current_timestamp${fsp ? `(${fsp})` : ""}` : null;
        if ((update ? normalizeSchemaDefault(update[1]) : null) !== wanted) result.columnMismatches.push(`${name}: on update`);
      }
      if (physical.strictMetadata && /DEFAULT_GENERATED/i.test(found.extra) && !expectedColumn.defaultIsExpression) result.columnMismatches.push(`${name}: expression default`);
    }
    // Coverage intentionally remains name-based. Readiness additionally requires every
    // declared key (including PRIMARY) to be a full, ascending, visible BTREE key.
    for (const key of [...table.indexes, ...(table.primaryKey?.length ? [{ name: "PRIMARY", columns: table.primaryKey, unique: true }] : [])]) {
      const parts = physical.indexes.filter(row => row.table === table.name && row.index === key.name).sort((a, b) => a.seq - b.seq);
      for (const [position, part] of parts.entries()) {
        const detail = physical.strictMetadata || ["method", "direction", "prefix", "visible", "expression"].some(field => Object.hasOwn(part, field));
        if (detail && (part.method === undefined || part.direction === undefined || part.prefix === undefined || part.visible === undefined || part.expression === undefined)) result.unknownMetadata.push(`${table.name}.${key.name}: index metadata`);
        if (part.seq !== position + 1 || part.nonUnique !== (key.unique ? 0 : 1) || detail && (part.method !== "BTREE" || part.direction !== "A" || part.prefix !== null || part.visible !== "YES" || part.expression !== null)) result.indexMismatches.push(`${table.name}.${key.name}`);
      }
    }
    const primary = physical.indexes.filter(index => index.table === table.name && index.index === "PRIMARY").sort((a, b) => a.seq - b.seq).map(index => index.column);
    if (table.primaryKey === undefined) result.unknownMetadata.push(`${table.name}.expected primary key`);
    else if (primary.join(",") !== table.primaryKey.join(",")) result.primaryKeyMismatches.push(table.name);
    if (!physical.foreignKeys) result.unknownMetadata.push(`${table.name}.foreignKeys`);
    else for (const key of table.foreignKeys || []) {
      const found = physical.foreignKeys.find(candidate => candidate.table === table.name && candidate.name === key.name);
      if (!found || found.columns.join(",") !== key.columns.join(",") || found.foreignTable !== key.foreignTable || found.foreignColumns.join(",") !== key.foreignColumns.join(",") || action(found.onDelete) !== action(key.onDelete) || action(found.onUpdate) !== action(key.onUpdate)) result.foreignKeyMismatches.push(`${table.name}.${key.name}`);
      if (found && (physical.strictMetadata || found.sameSchema !== undefined) && found.sameSchema !== true) result.foreignKeyMismatches.push(`${table.name}.${key.name}: referenced schema`);
    }
    if (!physical.checks) result.unknownMetadata.push(`${table.name}.checks`);
    else for (const check of table.checks || []) {
      const found = physical.checks.find(candidate => candidate.table === table.name && candidate.name === check.name);
      if (!found || normalizeCheck(found.expression) !== normalizeCheck(check.expression)) result.checkMismatches.push(`${table.name}.${check.name}`);
      if (found && (physical.strictMetadata && physical.metadataEngine?.kind !== "mariadb" || found.enforced !== undefined) && found.enforced !== "YES") result.checkMismatches.push(`${table.name}.${check.name}: not proven enforced`);
    }
    const engine = physical.tables?.find(candidate => candidate.table === table.name);
    if (!engine) result.unknownMetadata.push(`${table.name}.engine`);
    else if (engine.engine?.toLowerCase() !== (table.engine || "InnoDB").toLowerCase() || table.collation && engine.collation?.toLowerCase() !== table.collation.toLowerCase()) result.engineMismatches.push(table.name);
  }
  result.compatible = result.coverageComplete && ![result.columnMismatches, result.indexMismatches, result.primaryKeyMismatches, result.foreignKeyMismatches, result.checkMismatches, result.engineMismatches, result.unknownMetadata].some(items => items.length);
  return result;
}
type Queryable = { query: (sql: string) => Promise<[unknown, unknown]> };
export async function readPhysicalSchema(connection: Queryable, metadataEngine?: SchemaMetadataEngine): Promise<PhysicalSchema> {
  if (metadataEngine?.kind === "mariadb") requireMariaDbIgnoredMetadata(metadataEngine);
  const [columns] = await connection.query("SELECT TABLE_NAME AS `table`, COLUMN_NAME AS `column`, COLUMN_TYPE AS columnType, DATA_TYPE AS dataType, COLLATION_NAME AS columnCollation, CHARACTER_MAXIMUM_LENGTH AS maxLength, NUMERIC_PRECISION AS `precision`, NUMERIC_SCALE AS scale, IS_NULLABLE AS nullable, COLUMN_DEFAULT AS defaultValue, EXTRA AS extra FROM information_schema.columns WHERE table_schema = DATABASE()");
  const [indexes] = await connection.query(metadataEngine?.kind === "mariadb"
    ? "SELECT s.TABLE_NAME AS `table`, s.INDEX_NAME AS `index`, s.COLUMN_NAME AS `column`, s.SEQ_IN_INDEX AS seq, s.NON_UNIQUE AS nonUnique, s.INDEX_TYPE AS method, s.COLLATION AS direction, s.SUB_PART AS prefix, s.IGNORED AS ignored, c.IS_GENERATED AS generated, c.GENERATION_EXPRESSION AS expression FROM information_schema.statistics s LEFT JOIN information_schema.columns c ON c.TABLE_SCHEMA=s.TABLE_SCHEMA AND c.TABLE_NAME=s.TABLE_NAME AND c.COLUMN_NAME=s.COLUMN_NAME WHERE s.TABLE_SCHEMA=DATABASE()"
    : "SELECT TABLE_NAME AS `table`, INDEX_NAME AS `index`, COLUMN_NAME AS `column`, SEQ_IN_INDEX AS seq, NON_UNIQUE AS nonUnique, INDEX_TYPE AS method, COLLATION AS direction, SUB_PART AS prefix, IS_VISIBLE AS visible, EXPRESSION AS expression FROM information_schema.statistics WHERE table_schema = DATABASE()");
  const [tables] = await connection.query("SELECT TABLE_NAME AS `table`, ENGINE AS engine, TABLE_COLLATION AS collation FROM information_schema.tables WHERE table_schema = DATABASE() AND TABLE_TYPE = 'BASE TABLE'");
  // A table/view with the same name is not an acceptable physical base table.
  if (!Array.isArray(columns) || !Array.isArray(indexes) || !Array.isArray(tables)) throw new Error("Invalid schema metadata result; no compatibility proof available");
  const [foreign] = await connection.query("SELECT k.TABLE_NAME AS `table`, k.CONSTRAINT_NAME AS name, k.COLUMN_NAME AS `column`, k.REFERENCED_TABLE_NAME AS foreignTable, k.REFERENCED_COLUMN_NAME AS foreignColumn, k.REFERENCED_TABLE_SCHEMA = DATABASE() AS sameSchema, k.ORDINAL_POSITION AS seq, r.DELETE_RULE AS onDelete, r.UPDATE_RULE AS onUpdate FROM information_schema.key_column_usage k JOIN information_schema.referential_constraints r ON k.CONSTRAINT_SCHEMA = r.CONSTRAINT_SCHEMA AND k.CONSTRAINT_NAME = r.CONSTRAINT_NAME AND k.TABLE_NAME = r.TABLE_NAME WHERE k.CONSTRAINT_SCHEMA = DATABASE() AND k.REFERENCED_TABLE_NAME IS NOT NULL");
  // Unsupported CHECK metadata is an explicit failure, never a silent exemption.
  // MariaDB may repeat a CHECK name across tables. A same-named constraint
  // on a different table is not proof of a JSON column on this one.
  const checkScope = metadataEngine?.kind === 'mariadb' ? ' AND c.TABLE_NAME = t.TABLE_NAME' : '';
  const enforcement = metadataEngine?.kind === 'mariadb' ? '' : ', t.ENFORCED AS enforced';
  const [checks] = await connection.query("SELECT t.TABLE_NAME AS `table`, c.CONSTRAINT_NAME AS name, c.CHECK_CLAUSE AS expression" + enforcement + " FROM information_schema.check_constraints c JOIN information_schema.table_constraints t ON c.CONSTRAINT_SCHEMA = t.CONSTRAINT_SCHEMA AND c.CONSTRAINT_NAME = t.CONSTRAINT_NAME" + checkScope + " WHERE c.CONSTRAINT_SCHEMA = DATABASE() AND t.CONSTRAINT_TYPE = 'CHECK'");
  if (!Array.isArray(foreign) || !Array.isArray(checks)) throw new Error("Invalid constraint metadata result; no compatibility proof available");
  const keys = new Map<string, ExpectedForeignKey & { table: string; sameSchema?: boolean }>();
  for (const row of (foreign as Array<{ table: string; name: string; column: string; foreignTable: string; foreignColumn: string; sameSchema?: number; seq: number; onDelete: string; onUpdate: string }>).sort((a, b) => Number(a.seq) - Number(b.seq))) {
    const id = `${row.table}.${row.name}`;
    const entry: ExpectedForeignKey & { table: string; sameSchema?: boolean } = keys.get(id) || { table: row.table, name: row.name, columns: [], foreignTable: row.foreignTable, foreignColumns: [], onDelete: row.onDelete, onUpdate: row.onUpdate };
    if (Number(row.seq) !== entry.columns.length + 1 || row.foreignTable !== entry.foreignTable || row.onDelete !== entry.onDelete || row.onUpdate !== entry.onUpdate) throw new Error("Invalid foreign key metadata ordering or target");
    if (Object.hasOwn(row, "sameSchema")) entry.sameSchema = (row.sameSchema === 1 || String(row.sameSchema) === "1") && entry.sameSchema !== false;
    else if (entry.columns.length) entry.sameSchema = false;
    entry.columns.push(row.column); entry.foreignColumns.push(row.foreignColumn); keys.set(id, entry);
  }
  const parts = indexes.map((row: PhysicalSchema["indexes"][number] & { ignored?: string; generated?: string }) => {
    const integer = (raw: unknown): boolean => typeof raw === "number" && Number.isSafeInteger(raw) || typeof raw === "string" && /^(0|[1-9]\d*)$/.test(raw) && Number.isSafeInteger(Number(raw));
    if (!integer(row.seq) || Number(row.seq) < 1 || !integer(row.nonUnique) || ![0, 1].includes(Number(row.nonUnique))) throw new Error("Invalid index ordinal or uniqueness metadata");
    if (Object.hasOwn(row, "prefix") && row.prefix !== null && (!integer(row.prefix) || Number(row.prefix) < 1)) throw new Error("Invalid index prefix metadata");
    const prefix = row.prefix === null || row.prefix === undefined ? row.prefix : Number(row.prefix);
    if (metadataEngine?.kind === "mariadb") {
      if (!["YES", "NO"].includes(row.ignored || "") || row.generated !== "NEVER" || row.expression !== null && row.expression !== "") throw new Error("Unknown or unsupported MariaDB index metadata");
      return { ...row, prefix, seq: Number(row.seq), nonUnique: Number(row.nonUnique), visible: row.ignored === "NO" ? "YES" : "NO", expression: null };
    }
    return { ...row, prefix, seq: Number(row.seq), nonUnique: Number(row.nonUnique) };
  });
  return { strictMetadata: true, ...(metadataEngine ? { metadataEngine } : {}), columns: columns as PhysicalSchema["columns"], indexes: parts, tables: tables as PhysicalSchema["tables"], foreignKeys: [...keys.values()], checks: checks as PhysicalSchema["checks"] };
}

/** SELECT-only, exact-engine readiness. Caller owns connection and authorization.
 * This does not qualify upgrades/restores, or substitute for engine-specific SQL tests. */
export async function readTargetedSchemaReadiness(connection: Queryable, target: SchemaVerificationTarget, expected: ExpectedTable[] = expectedSchema()) {
  const metadataEngine = await readSchemaMetadataEngine(connection);
  assertSchemaVerificationTarget(metadataEngine, target);
  const [identity] = await connection.query("SELECT DATABASE() AS name");
  if (!Array.isArray(identity) || identity.length !== 1 || identity[0]?.name !== target.database) throw new Error("Schema verification database does not match target");
  const physical = await readPhysicalSchema(connection, metadataEngine);
  return { target: { ...target }, metadataEngine, gap: compareSchema(expected, physical), compatibility: compareSchemaCompatibility(expected, physical) };
}
