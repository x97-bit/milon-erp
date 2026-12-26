import { describe, expect, it, vi } from "vitest";
import { getTableColumns, getTableName } from "drizzle-orm";
vi.mock("./db", () => ({ db: {}, pool: {} }));
const target = vi.hoisted(() => ({ columns: [] as any[], query: vi.fn(), release: vi.fn(), end: vi.fn(), beginTransaction: vi.fn() }));
vi.mock("mysql2/promise", () => ({ default: { createPool: () => ({ getConnection: async () => target, end: target.end }) } }));
import { assessCustomerWorkflowBackupShape, CUSTOMER_WORKFLOW_BACKUP_TABLES, validateCustomerWorkflowSnapshot } from "./backupCustomerWorkflow";
import { assertPortableCustomerDirectoryPayload, validateCustomerDirectoryRestoreTarget, validateCustomerDirectorySnapshot } from "./backupCustomerDirectory";
import { backupCatalogForInstalledSchema, runFullRestoreDrill, validateBackupForRestore } from "./scheduledBackup";
import { encrypt } from "./utils/encryption";
import { fullCatalogFixture } from "./backupFullCatalogFixture";
const directory = [{ tableName: "store_customers", columnName: "id" }, ...["sales", "debts"].map(tableName => ({ tableName, columnName: "customer_profile_id" }))];
const workflow = Object.entries(CUSTOMER_WORKFLOW_BACKUP_TABLES).flatMap(([tableName, table]) => Object.values(getTableColumns(table)).map(column => ({ tableName, columnName: column.name })));
const columns = [...directory, ...workflow];
const tables = ["store_customers", ...Object.keys(CUSTOMER_WORKFLOW_BACKUP_TABLES)];
const snapshot = (): any => ({
  stores: { rows: [{ id: "store-a" }, { id: "store-b" }] },
  store_customers: { rows: [{ id: "profile-a", storeId: "store-a", name: "Synthetic", nameKey: "synthetic", phone: null, phoneKey: null, publicCode: "code-a", note: null, requestKeyHash: "a".repeat(64), payloadHash: "b".repeat(64), createdAt: "2026-01-01T00:00:00.000Z" }] },
  sales: { rows: [{ id: "guest-a", storeId: "store-a", customerProfileId: null, linkedInstallmentId: null }] },
  debts: { rows: [] }, installments: { rows: [{ id: "contract-a", storeId: "store-a" }] },
  installment_payments: { rows: [] }, installment_transactions: { rows: [] },
  customer_guest_sales: { rows: [{ storeId: "store-a", saleId: "guest-a" }] },
  customer_contract_links: { rows: [{ storeId: "store-a", installmentId: "contract-a", customerProfileId: "profile-a" }] },
});
describe("optional customer workflow backup evidence", () => {
  it("keeps undeployed workflow OFF and uses real table names", () => {
    expect(assessCustomerWorkflowBackupShape([], [], false)).toBe(false);
    const catalog = backupCatalogForInstalledSchema([], false, {});
    for (const [name, table] of Object.entries(CUSTOMER_WORKFLOW_BACKUP_TABLES)) {
      expect(getTableName(table)).toBe(name); expect(catalog).not.toHaveProperty(name);
    }
    expect(backupCatalogForInstalledSchema(["store_customers"], false, { MILON_CUSTOMER_WORKFLOW_ENABLED: "1" }, directory)).not.toHaveProperty("customer_guest_sales");
  });
  it("preserves installed evidence with gates OFF and ON", () => {
    for (const flags of [{}, { MILON_CUSTOMER_DIRECTORY_ENABLED: "1", MILON_CUSTOMER_WORKFLOW_ENABLED: "1" }]) {
      expect(backupCatalogForInstalledSchema(tables, false, flags, columns)).toMatchObject(CUSTOMER_WORKFLOW_BACKUP_TABLES);
    }
  });
  it("rejects enabled missing tables, partial DDL, and evidence without a directory", () => {
    expect(() => assessCustomerWorkflowBackupShape([], [], true, true)).toThrow(/incomplete/);
    expect(() => assessCustomerWorkflowBackupShape(tables, columns.slice(0, -1), true)).toThrow(/incomplete/);
    expect(() => assessCustomerWorkflowBackupShape(tables.slice(0, -1), workflow.slice(0, 2), true)).toThrow(/incomplete/);
    expect(() => assessCustomerWorkflowBackupShape(tables, columns, false)).toThrow(/incomplete/);
  });
  it("accepts a complete same-store snapshot and decrypts it without exported artifacts", () => {
    const data = fullCatalogFixture(snapshot()); expect(() => validateCustomerDirectorySnapshot(data, "2.1")).not.toThrow();
    const previous = process.env.JWT_SECRET; process.env.JWT_SECRET = "synthetic-workflow-secret";
    try {
      for (const table of Object.values(data) as any[]) table.count = table.rows.length;
      const payload = encrypt(JSON.stringify({ metadata: { version: "2.1", encryption: "aes-256-gcm", tables: Object.keys(data).length, totalRows: Object.values(data).reduce((n: number, table: any) => n + table.count, 0) }, data }));
      expect(validateBackupForRestore(payload).data.customer_guest_sales.rows).toEqual(data.customer_guest_sales.rows);
    } finally { if (previous === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = previous; }
  });
  it.each(["customer_guest_sales", "customer_contract_links", "installments", "installment_payments", "installment_transactions", "store_customers", "sales"]) ("rejects omitted companion %s even when evidence tables are empty", name => {
    const data = snapshot(); data.customer_guest_sales.rows = []; data.customer_contract_links.rows = []; delete data[name];
    expect(() => validateCustomerWorkflowSnapshot(data)).toThrow(/complete/);
  });
  it.each(["customer_guest_sales", "customer_contract_links"]) ("rejects duplicate, extra, omitted and invalid %s fields", name => {
    for (const mutate of [(r: any) => { r.storeId = "store-b"; }, (r: any) => { r.storeId = ""; }, (r: any) => { r.rawSecret = "PRIVATE"; }, (r: any) => { delete r.storeId; }]) {
      const data = snapshot(); mutate(data[name].rows[0]); expect(() => validateCustomerWorkflowSnapshot(data)).toThrow();
    }
    const data = snapshot(); data[name].rows.push({ ...data[name].rows[0] }); expect(() => validateCustomerWorkflowSnapshot(data)).toThrow(/duplicate/);
  });
  it("rejects missing parents, profiled guests and sale-backed direct contracts", () => {
    for (const mutate of [
      (d: any) => { d.sales.rows[0].customerProfileId = "profile-a"; },
      (d: any) => { d.customer_guest_sales.rows[0].saleId = "missing"; },
      (d: any) => { d.customer_contract_links.rows[0].installmentId = "missing"; },
      (d: any) => { d.customer_contract_links.rows[0].customerProfileId = "missing"; },
      (d: any) => { d.installments.rows[0].storeId = "store-b"; },
      (d: any) => { d.sales.rows[0].linkedInstallmentId = "contract-a"; },
      (d: any) => { delete d.sales.rows[0].linkedInstallmentId; },
    ]) { const data = snapshot(); mutate(data); expect(() => validateCustomerWorkflowSnapshot(data)).toThrow(); }
  });
  it("refuses either restore-generation mismatch including empty optional relations", () => {
    expect(() => validateCustomerDirectoryRestoreTarget(snapshot(), columns)).not.toThrow();
    expect(() => validateCustomerDirectoryRestoreTarget(snapshot(), directory)).toThrow(/must match/);
    const legacy = snapshot(); delete legacy.customer_guest_sales; delete legacy.customer_contract_links;
    expect(() => validateCustomerDirectoryRestoreTarget(legacy, columns)).toThrow(/must match/);
  });
  it.each(["customerGuestSales", "customer_guest_sales", "customerContractLinks", "customer_contract_links"]) ("rejects raw portable %s before stripping", name => {
    expect(() => assertPortableCustomerDirectoryPayload({ data: { [name]: [] } })).toThrow(/cannot preserve/);
  });
  it("rejects workflow restore generation mismatch on a mocked executor before destructive SQL", async () => {
    const previous = { ...process.env };
    process.env.JWT_SECRET = "synthetic-workflow-secret";
    process.env.BACKUP_RESTORE_DRILL_DATABASE_URL = "mysql://fixture:fixture@invalid.example/isolated_fixture";
    process.env.DATABASE_URL = "mysql://fixture:fixture@invalid.example/production_fixture";
    target.query.mockReset().mockImplementation(async (sql: string) => sql === "SELECT DATABASE() AS database_name" ? [[{ database_name: "isolated_fixture" }]] : sql.includes("information_schema.columns") ? [directory] : [[]]);
    target.beginTransaction.mockClear();
    try {
      const data = fullCatalogFixture(snapshot()); for (const table of Object.values(data) as any[]) table.count = table.rows.length;
      const payload = encrypt(JSON.stringify({ metadata: { version: "2.1", encryption: "aes-256-gcm", tables: Object.keys(data).length, totalRows: Object.values(data).reduce((n: number, t: any) => n + t.count, 0) }, data }));
      await expect(runFullRestoreDrill(payload)).rejects.toThrow(/must match.*workflow/);
      expect(target.beginTransaction).not.toHaveBeenCalled();
      expect(target.query.mock.calls.some(([sql]) => /^(DELETE|INSERT|SET FOREIGN_KEY_CHECKS = 0)/.test(sql))).toBe(false);
    } finally {
      for (const key of ["JWT_SECRET", "BACKUP_RESTORE_DRILL_DATABASE_URL", "DATABASE_URL"]) { if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key]; }
    }
  });
});
