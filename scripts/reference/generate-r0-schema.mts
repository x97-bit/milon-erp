/** Offline source-to-DDL generator. No database driver, connection or data access.
 * Run with node --import tsx scripts/reference/generate-r0-schema.mts.
 * Generated files are reviewed and pinned by bootstrap; never regenerate at runtime.
 */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { SQL } from "drizzle-orm";
import { getTableConfig, MySqlDialect, type MySqlTable } from "drizzle-orm/mysql-core";
import * as schema from "../../drizzle/schema";
import { customerGuestSales } from "../../drizzle/customerGuests";
import { customerContractLinks } from "../../drizzle/customerContractLinks";

const target = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../deploy/compatibility");
const dialect = new MySqlDialect();
const quote = (value: string) => `\`${value.replaceAll("`", "``")}\``;
const literal = (value: unknown) => {
  if (value instanceof SQL) return dialect.sqlToQuery(value).sql;
  if (typeof value === "number") return String(value);
  if (typeof value === "boolean") return value ? "1" : "0";
  if (typeof value === "string") return `'${value.replaceAll("'", "''")}'`;
  throw new Error("Unsupported SQL default; review manually");
};
function create(table: MySqlTable): string {
  const config = getTableConfig(table);
  const parts = config.columns.map((column) => `${quote(column.name)} ${column.getSQLType()}${column.notNull ? " NOT NULL" : " NULL"}${column.default === undefined ? "" : ` DEFAULT ${literal(column.default)}`}`);
  const inlinePrimary = config.columns.filter((column) => column.primary);
  if (inlinePrimary.length) parts.push(`PRIMARY KEY (${inlinePrimary.map((column) => quote(column.name)).join(", ")})`);
  for (const primary of config.primaryKeys) parts.push(`PRIMARY KEY (${primary.columns.map((column) => quote(column.name)).join(", ")})`);
  for (const index of config.indexes) parts.push(`${index.config.unique ? "UNIQUE " : ""}KEY ${quote(index.config.name!)} (${index.config.columns.map((column) => quote((column as { name: string }).name)).join(", ")})`);
  for (const foreign of config.foreignKeys) {
    const ref = foreign.reference();
    parts.push(`CONSTRAINT ${quote(foreign.getName())} FOREIGN KEY (${ref.columns.map((column) => quote(column.name)).join(", ")}) REFERENCES ${quote(getTableConfig(ref.foreignTable).name)} (${ref.foreignColumns.map((column) => quote(column.name)).join(", ")})`);
  }
  for (const check of config.checks) parts.push(`CONSTRAINT ${quote(check.name)} CHECK (${dialect.sqlToQuery(check.value).sql.replaceAll(`${quote(config.name)}.`, "")})`);
  return `CREATE TABLE IF NOT EXISTS ${quote(config.name)} (\n  ${parts.join(",\n  ")}\n) ENGINE=InnoDB;\n`;
}
const groups: Array<[string, MySqlTable[]]> = [
  ["customer_directory", [schema.storeCustomers]],
  ["customer_workflow", [customerGuestSales, customerContractLinks]],
  ["renewals", [schema.renewalRequests, schema.renewalRequestEvents]],
  ["delegation", [schema.platformDelegationGrants, schema.platformDelegationAudit, schema.platformSubscriptionProposals]],
  ["settlements", [schema.platformFinanceAgentState, schema.platformSettlements, schema.platformSettlementAllocations]],
  ["plan_approvals", [schema.platformPlanVersions, schema.platformPlanProposals, schema.platformPlanDecisions]],
];
for (const [name, tables] of groups) writeFileSync(path.join(target, `r0_${name}_20261218.sql`), `-- R0 version 20261218: additive schema only; explicit module approval required.\n-- Presence does not activate the feature. No backfill, identity matching or row changes.\n${tables.map(create).join("\n")}`);

// Existing core tables are queried by the ORM with these columns even when
// directory writes are disabled. NULL preserves historical ownership evidence.
const core = [schema.sales, schema.externalMaintenance, schema.debts, schema.loyaltyCustomers, schema.pointsTransactions];
let sql = "-- R0 version 20261218: mandatory nullable provenance and tenant indexes.\n-- Metadata-aware additions only. NULL historical ownership is never backfilled.\n-- Existing incompatible definitions are not modified; verification must fail closed.\n";
function addition(metadata: string, ddl: string) {
  return `\nSET @milon_r0_has := (${metadata});\nSET @milon_r0_ddl := IF(@milon_r0_has = 0, '${ddl.replaceAll("'", "''")}', 'DO 0');\nPREPARE milon_r0_stmt FROM @milon_r0_ddl;\nEXECUTE milon_r0_stmt;\nDEALLOCATE PREPARE milon_r0_stmt;\n`;
}
for (const table of core) {
  const config = getTableConfig(table);
  sql += addition(`SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = '${config.name}' AND column_name = 'customer_profile_id'`, `ALTER TABLE ${quote(config.name)} ADD COLUMN \`customer_profile_id\` varchar(64) NULL`);
  const index = config.indexes.find((item) => item.config.columns.some((column) => (column as { name: string }).name === "customer_profile_id"))!;
  sql += addition(`SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = '${config.name}' AND index_name = '${index.config.name}'`, `CREATE ${index.config.unique ? "UNIQUE " : ""}INDEX ${quote(index.config.name!)} ON ${quote(config.name)} (${index.config.columns.map((column) => quote((column as { name: string }).name)).join(", ")})`);
}
writeFileSync(path.join(target, "r0_core_profiles_20261218.sql"), sql);
