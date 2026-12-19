/**
 * DBP-01 / DBP-02 / BRN-01: schema completeness contract.
 *
 * Compares the tables, columns and named indexes the application declares in
 * drizzle/schema.ts with the physical schema of a database, using ONLY
 * information_schema metadata. It never reads business rows, so it is safe as a
 * read-only readiness check. It never issues DDL.
 */
import { getTableConfig, type MySqlTable } from "drizzle-orm/mysql-core";
import * as schema from "../drizzle/schema";
import { customerGuestSales } from "../drizzle/customerGuests";
import { customerContractLinks } from "../drizzle/customerContractLinks";
import { SCHEMA_FEATURES, assertSchemaFeatureConfiguration, schemaFeatureEnabled } from "../scripts/schema-features.mjs";

export type ExpectedIndex = { name: string; columns: string[]; unique: boolean };
export type ExpectedTable = { name: string; columns: string[]; indexes: ExpectedIndex[] };

export type PhysicalSchema = {
  columns: Array<{ table: string; column: string }>;
  indexes: Array<{ table: string; index: string; column: string; seq: number; nonUnique: number }>;
};

export type SchemaGap = {
  missingTables: string[];
  missingColumns: string[];
  missingIndexes: string[];
  indexMismatches: string[];
};

function isTable(value: unknown): value is MySqlTable {
  if (!value || typeof value !== "object") return false;
  try {
    getTableConfig(value as MySqlTable);
    return true;
  } catch {
    return false;
  }
}

function columnName(col: unknown): string {
  return String((col as { name?: string })?.name ?? "");
}

/** Every table exported by drizzle/schema.ts, sorted by name. */
export function expectedSchema(): ExpectedTable[] {
  const seen = new Map<string, ExpectedTable>();
  for (const value of [...Object.values(schema), customerGuestSales, customerContractLinks]) {
    if (!isTable(value)) continue;
    const config = getTableConfig(value);
    if (seen.has(config.name)) continue;
    const indexes: ExpectedIndex[] = config.indexes.map((idx) => ({
      name: String(idx.config.name),
      columns: idx.config.columns.map(columnName),
      unique: Boolean(idx.config.unique),
    }));
    for (const uc of config.uniqueConstraints ?? []) {
      const name = uc.getName?.() ?? uc.name;
      if (name) indexes.push({ name: String(name), columns: uc.columns.map(columnName), unique: true });
    }
    seen.set(config.name, {
      name: config.name,
      columns: config.columns.map((c) => c.name).sort(),
      indexes: indexes.sort((a, b) => a.name.localeCompare(b.name)),
    });
  }
  return Array.from(seen.values()).sort((a, b) => a.name.localeCompare(b.name));
}

/** Disabled, genuinely absent modules are optional. Retained/partial modules must
 * remain complete even with writes OFF: disabling a flag never erases history.
 * Profile columns on core tables are mandatory because ordinary ORM reads select
 * them independently of the directory write flag. Degraded mode retains reads.
 */
export function requiredSchema(
  physical: PhysicalSchema,
  env: Record<string, string | undefined> = process.env,
): ExpectedTable[] {
  assertSchemaFeatureConfiguration(env);
  const present = new Set(physical.columns.map((column) => column.table));
  const optional = new Set(SCHEMA_FEATURES.flatMap((feature) => feature.tables));
  const required = new Set(SCHEMA_FEATURES.flatMap((feature) =>
    schemaFeatureEnabled(feature.id, env) || feature.tables.some((name) => present.has(name)) ? feature.tables : [],
  ));
  // The physical backup collector cannot preserve the required profile links without their parent.
  required.add("store_customers");
  // Workflow ownership evidence cannot be interpreted without profile identities.
  if (SCHEMA_FEATURES.find((feature) => feature.id === "customerWorkflow")!.tables.some((name) => required.has(name))) {
    required.add("store_customers");
  }
  return expectedSchema().filter((table) => !optional.has(table.name) || required.has(table.name));
}

/** Pure comparison: what the application declares but the database lacks. */
export function compareSchema(expected: ExpectedTable[], physical: PhysicalSchema): SchemaGap {
  const tables = new Set(physical.columns.map((c) => c.table));
  const cols = new Set(physical.columns.map((c) => `${c.table}.${c.column}`));
  const idx = new Map<string, { unique: boolean; columns: string[] }>();
  for (const row of [...physical.indexes].sort((a, b) => a.seq - b.seq)) {
    const key = `${row.table}.${row.index}`;
    const entry = idx.get(key) ?? { unique: Number(row.nonUnique) === 0, columns: [] };
    entry.columns.push(row.column);
    idx.set(key, entry);
  }
  const gap: SchemaGap = { missingTables: [], missingColumns: [], missingIndexes: [], indexMismatches: [] };
  for (const table of expected) {
    if (!tables.has(table.name)) {
      gap.missingTables.push(table.name);
      continue;
    }
    for (const column of table.columns) {
      if (!cols.has(`${table.name}.${column}`)) gap.missingColumns.push(`${table.name}.${column}`);
    }
    for (const index of table.indexes) {
      const found = idx.get(`${table.name}.${index.name}`);
      if (!found) {
        gap.missingIndexes.push(`${table.name}.${index.name}`);
      } else if (found.unique !== index.unique || found.columns.join(",") !== index.columns.join(",")) {
        gap.indexMismatches.push(
          `${table.name}.${index.name}: expected ${index.unique ? "unique " : ""}(${index.columns.join(",")}), found ${found.unique ? "unique " : ""}(${found.columns.join(",")})`,
        );
      }
    }
  }
  return gap;
}

export function isComplete(gap: SchemaGap): boolean {
  return !gap.missingTables.length && !gap.missingColumns.length && !gap.missingIndexes.length && !gap.indexMismatches.length;
}

type Queryable = { query: (sql: string) => Promise<[unknown, unknown]> };

/** Reads information_schema for the current database only. No business rows. */
export async function readPhysicalSchema(conn: Queryable): Promise<PhysicalSchema> {
  const [columns] = await conn.query(
    "SELECT TABLE_NAME AS `table`, COLUMN_NAME AS `column` FROM information_schema.columns WHERE table_schema = DATABASE()",
  );
  const [indexes] = await conn.query(
    "SELECT TABLE_NAME AS `table`, INDEX_NAME AS `index`, COLUMN_NAME AS `column`, SEQ_IN_INDEX AS seq, NON_UNIQUE AS nonUnique " +
      "FROM information_schema.statistics WHERE table_schema = DATABASE()",
  );
  return {
    columns: columns as PhysicalSchema["columns"],
    indexes: (indexes as PhysicalSchema["indexes"]).map((r) => ({ ...r, seq: Number(r.seq), nonUnique: Number(r.nonUnique) })),
  };
}
