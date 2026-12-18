import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getTableColumns } from "drizzle-orm";
import { storeCustomers } from "../drizzle/customerDirectorySchema";

const h = vi.hoisted(() => {
  const connection = { query: vi.fn(), beginTransaction: vi.fn(), commit: vi.fn(), rollback: vi.fn(), release: vi.fn() };
  return { connection, pool: { getConnection: vi.fn(async () => connection), end: vi.fn() } };
});
vi.mock("./db", () => ({ db: {}, pool: {} }));
vi.mock("mysql2/promise", () => ({ default: { createPool: vi.fn(() => h.pool) } }));
import { assessExternalMaintenanceProfileBackupShape, assertPortableCustomerDirectoryPayload,
  readCustomerDirectoryBackupShape, validateCustomerDirectoryRestoreTarget, validateCustomerDirectorySnapshot } from "./backupCustomerDirectory";
import { runFullRestoreDrill, validateBackupForRestore } from "./scheduledBackup";
import { encrypt } from "./utils/encryption";

const profile = (id = "profile-a") => ({ id, storeId: "store-a", name: "Synthetic", nameKey: "synthetic", phone: null,
  phoneKey: null, publicCode: `code-${id}`, note: null, requestKeyHash: (id === "profile-a" ? "a" : "c").repeat(64),
  payloadHash: "b".repeat(64), createdAt: "2026-01-01T00:00:00.000Z" });
const data = (): Record<string, { rows: any[] }> => ({
  stores: { rows: [{ id: "store-a" }, { id: "store-b" }] }, store_customers: { rows: [profile(), profile("profile-b")] },
  sales: { rows: [] }, debts: { rows: [{ id: "debt-a", storeId: "store-a", customerProfileId: "profile-a" }] },
  external_maintenance: { rows: [{ id: "repair-a", storeId: "store-a", customerProfileId: "profile-a", linkedDebtId: "debt-a" }] },
});
const directoryColumns = [{ tableName: "store_customers", columnName: "id" },
  ...["sales", "debts"].map(tableName => ({ tableName, columnName: "customer_profile_id" }))];
const installedColumns = [...directoryColumns, { tableName: "external_maintenance", columnName: "customer_profile_id" }];
const envelope = (snapshot = data()) => {
  const tables = Object.fromEntries(Object.entries(snapshot).map(([name, table]) => [name, { count: table.rows.length, rows: table.rows }]));
  return encrypt(JSON.stringify({ metadata: { version: "2.1", encryption: "aes-256-gcm", tables: Object.keys(tables).length,
    totalRows: Object.values(tables).reduce((sum, table) => sum + table.count, 0) }, data: tables }));
};

beforeEach(() => {
  vi.clearAllMocks();
  process.env.JWT_SECRET = "synthetic-maintenance-backup-key";
  process.env.DATABASE_URL = "mysql://fixture@localhost/source_fixture";
  process.env.BACKUP_RESTORE_DRILL_DATABASE_URL = "mysql://fixture@localhost/target_fixture";
});
afterEach(() => {
  delete process.env.JWT_SECRET;
  delete process.env.DATABASE_URL;
  delete process.env.BACKUP_RESTORE_DRILL_DATABASE_URL;
});

