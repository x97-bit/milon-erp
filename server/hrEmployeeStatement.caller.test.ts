import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Synthetic route tests only. No production db/auth/storage module is imported.
const state = vi.hoisted(() => ({ data: {} as Record<string, any[]>, cash: vi.fn(), journal: vi.fn(), period: vi.fn(), writes: [] as any[] }));
const nameOf = (t: any) => t.__tableName;
const column = (c: string) => c.split(".").at(-1)!;
function match(row: any, p: any): boolean {
  if (!p) return true;
  if (p.op === "and") return p.parts.filter(Boolean).every((x: any) => match(row, x));
  if (p.op === "or") return p.parts.filter(Boolean).some((x: any) => match(row, x));
  const value = row[column(p.field ?? "")];
  if (p.op === "eq") return value === p.value;
  if (p.op === "in") return p.value.includes(value);
  if (p.op === "null") return value == null;
  if (p.op === "gte") return value >= p.value;
  if (p.op === "lte") return value <= p.value;
  if (p.op === "lt") return value < p.value;
  return true;
}
function select(selection?: any): any {
  let table = "", predicate: any, limit = Infinity;
  const q: any = {
    from: (t: any) => { table = nameOf(t); return q; },
    where: (p: any) => { predicate = p; return q; },
    limit: (n: number) => { limit = n; return q; },
    for: () => q, orderBy: () => q, groupBy: () => q,
    then: (resolve: any, reject: any) => Promise.resolve((state.data[table] ?? []).filter(r => match(r, predicate)).slice(0, limit).map(r => selection ? Object.fromEntries(Object.entries(selection).map(([k, v]) => [k, r[column(String(v))]])) : { ...r })).then(resolve, reject),
  };
  return q;
}
function insert(t: any) {
  return { values: async (values: any) => {
    const rows = (Array.isArray(values) ? values : [values]).map(r => ({ ...r }));
    state.data[nameOf(t)] ??= []; state.data[nameOf(t)].push(...rows);
    state.writes.push({ table: nameOf(t), rows });
    return { affectedRows: rows.length };
  } };
}
function update(t: any) {
  return { set: (values: any) => ({ where: async (p: any) => {
    const rows = (state.data[nameOf(t)] ?? []).filter(r => match(r, p));
    rows.forEach(r => Object.assign(r, values)); return { affectedRows: rows.length };
  } }) };
}
function remove(t: any) {
  return { where: async (p: any) => { state.data[nameOf(t)] = (state.data[nameOf(t)] ?? []).filter(r => !match(r, p)); } };
}
vi.mock("./db", () => {
  const tables = new Map();
  const schema = new Proxy({}, { get: (_target, prop: string) => {
    if (!tables.has(prop)) tables.set(prop, new Proxy({ __tableName: prop }, { get: (t: any, f: string) => f === "__tableName" ? t.__tableName : `${prop}.${f}` }));
    return tables.get(prop);
  } });
  const db: any = { select, insert, update, delete: remove };
  db.transaction = async (fn: any) => fn(db);
  return { db, schema };
});
vi.mock("drizzle-orm", () => ({
  eq: (field: any, value: any) => ({ op: "eq", field, value }),
  and: (...parts: any[]) => ({ op: "and", parts }), or: (...parts: any[]) => ({ op: "or", parts }),
  inArray: (field: any, value: any) => ({ op: "in", field, value }),
  gte: (field: any, value: any) => ({ op: "gte", field, value }), lte: (field: any, value: any) => ({ op: "lte", field, value }), lt: (field: any, value: any) => ({ op: "lt", field, value }),
  desc: vi.fn(), count: vi.fn(), sql: (parts: TemplateStringsArray, field: any) => ({ op: parts.join("").includes("IS NULL") ? "null" : "sql", field }),
}));
vi.mock("./trpc", async () => {
  const { initTRPC, TRPCError } = await import("@trpc/server");
  const t = initTRPC.context<any>().create();
  return { router: t.router, middleware: t.middleware, clearPrincipalCache: vi.fn(), protectedProcedure: t.procedure.use(({ ctx, next }) => {
    if (!ctx.user) throw new TRPCError({ code: "UNAUTHORIZED" }); return next();
  }) };
});
vi.mock("./permissionMiddleware", async () => {
  const { TRPCError } = await import("@trpc/server");
  return { requirePermission: (permission: string) => ({ ctx, next }: any) => {
    if (ctx.user.role !== "store_admin" && !ctx.user.permissions?.includes(permission)) throw new TRPCError({ code: "FORBIDDEN" }); return next();
  } };
});
vi.mock("./attendance/service", () => ({ syncPayrollAttendance: vi.fn(), syncStoreAttendance: vi.fn(), getAttendanceSettings: vi.fn(async () => ({ trackingStartDate: null })), computeEmployeeRange: vi.fn(), isValidAttendanceDate: () => true }));
vi.mock("./attendance/storePayrollPolicy", () => ({ getStoreAttendancePayrollPolicy: vi.fn(async () => null) }));
vi.mock("./hrPayrollAttendanceReport", () => ({ buildHrPayrollAttendanceReport: vi.fn() }));
vi.mock("./financePostingService", () => ({ addCashTransaction: state.cash, addJournalEntry: state.journal }));
vi.mock("./accountingPeriodGuard", () => ({ assertAccountingPeriodOpen: state.period }));
const { hrRouter } = await import("./hrRouter");
const caller = () => hrRouter.createCaller({ req: {} as any, res: {} as any, user: { role: "store_admin", storeId: "synthetic-store", userId: "synthetic-manager", name: "Synthetic" } } as any);
const employee = { id: "synthetic-employee", storeId: "synthetic-store", name: "Synthetic employee", status: "active", isArchived: false, baseSalary: 300_000, salaryCurrency: "IQD", shiftId: null };
const payroll = (extra: any = {}) => ({ id: "synthetic-payroll", storeId: "synthetic-store", employeeId: employee.id, month: 10, year: 2026, currency: "IQD", status: "draft", baseSalary: 300_000, overtimePay: 0, bonuses: 0, deductions: 0, advancesDeducted: 0, netSalary: 300_000, calculationSnapshot: null, ...extra });
beforeEach(() => {
  vi.clearAllMocks(); vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-11-25T10:00:00Z"));
  state.data = { stores: [{ id: "synthetic-store" }], hrEmployees: [{ ...employee }] }; state.writes = [];
  state.cash.mockResolvedValue({ id: "synthetic-cash" }); state.journal.mockResolvedValue({ id: "synthetic-journal" }); state.period.mockResolvedValue(undefined);
});
afterEach(() => vi.useRealTimers());

