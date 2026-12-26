import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fixtures = vi.hoisted(() => {
  const query = vi.fn();
  const connection = { query, beginTransaction: vi.fn(), commit: vi.fn(), rollback: vi.fn(), release: vi.fn() };
  const pool = { getConnection: vi.fn().mockResolvedValue(connection), end: vi.fn() };
  return { connection, pool, data: {} as Record<string, { count: number; rows: Record<string, unknown>[] }>,
    columns: null as null | Array<{ tableName: string; columnName: string; nullable: string }>,
    persisted: {} as Record<string, Record<string, unknown>[]>, failInsert: false };
});
vi.mock("mysql2/promise", () => ({ default: { createPool: vi.fn(() => fixtures.pool) } }));
vi.mock("./db", () => ({ db: {}, pool: {} }));

import { encrypt } from "./utils/encryption";
import { backupCatalogForInstalledSchema, formatRestoreDrillFailure, runFullRestoreDrill, TABLES_TO_BACKUP } from "./scheduledBackup";
import { getTableColumns } from "drizzle-orm";

const date = "2026-10-02T11:12:13.000Z";
const coreCatalog = backupCatalogForInstalledSchema([], false, {});
const coreTableCount = Object.keys(coreCatalog).length;

// Model complete legacy rows, not a partial projection that validation must reject.
// Overrides come first so the original conversion checks retain their explicit values.
const fullRow = (name: string, overrides: Record<string, unknown>, profiled = false): Record<string, unknown> => {
  const table = TABLES_TO_BACKUP[name];
  const definitions = { ...getTableColumns(table), ...(profiled && table.customerProfileId ? { customerProfileId: table.customerProfileId } : {}) };
  const defaults = Object.fromEntries(Object.entries(definitions).filter(([key]) => profiled || key !== "customerProfileId").map(([key, column]) => [key,
    !column.notNull ? null : column.dataType === "date" ? date :
    column.dataType === "number" ? typeof column.default === "number" ? column.default : 0 :
    column.dataType === "boolean" ? typeof column.default === "boolean" ? column.default : false :
    typeof column.default === "string" ? column.default : `${overrides.id || name}-${key}`]));
  return { ...overrides, ...defaults, ...overrides };
};
const envelope = (rows: Record<string, Record<string, unknown>[]>, version = "2.0") => {
  fixtures.data = Object.fromEntries(Object.keys(coreCatalog).map(name => [name, { count: 0, rows: [] }]));
  for (const [name, values] of Object.entries(rows)) fixtures.data[name] = { count: values.length, rows: values };
  return encrypt(JSON.stringify({
    metadata: { version, encryption: "aes-256-gcm", tables: Object.keys(fixtures.data).length,
      totalRows: Object.values(fixtures.data).reduce((sum, table) => sum + table.count, 0) },
    data: fixtures.data,
  }));
};
const inventoryRow = (createdAt: unknown) => fullRow("inventory", { id: "synthetic-id", createdAt, storeId: "synthetic-store" });
const payload = (createdAt: unknown) => envelope({
  stores: [fullRow("stores", { id: "synthetic-store" })], inventory: [inventoryRow(createdAt)],
});
const targetColumns = () => Object.keys(fixtures.data).flatMap(name => {
  const table = TABLES_TO_BACKUP[name];
  const profiled = Object.hasOwn(fixtures.data, "store_customers") && ["sales", "debts"].includes(name);
  const definitions = { ...getTableColumns(table), ...(profiled && table.customerProfileId ? { customerProfileId: table.customerProfileId } : {}) };
  return Object.entries(definitions).filter(([key]) => profiled || key !== "customerProfileId").map(([, column]) => ({
    tableName: name, columnName: column.name, nullable: column.notNull ? "NO" : "YES",
  }));
});
const restoredValues = (name: string, row: Record<string, unknown>) => {
  const table = TABLES_TO_BACKUP[name];
  const definitions = { ...getTableColumns(table), ...(table.customerProfileId ? { customerProfileId: table.customerProfileId } : {}) };
  return Object.entries(row).map(([key, value]) => value === null ? null : definitions[key].dataType === "date" ? new Date(value as string) :
    definitions[key].dataType === "json" ? JSON.stringify(value) : value);
};