describe("encrypted external maintenance ownership", () => {
  it("accepts exact same-store profiles and debt links, including explicit NULL legacy ownership", () => {
    const snapshot = data();
    expect(() => validateCustomerDirectorySnapshot(snapshot, "2.1")).not.toThrow();
    snapshot.external_maintenance.rows[0].customerProfileId = null;
    snapshot.debts.rows[0].customerProfileId = null;
    expect(() => validateCustomerDirectorySnapshot(snapshot, "2.1")).not.toThrow();
    snapshot.external_maintenance.rows[0].linkedDebtId = null;
    expect(() => validateCustomerDirectorySnapshot(snapshot, "2.1")).not.toThrow();
  });
  it.each(["missing-profile", "profile-b", "", "x".repeat(65), "bad id", 123, undefined])("rejects invalid or mismatched repair profile %s", id => {
    const snapshot = data(); snapshot.external_maintenance.rows[0].customerProfileId = id;
    expect(() => validateCustomerDirectorySnapshot(snapshot, "2.1")).toThrow(/reference|ownership/);
  });
  it("rejects cross-store repair ownership and duplicate repair identifiers", () => {
    const crossStore = data(); crossStore.external_maintenance.rows[0].storeId = "store-b";
    expect(() => validateCustomerDirectorySnapshot(crossStore, "2.1")).toThrow(/cross-store/);
    const duplicate = data(); duplicate.external_maintenance.rows.push({ ...duplicate.external_maintenance.rows[0] });
    expect(() => validateCustomerDirectorySnapshot(duplicate, "2.1")).toThrow(/Duplicate external maintenance/);
  });
  it.each([
    (snapshot: any) => { snapshot.external_maintenance.rows[0].linkedDebtId = "orphan"; },
    (snapshot: any) => { snapshot.external_maintenance.rows[0].linkedDebtId = 123; },
    (snapshot: any) => { snapshot.debts.rows[0].customerProfileId = "profile-b"; },
    (snapshot: any) => { snapshot.debts.rows[0].customerProfileId = null; },
    (snapshot: any) => { snapshot.external_maintenance.rows[0].customerProfileId = null; },
    (snapshot: any) => { snapshot.store_customers.rows[0].storeId = "store-b"; snapshot.debts.rows[0].storeId = "store-b";
      snapshot.external_maintenance.rows[0].customerProfileId = null; },
  ])("rejects orphan, cross-store and mismatched linked debt evidence", mutate => {
    const snapshot = data(); mutate(snapshot);
    expect(() => validateCustomerDirectorySnapshot(snapshot, "2.1")).toThrow(/linked debt ownership/);
  });
  it.each(["customerProfileId", "linkedDebtId"])("refuses omitted %s in profiled-generation rows", key => {
    const snapshot = data(); snapshot.external_maintenance.rows.push({ ...snapshot.external_maintenance.rows[0], id: "repair-b" });
    delete snapshot.external_maintenance.rows[1][key];
    expect(() => validateCustomerDirectorySnapshot(snapshot, "2.1")).toThrow(/omitted/);
  });
  it("rejects physical aliases and links without directory companions, never exposing PII", () => {
    const snapshot = data(); snapshot.external_maintenance.rows[0].customer_profile_id = "profile-a";
    expect(() => validateCustomerDirectorySnapshot(snapshot, "2.1")).toThrow(/Unsupported customer link/);
    const isolated = { external_maintenance: { rows: [{ customerProfileId: "secret-profile", customerName: "PII-NAME" }] } };
    expect(() => validateCustomerDirectorySnapshot(isolated, "2.0")).toThrow(/profile table/);
    try { validateCustomerDirectorySnapshot(isolated, "2.0"); } catch (error) { expect(String(error)).not.toMatch(/secret-profile|PII-NAME/); }
  });
  it("retains old-generation unclaimed repairs but never promotes them from profiled debts", () => {
    const snapshot = data(); delete snapshot.external_maintenance.rows[0].customerProfileId;
    snapshot.debts.rows[0].customerProfileId = null;
    expect(() => validateCustomerDirectorySnapshot(snapshot, "2.1")).not.toThrow();
    expect(() => validateCustomerDirectoryRestoreTarget(snapshot, directoryColumns)).not.toThrow();
    snapshot.debts.rows[0].customerProfileId = "profile-a";
    expect(() => validateCustomerDirectorySnapshot(snapshot, "2.1")).toThrow(/linked debt ownership/);
    expect(() => validateCustomerDirectorySnapshot({ external_maintenance: { rows: [{ id: "legacy", linkedDebtId: "legacy-debt" }] } }, undefined)).not.toThrow();
  });
  it.each(["orphan", "cross-store"])("refuses %s debt links in directory-era repairs even when repair ownership predates the column", problem => {
    const snapshot = data(); delete snapshot.external_maintenance.rows[0].customerProfileId;
    snapshot.debts.rows[0].customerProfileId = null;
    if (problem === "orphan") snapshot.external_maintenance.rows[0].linkedDebtId = "absent";
    else snapshot.debts.rows[0].storeId = "store-b";
    expect(() => validateCustomerDirectorySnapshot(snapshot, "2.1")).toThrow(/linked debt ownership/);
  });
  it("checks encrypted envelopes before opening any restore connection", async () => {
    const snapshot = data(); snapshot.external_maintenance.rows[0].linkedDebtId = "orphan";
    expect(() => validateBackupForRestore(envelope(snapshot))).toThrow(/linked debt ownership/);
    await expect(runFullRestoreDrill(envelope(snapshot))).rejects.toThrow(/linked debt ownership/);
    expect(h.pool.getConnection).not.toHaveBeenCalled();
  });
});

