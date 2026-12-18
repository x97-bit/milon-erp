import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fixtures = vi.hoisted(() => {
  const query = vi.fn();
  const connection = { query, beginTransaction: vi.fn(), commit: vi.fn(), rollback: vi.fn(), release: vi.fn() };
  const pool = { getConnection: vi.fn().mockResolvedValue(connection), end: vi.fn() };
  return { connection, pool };
});
vi.mock("mysql2/promise", () => ({ default: { createPool: vi.fn(() => fixtures.pool) } }));
vi.mock("./db", () => ({ db: {}, pool: {} }));

import { encrypt } from "./utils/encryption";
import { formatRestoreDrillFailure, runFullRestoreDrill } from "./scheduledBackup";
import { getTableColumns } from "drizzle-orm";
import { storeCustomers } from "../drizzle/customerDirectorySchema";

const date = "2026-10-02T11:12:13.000Z";
const payload = (createdAt: unknown) => encrypt(JSON.stringify({
  metadata: { encryption: "aes-256-gcm", tables: 1, totalRows: 1 },
  data: { inventory: { count: 1, rows: [{ id: "synthetic-id", createdAt }] } },
}));
const targetColumns = [
  { tableName: "inventory", columnName: "id", nullable: "NO" },
  { tableName: "inventory", columnName: "created_at", nullable: "NO" },
];

