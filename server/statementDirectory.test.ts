import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  enabled: true,
  permissions: new Set<string>(),
  reads: [] as Array<{ table: any; fields: Record<string, any>; condition: any }>,
  rows: new Map<any, any[]>(), columns: new Map<any, string>(), failures: new Set<any>(),
  directory: vi.fn(), checked: [] as string[],
}));
vi.mock("drizzle-orm", async original => ({
  ...await original<any>(),
  eq: (column: any, value: any) => ({ op: "eq", column, value }),
  and: (...conditions: any[]) => ({ op: "and", conditions }),
  inArray: (column: any, values: any[]) => ({ op: "in", column, values }),
}));
vi.mock("./trpc", async () => {
  const { initTRPC, TRPCError } = await import("@trpc/server");
  const t = initTRPC.context<any>().create();
  return { router: t.router, protectedProcedure: t.procedure.use(({ ctx, next }) => {
    if (!ctx.user) throw new TRPCError({ code: "NOT_FOUND" });
    return next({ ctx });
  }) };
});
vi.mock("./permissionMiddleware", () => ({
  userHasPermission: async (_user: any, permission: string) => {
    h.checked.push(permission);
    return h.permissions.has(permission);
  },
  requirePermission: (...permissions: string[]) => async ({ next }: any) => {
    if (permissions.some(permission => !h.permissions.has(permission))) {
      const { TRPCError } = await import("@trpc/server");
      throw new TRPCError({ code: "FORBIDDEN" });
    }
    return next();
  },
}));
vi.mock("./customerProfileGate", () => ({ customerDirectoryEnabled: () => h.enabled }));
vi.mock("./customerStatementDirectory", () => ({ loadProfileStatementDirectory: h.directory }));
vi.mock("./db", async () => {
  const schema = await import("../drizzle/schema");
  const matches = (row: any, condition: any): boolean => {
    if (!condition) return true;
    if (condition.op === "and") return condition.conditions.every((part: any) => matches(row, part));
    const key = h.columns.get(condition.column)!;
    if (condition.op === "eq") return row[key] === condition.value;
    if (condition.op === "in") return condition.values.includes(row[key]);
    throw new Error("unhandled synthetic condition");
  };
  return { schema, db: {
    select: (fields: Record<string, any>) => {
      if (!fields) throw new Error("Directory must use a field whitelist");
      let table: any, condition: any, limit: number | undefined;
      const chain: any = {
        from: (value: any) => { table = value; return chain; },
        where: (value: any) => { condition = value; return chain; },
        groupBy: () => chain,
        limit: (value: number) => { limit = value; return chain; },
        then: (resolve: any, reject: any) => {
          h.reads.push({ table, fields, condition });
          if (h.failures.has(table)) return Promise.reject(new Error("ER_BAD_FIELD_ERROR")).then(resolve, reject);
          const rows = (h.rows.get(table) ?? []).filter(row => matches(row, condition));
          return Promise.resolve((limit === undefined ? rows : rows.slice(0, limit)).map(row =>
            Object.fromEntries(Object.entries(fields).map(([alias, column]) => [alias,
              h.columns.has(column) ? row[h.columns.get(column)!] : row[alias]])))).then(resolve, reject);
        },
      };
      return chain;
    },
  } };
});

import { getTableColumns } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { schema } from "./db";
import { statementDirectoryRouter } from "./statementDirectory";

const storeId = "store-a";
const ctx = { user: { userId: "reader", storeId, role: "user" }, req: {}, res: {} };
const api = (context: any = ctx) => statementDirectoryRouter.createCaller(context);
const grants = ["accountingView", "suppliersView", "purchasesView", "debtsView", "installmentsView", "hrEmployeesView", "hrPayrollView", "hrAdvancesView", "hrRewardsView", "salesView", "maintenanceView"];
const kinds = ["customer", "supplier", "debt", "installment", "employee", "delivery", "maintenance"];
const seed = (table: any, rows: any[]) => h.rows.set(table, rows.map(row => ({ storeId, ...row })));
function profile(id: string, name = "Shared") {
  return { identityKind: "profile", customerProfileId: id, statementKey: `profile:${id}`, customerName: name,
    name, publicCode: `FULL-${id}`, openDebt: { IQD: 200, USD: 5.25 },
    openInstallments: { IQD: 9000, USD: 1000 }, salesTotal: { IQD: 50000, USD: 1000 }, customerPhone: "secret" };
}

