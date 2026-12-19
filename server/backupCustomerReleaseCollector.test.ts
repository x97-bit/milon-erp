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
const installed = () => {
  h.columns = [{ tableName: "store_customers", columnName: "id" }, ...["sales", "debts", "loyalty_customers", "points_transactions"].map(tableName => ({ tableName, columnName: "customer_profile_id" }))];
  h.rows.set("stores", [{ id: "store-a" }, { id: "store-b" }]);
  h.rows.set("store_customers", [{ id: "profile-a", storeId: "store-a", name: "Synthetic", nameKey: "synthetic", phone: null, phoneKey: null, publicCode: "code-a", note: null, requestKeyHash: "a".repeat(64), payloadHash: "b".repeat(64), createdAt: new Date("2026-01-01T00:00:00Z") }]);
  for (const [table, id] of [["sales", "sale-a"], ["debts", "debt-a"], ["loyalty_customers", 1], ["points_transactions", 1]] as const) h.rows.set(table, [{ id, storeId: "store-a", customerProfileId: "profile-a" }]);
};
beforeEach(() => {
  delete process.env.MILON_CUSTOMER_DIRECTORY_ENABLED;
  delete process.env.MILON_CUSTOMER_WORKFLOW_ENABLED;
  h.columns = []; h.rows.clear(); h.selects.length = 0;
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
  it("partial loyalty DDL fails before reading business tables or recording a complete backup", async () => {
    installed(); h.columns = h.columns.filter(c => c.tableName !== "points_transactions");
    await expect(collectConsistentBackupSnapshot()).rejects.toThrow(/incomplete/);
    expect(h.selects).toEqual([]); expect(h.commit).not.toHaveBeenCalled(); expect(h.rollback).toHaveBeenCalledOnce();
  });
  it("cross-store profile ownership fails the snapshot before commit", async () => {
    installed(); h.rows.set("loyalty_customers", [{ id: 1, storeId: "store-b", customerProfileId: "profile-a" }]);
    await expect(collectConsistentBackupSnapshot()).rejects.toThrow(/cross-store/);
    expect(h.commit).not.toHaveBeenCalled(); expect(h.rollback).toHaveBeenCalledOnce();
  });
  it.each([false, true])("collects both workflow relations in one snapshot with workflow enabled=%s", async enabled => {
    installed();
    if (enabled) { process.env.MILON_CUSTOMER_DIRECTORY_ENABLED = "1"; process.env.MILON_CUSTOMER_WORKFLOW_ENABLED = "1"; }
    h.columns.push(...Object.entries(CUSTOMER_WORKFLOW_BACKUP_TABLES).flatMap(([tableName, table]) => Object.values(getTableColumns(table)).map(column => ({ tableName, columnName: column.name }))));
    h.rows.set("sales", [{ id: "guest-a", storeId: "store-a", customerProfileId: null, linkedInstallmentId: null }]);
    h.rows.set("installments", [{ id: "contract-a", storeId: "store-a" }]);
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
    h.rows.set("external_maintenance", [{ id: "legacy-repair", storeId: "store-a", customerProfileId: "must-not-select", linkedDebtId: null }]);
    const snapshot = await collectConsistentBackupSnapshot();
    expect(h.selects.find(s => s.name === "external_maintenance").fields).not.toHaveProperty("customerProfileId");
    expect(snapshot.external_maintenance.rows[0]).not.toHaveProperty("customerProfileId");
  });
  it("preserves installed repair links with creation OFF and reads physical metadata for that table", async () => {
    installed(); h.columns.push({ tableName: "external_maintenance", columnName: "customer_profile_id" });
    const { customerProfileId: _profile, ...legacyColumns } = (schema.externalMaintenance as any)[columnsSymbol];
    (schema.externalMaintenance as any)[columnsSymbol] = legacyColumns;
    h.rows.set("external_maintenance", [{ id: "repair-a", storeId: "store-a", customerProfileId: "profile-a", linkedDebtId: "debt-a" }]);
    const snapshot = await collectConsistentBackupSnapshot();
    expect(snapshot.external_maintenance.rows[0]).toMatchObject({ customerProfileId: "profile-a", linkedDebtId: "debt-a" });
    expect(h.selects.find(s => s.name === "external_maintenance").fields).toHaveProperty("customerProfileId");
    expect(h.query.mock.calls.find(([sql]) => String(sql).includes("information_schema.columns"))?.[0]).toContain("'external_maintenance'");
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
    h.rows.set("external_maintenance", [{ id: "repair-a", ...fields }]);
    await expect(collectConsistentBackupSnapshot()).rejects.toThrow(/reference|ownership/);
    expect(h.commit).not.toHaveBeenCalled(); expect(h.rollback).toHaveBeenCalledOnce();
  });
});
