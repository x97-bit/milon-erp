import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getTableName, getTableColumns } from "drizzle-orm";
const h = vi.hoisted(() => ({ columns: [] as any[], rows: new Map<string, any[]>(), selects: [] as any[], query: vi.fn(), commit: vi.fn(), rollback: vi.fn(), release: vi.fn() }));
vi.mock("./db", () => ({ db: {}, pool: { getConnection: async () => h } }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: () => ({ select: (fields?: any) => ({ from: async (table: any) => {
  const name = getTableName(table); h.selects.push({ name, fields });
  const rows = h.rows.get(name) || [];
  return fields ? rows.map(row => Object.fromEntries(Object.keys(fields).map(key => [key, row[key]]))) : rows;
} }) }) }));
import * as schema from "../drizzle/schema";
import { storeCustomers } from "../drizzle/customerDirectorySchema";
import { applyCustomerFinancialLegacyProjection } from "./customerFinancialSchema";
import { collectConsistentBackupSnapshot } from "./scheduledBackup";
import { CUSTOMER_WORKFLOW_BACKUP_TABLES } from "./backupCustomerWorkflow";
const profileTables = [schema.sales, schema.debts, schema.loyaltyCustomers, schema.pointsTransactions, schema.externalMaintenance];
const columnsSymbol = Symbol.for("drizzle:Columns");
const canonical = profileTables.map(table => (table as any)[columnsSymbol]);
// Driver rows carry every deployed column, including nullable values and DB defaults.
// Use real Drizzle definitions rather than bypassing the full-restore validator.
const completeRow = (table: any, fields: Record<string, unknown>) => {
  const columns = { ...getTableColumns(table), ...(table.customerProfileId ? { customerProfileId: table.customerProfileId } : {}) };
  return { ...Object.fromEntries(Object.entries(columns).map(([key, column]: [string, any]) => [key,
    column.default !== undefined && ["string", "number", "boolean"].includes(typeof column.default) ? column.default :
    !column.notNull ? null : column.dataType === "date" ? new Date("2026-01-01T00:00:00Z") :
    column.dataType === "number" ? 0 : column.dataType === "boolean" ? false : `${getTableName(table)}-${key}`,
  ])), ...fields };
};
const storeRows = () => ["store-a", "store-b"].map(id => completeRow(schema.stores, { id, name: id, slug: id, ownerOpenId: `owner-${id}` }));
const saleRows = (id = "sale-a", customerProfileId: string | null = "profile-a") => {
  h.rows.set("sales", [completeRow(schema.sales, { id, storeId: "store-a", customerProfileId, totalPriceDinar: 1000, subtotalDinar: 1000 })]);
  h.rows.set("inventory", [completeRow(schema.inventory, { id: "inventory-a", storeId: "store-a", quantity: 1, reservedQuantity: 0 })]);
  h.rows.set("sale_items", [completeRow(schema.saleItems, { id: "item-a", saleId: id, inventoryId: "inventory-a", storeId: "store-a", quantity: 1, returnedQuantity: 0, priceDinar: 1000, purchaseCostDinar: 600 })]);
};
const installed = () => {
  h.columns = [{ tableName: "store_customers", columnName: "id" }, ...["sales", "debts", "loyalty_customers", "points_transactions"].map(tableName => ({ tableName, columnName: "customer_profile_id" }))];
  h.rows.set("stores", storeRows());
  h.rows.set("store_customers", [{ id: "profile-a", storeId: "store-a", name: "Synthetic", nameKey: "synthetic", phone: null, phoneKey: null, publicCode: "code-a", note: null, requestKeyHash: "a".repeat(64), payloadHash: "b".repeat(64), createdAt: new Date("2026-01-01T00:00:00Z") }]);
  saleRows();
  h.rows.set("debts", [completeRow(schema.debts, { id: "debt-a", storeId: "store-a", customerProfileId: "profile-a", totalAmount: "100.00", paidAmount: "0.00", remainingAmount: "100.00" })]);
  h.rows.set("loyalty_customers", [completeRow(schema.loyaltyCustomers, { id: 1, storeId: "store-a", customerProfileId: "profile-a", phone: "07000000000" })]);
  h.rows.set("points_transactions", [completeRow(schema.pointsTransactions, { id: 1, storeId: "store-a", customerProfileId: "profile-a", customerPhone: "07000000000", invoiceId: "sale-a", reason: "purchase" })]);
};
beforeEach(() => {
  delete process.env.MILON_CUSTOMER_DIRECTORY_ENABLED;
  delete process.env.MILON_CUSTOMER_WORKFLOW_ENABLED;
  h.columns = []; h.rows.clear(); h.selects.length = 0;
  h.rows.set("stores", storeRows());
  h.commit.mockReset(); h.rollback.mockReset(); h.release.mockReset(); h.query.mockReset().mockImplementation(async (sql: string) => {
    if (sql.includes("information_schema.tables")) return [[...new Set(h.columns.filter(c => ["store_customers", ...Object.keys(CUSTOMER_WORKFLOW_BACKUP_TABLES)].includes(c.tableName)).map(c => c.tableName))].map(name => ({ name }))];
    if (sql.includes("information_schema.columns")) return [h.columns];
    return [[]];
  });
});
afterEach(() => { profileTables.forEach((table, i) => { (table as any)[columnsSymbol] = canonical[i]; }); });
describe("release backup collector projection, mocked driver only", () => {
  it("old schema excludes all four undeployed profile links and optional directory", async () => {
    const snapshot = await collectConsistentBackupSnapshot();
    expect(snapshot).not.toHaveProperty("store_customers");
    for (const table of ["sales", "debts", "loyalty_customers", "points_transactions"]) expect(h.selects.find(s => s.name === table).fields).not.toHaveProperty("customerProfileId");
    expect(h.commit).toHaveBeenCalledOnce(); expect(h.rollback).not.toHaveBeenCalled();
  });
  it("fully installed schema preserves all four profile links with runtime creation OFF", async () => {
    installed(); applyCustomerFinancialLegacyProjection(schema, false);
    const snapshot = await collectConsistentBackupSnapshot();
    expect(snapshot.store_customers.rows[0]).toMatchObject({ id: "profile-a", requestKeyHash: "a".repeat(64) });
    for (const table of ["sales", "debts", "loyalty_customers", "points_transactions"]) {
      expect(snapshot[table].rows[0]).toMatchObject({ customerProfileId: "profile-a" });
      expect(h.selects.find(s => s.name === table).fields.customerProfileId).toBeDefined();
    }
    expect(getTableColumns(schema.sales)).not.toHaveProperty("customerProfileId");
    expect(getTableColumns(storeCustomers)).toHaveProperty("requestKeyHash");
    expect(h.commit).toHaveBeenCalledOnce();
  });
  it("rejects an incomplete historical row rather than certifying a partial backup", async () => {
    installed();
    delete h.rows.get("stores")![0].ownerOpenId;
    await expect(collectConsistentBackupSnapshot()).rejects.toThrow(/stores\.incomplete columns/);
    expect(h.commit).not.toHaveBeenCalled(); expect(h.rollback).toHaveBeenCalledOnce(); expect(h.release).toHaveBeenCalledOnce();
  });
  it("partial loyalty DDL fails before reading business tables or recording a complete backup", async () => {
    installed(); h.columns = h.columns.filter(c => c.tableName !== "points_transactions");
    await expect(collectConsistentBackupSnapshot()).rejects.toThrow(/incomplete/);
    expect(h.selects).toEqual([]); expect(h.commit).not.toHaveBeenCalled(); expect(h.rollback).toHaveBeenCalledOnce();
  });
  it("cross-store profile ownership fails the snapshot before commit", async () => {
    installed(); h.rows.get("loyalty_customers")![0].storeId = "store-b";
    await expect(collectConsistentBackupSnapshot()).rejects.toThrow(/cross-store/);
    expect(h.commit).not.toHaveBeenCalled(); expect(h.rollback).toHaveBeenCalledOnce();
  });
  it.each([false, true])("collects both workflow relations in one snapshot with workflow enabled=%s", async enabled => {
    installed();
    if (enabled) { process.env.MILON_CUSTOMER_DIRECTORY_ENABLED = "1"; process.env.MILON_CUSTOMER_WORKFLOW_ENABLED = "1"; }
    h.columns.push(...Object.entries(CUSTOMER_WORKFLOW_BACKUP_TABLES).flatMap(([tableName, table]) => Object.values(getTableColumns(table)).map(column => ({ tableName, columnName: column.name }))));
    saleRows("guest-a", null);
    h.rows.get("points_transactions")![0].invoiceId = null;
    h.rows.set("installments", [completeRow(schema.installments, { id: "contract-a", storeId: "store-a", totalPrice: "100.00", downPayment: "0.00", paidAmount: "0.00", remainingAmount: "100.00" })]);
    h.rows.set("customer_guest_sales", [{ storeId: "store-a", saleId: "guest-a" }]);
    h.rows.set("customer_contract_links", [{ storeId: "store-a", installmentId: "contract-a", customerProfileId: "profile-a" }]);
    const data = await collectConsistentBackupSnapshot();
    expect(data.customer_guest_sales.rows).toEqual(h.rows.get("customer_guest_sales"));
    expect(data.customer_contract_links.rows).toEqual(h.rows.get("customer_contract_links"));
    expect(h.commit).toHaveBeenCalledOnce(); expect(h.release).toHaveBeenCalledOnce();
  });
  it("fails partial workflow DDL before business reads", async () => {
    installed(); h.columns.push({ tableName: "customer_guest_sales", columnName: "store_id" });
    await expect(collectConsistentBackupSnapshot()).rejects.toThrow(/incomplete/);
    expect(h.selects).toEqual([]); expect(h.commit).not.toHaveBeenCalled(); expect(h.rollback).toHaveBeenCalledOnce();
  });
  it.each([false, true])("omits the undeployed repair profile column with directory installed=%s", async directoryInstalled => {
    if (directoryInstalled) installed();
    h.rows.set("external_maintenance", [completeRow(schema.externalMaintenance, { id: "legacy-repair", storeId: "store-a", customerProfileId: "must-not-select", linkedDebtId: null })]);
    const snapshot = await collectConsistentBackupSnapshot();
    expect(h.selects.find(s => s.name === "external_maintenance").fields).not.toHaveProperty("customerProfileId");
    expect(snapshot.external_maintenance.rows[0]).not.toHaveProperty("customerProfileId");
  });
  it("preserves installed repair links with creation OFF and reads physical metadata for that table", async () => {
    installed(); h.columns.push({ tableName: "external_maintenance", columnName: "customer_profile_id" });
    const { customerProfileId: _profile, ...legacyColumns } = (schema.externalMaintenance as any)[columnsSymbol];
    (schema.externalMaintenance as any)[columnsSymbol] = legacyColumns;
    h.rows.set("external_maintenance", [completeRow(schema.externalMaintenance, { id: "repair-a", storeId: "store-a", customerProfileId: "profile-a", linkedDebtId: "debt-a" })]);
    const snapshot = await collectConsistentBackupSnapshot();
    expect(snapshot.external_maintenance.rows[0]).toMatchObject({ customerProfileId: "profile-a", linkedDebtId: "debt-a" });
    expect(h.selects.find(s => s.name === "external_maintenance").fields).toHaveProperty("customerProfileId");
    // The shared discovery scan covers external_maintenance even when the directory toggle is OFF.
    expect(h.query.mock.calls.filter(([sql]) => String(sql).includes("information_schema.columns")).map(([sql]) => sql)).toContain(
      "SELECT table_name AS tableName, column_name AS columnName FROM information_schema.columns WHERE table_schema = DATABASE()"
    );
    expect(h.commit).toHaveBeenCalledOnce();
  });
  it("refuses a maintenance profile column without the directory before business reads", async () => {
    h.columns.push({ tableName: "external_maintenance", columnName: "customer_profile_id" });
    await expect(collectConsistentBackupSnapshot()).rejects.toThrow(/incomplete/);
    expect(h.selects).toEqual([]); expect(h.commit).not.toHaveBeenCalled(); expect(h.rollback).toHaveBeenCalledOnce();
  });
  it.each([
    { storeId: "store-b", customerProfileId: "profile-a", linkedDebtId: null },
    { storeId: "store-a", customerProfileId: "orphan-profile", linkedDebtId: null },
    { storeId: "store-a", customerProfileId: "profile-a", linkedDebtId: "orphan-debt" },
    { storeId: "store-a", customerProfileId: null, linkedDebtId: "debt-a" },
  ])("refuses poisoned repair ownership before commit: %s", async fields => {
    installed(); h.columns.push({ tableName: "external_maintenance", columnName: "customer_profile_id" });
    h.rows.set("external_maintenance", [completeRow(schema.externalMaintenance, { id: "repair-a", ...fields })]);
    await expect(collectConsistentBackupSnapshot()).rejects.toThrow(/reference|ownership/);
    expect(h.commit).not.toHaveBeenCalled(); expect(h.rollback).toHaveBeenCalledOnce();
  });
});
