import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSimpleMaintenanceSnapshot, isSimpleMaintenanceRecord } from "../shared/simpleMaintenance";

const h = vi.hoisted(() => ({
  tables: new Map<any, any[]>(), columns: new Map<any, string>(),
  reads: [] as Array<{ table: any; sql: string; params: any[] }>,
  profileTableAvailable: true,
}));
vi.mock("./trpc", async () => {
  const { initTRPC, TRPCError } = await import("@trpc/server");
  const t = initTRPC.context<any>().create();
  return { router: t.router, middleware: t.middleware,
    protectedProcedure: t.procedure.use(async ({ ctx, next }) => {
      if (!ctx.user) throw new TRPCError({ code: "NOT_FOUND" });
      return next({ ctx });
    }) };
});
// Read-only fixture: no service, socket, transaction or financial execution.
vi.mock("./simpleMaintenanceRouter", () => ({ simpleMaintenanceProcedures: {} }));
vi.mock("./financePostingService", () => ({ addCashTransaction: vi.fn(), addJournalEntry: vi.fn(), requireCashTransaction: vi.fn() }));
vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: vi.fn() }));
vi.mock("./accountingPeriodGuard", () => ({ assertAccountingPeriodOpen: vi.fn() }));
vi.mock("./operationalAttribution", () => ({ resolveOperationalAttribution: vi.fn() }));
vi.mock("./db", async () => {
  const schema = await import("../drizzle/schema");
  const { storeCustomers } = await import("../drizzle/customerDirectorySchema");
  const { MySqlDialect } = await import("drizzle-orm/mysql-core");
  const dialect = new MySqlDialect();
  const noWrites = () => { throw new Error("Read regression attempted a write"); };
  return { schema, db: {
    insert: noWrites, update: noWrites, delete: noWrites, transaction: noWrites,
    select: (selection?: Record<string, any>) => {
      let table: any, condition: any, limit = Infinity, offset = 0;
      const chain: any = {
        from: (value: any) => { table = value; return chain; },
        where: (value: any) => { condition = value; return chain; },
        orderBy: () => chain,
        limit: (value: number) => { limit = value; return chain; },
        offset: (value: number) => { offset = value; return chain; },
        then: (resolve: any, reject: any) => Promise.resolve().then(() => {
          const query = dialect.sqlToQuery(condition);
          h.reads.push({ table, ...query });
          const { sql, params } = query;
          if (table === storeCustomers && !h.profileTableAvailable) throw new Error("Optional profile table queried while gate OFF");
          let rows = (h.tables.get(table) || []).filter(row => {
            if (table === schema.userPermissions) return row.userId === params[0];
            if (table === storeCustomers) return row.storeId === params[0] && params.slice(1).includes(row.id);
            if (table !== schema.externalMaintenance) return true;
            const idFirst = sql.startsWith("(`external_maintenance`.`id` =");
            if (row.storeId !== params[idFirst ? 1 : 0] || (idFirst && row.id !== params[0])) return false;
            if (sql.includes("json_unquote(json_extract(case")) return isSimpleMaintenanceRecord(row);
            if (sql.includes("`status` = ?") && row.status !== params[1]) return false;
            const needle = params.find(value => typeof value === "string" && value.startsWith("%") && value.endsWith("%"));
            if (!needle) return true;
            const search = needle.slice(1, -1).toLocaleLowerCase("ar-IQ");
            const history = [row.customerName, row.customerPhone, row.deviceModel, row.deviceImei]
              .some(value => (value || "").toLocaleLowerCase("ar-IQ").includes(search));
            if (!sql.includes("EXISTS")) return history;
            // Fail if the production predicate ever drops the proven FK/store.
            expect(sql).toContain("`store_customers`.`id` = `external_maintenance`.`customer_profile_id`");
            expect(sql).toContain("`store_customers`.`store_id` = `external_maintenance`.`store_id`");
            expect(sql).toContain("`store_customers`.`store_id` = ?");
            if (!h.profileTableAvailable) throw new Error("Profile EXISTS while gate OFF");
            return history || (h.tables.get(storeCustomers) || []).some(profile =>
              profile.id === row.customerProfileId && profile.storeId === row.storeId &&
              profile.name.toLocaleLowerCase("ar-IQ").includes(search));
          });
          if (selection?.count) return [{ count: rows.length }];
          rows = rows.slice(offset, offset + limit);
          return rows.map(row => selection ? Object.fromEntries(Object.entries(selection).map(([key, column]) =>
            [key, row[h.columns.get(column)!]])) : { ...row });
        }).then(resolve, reject),
      };
      return chain;
    },
  } };
});

import { getTableColumns } from "drizzle-orm";
import { schema } from "./db";
import { storeCustomers } from "../drizzle/customerDirectorySchema";
import { externalMaintenanceRouter } from "./maintenanceRouter";
import { clearPermissionsCache } from "./permissionMiddleware";

const oldName = "ريان مختبر";
const newName = "زيد مختبر";
const snapshot = JSON.stringify(createSimpleMaintenanceSnapshot({ partSource: "none", quantity: 1,
  partCharge: 0, laborCharge: 0, actualPartCost: null, actualLaborCost: 0, chargeAmount: 0 }));
