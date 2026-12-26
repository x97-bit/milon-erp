import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Phase E Batch 5 (HR and payroll): synthetic caller tests with an in-memory database. No production module is touched.
const state = vi.hoisted(() => ({ data: {} as Record<string, any[]>, cash: vi.fn(), journal: vi.fn(), period: vi.fn(), writes: [] as any[] }));
const nameOf = (t: any) => t.__tableName ?? t[Symbol.for("drizzle:Name")];
const column = (c: any): string => typeof c === "string" ? c.split(".").at(-1)! : Object.entries(c?.table ?? {}).find(([, value]) => value === c)?.[0] ?? "";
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
    then: (resolve: any, reject: any) => Promise.resolve((state.data[table] ?? []).filter(r => match(r, predicate)).slice(0, limit).map(r => selection ? Object.fromEntries(Object.entries(selection).map(([k, v]) => [k, r[column(v)]])) : { ...r })).then(resolve, reject),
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
vi.mock("./accountingPeriodGuard", () => ({ assertAccountingPeriodOpen: state.period, parseCanonicalBusinessDate: (value: string) => { if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error("bad date"); return value; } }));
const { hrRouter } = await import("./hrRouter");
const caller = () => hrRouter.createCaller({ req: {} as any, res: {} as any, user: { role: "store_admin", storeId: "synthetic-store", userId: "synthetic-manager", name: "Synthetic" } } as any);
const employee = { id: "synthetic-employee", storeId: "synthetic-store", name: "Synthetic employee", status: "active", isArchived: false, baseSalary: 300_000, salaryCurrency: "IQD", shiftId: null };
const payroll = (extra: any = {}) => ({ id: "synthetic-payroll", storeId: "synthetic-store", employeeId: employee.id, month: 10, year: 2026, currency: "IQD", status: "draft", baseSalary: 300_000, overtimePay: 0, bonuses: 0, deductions: 0, advancesDeducted: 0, netSalary: 300_000, calculationSnapshot: null, ...extra });
function documentSeededFunding() {
  const advance = state.data.hrAdvances[0];
  state.data.xm_hr_advance_funding = [{ id: "funding", storeId: advance.storeId, advanceId: advance.id, kind: "opening", amount: advance.amount, currency: advance.currency, effectiveDate: "2026-09-01", reference: "Synthetic documented delivery", actorId: "synthetic-manager", reversedAt: null }];
}
beforeEach(() => {
  vi.clearAllMocks(); vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-11-25T10:00:00Z"));
  state.data = { stores: [{ id: "synthetic-store" }], hrEmployees: [{ ...employee }] }; state.writes = [];
  state.cash.mockResolvedValue({ id: "synthetic-cash" }); state.journal.mockResolvedValue({ id: "synthetic-journal" }); state.period.mockResolvedValue(undefined);
});
afterEach(() => vi.useRealTimers());