beforeEach(() => {
  h.enabled = true; h.permissions = new Set(["accountingView"]); h.reads = []; h.rows.clear();
  h.failures.clear(); h.checked = []; h.directory.mockReset().mockResolvedValue([]);
  h.columns.clear();
  for (const table of [schema.suppliers, schema.debts, schema.installments, schema.hrEmployees,
    schema.deliveryCompanies, schema.externalMaintenance, schema.hrAdvances, schema.hrRewardsPenalties, schema.sales]) {
    for (const [key, column] of Object.entries(getTableColumns(table))) h.columns.set(column, key);
  }
});

describe("statementDirectory.list synthetic caller", () => {
  it("is authenticated and accountingView-only at the outer boundary", async () => {
    await expect(api({ ...ctx, user: null }).list()).rejects.toMatchObject({ code: "NOT_FOUND" });
    h.permissions.clear();
    await expect(api().list()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(h.directory).not.toHaveBeenCalled(); expect(h.reads).toHaveLength(0);
  });
  it.each(["", " ", "default"])("rejects missing/default store %j without source access", async store => {
    await expect(api({ ...ctx, user: { ...ctx.user, storeId: store } }).list()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(h.reads).toHaveLength(0); expect(h.directory).not.toHaveBeenCalled();
  });
  it("never reads unauthorized sources and checks every source permission", async () => {
    expect(await api().list()).toEqual({ allowed: ["customer"], items: [], incomplete: [] });
    expect(h.reads).toHaveLength(0);
    expect(h.directory).toHaveBeenCalledTimes(1);
    expect(h.directory).toHaveBeenCalledWith(storeId);
    expect(new Set(h.checked)).toEqual(new Set(grants.filter(value => value !== "accountingView")));
  });
  it.each(["suppliersView", "purchasesView"])("requires both supplier permissions, missing %s", async missing => {
    h.permissions = new Set(grants.filter(value => value !== missing));
    const result = await api().list();
    expect(result.allowed).not.toContain("supplier");
    expect(h.reads.some(read => read.table === schema.suppliers)).toBe(false);
  });
  it.each(["hrEmployeesView", "hrPayrollView", "hrAdvancesView", "hrRewardsView"])("requires all HR permissions, missing %s", async missing => {
    h.permissions = new Set(grants.filter(value => value !== missing));
    const result = await api().list();
    expect(result.allowed).not.toContain("employee");
    expect(h.reads.some(read => read.table === schema.hrEmployees)).toBe(false);
  });
  it("keeps profile IDs, duplicate names, full codes and exact historical identity; ONLY openDebt", async () => {
    h.directory.mockResolvedValue([profile("p-a"), profile("p-b"), {
      ...profile("unused"), identityKind: "legacy_name", customerProfileId: null, customerName: " Shared ",
      name: " Shared ", publicCode: null, statementKey: "legacy: Shared ",
    }]);
    const result = await api().list();
    expect(result.items).toEqual([
      { kind: "customer", id: "p-a", name: "Shared", code: "FULL-p-a", iqd: 200, usd: 5.25, metric: "debts" },
      { kind: "customer", id: "p-b", name: "Shared", code: "FULL-p-b", iqd: 200, usd: 5.25, metric: "debts" },
      { kind: "customer", id: "legacy: Shared ", name: " Shared ", code: "", legacyName: " Shared ", iqd: 200, usd: 5.25, metric: "debts" },
    ]);
  });
  it("propagates the existing customer ownership conflict rather than demoting it to legacy", async () => {
    h.directory.mockRejectedValue(new TRPCError({ code: "CONFLICT" }));
    await expect(api().list()).rejects.toMatchObject({ code: "CONFLICT" });
  });
  it("scopes every source, uses real IDs and excludes sensitive employee/cost fields", async () => {
    h.permissions = new Set(grants);
    seed(schema.suppliers, [{ id: "s", name: "Supplier", phone: "11", balanceUSD: "100", balanceIQD: 400, notes: "secret" }]);
    seed(schema.debts, [{ id: "d", customerName: "Debtor", customerPhone: "22", direction: "payable", currency: "USD", remainingAmount: "12.25" }]);
    seed(schema.installments, [{ id: "i", customerName: "Contract", customerPhone: "33", currency: "IQD", remainingAmount: "600" }]);
    seed(schema.hrEmployees, [{ id: "e", name: "Employee", phone: "PRIVATE", baseSalary: 9999, isArchived: false },
      { id: "archived", name: "Archived", isArchived: true }]);
    seed(schema.deliveryCompanies, [{ id: "c", name: "Delivery", phone: "44", isActive: true, pendingBalanceDinar: 300, pendingBalanceUSD: 2 },
      { id: "inactive", name: "Inactive", isActive: false }]);
    seed(schema.externalMaintenance, [{ id: "m", customerName: "Repair", customerPhone: "55", partsCost: 999, laborCost: 888 }]);
    for (const [table, rows] of h.rows) rows.push({ ...rows[0], id: "foreign", storeId: "store-b" });
    const result = await api().list();
    expect(result.allowed).toEqual(kinds); expect(result.incomplete).toEqual([]);
    expect(result.items.map(item => item.id)).toEqual(["s", "d", "i", "e", "c", "m"]);
    expect(result.items[0]).toMatchObject({ metric: "none", iqd: null, usd: null });
    expect(result.items[1]).toMatchObject({ metric: "payable", iqd: 0, usd: 12.25, phone: "22" });
    expect(result.items[2]).toMatchObject({ metric: "contract", iqd: 600, usd: 0 });
    expect(result.items[3]).toEqual({ kind: "employee", id: "e", name: "Employee", code: "e", iqd: null, usd: null, metric: "none" });
    expect(result.items[4]).toMatchObject({ metric: "pending", iqd: 300, usd: 2 });
    expect(result.items[5]).toEqual({ kind: "maintenance", id: "m", name: "Repair", code: "m", phone: "55", iqd: null, usd: null, metric: "none" });
    expect(h.reads).toHaveLength(6);
    expect(JSON.stringify(result)).not.toMatch(/PRIVATE|partsCost|laborCost|baseSalary|notes/);
    expect(h.reads.find(read => read.table === schema.hrEmployees)!.fields).toEqual({ id: schema.hrEmployees.id, name: schema.hrEmployees.name });
  });
  it("does not broaden delivery access using accountingView alone", async () => {
    seed(schema.deliveryCompanies, [{ id: "c", name: "Private", isActive: true }]);
    const result = await api().list();
    expect(result.allowed).not.toContain("delivery"); expect(h.reads).toHaveLength(0);
  });
  it("reports failed authorized sources as incomplete, keeping successful sources", async () => {
    h.permissions.add("debtsView"); h.permissions.add("maintenanceView");
    h.failures.add(schema.debts);
    seed(schema.externalMaintenance, [{ id: "m", customerName: "Repair" }]);
    const result = await api().list();
    expect(result.allowed).toEqual(["customer", "debt", "maintenance"]);
    expect(result.incomplete).toEqual(["debt"]); expect(result.items.map(item => item.id)).toEqual(["m"]);
  });
  it("keeps unknown currencies and invalid numbers unknown instead of guessing IQD", async () => {
    h.permissions.add("debtsView");
    seed(schema.debts, [{ id: "d", customerName: "Debtor", direction: "receivable", currency: "EUR", remainingAmount: "12" },
      { id: "d2", customerName: "Bad", direction: "receivable", currency: "USD", remainingAmount: "NaN" }]);
    const { items } = await api().list();
    expect(items[0]).toMatchObject({ iqd: null, usd: null, metric: "receivable" });
    expect(items[1]).toMatchObject({ iqd: 0, usd: null });
  });
  it("legacy mode uses only deployed fields and exact names; installment-only identity has zero debts", async () => {
    h.enabled = false;
    seed(schema.sales, [{ id: "sale", customerName: " Same ", status: "posted" }, { id: "void", customerName: "Voided", status: "voided" }]);
    seed(schema.debts, [{ customerName: "Same", direction: "receivable", currency: "IQD", remaining: "100" },
      { customerName: "No", direction: "payable", currency: "IQD", remaining: "800" }]);
    seed(schema.installments, [{ customerName: "Contract only", status: "active", remainingAmount: "10000" }]);
    const result = await api().list();
    expect(h.directory).not.toHaveBeenCalled(); expect(h.reads).toHaveLength(3);
    expect(result.items.map(item => item.id)).toEqual(["legacy: Same ", "legacy:Contract only", "legacy:Same"]);
    expect(result.items.find(item => item.id === "legacy:Contract only")).toMatchObject({ iqd: 0, usd: 0 });
    expect(result.items.find(item => item.id === "legacy:Same")).toMatchObject({ iqd: 100, usd: 0 });
    for (const read of h.reads) expect(Object.keys(read.fields)).not.toContain("customerProfileId");
  });
  it("uses a constant number of queries regardless of directory size", async () => {
    h.permissions = new Set(grants);
    h.directory.mockResolvedValue(Array.from({ length: 500 }, (_, index) => profile(`p-${index}`)));
    seed(schema.debts, Array.from({ length: 500 }, (_, index) => ({ id: `d-${index}`, customerName: "Debt", direction: "receivable", currency: "IQD", remainingAmount: "1" })));
    expect((await api().list()).items).toHaveLength(1000);
    expect(h.reads).toHaveLength(6); expect(h.directory).toHaveBeenCalledTimes(1);
  });
});

describe("statementDirectory.employeeExtras synthetic caller", () => {
  it.each(["accountingView", "hrEmployeesView", "hrPayrollView", "hrAdvancesView", "hrRewardsView"])("denies without %s before employee/source access", async missing => {
    h.permissions = new Set(grants.filter(value => value !== missing));
    await expect(api().employeeExtras({ employeeId: "e" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(h.reads).toHaveLength(0);
  });
  it("rejects a foreign employee before reading advances or rewards", async () => {
    h.permissions = new Set(grants);
    seed(schema.hrEmployees, [{ id: "foreign", name: "Other", storeId: "store-b" }]);
    await expect(api().employeeExtras({ employeeId: "foreign" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(h.reads).toHaveLength(1);
  });
  it("returns only whitelisted extras for one owned employee with BOTH store and employee filters", async () => {
    h.permissions = new Set(grants);
    seed(schema.hrEmployees, [{ id: "e", name: "Employee", baseSalary: 5000 }]);
    seed(schema.hrAdvances, [{ id: "a", employeeId: "e", amount: 100, currency: "USD", status: "approved", reason: "secret" },
      { id: "other", employeeId: "other", amount: 10 }, { id: "foreign", employeeId: "e", storeId: "store-b", amount: 20 }]);
    seed(schema.hrRewardsPenalties, [{ id: "r", employeeId: "e", amount: 50, type: "reward", reason: "private", payrollId: "p" },
      { id: "other", employeeId: "other", amount: 99 }, { id: "foreign", employeeId: "e", storeId: "store-b", amount: 20 }]);
    expect(await api().employeeExtras({ employeeId: "e" })).toEqual({
      advances: [{ id: "a", amount: 100, currency: "USD", status: "approved" }],
      rewards: [{ id: "r", amount: 50, type: "reward" }],
    });
    expect(h.reads).toHaveLength(3);
    expect(Object.keys(h.reads[2].fields)).toEqual(["id", "amount", "type"]);
  });
  it("rejects extra input fields and empty employee ids", async () => {
    h.permissions = new Set(grants);
    await expect(api().employeeExtras({ employeeId: "" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(api().employeeExtras({ employeeId: "e", storeId: "store-b" } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(h.reads).toHaveLength(0);
  });
});