function repair(id: string, overrides: any = {}) {
  return { id, storeId: "A", customerProfileId: "profile-a", customerName: oldName,
    customerPhone: "07701234567", deviceModel: "LabPhone", deviceImei: "IMEI-LAB",
    status: "received", receivedDate: "2026-01-01", createdAt: new Date("2026-01-01T00:00:00Z"),
    workflowTemplateSnapshot: snapshot, chargeAmount: 0, linkedDebtId: null,
    cashTransactionId: null, journalEntryId: null, deliveredAt: null, paymentMethod: null, ...overrides };
}
function profile(id = "profile-a", overrides: any = {}) {
  return { id, storeId: "A", name: newName, publicCode: `C-${id}`, ...overrides };
}
const api = (storeId = "A", role = "store_admin", userId = "owner") => externalMaintenanceRouter.createCaller({
  req: {}, res: {}, user: { storeId, role, userId, name: "مختبر" },
} as any);

beforeEach(() => {
  vi.stubEnv("MILON_CUSTOMER_DIRECTORY_ENABLED", "1");
  vi.stubEnv("MILON_CUSTOMER_WORKFLOW_ENABLED", "1");
  vi.stubEnv("MILON_CUSTOMER_DIRECTORY_DEGRADED", "0");
  h.tables.clear(); h.columns.clear(); h.reads.length = 0; h.profileTableAvailable = true;
  clearPermissionsCache();
  for (const table of [storeCustomers, schema.externalMaintenance, schema.userPermissions,
    schema.maintenanceEvents, schema.maintenancePartRequests, schema.maintenanceEstimates,
    schema.debts, schema.debtTransactions, schema.debtPayments, schema.cashRegisterTransactions, schema.journalEntries]) {
    h.tables.set(table, []);
    for (const [key, column] of Object.entries(getTableColumns(table))) h.columns.set(column, key);
  }
  h.tables.set(storeCustomers, [profile()]);
  h.tables.set(schema.externalMaintenance, [repair("linked")]);
});

