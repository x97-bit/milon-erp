import { beforeEach, describe, expect, it, vi } from "vitest";
import { getTableName } from "drizzle-orm";
const h = vi.hoisted(() => ({ query: vi.fn(), commit: vi.fn(), rollback: vi.fn(), release: vi.fn(), selected: [] as string[], missing: false }));
vi.mock("./db", () => ({ db: {}, pool: { getConnection: async () => h } }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: () => ({ select: () => ({ from: async (table: any) => { const name = getTableName(table); h.selected.push(name); if (name === "xm_operation_receipts" && h.missing) throw Error("synthetic missing receipt table"); return []; } }) }) }));
import { backupCatalogForInstalledSchema, collectConsistentBackupSnapshot } from "./scheduledBackup";
import { expectedSchema } from "./schemaCompleteness";
beforeEach(() => { vi.clearAllMocks(); vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "0"); vi.stubEnv("MILON_CUSTOMER_WORKFLOW_ENABLED", "0"); vi.stubEnv("MILON_UNIFIED_PARTIES", "0"); h.selected = []; h.missing = false; h.query.mockResolvedValue([[], []]); });
describe("complete scheduled backup collector includes durable receipts", () => {
  it("reads receipts with all core tables in one explicit consistent read-only snapshot", async () => { const snapshot = await collectConsistentBackupSnapshot(); expect(snapshot.xm_operation_receipts).toEqual({ count: 0, rows: [] }); expect(h.selected).toContain("xm_operation_receipts"); expect(h.query).toHaveBeenCalledWith("START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY"); expect(h.commit).toHaveBeenCalledOnce(); expect(h.rollback).not.toHaveBeenCalled(); expect(h.release).toHaveBeenCalledOnce(); });
  it("fails closed if the operation receipt table is missing", async () => { h.missing = true; await expect(collectConsistentBackupSnapshot()).rejects.toThrow('Could not export table "xm_operation_receipts"'); expect(h.commit).not.toHaveBeenCalled(); expect(h.rollback).toHaveBeenCalledOnce(); expect(h.release).toHaveBeenCalledOnce(); });
  it("uses a core catalog shared with readiness, excluding only explicit optional generations", () => { const names = Object.keys(backupCatalogForInstalledSchema([], false, {})); const schema = new Set(expectedSchema().map(table => table.name)); expect(names.filter(name => !schema.has(name))).toEqual([]); expect(names).toContain("xm_operation_receipts"); expect(names).toContain("debts"); });
  it("rejects partial retained parties and explicit enabled/read parties absent from schema", () => { expect(() => backupCatalogForInstalledSchema(["xm_parties"], false, {})).toThrow("incomplete"); for (const value of ["1", "read"]) expect(() => backupCatalogForInstalledSchema([], false, { MILON_UNIFIED_PARTIES: value })).toThrow("incomplete"); });
});
