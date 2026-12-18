import { beforeEach, describe, expect, it, vi } from "vitest";
import { initTRPC } from "@trpc/server";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { getTableColumns } from "drizzle-orm";
import { PARTY_BACKUP_TABLES } from "./backupPartyDirectory";

const h = vi.hoisted(() => ({
  columns: [] as Array<{ tableName: string; columnName: string }>,
  rows: new Map<string, any[]>(), selects: [] as Array<{ table: string; fields?: Record<string, unknown>; where?: any }>,
  inserted: [] as any[], deleted: [] as string[], transaction: vi.fn(), execute: vi.fn(),
  lock: vi.fn(async () => undefined), insertFailure: null as Error | null,
}));
vi.mock("./db", async () => {
  const schema = await import("../drizzle/schema");
  const { getTableName } = await import("drizzle-orm");
  const select = (fields?: Record<string, unknown>) => {
    const record: any = { fields }; h.selects.push(record);
    const chain: any = {};
    chain.from = (table: any) => { record.table = getTableName(table); return chain; };
    chain.where = (where: any) => { record.where = where; return chain; };
    for (const key of ["limit", "for", "orderBy"]) chain[key] = () => chain;
    chain.then = (resolve: any, reject: any) => {
      let rows = h.rows.get(record.table) || [];
      if (fields) rows = rows.map(row => Object.fromEntries(Object.keys(fields).map(key => [key, row[key]])));
      return Promise.resolve(rows).then(resolve, reject);
    };
    return chain;
  };
  const db: any = {
    select, execute: h.execute,
    insert: (table: any) => ({ values: async (values: any) => {
      if (h.insertFailure) throw h.insertFailure;
      h.inserted.push({ table: getTableName(table), values });
    } }),
    delete: (table: any) => ({ where: async () => { h.deleted.push(getTableName(table)); } }),
  };
  h.transaction.mockImplementation((callback: any) => callback(db)); db.transaction = h.transaction;
  return { db, schema };
});
vi.mock("./trpc", () => {
  const t = initTRPC.context<any>().create();
  return { router: t.router, protectedProcedure: t.procedure, adminProcedure: t.procedure };
});
vi.mock("./permissionMiddleware", () => ({ requirePermission: () => ({ next }: any) => next(), requireStoreAdmin: () => ({ next }: any) => next() }));
vi.mock("./middleware/trpcRateLimit", () => ({ bulkOperationRateLimit: ({ next }: any) => next(), exportRateLimit: ({ next }: any) => next() }));
vi.mock("./middleware/auditTrail", () => ({ auditBackupExport: ({ next }: any) => next(), auditBackupImport: ({ next }: any) => next() }));
vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: h.lock }));
vi.mock("./imeiGuard", () => ({ ACTIVE_INVENTORY_STATUSES: [], ACTIVE_PURCHASE_STATUSES: [], assertImeisAvailable: vi.fn(), assertImportedImeisAvailable: vi.fn(), collectImportedActiveImeis: () => [], normalizeImei: (v: any) => v }));
vi.mock("./auth", () => ({ logAuditEvent: vi.fn() }));
vi.mock("./inventoryTrashRestore", () => ({ restoreInventoryTrash: vi.fn() }));
vi.mock("./operationalAttribution", () => ({ resolveOperationalAttribution: vi.fn() }));

import { backupDataRouter } from "./backupRouter";
const ctx = { req: {}, res: {}, user: { userId: "synthetic-owner", storeId: "store-a", role: "store_admin" } };
const caller = () => backupDataRouter.createCaller(ctx as any);
const installed = () => { h.columns = [
  { tableName: "store_customers", columnName: "id" },
  { tableName: "sales", columnName: "customer_profile_id" },
  { tableName: "debts", columnName: "customer_profile_id" },
]; };
beforeEach(() => {
  delete process.env.MILON_CUSTOMER_DIRECTORY_ENABLED;
  h.columns = []; h.rows.clear(); h.selects.length = 0; h.inserted.length = 0; h.deleted.length = 0;
  h.transaction.mockClear(); h.lock.mockClear(); h.insertFailure = null;
  h.execute.mockReset().mockImplementation(async () => [h.columns, []]);
});

