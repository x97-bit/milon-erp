import { beforeEach, describe, expect, it, vi } from "vitest";
import { getTableColumns, getTableName } from "drizzle-orm";
import * as schema from "../drizzle/schema";
import { readdirSync, readFileSync } from "node:fs";
const h = vi.hoisted(() => ({ queue: [] as any[], query: vi.fn(), commit: vi.fn(), rollback: vi.fn(), release: vi.fn(), select: vi.fn(), insert: vi.fn(), update: vi.fn(), remove: vi.fn(), values: vi.fn(), selected: [] as string[] }));
vi.mock("./db", async () => ({ schema: await import("../drizzle/schema"), db: { transaction: async (callback: any) => callback({ ...h, delete: h.remove }), select: h.select, insert: h.insert, update: h.update, delete: h.remove }, pool: { getConnection: async () => h } }));
vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: vi.fn() }));
vi.mock("./auth", () => ({ logAuditEvent: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: () => ({ select: () => ({ from: async (table: any) => { h.selected.push(getTableName(table)); return []; } }) }) }));
import { REM24_BACKUP_GROUPS, REM24_BACKUP_TABLES, installedRem24BackupTables, validateRem24Snapshot } from "./backupRem24";
import { TABLES_TO_BACKUP, backupCatalogForInstalledSchema, collectConsistentBackupSnapshot } from "./scheduledBackup";
import { validateCoreRestoreSnapshot, restoreManifest } from "./backupRestoreValidation";
import { trashRouter } from "./backupRouter";
const columns = (tables: Record<string, any>) => Object.entries(tables).flatMap(([tableName, table]) => Object.values(getTableColumns(table)).map(column => ({ tableName, columnName: column.name })));
const full = (table: any, fields: any) => ({ ...Object.fromEntries(Object.entries(getTableColumns(table)).map(([key, column]) => [key, !column.notNull ? null : column.dataType === "date" ? "2026-12-01T00:00:00.000Z" : column.dataType === "number" ? 0 : "synthetic"])), ...fields });
beforeEach(() => {
  vi.clearAllMocks(); h.queue = []; h.selected = [];
  h.query.mockImplementation(async (sql: string) => sql.includes("information_schema.tables") ? [Object.keys(REM24_BACKUP_TABLES).map(name => ({ name })), []] : sql.includes("information_schema.columns") ? [columns(REM24_BACKUP_TABLES), []] : [[], []]);
  h.select.mockImplementation(() => { const chain: any = {}; for (const key of ["from", "where", "for", "limit"]) chain[key] = () => chain; chain.then = (resolve: any, reject: any) => Promise.resolve(h.queue.shift() || []).then(resolve, reject); return chain; });
  h.values.mockResolvedValue({}); h.insert.mockReturnValue({ values: h.values }); h.update.mockReturnValue({ set: () => ({ where: async () => ({}) }) }); h.remove.mockReturnValue({ where: async () => ({}) });
});
describe("rem24 backup bridge", () => {
  it("registers every standalone rem24 table and config schema glob", () => {
    for (const file of readdirSync(new URL("../drizzle", import.meta.url)).filter(name => /^rem24.*\.ts$/.test(name))) {
      const source = readFileSync(new URL(`../drizzle/${file}`, import.meta.url), "utf8");
      for (const match of source.matchAll(/mysqlTable\(["']([^"']+)/g)) expect(TABLES_TO_BACKUP[match[1]]).toBeDefined();
    }
    expect(readFileSync(new URL("../drizzle.config.ts", import.meta.url), "utf8")).toContain("./drizzle/rem24*.ts");
  });
  it("omits absent optional generations but retains all physically installed tables", () => {
    expect(installedRem24BackupTables([], []).size).toBe(0);
    const catalog = backupCatalogForInstalledSchema(Object.keys(REM24_BACKUP_TABLES), false, {}, columns(REM24_BACKUP_TABLES));
    for (const [name, table] of Object.entries(REM24_BACKUP_TABLES)) expect(catalog[name]).toBe(table);
  });
  it.each(REM24_BACKUP_GROUPS.map(group => [Object.keys(group)[0], group] as const))("rejects partial tables/columns in generation %s", (name, group) => {
    expect(() => installedRem24BackupTables([name], [])).toThrow("incomplete");
    if (Object.keys(group).length > 1) expect(() => validateRem24Snapshot({ [name]: { rows: [] } })).toThrow("incomplete");
  });
  it("collects all retained tables under the same read-only transaction", async () => {
    const data = await collectConsistentBackupSnapshot();
    for (const name of Object.keys(REM24_BACKUP_TABLES)) { expect(h.selected).toContain(name); expect(data[name]).toEqual({ count: 0, rows: [] }); }
    expect(h.query).toHaveBeenCalledWith("START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY"); expect(h.commit).toHaveBeenCalledOnce();
    expect(restoreManifest(data, []).requiredTables).toEqual(Object.keys(REM24_BACKUP_TABLES).sort());
  });
  it("rejects missing and foreign-store supplier opening evidence", () => {
    const row = full(REM24_BACKUP_TABLES.xm_supplier_opening_proofs, { id: "proof", storeId: "a", supplierId: "s" });
    const data = { xm_supplier_opening_proofs: { rows: [row] }, suppliers: { rows: [{ id: "s", storeId: "b" }] } };
    expect(() => validateRem24Snapshot(data)).toThrow("supplierId/store"); data.suppliers.rows[0].storeId = "a";
    expect(() => validateRem24Snapshot(data)).not.toThrow();
  });
  it("validates new primary keys and unique supplier scope before restore", () => {
    const row = full(REM24_BACKUP_TABLES.xm_supplier_opening_proofs, { id: "proof", storeId: "a", supplierId: "s" });
    const data: any = { stores: { rows: [full(schema.stores, { id: "a" })] }, suppliers: { rows: [full(schema.suppliers, { id: "s", storeId: "a" })] }, xm_supplier_opening_proofs: { rows: [row, { ...row, id: "proof2" }] } };
    expect(() => validateCoreRestoreSnapshot(data, TABLES_TO_BACKUP)).toThrow("unique");
  });
});
const restore = (relatedData: any = null) => {
  h.queue.push([{ id: "trash", originalId: "maint", itemType: "maintenance", itemData: JSON.stringify({ id: "maint", purchaseId: "purchase", status: "pending" }), relatedData: relatedData === null ? null : JSON.stringify(relatedData) }]);
  return (trashRouter as any)._def.procedures.restore._def.resolver({ ctx: { user: { storeId: "a", userId: "owner" } }, input: { trashId: "trash", userId: "ignored" } });
};
describe("maintenance trash does not replay cancellation", () => {
  it("rejects the retained cancelled PK with no writes or trash deletion", async () => {
    const result = restore({ parts: [{ id: "part" }] }); h.queue.push([{ id: "maint", storeId: "a", status: "cancelled" }]);
    await expect(result).rejects.toMatchObject({ code: "CONFLICT" }); expect(h.insert).not.toHaveBeenCalled(); expect(h.update).not.toHaveBeenCalled(); expect(h.remove).not.toHaveBeenCalled();
  });
  it("rejects archived parts even if the original row is absent", async () => {
    await expect(restore({ parts: [{ id: "part" }] })).rejects.toMatchObject({ code: "CONFLICT" }); expect(h.insert).not.toHaveBeenCalled(); expect(h.remove).not.toHaveBeenCalled();
  });
  it("preserves validated legacy restore without duplicating parts", async () => {
    const result = restore({ parts: [] }); h.queue.push([], [{ id: "purchase", storeId: "a", status: "pending_maintenance" }], []);
    await expect(result).resolves.toMatchObject({ success: true }); expect(h.insert).toHaveBeenCalledOnce(); expect(h.insert).toHaveBeenCalledWith(schema.maintenance); expect(h.values).toHaveBeenCalledWith(expect.objectContaining({ id: "maint", storeId: "a" })); expect(h.remove).toHaveBeenCalledOnce(); expect(h.remove).toHaveBeenCalledWith(schema.trash);
  });
});
