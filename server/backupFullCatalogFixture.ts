import { getTableColumns } from "drizzle-orm";
import { backupCatalogForInstalledSchema, TABLES_TO_BACKUP } from "./scheduledBackup";

const date = "2026-12-17T00:00:00.000Z";
export function fixtureRow(name: string, values: Record<string, any>, index = 0): any {
  const table = TABLES_TO_BACKUP[name];
  const definitions = { ...getTableColumns(table), ...(table.customerProfileId ? { customerProfileId: table.customerProfileId } : {}) } as Record<string, any>;
  const row = Object.fromEntries(Object.entries(definitions).map(([key, column]) => [key,
    !column.notNull ? null : column.dataType === "date" ? date : column.dataType === "boolean" ? false : column.dataType === "number" ? index + 1 : /^decimal/i.test(column.getSQLType()) ? "0.00" : typeof column.default === "string" ? column.default : `${values.id || values.openId || name}-${key}`]));
  return { ...row, ...values };
}

/** Populate required empty tables and complete projections before test-specific poisoning.
 * Optional profile-generation omissions are retained, never silently repaired. */
export function fullCatalogFixture(input: Record<string, { rows: any[] }>): any {
  const data: any = Object.fromEntries(Object.keys(backupCatalogForInstalledSchema([], false, {})).map(name => [name, { rows: [] }]));
  for (const [name, table] of Object.entries(input)) data[name] = { rows: table.rows.map((source, index) => {
    const row = fixtureRow(name, source, index);
    if (!Object.hasOwn(source, "customerProfileId")) delete row.customerProfileId;
    if (name === "users" && !Object.hasOwn(source, "id")) row.id = index + 1;
    if (name === "sales") Object.assign(row, { totalPriceDinar: 0, totalPriceUSD: 0, subtotalDinar: 0, discountAmount: 0 }, source);
    if (name === "debts") Object.assign(row, { totalAmount: "0.00", paidAmount: "0.00", remainingAmount: "0.00" }, source);
    if (name === "installments") Object.assign(row, { totalPrice: "0.00", downPayment: "0.00", paidAmount: "0.00", remainingAmount: "0.00" }, source);
    return row;
  }) };
  for (const sale of data.sales.rows) {
    const inventoryId = `fixture-stock-${sale.id}`;
    data.inventory.rows.push(fixtureRow("inventory", { id: inventoryId, storeId: sale.storeId, quantity: 1, reservedQuantity: 0 }));
    data.sale_items.rows.push(fixtureRow("sale_items", { id: `fixture-line-${sale.id}`, storeId: sale.storeId, saleId: sale.id, inventoryId, quantity: 1, returnedQuantity: 0, priceDinar: sale.totalPriceDinar ?? 0, priceUSD: sale.totalPriceUSD ?? 0 }));
  }
  for (const table of Object.values(data) as any[]) table.count = table.rows.length;
  return data;
}
export function fixturePhysicalColumns(data: Record<string, { rows: any[] }>): any[] {
  return Object.keys(data).flatMap(tableName => {
    const table = TABLES_TO_BACKUP[tableName];
    const definitions = { ...getTableColumns(table), ...(table.customerProfileId && data[tableName].rows.some(row => Object.hasOwn(row, "customerProfileId")) ? { customerProfileId: table.customerProfileId } : {}) } as Record<string, any>;
    if (!Object.hasOwn(data, "store_customers")) delete definitions.customerProfileId;
    return Object.values(definitions).map(column => ({ tableName, columnName: column.name, nullable: column.notNull ? "NO" : "YES" }));
  });
}

/** Store actual INSERT parameters and read those values back; no snapshot echo. */
export function fixtureRestoreQuery(data: Record<string, { rows: any[] }>, database: string, failTable?: string) {
  const physical = fixturePhysicalColumns(data);
  const persisted = new Map<string, any[]>();
  return async (sql: string, parameters: any[] = []) => {
    if (sql === "SELECT DATABASE() AS database_name") return [[{ database_name: database }]];
    if (sql.includes("information_schema.columns")) return [physical];
    if (sql === "SHOW TABLES LIKE ?") return [Object.hasOwn(data, parameters[0]) ? [{ exists: true }] : []];
    const cleared = /^DELETE FROM `([^`]+)`/.exec(sql);
    if (cleared) { persisted.set(cleared[1], []); return [[]]; }
    const inserted = /^INSERT INTO `([^`]+)` \((.+)\) VALUES/.exec(sql);
    if (inserted) {
      const name = inserted[1];
      if (name === failTable) throw new Error("synthetic party insert failure");
      const names = [...inserted[2].matchAll(/`([^`]+)`/g)].map(match => match[1]);
      const table = TABLES_TO_BACKUP[name];
      const definitions = { ...getTableColumns(table), ...(table.customerProfileId ? { customerProfileId: table.customerProfileId } : {}) } as Record<string, any>;
      const keys = names.map(column => Object.keys(definitions).find(key => definitions[key].name === column)!);
      const rows = persisted.get(name) || [];
      for (let i = 0; i < parameters.length; i += keys.length) rows.push(Object.fromEntries(keys.map((key, offset) => [key, parameters[i + offset]])));
      persisted.set(name, rows); return [[]];
    }
    const selected = /^SELECT .+ FROM `([^`]+)`$/.exec(sql);
    if (selected) return [persisted.get(selected[1]) || []];
    return [[]];
  };
}