describe("encrypted backup restoration", () => {
  const original = { ...process.env };
  beforeEach(() => {
    process.env.JWT_SECRET = "synthetic-backup-test-key";
    process.env.DATABASE_URL = "mysql://test@127.0.0.1/milon_source_test";
    process.env.BACKUP_RESTORE_DRILL_DATABASE_URL = "mysql://test@127.0.0.1/milon_target_test";
    vi.clearAllMocks();
    fixtures.data = {}; fixtures.columns = null; fixtures.persisted = {}; fixtures.failInsert = false;
    fixtures.connection.query.mockImplementation(async (sql: string, values?: unknown[]) => {
      if (sql === "SELECT DATABASE() AS database_name") return [[{ database_name: "milon_target_test" }], []];
      if (sql === "SHOW TABLES LIKE ?") return [Object.hasOwn(fixtures.data, String(values?.[0])) ? [{ name: values?.[0] }] : [], []];
      if (sql.includes("FROM information_schema.columns")) return [fixtures.columns ?? targetColumns(), []];
      const deletion = sql.match(/^DELETE FROM `([^`]+)`/);
      if (deletion) { fixtures.persisted[deletion[1]] = []; return [[], []]; }
      const insertion = sql.match(/^INSERT INTO `([^`]+)` \((.*?)\) VALUES/);
      if (insertion) {
        if (fixtures.failInsert) throw new Error("synthetic insert failed");
        const name = insertion[1], table = TABLES_TO_BACKUP[name];
        const definitions = { ...getTableColumns(table), ...(table.customerProfileId ? { customerProfileId: table.customerProfileId } : {}) };
        const properties = new Map(Object.entries(definitions).map(([property, column]) => [column.name, property]));
        const fields = insertion[2].split(", ").map(column => column.slice(1, -1));
        for (let offset = 0; offset < values!.length; offset += fields.length) {
          fixtures.persisted[name].push(Object.fromEntries(fields.map((field, index) => [properties.get(field)!, values![offset + index]])));
        }
        return [[], []];
      }
      const selection = sql.match(/^SELECT .* FROM `([^`]+)`$/);
      if (selection) return [structuredClone(fixtures.persisted[selection[1]] || []), []];
      return [[], []];
    });
  });
  afterEach(() => { process.env = { ...original }; });

  it.each(["renewal_requests", "renewal_request_events"])("rejects an envelope containing only %s before opening a connection", async name => {
    const incomplete = encrypt(JSON.stringify({ metadata: { encryption: "aes-256-gcm", tables: 1, totalRows: 0 }, data: { [name]: { count: 0, rows: [] } } }));
    await expect(runFullRestoreDrill(incomplete)).rejects.toThrow(/requests and receipts together/);
    expect(fixtures.pool.getConnection).not.toHaveBeenCalled();
  });

  it("does not mix a legacy snapshot with newer tracked requests on the drill target", async () => {
    const encrypted = payload(date);
    fixtures.columns = [...targetColumns(), ...["renewal_requests", "renewal_request_events"].map(tableName => ({ tableName, columnName: "id", nullable: "NO" }))];
    await expect(runFullRestoreDrill(encrypted)).rejects.toThrow(/must match the renewal request schema/);
    expect(fixtures.connection.beginTransaction).not.toHaveBeenCalled();
    expect(fixtures.connection.query.mock.calls.some(([statement]) => String(statement).startsWith("DELETE FROM"))).toBe(false);
  });

  it("restores an ISO timestamp as a UTC Date inside one transaction", async () => {
    await expect(runFullRestoreDrill(payload(date))).resolves.toMatchObject({ status: "passed", totalRows: 2 });
    const insert = fixtures.connection.query.mock.calls.find(([sql]) => String(sql).startsWith("INSERT INTO `inventory`"));
    expect(insert?.[1]).toEqual(["synthetic-id", new Date(date), ...Object.values(inventoryRow(date)).slice(2)]);
    expect(fixtures.connection.query).toHaveBeenCalledWith("SET time_zone = '+00:00'");
    expect(fixtures.connection.beginTransaction).toHaveBeenCalledOnce();
    expect(fixtures.connection.commit).toHaveBeenCalledOnce();
    expect(fixtures.connection.rollback).not.toHaveBeenCalled();
    expect(fixtures.connection.release).toHaveBeenCalledOnce();
    expect(fixtures.connection.query.mock.calls.filter(([sql]) => /^SELECT .* FROM `[^`]+`$/.test(String(sql)))).toHaveLength(coreTableCount);
    expect(fixtures.connection.query.mock.calls.filter(([sql]) => /^SELECT 1 FROM `[^`]+` LIMIT 1 FOR UPDATE$/.test(String(sql)))).toHaveLength(coreTableCount);
  });

  it("restores JSON columns (attendance weekend days) as JSON text, not as expanded value lists", async () => {
    const attendance = fullRow("attendance_settings", { storeId: "synthetic-store", weekendDays: [5], lat: 33.3, createdAt: 1, updatedAt: 2 });
    const jsonPayload = envelope({ stores: [fullRow("stores", { id: "synthetic-store" })], attendance_settings: [attendance] });
    await expect(runFullRestoreDrill(jsonPayload)).resolves.toMatchObject({ status: "passed", totalRows: 2 });
    const insert = fixtures.connection.query.mock.calls.find(([sql]) => String(sql).startsWith("INSERT INTO `attendance_settings`"));
    expect(insert?.[1]).toEqual(["synthetic-store", "[5]", 33.3, 1, 2, ...Object.values(attendance).slice(5)]);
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
    const encrypted = payload(null);
    fixtures.columns = targetColumns().map(c => ({ ...c, nullable: c.tableName === "inventory" && c.columnName === "created_at" ? "YES" : c.nullable }));
    await expect(runFullRestoreDrill(encrypted)).resolves.toMatchObject({ status: "passed" });
  });

  it("omits customer or SQL values from stored and logged MySQL restore errors", () => {
    const error = Object.assign(new Error("Duplicate entry private-customer@example.com; INSERT INTO users ..."), { code: "ER_DUP_ENTRY" });
    expect(formatRestoreDrillFailure(error)).toBe("Restore drill failed (ER_DUP_ENTRY)");
    expect(formatRestoreDrillFailure(new Error("Restore target requires a value for sales.store_id; source snapshot contains a legacy NULL")))
      .toBe("Restore target schema rejects legacy NULL values in the backup");
  });

  it("rolls back all target deletes if any insert fails", async () => {
    fixtures.failInsert = true;
    await expect(runFullRestoreDrill(payload(date))).rejects.toThrow("synthetic insert failed");
    expect(fixtures.connection.query.mock.calls.some(([sql]) => String(sql).startsWith("DELETE FROM"))).toBe(true);
    expect(fixtures.connection.rollback).toHaveBeenCalledOnce();
    expect(fixtures.connection.commit).not.toHaveBeenCalled();
    expect(fixtures.connection.query).toHaveBeenCalledWith("SET FOREIGN_KEY_CHECKS = 1");
  });

  it("restores directory profiles and same-store sale/debt links together in one transaction", async () => {
    const profile = { id: "profile-a", storeId: "store-a", name: "Synthetic", nameKey: "synthetic", phone: null,
      phoneKey: null, publicCode: "profile-code-a", note: null, requestKeyHash: "a".repeat(64), payloadHash: "b".repeat(64), createdAt: date };
    const sale = fullRow("sales", { id: "sale-a", storeId: "store-a", customerProfileId: "profile-a", saleType: "cash",
      totalPriceDinar: 0, totalPriceUSD: 0, subtotalDinar: 0, discountAmount: 0 }, true);
    const debt = fullRow("debts", { id: "debt-a", storeId: "store-a", customerProfileId: "profile-a" }, true);
    const directoryPayload = envelope({
      stores: [fullRow("stores", { id: "store-a" })], store_customers: [profile], sales: [sale], debts: [debt],
      inventory: [fullRow("inventory", { id: "inventory-a", storeId: "store-a" })],
      sale_items: [fullRow("sale_items", { id: "line-a", storeId: "store-a", saleId: "sale-a", inventoryId: "inventory-a", priceDinar: 0, priceUSD: 0 })],
    }, "2.1");
    await expect(runFullRestoreDrill(directoryPayload)).resolves.toMatchObject({ status: "passed", tableCount: coreTableCount + 1, totalRows: 6 });
    const profileInsert = fixtures.connection.query.mock.calls.find(([statement]) => String(statement).startsWith("INSERT INTO `store_customers`"));
    expect(profileInsert?.[1]).toContain("profile-a");
    expect(profileInsert?.[1]).toContainEqual(new Date(date));
    for (const table of ["sales", "debts"]) {
      expect(fixtures.connection.query.mock.calls.find(([statement]) => String(statement).startsWith(`INSERT INTO \`${table}\``))?.[1])
        .toEqual([`${table === "sales" ? "sale" : "debt"}-a`, "store-a", "profile-a", ...restoredValues(table, table === "sales" ? sale : debt).slice(3)]);
    }
    expect(fixtures.connection.commit).toHaveBeenCalledOnce();
  });

  it("refuses an installed-directory target for a legacy snapshot before deletes or a transaction", async () => {
    const encrypted = payload(date);
    fixtures.columns = [...targetColumns(),
      { tableName: "store_customers", columnName: "id", nullable: "NO" },
      ...["sales", "debts"].map(tableName => ({ tableName, columnName: "customer_profile_id", nullable: "YES" })),
    ];
    await expect(runFullRestoreDrill(encrypted)).rejects.toThrow(/must match the customer directory schema/);
    expect(fixtures.connection.beginTransaction).not.toHaveBeenCalled();
    expect(fixtures.connection.query.mock.calls.some(([statement]) => /^(DELETE|INSERT) /.test(String(statement)))).toBe(false);
  });
});