describe("maintenance backup physical generations", () => {
  it("detects the installed link with gates OFF and rejects a link without its directory", async () => {
    expect(assessExternalMaintenanceProfileBackupShape(directoryColumns, true)).toBe(false);
    expect(assessExternalMaintenanceProfileBackupShape(installedColumns, true)).toBe(true);
    expect(() => assessExternalMaintenanceProfileBackupShape(installedColumns, false)).toThrow(/incomplete/);
    await expect(readCustomerDirectoryBackupShape({ execute: async () => [installedColumns, []] }, false))
      .resolves.toMatchObject({ installed: true, externalMaintenanceInstalled: true });
  });
  it("refuses omitted repair tables, old repair rows on new targets and new rows on old targets", () => {
    const missing = data(); delete missing.external_maintenance;
    expect(() => validateCustomerDirectoryRestoreTarget(missing, installedColumns)).toThrow(/companion/);
    const legacy = data(); delete legacy.external_maintenance.rows[0].customerProfileId;
    expect(() => validateCustomerDirectoryRestoreTarget(legacy, installedColumns)).toThrow(/omitted ownership/);
    expect(() => validateCustomerDirectoryRestoreTarget(data(), directoryColumns)).toThrow(/match the external maintenance/);
    expect(() => validateCustomerDirectoryRestoreTarget(data(), installedColumns)).not.toThrow();
  });
  it("preflights generation mismatch before target deletes or transactions", async () => {
    const snapshot = data(); delete snapshot.external_maintenance.rows[0].customerProfileId; snapshot.debts.rows[0].customerProfileId = null;
    h.connection.query.mockImplementation(async (statement: string) => statement === "SELECT DATABASE() AS database_name"
      ? [[{ database_name: "target_fixture" }]] : statement.includes("information_schema.columns") ? [installedColumns] : [[]]);
    await expect(runFullRestoreDrill(envelope(snapshot))).rejects.toThrow(/omitted ownership/);
    expect(h.connection.beginTransaction).not.toHaveBeenCalled();
    expect(h.connection.query.mock.calls.some(([statement]) => /^(DELETE|INSERT) /.test(String(statement)))).toBe(false);
  });
  it("restores repair profile and linked debt into physical columns in the same transaction", async () => {
    const physical = [
      { tableName: "stores", columnName: "id", nullable: "NO" },
      ...Object.values(getTableColumns(storeCustomers)).map(column => ({ tableName: "store_customers", columnName: column.name, nullable: column.notNull ? "NO" : "YES" })),
      ...["sales", "debts", "external_maintenance"].flatMap(tableName => ["id", "store_id", "customer_profile_id", ...(tableName === "external_maintenance" ? ["linked_debt_id"] : [])]
        .map(columnName => ({ tableName, columnName, nullable: "YES" }))),
    ];
    h.connection.query.mockImplementation(async (statement: string) => statement === "SELECT DATABASE() AS database_name"
      ? [[{ database_name: "target_fixture" }]] : statement.includes("information_schema.columns") ? [physical]
        : statement === "SHOW TABLES LIKE ?" ? [[{ name: "fixture" }]] : [[]]);
    await expect(runFullRestoreDrill(envelope())).resolves.toMatchObject({ status: "passed", totalRows: 6 });
    const insert = h.connection.query.mock.calls.find(([statement]) => String(statement).startsWith("INSERT INTO `external_maintenance`"));
    expect(insert?.[0]).toContain("`customer_profile_id`");
    expect(insert?.[0]).toContain("`linked_debt_id`");
    expect(insert?.[1]).toEqual(["repair-a", "store-a", "profile-a", "debt-a"]);
    expect(h.connection.commit).toHaveBeenCalledOnce();
  });
  it.each(["customerProfileId", "customer_profile_id"])("keeps portable repair links unsupported, even explicit NULL: %s", key => {
    for (const id of ["foreign-profile", null]) expect(() => assertPortableCustomerDirectoryPayload({ data: { externalMaintenance: [{ [key]: id }] } })).toThrow(/cannot preserve/);
  });
});