describe("B5 maintenance current-name discovery through explicit same-store identity", () => {
  it.each([newName, oldName, "07701234567", "LabPhone", "IMEI-LAB"])("finds the ticket and full group by %s without rewriting history", async search => {
    const before = JSON.stringify(h.tables.get(schema.externalMaintenance));
    const tickets = await api().list({ search });
    const accounts = await api().customerAccounts.list({ search });
    expect(tickets.pagination.total).toBe(1);
    expect(tickets.items[0]).toMatchObject({ id: "linked", customerName: oldName, customerProfileId: "profile-a" });
    expect(accounts.items).toHaveLength(1);
    expect(accounts.items[0].customerKey).toEqual({ kind: "profile", customerProfileId: "profile-a" });
    expect(accounts.items[0].displayName).toBe(oldName);
    expect(JSON.stringify(h.tables.get(schema.externalMaintenance))).toBe(before);
  });

  it("does not adopt similar historical text/shared phone, dangling IDs or another store's current profile", async () => {
    h.tables.get(storeCustomers)!.push(profile("foreign-profile", { storeId: "B" }));
    h.tables.get(schema.externalMaintenance)!.push(repair("legacy", { customerProfileId: null }),
      repair("similar", { customerProfileId: null, customerName: "ريان مختبر آخر" }),
      repair("foreign-link", { customerProfileId: "foreign-profile" }),
      repair("dangling", { customerProfileId: "missing" }), repair("foreign-ticket", { storeId: "B" }));
    expect((await api().list({ search: newName })).items.map(row => row.id)).toEqual(["linked"]);
    expect((await api().customerAccounts.list({ search: newName })).items.map(row => row.customerKey))
      .toEqual([{ kind: "profile", customerProfileId: "profile-a" }]);
    expect((await api("B").list({ search: newName })).pagination.total).toBe(0);
    expect((await api("B").customerAccounts.list({ search: newName })).items).toEqual([]);
    expect((await api().list({ search: oldName })).items.map(row => row.id))
      .toEqual(["linked", "legacy", "similar", "foreign-link", "dangling"]);
  });

  it("does not query the directory when no repair has an explicit profile link", async () => {
    h.tables.set(schema.externalMaintenance, [repair("unlinked", { customerProfileId: null })]);
    h.profileTableAvailable = false;
    expect((await api().customerAccounts.list({ search: newName })).items).toEqual([]);
    expect((await api().customerAccounts.list({ search: oldName })).items).toHaveLength(1);
    expect(h.reads.some(row => row.table === storeCustomers)).toBe(false);
  });

  it("retains all group devices when only one historical snapshot matches", async () => {
    h.tables.get(schema.externalMaintenance)!.push(repair("different-snapshot", { customerName: "اسم استلام مختلف", customerPhone: null }));
    expect((await api().list({ search: oldName })).items.map(row => row.id)).toEqual(["linked"]);
    const group = await api().customerAccounts.list({ search: oldName });
    expect(group.items).toHaveLength(1);
    expect(group.items[0].totals.deviceCount).toBe(2);
    const current = await api().customerAccounts.list({ search: newName });
    expect(current.items[0].customerKey).toEqual(group.items[0].customerKey);
    expect(current.items[0].totals).toEqual(group.items[0].totals);
  });

  it("matches before ticket counts/offsets and before account grouping/cursors, retaining every group device", async () => {
    h.tables.set(schema.externalMaintenance, Array.from({ length: 51 }, (_, i) => repair(`ticket-${String(i).padStart(3, "0")}`)));
    const first = await api().list({ search: newName, page: 1, limit: 50 });
    const second = await api().list({ search: newName, page: 2, limit: 50 });
    expect(first.pagination).toMatchObject({ total: 51, totalPages: 2, hasNext: true });
    expect(second.pagination).toMatchObject({ total: 51, hasNext: false, hasPrev: true });
    expect(first.items).toHaveLength(50); expect(second.items).toHaveLength(1);
    expect(new Set([...first.items, ...second.items].map(row => row.id)).size).toBe(51);
    const ticketReads = h.reads.filter(row => row.table === schema.externalMaintenance);
    expect(ticketReads[0].sql).toBe(ticketReads[1].sql);
    expect(ticketReads[0].params).toEqual(ticketReads[1].params);
    h.tables.set(storeCustomers, Array.from({ length: 26 }, (_, i) => profile(`p-${String(i).padStart(3, "0")}`)));
    h.tables.set(schema.externalMaintenance, h.tables.get(storeCustomers)!.flatMap(p => [
      repair(`${p.id}-a`, { customerProfileId: p.id }), repair(`${p.id}-b`, { customerProfileId: p.id, customerName: "اسم لقطة مختلف" }),
    ]));
    const a = await api().customerAccounts.list({ search: newName, limit: 25 });
    const b = await api().customerAccounts.list({ search: newName, limit: 25, cursor: a.nextCursor! });
    expect(a.items).toHaveLength(25); expect(a.complete).toBe(false);
    expect(b.items).toHaveLength(1); expect(b.complete).toBe(true); expect(b.nextCursor).toBeNull();
    expect(new Set([...a.items, ...b.items].map(row => JSON.stringify(row.customerKey))).size).toBe(26);
    expect([...a.items, ...b.items].every(row => row.totals.deviceCount === 2)).toBe(true);
  });

  it.each(["MILON_CUSTOMER_DIRECTORY_ENABLED", "MILON_CUSTOMER_WORKFLOW_ENABLED"])("preserves legacy search without querying optional profiles with %s OFF", async gate => {
    vi.stubEnv(gate, "0"); h.profileTableAvailable = false;
    expect((await api().list({ search: newName })).pagination.total).toBe(0);
    expect((await api().customerAccounts.list({ search: newName })).items).toEqual([]);
    expect((await api().list({ search: oldName })).pagination.total).toBe(1);
    expect((await api().customerAccounts.list({ search: oldName })).items).toHaveLength(1);
    expect(h.reads.some(row => row.table === storeCustomers || row.sql.includes("store_customers"))).toBe(false);
    expect(h.reads.filter(row => row.table === schema.externalMaintenance).some(row => row.sql.includes("customer_profile_id"))).toBe(false);
  });

  it("retains identity-aware reads in degraded write mode", async () => {
    vi.stubEnv("MILON_CUSTOMER_DIRECTORY_DEGRADED", "1");
    expect((await api().list({ search: newName })).pagination.total).toBe(1);
    expect((await api().customerAccounts.list({ search: newName })).items).toHaveLength(1);
  });

  it("enforces actual maintenanceView before profile discovery and keeps linked-debt capabilities restricted", async () => {
    h.tables.set(schema.userPermissions, [{ userId: "denied", maintenanceView: false },
      { userId: "reader", maintenanceView: true, maintenanceReceive: false, debtsView: false,
        debtsManage: false, maintenanceFinancialDelivery: false }]);
    await expect(api("A", "user", "denied").list({ search: newName })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(api("A", "user", "denied").customerAccounts.list({ search: newName })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(h.reads.every(row => row.table === schema.userPermissions)).toBe(true);
    expect((await api("A", "user", "reader").list({ search: newName })).pagination.total).toBe(1);
    const accounts = await api("A", "user", "reader").customerAccounts.list({ search: newName });
    expect(accounts.items).toHaveLength(1);
    expect(accounts.items[0].capabilities).toMatchObject({ canView: true, canViewLinkedDebt: false,
      canSettleReady: false, canCollectDeliveredCredit: false });
  });

  it("keeps filters and binds hostile search text instead of interpolating it", async () => {
    expect((await api().list({ search: newName, status: "completed" })).pagination.total).toBe(0);
    const search = "' OR 1=1 --";
    expect((await api().list({ search })).pagination.total).toBe(0);
    const query = h.reads.at(-1)!;
    expect(query.sql).not.toContain(search); expect(query.params).toContain(`%${search}%`);
  });
});