describe("encrypted backup restoration", () => {
  const original = { ...process.env };
  beforeEach(() => {
    process.env.JWT_SECRET = "synthetic-backup-test-key";
    process.env.DATABASE_URL = "mysql://test@127.0.0.1/milon_source_test";
    process.env.BACKUP_RESTORE_DRILL_DATABASE_URL = "mysql://test@127.0.0.1/milon_target_test";
    vi.clearAllMocks();
    fixtures.connection.query.mockImplementation((sql: string) => {
      if (sql === "SELECT DATABASE() AS database_name") return Promise.resolve([[{ database_name: "milon_target_test" }]]);
      if (sql === "SHOW TABLES LIKE ?") return Promise.resolve([[{ name: "inventory" }]]);
      if (sql.includes("FROM information_schema.columns")) return Promise.resolve([targetColumns]);
      return Promise.resolve([[]]);
    });
  });
  afterEach(() => { process.env = { ...original }; });

  it.each(["renewal_requests", "renewal_request_events"])("rejects an envelope containing only %s before opening a connection", async name => {
    const incomplete = encrypt(JSON.stringify({ metadata: { encryption: "aes-256-gcm", tables: 1, totalRows: 0 }, data: { [name]: { count: 0, rows: [] } } }));
    await expect(runFullRestoreDrill(incomplete)).rejects.toThrow(/requests and receipts together/);
    expect(fixtures.pool.getConnection).not.toHaveBeenCalled();
  });

  it("does not mix a legacy snapshot with newer tracked requests on the drill target", async () => {
    fixtures.connection.query.mockImplementation((statement: string) => {
      if (statement === "SELECT DATABASE() AS database_name") return Promise.resolve([[{ database_name: "milon_target_test" }]]);
      if (statement.includes("FROM information_schema.columns")) return Promise.resolve([[...targetColumns, ...["renewal_requests", "renewal_request_events"].map(tableName => ({ tableName, columnName: "id", nullable: "NO" }))]]);
      return Promise.resolve([[]]);
    });
    await expect(runFullRestoreDrill(payload(date))).rejects.toThrow(/must match the renewal request schema/);
    expect(fixtures.connection.beginTransaction).not.toHaveBeenCalled();
    expect(fixtures.connection.query.mock.calls.some(([statement]) => String(statement).startsWith("DELETE FROM"))).toBe(false);
  });

  it("restores an ISO timestamp as a UTC Date inside one transaction", async () => {
    await expect(runFullRestoreDrill(payload(date))).resolves.toMatchObject({ status: "passed", totalRows: 1 });
    const insert = fixtures.connection.query.mock.calls.find(([sql]) => String(sql).startsWith("INSERT INTO `inventory`"));
    expect(insert?.[1]).toEqual(["synthetic-id", new Date(date)]);
    expect(fixtures.connection.query).toHaveBeenCalledWith("SET time_zone = '+00:00'");
    expect(fixtures.connection.beginTransaction).toHaveBeenCalledOnce();
    expect(fixtures.connection.commit).toHaveBeenCalledOnce();
    expect(fixtures.connection.rollback).not.toHaveBeenCalled();
    expect(fixtures.connection.release).toHaveBeenCalledOnce();
  });

  it("restores JSON columns (attendance weekend days) as JSON text, not as expanded value lists", async () => {
    const jsonPayload = encrypt(JSON.stringify({
      metadata: { encryption: "aes-256-gcm", tables: 1, totalRows: 1 },
      data: { attendance_settings: { count: 1, rows: [{ storeId: "synthetic-store", weekendDays: [5], lat: 33.3, createdAt: 1, updatedAt: 2 }] } },
    }));
    fixtures.connection.query.mockImplementation((sql: string) => {
      if (sql === "SELECT DATABASE() AS database_name") return Promise.resolve([[{ database_name: "milon_target_test" }]]);
      if (sql === "SHOW TABLES LIKE ?") return Promise.resolve([[{ name: "attendance_settings" }]]);
      if (sql.includes("FROM information_schema.columns")) return Promise.resolve([[
        { tableName: "attendance_settings", columnName: "store_id", nullable: "NO" },
        { tableName: "attendance_settings", columnName: "weekend_days", nullable: "YES" },
        { tableName: "attendance_settings", columnName: "lat", nullable: "YES" },
        { tableName: "attendance_settings", columnName: "created_at", nullable: "NO" },
        { tableName: "attendance_settings", columnName: "updated_at", nullable: "NO" },
      ]]);
      return Promise.resolve([[]]);
    });
    await expect(runFullRestoreDrill(jsonPayload)).resolves.toMatchObject({ status: "passed", totalRows: 1 });
    const insert = fixtures.connection.query.mock.calls.find(([sql]) => String(sql).startsWith("INSERT INTO `attendance_settings`"));
    expect(insert?.[1]).toEqual(["synthetic-store", "[5]", 33.3, 1, 2]);
  });

  it("rejects malformed UTC dates during preflight, without deleting rows", async () => {
    await expect(runFullRestoreDrill(payload("2026-10-02T99:12:13.000Z"))).rejects.toThrow("invalid UTC date");
    expect(fixtures.connection.beginTransaction).not.toHaveBeenCalled();
    expect(fixtures.connection.query.mock.calls.some(([sql]) => String(sql).startsWith("DELETE FROM"))).toBe(false);
    expect(fixtures.pool.end).toHaveBeenCalledOnce();
  });

  it("rejects a legacy NULL against a required physical target column before writes", async () => {
    await expect(runFullRestoreDrill(payload(null))).rejects.toThrow("source snapshot contains a legacy NULL");
    expect(fixtures.connection.beginTransaction).not.toHaveBeenCalled();
    expect(fixtures.connection.query.mock.calls.some(([sql]) => String(sql).startsWith("DELETE FROM"))).toBe(false);
  });

  it("accepts a legacy NULL when the physical restore target permits it", async () => {
    fixtures.connection.query.mockImplementation((sql: string) => {
      if (sql === "SELECT DATABASE() AS database_name") return Promise.resolve([[{ database_name: "milon_target_test" }]]);
      if (sql === "SHOW TABLES LIKE ?") return Promise.resolve([[{ name: "inventory" }]]);
      if (sql.includes("FROM information_schema.columns")) return Promise.resolve([targetColumns.map(c => ({ ...c, nullable: c.columnName === "created_at" ? "YES" : c.nullable }))]);
      return Promise.resolve([[]]);
    });
    await expect(runFullRestoreDrill(payload(null))).resolves.toMatchObject({ status: "passed" });
  });

  it("omits customer or SQL values from stored and logged MySQL restore errors", () => {
    const error = Object.assign(new Error("Duplicate entry private-customer@example.com; INSERT INTO users ..."), { code: "ER_DUP_ENTRY" });
    expect(formatRestoreDrillFailure(error)).toBe("Restore drill failed (ER_DUP_ENTRY)");
    expect(formatRestoreDrillFailure(new Error("Restore target requires a value for sales.store_id; source snapshot contains a legacy NULL")))
      .toBe("Restore target schema rejects legacy NULL values in the backup");
  });

  it("rolls back all target deletes if any insert fails", async () => {
    fixtures.connection.query.mockImplementation((sql: string) => {
      if (sql === "SELECT DATABASE() AS database_name") return Promise.resolve([[{ database_name: "milon_target_test" }]]);
      if (sql === "SHOW TABLES LIKE ?") return Promise.resolve([[{ name: "inventory" }]]);
      if (sql.includes("FROM information_schema.columns")) return Promise.resolve([targetColumns]);
      if (sql.startsWith("INSERT INTO")) return Promise.reject(new Error("synthetic insert failed"));
      return Promise.resolve([[]]);
    });
    await expect(runFullRestoreDrill(payload(date))).rejects.toThrow("synthetic insert failed");
    expect(fixtures.connection.query.mock.calls.some(([sql]) => String(sql).startsWith("DELETE FROM"))).toBe(true);
    expect(fixtures.connection.rollback).toHaveBeenCalledOnce();
    expect(fixtures.connection.commit).not.toHaveBeenCalled();
    expect(fixtures.connection.query).toHaveBeenCalledWith("SET FOREIGN_KEY_CHECKS = 1");
  });

  it("restores directory profiles and same-store sale/debt links together in one transaction", async () => {
    const profile = { id: "profile-a", storeId: "store-a", name: "Synthetic", nameKey: "synthetic", phone: null,
      phoneKey: null, publicCode: "profile-code-a", note: null, requestKeyHash: "a".repeat(64), payloadHash: "b".repeat(64), createdAt: date };
    const directoryPayload = encrypt(JSON.stringify({ metadata: { version: "2.1", encryption: "aes-256-gcm", tables: 4, totalRows: 4 },
      data: {
        stores: { count: 1, rows: [{ id: "store-a" }] }, store_customers: { count: 1, rows: [profile] },
        sales: { count: 1, rows: [{ id: "sale-a", storeId: "store-a", customerProfileId: "profile-a" }] },
        debts: { count: 1, rows: [{ id: "debt-a", storeId: "store-a", customerProfileId: "profile-a" }] },
      },
    }));
    fixtures.connection.query.mockImplementation((statement: string) => {
      if (statement === "SELECT DATABASE() AS database_name") return Promise.resolve([[{ database_name: "milon_target_test" }]]);
      if (statement === "SHOW TABLES LIKE ?") return Promise.resolve([[{ name: "synthetic" }]]);
      if (statement.includes("FROM information_schema.columns")) return Promise.resolve([[
        { tableName: "stores", columnName: "id", nullable: "NO" },
        ...Object.values(getTableColumns(storeCustomers)).map(column => ({ tableName: "store_customers", columnName: column.name, nullable: column.notNull ? "NO" : "YES" })),
        ...["sales", "debts"].flatMap(tableName => ["id", "store_id", "customer_profile_id"].map(columnName => ({ tableName, columnName, nullable: columnName === "customer_profile_id" ? "YES" : "NO" }))),
      ]]);
      return Promise.resolve([[]]);
    });
    await expect(runFullRestoreDrill(directoryPayload)).resolves.toMatchObject({ status: "passed", tableCount: 4, totalRows: 4 });
    const profileInsert = fixtures.connection.query.mock.calls.find(([statement]) => String(statement).startsWith("INSERT INTO `store_customers`"));
    expect(profileInsert?.[1]).toContain("profile-a");
    expect(profileInsert?.[1]).toContainEqual(new Date(date));
    for (const table of ["sales", "debts"]) {
      expect(fixtures.connection.query.mock.calls.find(([statement]) => String(statement).startsWith(`INSERT INTO \`${table}\``))?.[1])
        .toEqual([`${table === "sales" ? "sale" : "debt"}-a`, "store-a", "profile-a"]);
    }
    expect(fixtures.connection.commit).toHaveBeenCalledOnce();
  });

  it("refuses an installed-directory target for a legacy snapshot before deletes or a transaction", async () => {
    fixtures.connection.query.mockImplementation((statement: string) => {
      if (statement === "SELECT DATABASE() AS database_name") return Promise.resolve([[{ database_name: "milon_target_test" }]]);
      if (statement.includes("FROM information_schema.columns")) return Promise.resolve([[...targetColumns,
        { tableName: "store_customers", columnName: "id", nullable: "NO" },
        ...["sales", "debts"].map(tableName => ({ tableName, columnName: "customer_profile_id", nullable: "YES" })),
      ]]);
      return Promise.resolve([[]]);
    });
    await expect(runFullRestoreDrill(payload(date))).rejects.toThrow(/must match the customer directory schema/);
    expect(fixtures.connection.beginTransaction).not.toHaveBeenCalled();
    expect(fixtures.connection.query.mock.calls.some(([statement]) => /^(DELETE|INSERT) /.test(String(statement)))).toBe(false);
  });
});