describe("HRP-08 employee annual statement keeps IQD and USD separate", () => {
  it("running balance is per currency and never adds IQD to USD", async () => {
    state.data.hrPayroll = [
      payroll({ id: "iqd", month: 9, currency: "IQD", netSalary: 100_000 }),
      payroll({ id: "usd", month: 10, currency: "USD", netSalary: 100 }),
    ];
    const result = await caller().payroll.employeeStatement({ employeeId: employee.id, year: 2026 });
    expect(result.entries.map((e: any) => [e.currency, e.remaining])).toEqual([["IQD", 100_000], ["USD", 100]]);
  });
  it("returns totalsByCurrency; the legacy scalar is IQD only", async () => {
    state.data.hrPayroll = [
      payroll({ id: "a", month: 7, currency: "IQD", netSalary: 100_000, status: "paid" }),
      payroll({ id: "b", month: 8, currency: "IQD", netSalary: 200_000 }),
      payroll({ id: "c", month: 9, currency: "USD", netSalary: 300 }),
      payroll({ id: "d", month: 10, currency: "USD", netSalary: 50, status: "paid" }),
    ];
    const result: any = await caller().payroll.employeeStatement({ employeeId: employee.id, year: 2026 });
    expect(result.totalsByCurrency).toEqual({
      IQD: { accrued: 300_000, paid: 100_000, outstanding: 200_000 },
      USD: { accrued: 350, paid: 50, outstanding: 300 },
    });
    expect(result.totalOutstanding).toBe(200_000);
    expect(result.entries.map((e: any) => e.remaining)).toEqual([0, 200_000, 300, 300]);
  });
  it("an interleaved IQD / USD sequence keeps independent balances", async () => {
    state.data.hrPayroll = [
      payroll({ id: "a", month: 1, currency: "USD", netSalary: 10 }),
      payroll({ id: "b", month: 2, currency: "IQD", netSalary: 1_000 }),
      payroll({ id: "c", month: 3, currency: "USD", netSalary: 20 }),
      payroll({ id: "d", month: 4, currency: "IQD", netSalary: 2_000 }),
    ];
    const result: any = await caller().payroll.employeeStatement({ employeeId: employee.id, year: 2026 });
    expect(result.entries.map((e: any) => e.remaining)).toEqual([10, 1_000, 30, 3_000]);
  });
});