const INT_MAX = 2_147_483_647;
describe("HRP-10 money inputs are whole amounts inside the INT range", () => {
  it("advance amount rejects fractions, overflow and non-finite values", async () => {
    for (const amount of [1000.5, INT_MAX + 1, Number.NaN, Number.POSITIVE_INFINITY, 0]) {
      await expect(caller().advances.create({ employeeId: employee.id, amount, currency: "IQD", requestDate: "2026-10-01", numberOfInstallments: 1 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
    expect(state.data.hrAdvances ?? []).toHaveLength(0);
  });
  it("advance installment count must be an integer", async () => {
    await expect(caller().advances.create({ employeeId: employee.id, amount: 100_000, currency: "IQD", requestDate: "2026-10-01", numberOfInstallments: 2.5 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(state.data.hrAdvances ?? []).toHaveLength(0);
  });
  it("payroll adjustments reject fractions and overflow, and a whole amount still works", async () => {
    state.data.hrPayroll = [payroll()];
    await expect(caller().payroll.update({ id: "synthetic-payroll", bonuses: 0.4, deductions: 0.6 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller().payroll.update({ id: "synthetic-payroll", bonuses: INT_MAX + 1 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(state.data.hrPayroll[0]).toMatchObject({ bonuses: 0, deductions: 0, netSalary: 300_000 });
    await caller().payroll.update({ id: "synthetic-payroll", bonuses: 50_000, deductions: 10_000 });
    expect(state.data.hrPayroll[0]).toMatchObject({ bonuses: 50_000, deductions: 10_000, netSalary: 340_000 });
  });
  it("rejects a gross sum outside INT range even when each adjustment is valid", async () => {
    state.data.hrPayroll = [payroll()];
    // Keep this contract separate so an error-classification defect cannot hide
    // the valid whole-amount success path above.
    await expect(caller().payroll.update({ id: "synthetic-payroll", bonuses: INT_MAX })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(state.data.hrPayroll[0]).toMatchObject({ bonuses: 0, deductions: 0, netSalary: 300_000 });
  });
  it("reward and penalty amounts reject fractions and overflow", async () => {
    await expect(caller().rewardsPenalties.create({ employeeId: employee.id, type: "reward", amount: 10.5, date: "2026-10-01" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller().rewardsPenalties.create({ employeeId: employee.id, type: "penalty", amount: INT_MAX + 1, date: "2026-10-01" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    state.data.hrRewardsPenalties = [{ id: "reward", storeId: "synthetic-store", employeeId: employee.id, payrollId: null, type: "reward", amount: 5_000 }];
    await expect(caller().rewardsPenalties.update({ id: "reward", amount: 0.5 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller().rewardsPenalties.update({ id: "reward", amount: 1e10 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(state.data.hrRewardsPenalties[0].amount).toBe(5_000);
    await caller().rewardsPenalties.create({ employeeId: employee.id, type: "reward", amount: 7_000, date: "2026-10-01" });
    expect(state.data.hrRewardsPenalties.some((r: any) => r.amount === 7_000)).toBe(true);
  });
});

describe("HRP-02 installment plans are exact and never negative", () => {
  it("10 USD over 24 months is rejected instead of producing a negative last installment", async () => {
    await expect(caller().advances.create({ employeeId: employee.id, amount: 10, currency: "USD", requestDate: "2026-01-15", numberOfInstallments: 24 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(state.data.hrAdvances ?? []).toHaveLength(0);
    expect(state.data.hrAdvanceInstallments ?? []).toHaveLength(0);
  });
  it("100,000 over 3 splits as 33,334 / 33,333 / 33,333 with an exact sum", async () => {
    await caller().advances.create({ employeeId: employee.id, amount: 100_000, currency: "IQD", requestDate: "2026-01-15", numberOfInstallments: 3 });
    const amounts = state.data.hrAdvanceInstallments.map((r: any) => r.amount);
    expect(amounts).toEqual([33_334, 33_333, 33_333]);
    expect(amounts.reduce((a: number, b: number) => a + b, 0)).toBe(100_000);
    expect(state.data.hrAdvances[0].monthlyInstallment).toBe(33_334);
  });
  it("an exact multiple stays equal, and 24 installments of 24 units are one each", async () => {
    await caller().advances.create({ employeeId: employee.id, amount: 90_000, currency: "IQD", requestDate: "2026-01-15", numberOfInstallments: 3 });
    expect(state.data.hrAdvanceInstallments.map((r: any) => r.amount)).toEqual([30_000, 30_000, 30_000]);
    state.data.hrAdvanceInstallments = [];
    await caller().advances.create({ employeeId: employee.id, amount: 24, currency: "USD", requestDate: "2026-01-15", numberOfInstallments: 24 });
    expect(state.data.hrAdvanceInstallments.every((r: any) => r.amount === 1)).toBe(true);
  });
  it("splitAdvanceInstallments is exact for many shapes", async () => {
    const { splitAdvanceInstallments } = await import("./hrAdvancePlan");
    for (const [amount, count] of [[7, 3], [100, 24], [1_000_001, 7], [2_147_483_647, 24], [5, 5]] as const) {
      const parts = splitAdvanceInstallments(amount, count)!;
      expect(parts).toHaveLength(count);
      expect(parts.reduce((a, b) => a + b, 0)).toBe(amount);
      expect(Math.min(...parts)).toBeGreaterThanOrEqual(1);
      expect(Math.max(...parts) - Math.min(...parts)).toBeLessThanOrEqual(1);
    }
    expect(splitAdvanceInstallments(10, 24)).toBeNull();
    expect(splitAdvanceInstallments(10.5, 2)).toBeNull();
  });
});

describe("HRP-12 installment due dates follow calendar months", () => {
  it("a 31 January request is due on the last day of each following month, not bunched", async () => {
    await caller().advances.create({ employeeId: employee.id, amount: 90_000, currency: "IQD", requestDate: "2026-01-31", numberOfInstallments: 3 });
    expect(state.data.hrAdvanceInstallments.map((r: any) => r.dueDate)).toEqual(["2026-02-28", "2026-03-31", "2026-04-30"]);
  });
  it("a 12-month plan from 31 October passes the year end and a leap February", async () => {
    await caller().advances.create({ employeeId: employee.id, amount: 120_000, currency: "IQD", requestDate: "2027-10-31", numberOfInstallments: 6 });
    expect(state.data.hrAdvanceInstallments.map((r: any) => r.dueDate)).toEqual(["2027-11-30", "2027-12-31", "2028-01-31", "2028-02-29", "2028-03-31", "2028-04-30"]);
  });
  it("a mid-month request keeps the same day", async () => {
    await caller().advances.create({ employeeId: employee.id, amount: 60_000, currency: "IQD", requestDate: "2026-10-15", numberOfInstallments: 2 });
    expect(state.data.hrAdvanceInstallments.map((r: any) => r.dueDate)).toEqual(["2026-11-15", "2026-12-15"]);
  });
  it("the helper rejects impossible dates and never depends on the host time zone", async () => {
    const { addCalendarMonthsClamped } = await import("./hrAdvancePlan");
    expect(addCalendarMonthsClamped("2026-02-30", 1)).toBeNull();
    expect(addCalendarMonthsClamped("2026-13-01", 1)).toBeNull();
    expect(addCalendarMonthsClamped("not-a-date", 1)).toBeNull();
    expect(addCalendarMonthsClamped("2026-12-31", 2)).toBe("2027-02-28");
    expect(addCalendarMonthsClamped("2024-01-31", 1)).toBe("2024-02-29");
  });
});

describe("HRP-03 advance balances are initialised and settled consistently", () => {
  it("a new advance starts with the full principal outstanding and nothing paid", async () => {
    await caller().advances.create({ employeeId: employee.id, amount: 100_000, currency: "IQD", requestDate: "2026-01-01", numberOfInstallments: 2 });
    expect(state.data.hrAdvances[0]).toMatchObject({ remainingAmount: 100_000, totalPaid: 0 });
  });
  it("a single advance deducted from payroll ends with nothing remaining and the full amount paid", async () => {
    state.data.hrAdvances = [{ id: "advance", storeId: "synthetic-store", employeeId: employee.id, status: "approved", amount: 50_000, currency: "IQD", numberOfInstallments: 1, totalPaid: 0, remainingAmount: 50_000, deductedFromPayrollId: null }];
    documentSeededFunding();
    await caller().payroll.generate({ year: 2026, month: 10 });
    expect(state.data.hrAdvances[0]).toMatchObject({ status: "deducted", totalPaid: 50_000, remainingAmount: 0 });
  });
});

describe("HRP-04 advance status transitions are one-way", () => {
  const advance = (status: string, extra: Record<string, unknown> = {}) => ({ id: "advance", storeId: "synthetic-store", employeeId: employee.id, status, amount: 100_000, currency: "IQD", numberOfInstallments: 1, totalPaid: 0, remainingAmount: 100_000, ...extra });
  it("a pending advance can be approved and then cannot be approved or rejected again", async () => {
    state.data.hrAdvances = [advance("pending")];
    await caller().advances.approve({ id: "advance" });
    expect(state.data.hrAdvances[0].status).toBe("approved");
    await expect(caller().advances.approve({ id: "advance" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller().advances.reject({ id: "advance" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(state.data.hrAdvances[0].status).toBe("approved");
  });
  it("refuses an incomplete installment plan, then approves the same complete exact plan", async () => {
    state.data.hrAdvances = [advance("pending", { numberOfInstallments: 2 })];
    await expect(caller().advances.approve({ id: "advance" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(state.data.hrAdvances[0].status).toBe("pending");
    expect(state.data.hrAdvanceInstallments ?? []).toHaveLength(0);
    state.data.hrAdvanceInstallments = [
      { id: "i1", advanceId: "advance", installmentNumber: 1, amount: 50_000, dueDate: "2026-10-01", isPaid: false },
      { id: "i2", advanceId: "advance", installmentNumber: 2, amount: 50_000, dueDate: "2026-11-01", isPaid: false },
    ];
    await caller().advances.approve({ id: "advance" });
    expect(state.data.hrAdvances[0]).toMatchObject({ status: "approved", totalPaid: 0, remainingAmount: 100_000 });
    expect(state.data.hrAdvanceInstallments).toHaveLength(2);
    expect(state.data.hrAdvanceInstallments.every(row => row.isPaid === false)).toBe(true);
  });
  it("a pending advance can be rejected and then cannot be approved", async () => {
    state.data.hrAdvances = [advance("pending")];
    await caller().advances.reject({ id: "advance" });
    await expect(caller().advances.approve({ id: "advance" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(state.data.hrAdvances[0].status).toBe("rejected");
  });
  it.each(["deducted", "rejected", "approved"])("a %s advance cannot be approved again", async (status) => {
    state.data.hrAdvances = [advance(status, { deductedFromPayrollId: status === "deducted" ? "old" : null })];
    await expect(caller().advances.approve({ id: "advance" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(state.data.hrAdvances[0].status).toBe(status);
  });
  it("an advance of another store cannot be reviewed", async () => {
    state.data.hrAdvances = [advance("pending", { storeId: "other-store" })];
    await expect(caller().advances.approve({ id: "advance" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(state.data.hrAdvances[0].status).toBe("pending");
  });
  it.each(["pending", "rejected", "deducted"])("an installment of a %s advance cannot be marked paid", async (status) => {
    state.data.hrAdvances = [advance(status)];
    state.data.hrAdvanceInstallments = [{ id: "installment", advanceId: "advance", amount: 50_000, isPaid: false }];
    await expect(caller().installments.markPaid({ installmentId: "installment" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(state.data.hrAdvanceInstallments[0].isPaid).toBe(false);
    expect(state.data.hrAdvances[0].status).toBe(status);
  });
});

describe("HRP-09 rewards and penalties counted in payroll are locked", () => {
  const record = (extra: Record<string, unknown> = {}) => ({ id: "reward", storeId: "synthetic-store", employeeId: employee.id, payrollId: null, type: "reward", amount: 50_000, date: "2026-10-05", ...extra });
  it.each(["draft", "confirmed", "paid"])("a record counted in a %s payroll cannot be deleted or edited", async (status) => {
    state.data.hrPayroll = [payroll({ status, bonuses: 50_000 })];
    state.data.hrRewardsPenalties = [record({ payrollId: "synthetic-payroll" })];
    await expect(caller().rewardsPenalties.delete({ id: "reward" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller().rewardsPenalties.update({ id: "reward", amount: 1 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(state.data.hrRewardsPenalties).toHaveLength(1);
    expect(state.data.hrRewardsPenalties[0].amount).toBe(50_000);
  });
  it("a record not yet counted can still be edited and deleted", async () => {
    state.data.hrRewardsPenalties = [record()];
    await caller().rewardsPenalties.update({ id: "reward", amount: 70_000 });
    expect(state.data.hrRewardsPenalties[0].amount).toBe(70_000);
    await caller().rewardsPenalties.delete({ id: "reward" });
    expect(state.data.hrRewardsPenalties).toHaveLength(0);
  });
  it("a record of another store is not found", async () => {
    state.data.hrRewardsPenalties = [record({ storeId: "other-store" })];
    await expect(caller().rewardsPenalties.delete({ id: "reward" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(state.data.hrRewardsPenalties).toHaveLength(1);
  });
});

describe("HRP-13 leave days are calculated and balances are restored", () => {
  const base = { employeeId: employee.id, leaveTypeId: "annual", startDate: "2026-10-01", endDate: "2026-10-03" };
  beforeEach(() => { state.data.hrLeaveTypes = [{ id: "annual", storeId: "synthetic-store", isActive: true }]; });
  const leave = (extra: Record<string, unknown> = {}) => ({ id: "leave", storeId: "synthetic-store", employeeId: employee.id, leaveTypeId: "annual", startDate: "2026-10-01", endDate: "2026-10-03", totalDays: 3, status: "approved", ...extra });
  const balance = (used: number) => ({ id: "balance", storeId: "synthetic-store", employeeId: employee.id, leaveTypeId: "annual", year: 2026, entitled: 21, used });
  it("the server counts inclusive days and ignores a client claim", async () => {
    await caller().leaves.create({ ...base, totalDays: 1 });
    expect(state.data.hrLeaveApplications[0].totalDays).toBe(3);
  });
  it("an end date before the start date or an impossible date is rejected", async () => {
    await expect(caller().leaves.create({ ...base, endDate: "2026-09-30", totalDays: 3 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller().leaves.create({ ...base, endDate: "2026-02-30", totalDays: 3 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(state.data.hrLeaveApplications ?? []).toHaveLength(0);
  });
  it("overlapping pending or approved leave of the same employee is rejected, other statuses are not", async () => {
    state.data.hrLeaveApplications = [leave({ status: "pending" })];
    await expect(caller().leaves.create({ ...base, startDate: "2026-10-03", endDate: "2026-10-05", totalDays: 3 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    state.data.hrLeaveApplications = [leave({ status: "rejected" })];
    await caller().leaves.create({ ...base, startDate: "2026-10-03", endDate: "2026-10-05", totalDays: 3 });
    expect(state.data.hrLeaveApplications).toHaveLength(2);
  });
  it("rejecting an approved leave gives the used days back once", async () => {
    state.data.hrLeaveApplications = [leave()];
    state.data.hrLeaveBalances = [balance(3)];
    await caller().leaves.reject({ id: "leave" });
    expect(state.data.hrLeaveBalances[0].used).toBe(0);
    await expect(caller().leaves.reject({ id: "leave" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(state.data.hrLeaveBalances[0].used).toBe(0);
  });
  it("rejecting a pending leave does not touch the balance", async () => {
    state.data.hrLeaveApplications = [leave({ status: "pending" })];
    state.data.hrLeaveBalances = [balance(5)];
    await caller().leaves.reject({ id: "leave" });
    expect(state.data.hrLeaveBalances[0].used).toBe(5);
    expect(state.data.hrLeaveApplications[0].status).toBe("rejected");
  });
  it("an approved leave inside a confirmed payroll month cannot be rejected", async () => {
    state.data.hrLeaveApplications = [leave()];
    state.data.hrLeaveBalances = [balance(3)];
    state.data.hrPayroll = [payroll({ status: "confirmed" })];
    await expect(caller().leaves.reject({ id: "leave" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(state.data.hrLeaveBalances[0].used).toBe(3);
    expect(state.data.hrLeaveApplications[0].status).toBe("approved");
  });
});

describe("HRP-11 a saved draft cutoff cannot hide a later open check-in", () => {
  const openIn = { id: "later-open-in", storeId: "synthetic-store", employeeId: employee.id, status: "accepted", workDate: "2026-10-16", kind: "in", serverTime: Date.parse("2026-10-16T06:00:00Z") };
  const cutoff = { attendanceDeductionEvidence: { coverage: { throughDate: "2026-10-15" } } };
  it("confirm is blocked by an open check-in after the stored cutoff", async () => {
    state.data.hrPayroll = [payroll({ calculationSnapshot: cutoff })];
    state.data.attendancePunches = [openIn];
    state.data.attendanceCheckoutCorrections = [];
    await expect(caller().payroll.confirm({ month: 10, year: 2026 })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(state.data.hrPayroll[0].status).toBe("draft");
  });
  it("markPaid is blocked by the same open check-in on a confirmed payroll", async () => {
    state.data.hrPayroll = [payroll({ status: "confirmed", calculationSnapshot: cutoff })];
    state.data.attendancePunches = [openIn];
    state.data.attendanceCheckoutCorrections = [];
    await expect(caller().payroll.markPaid({ ids: ["synthetic-payroll"], paymentMethod: "cash" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(state.cash).not.toHaveBeenCalled();
    expect(state.data.hrPayroll[0].status).toBe("confirmed");
  });
  it("a clean month still confirms", async () => {
    state.data.hrPayroll = [payroll({ calculationSnapshot: cutoff })];
    state.data.attendancePunches = [];
    state.data.attendanceCheckoutCorrections = [];
    await caller().payroll.confirm({ month: 10, year: 2026 });
    expect(state.data.hrPayroll[0].status).toBe("confirmed");
  });
});

describe("HRP-07 and HRP-06 payroll payment reversals", () => {
  const paid = (extra: Record<string, unknown> = {}) => payroll({ status: "paid", paidAt: new Date("2026-09-25T10:00:00Z"), paymentMethod: "cash", cashTransactionId: "cash-1", journalEntryId: "journal-1", ...extra });
  it("does not invent the original cost date for an undated legacy payment, then preserves its documented date", async () => {
    state.data.hrPayroll = [paid({ paidAt: null })];
    await expect(caller().payroll.voidPayment({ id: "synthetic-payroll", reason: "Undocumented legacy payment" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED", message: expect.stringContaining("بلا تاريخ") });
    expect(state.data.hrPayroll[0].status).toBe("paid");
    expect(state.data.xm_hr_payroll_cost_events ?? []).toHaveLength(0);
    expect(state.data.financialReversals ?? []).toHaveLength(0);
    state.data.hrPayroll[0].paidAt = new Date("2026-09-25T10:00:00Z");
    await expect(caller().payroll.voidPayment({ id: "synthetic-payroll", reason: "Documented legacy payment" })).resolves.toMatchObject({ success: true });
    expect(state.data.hrPayroll[0].status).toBe("confirmed");
    expect(state.data.xm_hr_payroll_cost_events).toHaveLength(2);
    expect(state.data.xm_hr_payroll_cost_events[0]).toMatchObject({ kind: "payment", effectiveDate: "2026-09-25", amount: 300_000 });
    expect(state.data.xm_hr_payroll_cost_events[1]).toMatchObject({ kind: "reversal", effectiveDate: "2026-11-25", amount: -300_000 });
  });
  it("HRP-07: a payroll that was reversed, paid again and paid out can be reversed a second time, each only once", async () => {
    state.data.hrPayroll = [paid()];
    state.data.financialReversals = [];
    await caller().payroll.voidPayment({ id: "synthetic-payroll", reason: "First synthetic reversal" });
    state.cash.mockResolvedValueOnce({ id: "cash-2" }); state.journal.mockResolvedValueOnce({ id: "journal-2" });
    await caller().payroll.markPaid({ ids: ["synthetic-payroll"], paymentMethod: "cash" });
    expect(state.data.hrPayroll[0]).toMatchObject({ status: "paid", journalEntryId: "journal-2" });
    await expect(caller().payroll.voidPayment({ id: "synthetic-payroll", reason: "Second synthetic reversal" })).resolves.toMatchObject({ success: true });
    const keys = state.data.financialReversals.map((row: any) => row.sourceId);
    expect(new Set(keys).size).toBe(2);
    expect(keys[0]).toBe("synthetic-payroll:journal-1");
    expect(keys[1]).toBe("synthetic-payroll:journal-2");
    await expect(caller().payroll.voidPayment({ id: "synthetic-payroll", reason: "Third attempt" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(state.data.xm_hr_payroll_cost_events.map(row => ({ event: row.paymentEventId, kind: row.kind, day: row.effectiveDate, amount: row.amount }))).toEqual([
      { event: "synthetic-payroll:journal-1", kind: "payment", day: "2026-09-25", amount: 300_000 },
      { event: "synthetic-payroll:journal-1", kind: "reversal", day: "2026-11-25", amount: -300_000 },
      { event: "synthetic-payroll:journal-2", kind: "payment", day: "2026-11-25", amount: 300_000 },
      { event: "synthetic-payroll:journal-2", kind: "reversal", day: "2026-11-25", amount: -300_000 },
    ]);
  });
  it("HRP-07: the same payment event cannot be reversed twice even if the payroll is forced back to paid", async () => {
    state.data.hrPayroll = [paid()];
    state.data.financialReversals = [{ id: "r1", storeId: "synthetic-store", sourceType: "payroll_payment", sourceId: "synthetic-payroll:journal-1" }];
    await expect(caller().payroll.voidPayment({ id: "synthetic-payroll", reason: "Duplicate reversal" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(state.cash).not.toHaveBeenCalled();
    expect(state.journal).not.toHaveBeenCalled();
  });
  it("HRP-07: a legacy reversal keyed by the payroll id alone no longer blocks a newer payment", async () => {
    state.data.hrPayroll = [paid({ journalEntryId: "journal-new" })];
    state.data.financialReversals = [{ id: "legacy", storeId: "synthetic-store", sourceType: "payroll_payment", sourceId: "synthetic-payroll" }];
    await expect(caller().payroll.voidPayment({ id: "synthetic-payroll", reason: "Reverse the new payment" })).resolves.toMatchObject({ success: true });
  });
  it("HRP-07: a very long identity is shortened to fit the 64 character key", async () => {
    const { payrollPaymentReversalSourceId } = await import("./hrPayrollPaymentIdentity");
    const key = payrollPaymentReversalSourceId({ id: "p".repeat(40), journalEntryId: "j".repeat(40) });
    expect(key.length).toBeLessThanOrEqual(64);
    expect(payrollPaymentReversalSourceId({ id: "p".repeat(40), journalEntryId: "k".repeat(40) })).not.toBe(key);
    expect(payrollPaymentReversalSourceId({ id: "legacy-row" })).toBe("legacy-row");
  });
  it("HRP-06: reversing payroll checks the accounting period of the reversal date and stops before any effect when it is closed", async () => {
    // A noncash payment permits an explicitly dated reversal; cash is today-only.
    state.data.hrPayroll = [paid({ paymentMethod: "bank_transfer", cashTransactionId: null })];
    state.data.financialReversals = [];
    await caller().payroll.voidPayment({ id: "synthetic-payroll", reason: "Synthetic audit reversal", reversalDate: "2026-10-01" });
    expect(state.period).toHaveBeenCalledWith(expect.objectContaining({ effectiveDate: "2026-10-01" }));
    state.data.hrPayroll = [paid({ paymentMethod: "bank_transfer", cashTransactionId: null })];
    state.period.mockRejectedValueOnce(Object.assign(new Error("closed"), { code: "CONFLICT" }));
    state.cash.mockClear(); state.journal.mockClear();
    await expect(caller().payroll.voidPayment({ id: "synthetic-payroll", reason: "Closed period reversal", reversalDate: "2026-09-01" })).rejects.toThrow();
    expect(state.cash).not.toHaveBeenCalled();
    expect(state.journal).not.toHaveBeenCalled();
    expect(state.data.hrPayroll[0].status).toBe("paid");
  });
  it("refuses a backdated cash reversal but still reverses the same payment on today's date", async () => {
    state.data.hrPayroll = [paid()];
    await expect(caller().payroll.voidPayment({ id: "synthetic-payroll", reason: "Backdated cash reversal", reversalDate: "2026-10-01" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(state.cash).not.toHaveBeenCalled();
    expect(state.journal).not.toHaveBeenCalled();
    expect(state.data.hrPayroll[0].status).toBe("paid");
    await expect(caller().payroll.voidPayment({ id: "synthetic-payroll", reason: "Today's cash reversal", reversalDate: "2026-11-25" })).resolves.toMatchObject({ success: true });
    expect(state.cash).toHaveBeenCalledTimes(1);
    expect(state.data.hrPayroll[0]).toMatchObject({ status: "confirmed", cashTransactionId: null, journalEntryId: null });
  });
});

describe("HRP-01 advance recovery is capped at earnings and the rest is carried", () => {
  const single = (extra: Record<string, unknown> = {}) => ({ id: "advance", storeId: "synthetic-store", employeeId: employee.id, status: "approved", amount: 500_000, currency: "IQD", numberOfInstallments: 1, totalPaid: 0, remainingAmount: 500_000, requestDate: "2026-09-01", deductedFromPayrollId: null, ...extra });
  it("does not recover an approved but unfunded advance, then recovers after documented delivery", async () => {
    state.data.hrAdvances = [single()];
    await expect(caller().payroll.generate({ year: 2026, month: 10 })).resolves.toMatchObject({ success: true, count: 1, warning: expect.stringContaining("غير الموثق") });
    const id = state.data.hrPayroll[0].id;
    expect(state.data.hrPayroll[0]).toMatchObject({ advancesDeducted: 0, netSalary: 300_000 });
    expect(state.data.hrAdvances[0]).toMatchObject({ totalPaid: 0, remainingAmount: 500_000 });
    expect(state.data.xm_hr_payroll_recoveries ?? []).toHaveLength(0);
    documentSeededFunding();
    await caller().payroll.generate({ year: 2026, month: 10 });
    expect(state.data.hrPayroll).toHaveLength(1);
    expect(state.data.hrPayroll[0]).toMatchObject({ id, advancesDeducted: 300_000, netSalary: 0 });
    expect(state.data.hrAdvances[0]).toMatchObject({ totalPaid: 300_000, remainingAmount: 200_000 });
    expect(state.data.xm_hr_payroll_recoveries).toHaveLength(1);
    expect(state.data.xm_hr_payroll_recoveries[0]).toMatchObject({ payrollId: id, advanceId: "advance", amount: 300_000, released: 0, installmentId: null });
  });
  it("a 500,000 advance against a 300,000 salary recovers 300,000 and keeps 200,000 owed", async () => {
    state.data.hrAdvances = [single()];
    documentSeededFunding();
    await caller().payroll.generate({ year: 2026, month: 10 });
    expect(state.data.hrPayroll[0]).toMatchObject({ advancesDeducted: 300_000, netSalary: 0 });
    expect(state.data.hrAdvances[0]).toMatchObject({ status: "approved", totalPaid: 300_000, remainingAmount: 200_000, deductedFromPayrollId: null });
  });
  it("regenerating the same draft does not recover the same money twice", async () => {
    state.data.hrAdvances = [single()];
    documentSeededFunding();
    await caller().payroll.generate({ year: 2026, month: 10 });
    await caller().payroll.generate({ year: 2026, month: 10 });
    expect(state.data.hrPayroll).toHaveLength(1);
    expect(state.data.hrPayroll[0].advancesDeducted).toBe(300_000);
    expect(state.data.hrAdvances[0].totalPaid).toBe(300_000);
  });
  it("the next month's payroll collects the carried balance and closes the advance", async () => {
    state.data.hrAdvances = [single({ totalPaid: 300_000, remainingAmount: 200_000 })];
    documentSeededFunding();
    await caller().payroll.generate({ year: 2026, month: 11 });
    const november = state.data.hrPayroll.find((row: any) => row.month === 11);
    expect(november).toMatchObject({ advancesDeducted: 200_000, netSalary: 100_000 });
    expect(state.data.hrAdvances[0]).toMatchObject({ status: "deducted", totalPaid: 500_000, remainingAmount: 0 });
  });
  it("deductions and earnings are respected: penalties reduce what can be recovered", async () => {
    state.data.hrAdvances = [single({ amount: 100_000, remainingAmount: 100_000 })];
    state.data.hrRewardsPenalties = [{ id: "pen", storeId: "synthetic-store", employeeId: employee.id, payrollId: null, type: "penalty", amount: 250_000, date: "2026-10-05" }];
    documentSeededFunding();
    await caller().payroll.generate({ year: 2026, month: 10 });
    expect(state.data.hrPayroll[0]).toMatchObject({ deductions: 250_000, advancesDeducted: 50_000, netSalary: 0 });
    expect(state.data.hrAdvances[0]).toMatchObject({ status: "approved", totalPaid: 50_000, remainingAmount: 50_000 });
  });
  it("an installment that does not fit stays unpaid and due, and is not marked deducted", async () => {
    state.data.hrAdvances = [single({ numberOfInstallments: 2, amount: 800_000, remainingAmount: 800_000 })];
    state.data.hrAdvanceInstallments = [
      { id: "i1", advanceId: "advance", installmentNumber: 1, amount: 400_000, dueDate: "2026-10-15", isPaid: false, payrollId: null },
      { id: "i2", advanceId: "advance", installmentNumber: 2, amount: 400_000, dueDate: "2026-11-15", isPaid: false, payrollId: null },
    ];
    documentSeededFunding();
    await caller().payroll.generate({ year: 2026, month: 10 });
    expect(state.data.hrPayroll[0]).toMatchObject({ advancesDeducted: 0, netSalary: 300_000 });
    expect(state.data.hrAdvanceInstallments[0]).toMatchObject({ isPaid: false, payrollId: null });
    expect(state.data.hrAdvances[0]).toMatchObject({ status: "approved", totalPaid: 0 });
  });
  it("an installment that fits is claimed, and an overdue earlier one is collected first", async () => {
    state.data.hrAdvances = [single({ numberOfInstallments: 3, amount: 360_000, remainingAmount: 360_000 })];
    state.data.hrAdvanceInstallments = [
      { id: "i1", advanceId: "advance", installmentNumber: 1, amount: 120_000, dueDate: "2026-09-15", isPaid: false, payrollId: null },
      { id: "i2", advanceId: "advance", installmentNumber: 2, amount: 120_000, dueDate: "2026-10-15", isPaid: false, payrollId: null },
      { id: "i3", advanceId: "advance", installmentNumber: 3, amount: 120_000, dueDate: "2026-11-15", isPaid: false, payrollId: null },
    ];
    documentSeededFunding();
    await caller().payroll.generate({ year: 2026, month: 10 });
    expect(state.data.hrPayroll[0]).toMatchObject({ advancesDeducted: 240_000, netSalary: 60_000 });
    expect(state.data.hrAdvanceInstallments.map((row: any) => row.isPaid)).toEqual([true, true, false]);
    expect(state.data.hrAdvances[0]).toMatchObject({ status: "approved", totalPaid: 240_000, remainingAmount: 120_000 });
  });
  it("an advance in another currency is still rejected, never converted", async () => {
    state.data.hrAdvances = [single({ currency: "USD", amount: 100, remainingAmount: 100 })];
    documentSeededFunding();
    await expect(caller().payroll.generate({ year: 2026, month: 10 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
  it("the pure planner never exceeds capacity and never goes negative", async () => {
    const { planAdvanceRecovery } = await import("./hrAdvanceRecovery");
    const plan = planAdvanceRecovery({ capacity: -5, installments: [{ id: "a", advanceId: "x", amount: 10, dueDate: "2026-10-01", installmentNumber: 1 }], singles: [{ id: "s", outstanding: 30, requestDate: "2026-01-01" }] });
    expect(plan).toEqual({ installmentIds: [], singles: [], recovered: 0, deferred: 40 });
    const partial = planAdvanceRecovery({ capacity: 25, installments: [], singles: [{ id: "s1", outstanding: 20, requestDate: "2026-01-01" }, { id: "s2", outstanding: 20, requestDate: "2026-02-01" }] });
    expect(partial.recovered).toBe(25);
    expect(partial.singles).toEqual([{ id: "s1", recovered: 20, settled: true }, { id: "s2", recovered: 5, settled: false }]);
  });
});

describe("HRP-05 manual installment repayment reaches the till and the journal", () => {
  const seed = (advanceExtra: Record<string, unknown> = {}) => {
    state.data.hrAdvances = [{ id: "advance", storeId: "synthetic-store", employeeId: employee.id, status: "approved", amount: 100_000, currency: "IQD", numberOfInstallments: 2, totalPaid: 0, remainingAmount: 100_000, ...advanceExtra }];
    const part = state.data.hrAdvances[0].amount / 2;
    state.data.hrAdvanceInstallments = [
      { id: "installment", advanceId: "advance", installmentNumber: 1, amount: part, dueDate: "2026-11-01", isPaid: false, payrollId: null },
      { id: "installment-2", advanceId: "advance", installmentNumber: 2, amount: part, dueDate: "2026-12-01", isPaid: false, payrollId: null },
    ];
    documentSeededFunding();
  };
  it("records a cash-in till row and a debit journal entry, then marks the installment paid", async () => {
    seed();
    await caller().installments.markPaid({ installmentId: "installment" });
    expect(state.cash).toHaveBeenCalledWith(expect.objectContaining({ transactionType: "advance_repayment", direction: "in", amountIQD: 50_000, amountUSD: 0, referenceType: "hr_advance_installment", referenceId: "installment" }));
    expect(state.journal).toHaveBeenCalledWith(expect.objectContaining({ entryType: "advance_repayment", debitAmountIQD: 50_000, creditAmountIQD: 0, referenceId: "installment" }));
    expect(state.period).toHaveBeenCalledWith(expect.objectContaining({ effectiveDate: "2026-11-25" }));
    expect(state.data.hrAdvanceInstallments[0]).toMatchObject({ isPaid: true, paidDate: "2026-11-25" });
    expect(state.data.hrAdvances[0]).toMatchObject({ totalPaid: 50_000, remainingAmount: 50_000 });
  });
  it("refuses repayment without delivery evidence, then accepts the same complete funded loan", async () => {
    seed();
    state.data.xm_hr_advance_funding = [];
    await expect(caller().installments.markPaid({ installmentId: "installment" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(state.cash).not.toHaveBeenCalled();
    expect(state.journal).not.toHaveBeenCalled();
    expect(state.data.hrAdvanceInstallments[0].isPaid).toBe(false);
    expect(state.data.hrAdvances[0]).toMatchObject({ totalPaid: 0, remainingAmount: 100_000 });
    documentSeededFunding();
    await expect(caller().installments.markPaid({ installmentId: "installment" })).resolves.toEqual({ success: true });
    expect(state.cash).toHaveBeenCalledTimes(1);
    expect(state.journal).toHaveBeenCalledTimes(1);
    expect(state.data.hrAdvanceInstallments[0].isPaid).toBe(true);
    expect(state.data.hrAdvances[0]).toMatchObject({ totalPaid: 50_000, remainingAmount: 50_000 });
  });
  it("keeps USD separate: a USD advance is received in USD only", async () => {
    seed({ currency: "USD", amount: 200, remainingAmount: 200 });
    state.data.hrAdvanceInstallments[0].amount = 50;
    state.data.hrAdvanceInstallments[1].amount = 150;
    await caller().installments.markPaid({ installmentId: "installment" });
    expect(state.cash).toHaveBeenCalledWith(expect.objectContaining({ amountIQD: 0, amountUSD: 50, currency: "USD" }));
    expect(state.journal).toHaveBeenCalledWith(expect.objectContaining({ debitAmountIQD: 0, debitAmountUSD: 50 }));
  });
  it("refuses and changes nothing when the till is closed", async () => {
    seed();
    state.cash.mockResolvedValueOnce(null);
    await expect(caller().installments.markPaid({ installmentId: "installment" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(state.journal).not.toHaveBeenCalled();
    expect(state.data.hrAdvanceInstallments[0].isPaid).toBe(false);
    expect(state.data.hrAdvances[0].totalPaid).toBe(0);
  });
  it("refuses a closed accounting period before touching the till", async () => {
    seed();
    state.period.mockRejectedValueOnce(new Error("period closed"));
    await expect(caller().installments.markPaid({ installmentId: "installment" })).rejects.toThrow();
    expect(state.cash).not.toHaveBeenCalled();
    expect(state.data.hrAdvanceInstallments[0].isPaid).toBe(false);
  });
  it("refuses a back-dated or future cash repayment", async () => {
    seed();
    await expect(caller().installments.markPaid({ installmentId: "installment", paidDate: "2026-10-01" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(state.cash).not.toHaveBeenCalled();
  });
  it("the money registry classifies the new type as an incoming collection", async () => {
    const money = await import("../shared/dailyMoney");
    expect(money.moneyCategoryFor("advance_repayment")).toBe("collections");
    expect(money.moneyTypeLabel("advance_repayment")).toBe("سداد قسط سلفة موظف");
  });
});