describe("portable customer directory route boundary", () => {
  it.each([
    { data: { storeCustomers: [] } }, { data: { store_customers: [] } },
    { data: { customer_profiles: [] } }, { data: { sales: [{ customerProfileId: "foreign-profile" }] } },
    { data: { debts: [{ customer_profile_id: "foreign-profile" }] } },
    { version: "2.1", data: {} }, { version: "future", data: {} },
    { data: { externalMaintenance: [{ customerProfileId: "foreign-profile" }] } },
    { data: { externalMaintenance: [{ customerProfileId: null }] } },
    { data: { externalMaintenance: [{ customer_profile_id: "foreign-profile" }] } },
  ])("rejects unsupported profiles, links and versions before opening a transaction", async payload => {
    await expect(caller().import({ ...payload, clearExisting: true } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(h.transaction).not.toHaveBeenCalled(); expect(h.inserted).toEqual([]); expect(h.deleted).toEqual([]);
  });
  it("refuses an old clear-existing file on an installed directory even with the gate OFF", async () => {
    installed();
    await expect(caller().import({ version: "2.0", data: { suppliers: [{ id: "supplier-a" }] }, clearExisting: true } as any))
      .rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.lock).toHaveBeenCalledWith("store-a", expect.anything());
    expect(h.inserted).toEqual([]); expect(h.deleted).toEqual([]);
  });
  it("refuses unverifiable or partial clear targets before writes", async () => {
    h.columns = [{ tableName: "sales", columnName: "customer_profile_id" }];
    await expect(caller().import({ data: {}, clearExisting: true })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    h.execute.mockResolvedValue({});
    await expect(caller().import({ data: {}, clearExisting: true })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.inserted).toEqual([]); expect(h.deleted).toEqual([]);
  });
  it("allows profile-free additive legacy import without deleting or relinking target profiles", async () => {
    installed();
    await expect(caller().import({ data: { sales: [{ id: "new-sale", customerName: "Synthetic" }] }, clearExisting: false })).resolves.toMatchObject({ success: true });
    expect(h.inserted).toEqual([{ table: "sales", values: { id: "new-sale", customerName: "Synthetic", storeId: "store-a" } }]);
    expect(h.deleted).toEqual([]);
  });
  it("redacts raw SQL and customer values from failure logs", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    h.insertFailure = new Error("INSERT private-name private-phone");
    try {
      await expect(caller().import({ data: { suppliers: [{ id: "supplier-a" }] }, clearExisting: false })).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
      expect(log).toHaveBeenCalledWith("Error importing backup: validation or storage error");
      expect(JSON.stringify(log.mock.calls)).not.toMatch(/private-name|private-phone|INSERT/);
    } finally { log.mockRestore(); }
  });
  it("exports installed profiles and links read-only with the gate OFF, using minimal permitted projection", async () => {
    installed();
    h.rows.set("store_customers", [{ id: "profile-a", storeId: "store-a", name: "Synthetic", phone: "000", publicCode: "code-a", createdAt: "2026-01-01", note: "private-note", requestKeyHash: "secret-hash", payloadHash: "secret-hash", phoneKey: "private-key" }]);
    h.rows.set("debts", [{ id: "debt-a", storeId: "store-a", customerProfileId: "profile-a", totalAmount: "999", customerPhone: "private-phone" }]);
    h.rows.set("sales", [{ id: "sale-a", storeId: "store-a", customerProfileId: "profile-a" }]);
    const result = await caller().export();
    expect(result.version).toBe("2.1");
    expect((result.data as any).storeCustomers).toEqual([{ id: "profile-a", storeId: "store-a", name: "Synthetic", phone: "000", publicCode: "code-a", createdAt: "2026-01-01" }]);
    expect((result.data as any).debtProfileLinks).toEqual([{ id: "debt-a", storeId: "store-a", customerProfileId: "profile-a" }]);
    expect(result.data.sales[0]).toMatchObject({ customerProfileId: "profile-a" });
    const dialect = new MySqlDialect();
    for (const query of h.selects.filter(q => ["store_customers", "debts", "sales"].includes(q.table))) {
      expect(dialect.sqlToQuery(query.where).params).toContain("store-a");
    }
    expect(h.transaction).not.toHaveBeenCalled(); expect(h.inserted).toEqual([]); expect(h.deleted).toEqual([]);
  });
  it("keeps the old schema read-only export available without selecting new physical link columns", async () => {
    h.rows.set("sales", [{ id: "legacy-sale", customerProfileId: "must-not-select" }]);
    const result = await caller().export();
    expect(result.version).toBe("2.0");
    expect(result.data).not.toHaveProperty("storeCustomers");
    expect(result.data.sales[0]).not.toHaveProperty("customerProfileId");
    expect(h.selects.some(q => q.table === "store_customers" || q.table === "debts")).toBe(false);
  });
  it.each(["customerGuestSales", "customer_guest_sales", "customerContractLinks", "customer_contract_links"])("refuses raw %s before transactions or writes", async name => {
    await expect(caller().import({ data: { [name]: [] }, clearExisting: true } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(h.transaction).not.toHaveBeenCalled(); expect(h.inserted).toEqual([]); expect(h.deleted).toEqual([]);
  });
  it("never clears a partial workflow target with directory gates OFF", async () => {
    h.columns = [{ tableName: "customer_guest_sales", columnName: "store_id" }];
    await expect(caller().import({ data: {}, clearExisting: true })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.inserted).toEqual([]); expect(h.deleted).toEqual([]);
  });
  it("does not query or publish raw workflow relations from portable export", async () => {
    installed();
    h.columns.push(...[
      ["customer_guest_sales", "store_id"], ["customer_guest_sales", "sale_id"],
      ["customer_contract_links", "store_id"], ["customer_contract_links", "installment_id"], ["customer_contract_links", "customer_profile_id"],
    ].map(([tableName, columnName]) => ({ tableName, columnName })));
    const exported = await caller().export();
    for (const name of ["customer_guest_sales", "customer_contract_links", "customerGuestSales", "customerContractLinks"]) {
      expect(exported.data).not.toHaveProperty(name); expect(h.selects.some(s => s.table === name)).toBe(false);
    }
  });
  it("exports physically installed maintenance profile links with gates OFF and a store predicate", async () => {
    installed(); h.columns.push({ tableName: "external_maintenance", columnName: "customer_profile_id" });
    h.rows.set("external_maintenance", [{ id: "repair-a", storeId: "store-a", customerProfileId: "profile-a", linkedDebtId: "debt-a" }]);
    const exported = await caller().export();
    expect(exported.data.externalMaintenance[0]).toMatchObject({ customerProfileId: "profile-a", linkedDebtId: "debt-a" });
    const query = h.selects.find(q => q.table === "external_maintenance")!;
    expect(query.fields).toHaveProperty("customerProfileId");
    expect(new MySqlDialect().sqlToQuery(query.where).params).toContain("store-a");
    expect(h.inserted).toEqual([]); expect(h.deleted).toEqual([]);
  });
  it.each([false, true])("omits undeployed maintenance profile columns with directory installed=%s", async directoryInstalled => {
    if (directoryInstalled) installed();
    h.rows.set("external_maintenance", [{ id: "legacy-repair", customerProfileId: "must-not-select" }]);
    const exported = await caller().export();
    expect(exported.data.externalMaintenance[0]).not.toHaveProperty("customerProfileId");
    expect(h.selects.find(q => q.table === "external_maintenance")!.fields).not.toHaveProperty("customerProfileId");
  });
  it("allows profile-free legacy repairs additively without relinking them by phone", async () => {
    installed(); h.columns.push({ tableName: "external_maintenance", columnName: "customer_profile_id" });
    await expect(caller().import({ data: { externalMaintenance: [{ id: "new-repair", customerPhone: "shared-phone" }] }, clearExisting: false }))
      .resolves.toMatchObject({ success: true });
    expect(h.inserted).toEqual([{ table: "external_maintenance", values: { id: "new-repair", customerPhone: "shared-phone", storeId: "store-a" } }]);
    expect(h.deleted).toEqual([]);
  });
  it.each([false, true])("accepts only same-store unprofiled repair debts with directory installed=%s", async directoryInstalled => {
    if (directoryInstalled) installed();
    h.rows.set("debts", [{ id: "debt-a", customerProfileId: null }]);
    await expect(caller().import({ data: { externalMaintenance: [{ id: "repair-a", linkedDebtId: "debt-a" }] }, clearExisting: false }))
      .resolves.toMatchObject({ success: true });
    const query = h.selects.find(q => q.table === "debts")!;
    expect(new MySqlDialect().sqlToQuery(query.where).params).toEqual(expect.arrayContaining(["store-a", "debt-a"]));
    expect(h.inserted[0].values).not.toHaveProperty("customerProfileId");
    expect(h.lock).toHaveBeenCalledWith("store-a", expect.anything());
  });
  it.each(["profile-a", undefined])("refuses portable repairs pointing to profiled or unverifiable debt ownership: %s", async customerProfileId => {
    installed(); h.rows.set("debts", [{ id: "debt-a", customerProfileId }]);
    await expect(caller().import({ data: { externalMaintenance: [{ id: "repair-a", linkedDebtId: "debt-a" }] }, clearExisting: false }))
      .rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(h.inserted).toEqual([]); expect(h.deleted).toEqual([]);
  });
  it.each([false, true])("rejects cross-store/orphan repair debts before writes with clearExisting=%s", async clearExisting => {
    await expect(caller().import({ data: { externalMaintenance: [{ id: "repair-a", linkedDebtId: "foreign-debt" }] }, clearExisting }))
      .rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(h.inserted).toEqual([]); expect(h.deleted).toEqual([]);
  });
  it("fails closed on an unverifiable debt schema before portable repair writes", async () => {
    h.execute.mockResolvedValue({});
    await expect(caller().import({ data: { externalMaintenance: [{ id: "repair-a", linkedDebtId: "debt-a" }] }, clearExisting: false }))
      .rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.inserted).toEqual([]); expect(h.deleted).toEqual([]);
  });
  it("refuses partial maintenance directory schema on export before business reads", async () => {
    h.columns = [{ tableName: "external_maintenance", columnName: "customer_profile_id" }];
    await expect(caller().export()).rejects.toThrow(/incomplete/);
    expect(h.selects).toEqual([]); expect(h.inserted).toEqual([]); expect(h.deleted).toEqual([]);
  });
  it("rejects malformed repair debt IDs before writes", async () => {
    await expect(caller().import({ data: { externalMaintenance: [{ id: "repair-a", linkedDebtId: 123 }] }, clearExisting: false }))
      .rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(h.selects).toEqual([]); expect(h.inserted).toEqual([]); expect(h.deleted).toEqual([]);
  });
});

const installedParties = () => { h.columns = Object.entries(PARTY_BACKUP_TABLES).flatMap(([tableName, table]) =>
  Object.values(getTableColumns(table)).map(column => ({ tableName, columnName: column.name }))); };
describe("portable party evidence boundary", () => {
  it.each(["xmParties", "xm_parties", "xmPartyLinks", "xm_party_links", "xmPartyEvents", "xm_party_events", "xmPartyPrefs", "xm_party_prefs", "xmPartyDocs", "xm_party_docs", "partyVouchers", "xm_party_vouchers", "partyKey", "party_id", "source_key", "partyDirectoryRestore"])("rejects raw nested %s before transaction or writes", async name => {
    await expect(caller().import({ data: { sales: [{ nested: { [name]: [] } }] }, clearExisting: true } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(h.transaction).not.toHaveBeenCalled(); expect(h.inserted).toEqual([]); expect(h.deleted).toEqual([]);
  });
  it("never clears installed party evidence with flags OFF even for an empty legacy file", async () => {
    installedParties(); await expect(caller().import({ data: {}, clearExisting: true })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.lock).toHaveBeenCalledWith("store-a", expect.anything()); expect(h.inserted).toEqual([]); expect(h.deleted).toEqual([]);
  });
  it("never clears a partial party schema or an unverifiable metadata response", async () => {
    h.columns = [{ tableName: "xm_parties", columnName: "store_id" }];
    await expect(caller().import({ data: {}, clearExisting: true })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    h.execute.mockResolvedValue({}); await expect(caller().import({ data: {}, clearExisting: true })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(h.inserted).toEqual([]); expect(h.deleted).toEqual([]);
  });
  it("marks portable exports as incomplete recovery without querying or exposing retained party rows", async () => {
    installedParties(); const exported = await caller().export();
    expect(exported).toHaveProperty("partyDirectoryRestore", "complete-encrypted-backup-required");
    for (const name of Object.keys(PARTY_BACKUP_TABLES)) { expect(exported.data).not.toHaveProperty(name); expect(h.selects.some(q => q.table === name)).toBe(false); }
    await expect(caller().import({ ...exported, clearExisting: false } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(h.inserted).toEqual([]); expect(h.deleted).toEqual([]);
  });
  it("allows a profile-free additive legacy import without touching installed party records", async () => {
    installedParties(); await expect(caller().import({ data: { suppliers: [{ id: "new-supplier" }] }, clearExisting: false })).resolves.toMatchObject({ success: true });
    expect(h.inserted).toEqual([{ table: "suppliers", values: { id: "new-supplier", storeId: "store-a" } }]); expect(h.deleted).toEqual([]);
  });
});
