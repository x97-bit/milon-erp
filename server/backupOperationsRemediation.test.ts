import { describe, expect, it, vi } from "vitest";
import { getTableColumns } from "drizzle-orm";
import { PARTY_BACKUP_TABLES } from "./backupPartyDirectory";



const mockUsersTable = {
  id: { name: "id" },
  openId: { name: "openId" },
  storeId: { name: "storeId" },
  employeeId: { name: "employeeId" },
  name: { name: "name" },
  email: { name: "email" },
  loginMethod: { name: "loginMethod" },
  role: { name: "role" },
  createdAt: { name: "createdAt" },
  updatedAt: { name: "updatedAt" },
  lastSignedIn: { name: "lastSignedIn" },
  username: { name: "username" },
  displayName: { name: "displayName" },
  isActive: { name: "isActive" },
  lastLogin: { name: "lastLogin" },
  storeName: { name: "storeName" },
  logoUrl: { name: "logoUrl" },
};
const mockConnection = {
  query: vi.fn(),
  commit: vi.fn(),
  rollback: vi.fn(),
  release: vi.fn(),
};
const mockSnapshotFrom = vi.fn();
const mockDrizzle = vi.fn();

// This mock is hoisted before either production module is imported. The test
// therefore cannot open a MySQL connection or contact a configured database.
vi.mock("./db", () => ({
  db: {},
  pool: { getConnection: vi.fn().mockResolvedValue(mockConnection) },
  schema: { users: mockUsersTable },
}));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mockDrizzle }));

const { fullCatalogFixture, fixturePhysicalColumns } = await import("./backupFullCatalogFixture");
const { BACKUP_USER_EXPORT_COLUMNS, redactBackupUserCredentials } = await import("./backupRouter");
const { RESTORE_DRILL_MAX_AGE_MS, TABLES_TO_BACKUP, assessRestoreDrillHealth, collectConsistentBackupSnapshot } = await import("./scheduledBackup");

describe("backup operations remediation", () => {
  it("keeps password fields out of the downloadable backup contract", () => {
    expect(Object.keys(BACKUP_USER_EXPORT_COLUMNS)).not.toContain("password");
    expect(Object.keys(BACKUP_USER_EXPORT_COLUMNS)).not.toContain("passwordHash");

    expect(redactBackupUserCredentials({
      openId: "user-1",
      displayName: "موظف",
      password: "$2b$12$credential-hash",
      passwordHash: "legacy-hash",
    })).toEqual({
      openId: "user-1",
      displayName: "موظف",
    });
  });

  it("treats only a recent completed isolated restore drill as healthy", () => {
    const now = new Date("2026-10-02T12:00:00.000Z");

    expect(assessRestoreDrillHealth({ status: "passed", restoreDrillAt: now, now })).toEqual({ status: "passed", ok: true });
    expect(assessRestoreDrillHealth({ status: "passed", restoreDrillAt: new Date(now.getTime() - RESTORE_DRILL_MAX_AGE_MS - 1), now })).toEqual({ status: "stale", ok: false });
    expect(assessRestoreDrillHealth({ status: "passed", restoreDrillAt: new Date(now.getTime() + 1), now })).toEqual({ status: "stale", ok: false });
    expect(assessRestoreDrillHealth({ status: "not_configured", restoreDrillAt: now, now })).toEqual({ status: "not_configured", ok: false });
  });

  it("collects every scheduled table from one read-only consistent snapshot", async () => {
    mockConnection.query.mockReset().mockImplementation(async (statement: string) =>
      statement.includes("information_schema.tables") ? [Object.keys(TABLES_TO_BACKUP).map(name => ({name})), []] :
      statement.includes("information_schema.columns") ? [fixturePhysicalColumns(Object.fromEntries(Object.keys(TABLES_TO_BACKUP).map(name => [name, { rows: [] }]))).concat(["sales", "debts", "loyalty_customers", "points_transactions"].map(tableName => ({ tableName, columnName: "customer_profile_id", nullable: "YES" }))), []] : [[], []]);
    mockConnection.commit.mockReset().mockResolvedValue(undefined);
    mockConnection.rollback.mockReset().mockResolvedValue(undefined);
    mockConnection.release.mockReset();
    const customerProfileId = "profile-snapshot", storeId = "store-snapshot";
    const owned = { storeId, customerProfileId };
    const fixtures = new Map<unknown, unknown[]>([
      [TABLES_TO_BACKUP.stores, [{ id: storeId }]],
      [TABLES_TO_BACKUP.store_customers, [{ id: customerProfileId, storeId, publicCode: "C-SNAPSHOT", name: "Synthetic", nameKey: "synthetic", phone: null, phoneKey: null, note: null, createdAt: new Date(0), requestKeyHash: "1".repeat(64), payloadHash: "2".repeat(64) }]],
      [TABLES_TO_BACKUP.sales, [
        { id: "sale-snapshot", ...owned, linkedInstallmentId: null },
        { id: "guest-snapshot", storeId, customerProfileId: null, linkedInstallmentId: null },
      ]],
      [TABLES_TO_BACKUP.customer_guest_sales, [{ storeId, saleId: "guest-snapshot" }]],
      [TABLES_TO_BACKUP.installments, [{ id: "standalone-snapshot", storeId }]],
      [TABLES_TO_BACKUP.customer_contract_links, [{ ...owned, installmentId: "standalone-snapshot" }]],
      [TABLES_TO_BACKUP.debts, [{ id: "debt-snapshot", ...owned }]],
      [TABLES_TO_BACKUP.loyalty_customers, [{ id: 1, ...owned }]],
      [TABLES_TO_BACKUP.points_transactions, [{ id: 1, invoiceId: "sale-snapshot", ...owned }]],
    ]);
    const complete = fullCatalogFixture(Object.fromEntries([...fixtures].map(([table, rows]) => [Object.keys(TABLES_TO_BACKUP).find(name => TABLES_TO_BACKUP[name] === table)!, { rows: rows as any[] }])));
    for (const [name, table] of Object.entries(complete) as any[]) fixtures.set(TABLES_TO_BACKUP[name], table.rows);
    mockSnapshotFrom.mockReset().mockImplementation(async (table: unknown) => fixtures.get(table) ?? []);
    mockDrizzle.mockReset().mockReturnValue({ select: () => ({ from: mockSnapshotFrom }) });

    const snapshot = await collectConsistentBackupSnapshot();

    expect(snapshot.store_customers.rows).toMatchObject([{ id: customerProfileId, storeId }]);
    expect(snapshot.customer_guest_sales.rows).toEqual([{ storeId, saleId: "guest-snapshot" }]);
    expect(snapshot.customer_contract_links.rows).toEqual([{ ...owned, installmentId: "standalone-snapshot" }]);
    expect(snapshot.points_transactions.rows).toMatchObject([{ invoiceId: "sale-snapshot", ...owned }]);
    expect(mockConnection.query).toHaveBeenCalledWith("START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY");
    expect(mockSnapshotFrom).toHaveBeenCalledTimes(Object.keys(TABLES_TO_BACKUP).length);
    expect(Object.keys(snapshot)).toHaveLength(Object.keys(TABLES_TO_BACKUP).length);
    expect(mockConnection.commit).toHaveBeenCalledOnce();
    expect(mockConnection.rollback).not.toHaveBeenCalled();
    expect(mockConnection.release).toHaveBeenCalledOnce();
  });
});
