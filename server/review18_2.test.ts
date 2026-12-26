import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computeDay, type DayResult, type DayRules, type PunchLite, type ShiftDef } from "../shared/attendance/engine/day";
import { weekdayOf, zonedToUtc } from "../shared/attendance/engine/time";
import { STORE_ATTENDANCE_PAYROLL_POLICY_KEY } from "../shared/attendance/storePayrollPolicy";

type Row = Record<string, any>;
type Predicate = { type: string; field?: string; value?: any; conditions?: Predicate[] };
const state = vi.hoisted(() => ({
  rows: {} as Record<string, Row[]>,
  writes: [] as { table: string; ids: string[] }[],
  days: [] as DayResult[],
  trackingStartDate: "2026-10-01" as string | null,
  compute: vi.fn(),
  sync: vi.fn(),
}));

function matches(row: Row, predicate?: Predicate): boolean {
  if (!predicate) return true;
  if (predicate.type === "and") return predicate.conditions!.every(p => matches(row, p));
  if (predicate.type === "or") return predicate.conditions!.some(p => matches(row, p));
  const value = row[predicate.field!.split(".").at(-1)!];
  if (predicate.type === "eq") return value === predicate.value;
  if (predicate.type === "in") return predicate.value.includes(value);
  if (predicate.type === "gte") return value >= predicate.value;
  if (predicate.type === "lte") return value <= predicate.value;
  if (predicate.type === "lt") return value < predicate.value;
  throw new Error(`Unexpected test predicate: ${predicate.type}`);
}

vi.mock("drizzle-orm", () => ({
  eq: (field: string, value: unknown) => ({ type: "eq", field, value }),
  gte: (field: string, value: unknown) => ({ type: "gte", field, value }),
  lte: (field: string, value: unknown) => ({ type: "lte", field, value }),
  lt: (field: string, value: unknown) => ({ type: "lt", field, value }),
  inArray: (field: string, value: unknown[]) => ({ type: "in", field, value }),
  and: (...conditions: Predicate[]) => ({ type: "and", conditions: conditions.filter(Boolean) }),
  or: (...conditions: Predicate[]) => ({ type: "or", conditions: conditions.filter(Boolean) }),
  desc: (field: string) => field,
  count: () => ({ type: "count" }),
  sql: () => { throw new Error("No SQL execution is allowed in this fixture"); },
}));

vi.mock("./db", () => {
  // A table/column proxy is metadata only; no driver or connection is imported.
  const schema = new Proxy({}, {
    get: (_target, name: string) => new Proxy({ tableName: name }, {
      get: (table, field: string) => field === "tableName" ? table.tableName : `${name}.${field}`,
    }),
  });
  const db: any = {
    select: (selection?: Record<string, unknown>) => {
      let source = "";
      let predicate: Predicate | undefined;
      let limit = Infinity;
      const resolve = () => (state.rows[source] ?? []).filter(row => matches(row, predicate)).slice(0, limit)
        .map(row => selection ? Object.fromEntries(Object.entries(selection).map(([key, column]) => [key, row[String(column).split(".").at(-1)!]])) : { ...row });
      const chain: any = {
        from: (table: any) => { source = table.tableName; return chain; },
        where: (next: Predicate) => { predicate = next; return chain; },
        limit: (next: number) => { limit = next; return chain; },
        for: () => chain,
        orderBy: () => chain,
        then: (yes: any, no: any) => Promise.resolve(resolve()).then(yes, no),
      };
      return chain;
    },
    insert: (table: any) => ({ values: async (values: Row | Row[]) => {
      const rows = (Array.isArray(values) ? values : [values]).map(row => ({ ...row }));
      state.rows[table.tableName] = [...(state.rows[table.tableName] ?? []), ...rows];
      state.writes.push({ table: table.tableName, ids: rows.map(row => row.id) });
      return { affectedRows: rows.length };
    } }),
    update: (table: any) => ({ set: (values: Row) => ({ where: async (predicate: Predicate) => {
      const rows = (state.rows[table.tableName] ?? []).filter(row => matches(row, predicate));
      rows.forEach(row => Object.assign(row, values));
      state.writes.push({ table: table.tableName, ids: rows.map(row => row.id) });
      return { affectedRows: rows.length };
    } }) }),
    transaction: async (callback: (tx: any) => unknown) => callback(db),
  };
  return { db, schema, queryCache: { get: vi.fn(), set: vi.fn(), invalidate: vi.fn() }, CACHE_TTL: { SUBSCRIPTION: 60_000 } };
});
vi.mock("./financePostingService", () => ({ addCashTransaction: vi.fn(), addJournalEntry: vi.fn() }));
vi.mock("./accountingPeriodGuard", () => ({ assertAccountingPeriodOpen: vi.fn(), parseCanonicalBusinessDate: vi.fn() }));
vi.mock("./attendance/service", () => ({
  syncPayrollAttendance: state.sync,
  syncStoreAttendance: vi.fn(),
  computeEmployeeRange: state.compute,
  getAttendanceSettings: async () => ({ trackingStartDate: state.trackingStartDate, graceMinutes: 10, lateCountMode: "after_grace", halfDayLateMinutes: 240 }),
  isValidAttendanceDate: vi.fn(),
  todayInBaghdad: () => "2026-10-26",
}));

// Payroll generation, classification, overtime policy and security middleware stay real.
const { hrRouter } = await import("./hrRouter");
const context = { req: {} as any, res: {} as any, user: { userId: "synthetic-owner", storeId: "synthetic-store", role: "admin" as const, name: "مدير اختباري" } };
const generate = () => hrRouter.createCaller(context).payroll.generate({ month: 10, year: 2026 });
const date = "2026-10-07";
const timezone = "Asia/Baghdad";
const rules: DayRules = { timezone, weekendDays: [], graceMinutes: 10, lateCountMode: "after_grace", halfDayLateMinutes: 240, earlyLeaveGraceMinutes: 5, overtimeMinMinutes: 30, missingOutAfterHours: 4 };
const shift: ShiftDef = { startTime: "08:00", endTime: "16:00", breakMinutes: 0, weekendDays: [] };
const at = (day: string, time: string) => zonedToUtc(day, time, timezone);
function engineDay(punches: PunchLite[], options: { holiday?: boolean; date?: string; shift?: ShiftDef } = {}) {
  return computeDay(options.shift ?? shift, punches, rules, { date: options.date ?? date, nowMs: at("2026-10-26", "15:00"), isHoliday: options.holiday ?? true, leaveType: null });
}
function completedDay() {
  // 4.5h span minus a 30m mid-day exit = 4 completed overtime hours.
  return engineDay([
    { kind: "in", time: at(date, "10:00") }, { kind: "out", time: at(date, "12:00") },
    { kind: "in", time: at(date, "12:30") }, { kind: "out", time: at(date, "14:30") },
  ]);
}
function legacy(status: string, day = date, overtimeHours = "0") {
  return { id: `synthetic-${status}-${day}`, storeId: "synthetic-store", employeeId: "synthetic-employee", date: day, status, lateMinutes: 60, earlyLeaveMinutes: 60, overtimeHours };
}
function disableOvertime(effectiveFrom = date) {
  state.rows.settings = [{ storeId: "synthetic-store", key: STORE_ATTENDANCE_PAYROLL_POLICY_KEY, value: JSON.stringify({ version: 1, storeId: "synthetic-store", overtimePay: { enabled: false, effectiveFrom }, initialGracePeriods: [] }) }];
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-26T12:00:00Z"));
  vi.clearAllMocks();
  state.trackingStartDate = "2026-10-01";
  state.days = [];
  state.writes = [];
  state.rows = {
    stores: [{ id: "synthetic-store" }],
    hrEmployees: [{ id: "synthetic-employee", storeId: "synthetic-store", status: "active", isArchived: false, baseSalary: 300_000, salaryCurrency: "IQD", shiftId: "synthetic-shift" }],
    hrShifts: [{ id: "synthetic-shift", storeId: "synthetic-store", officialHours: "8", absentDeductionDays: "1", lateDeductionPerMinute: 100, earlyLeaveDeductionPerMinute: 100, overtimePricePerHour: 2_000 }],
    hrShiftDays: [],
    hrHolidays: [{ id: "synthetic-holiday", storeId: "synthetic-store", date, isRecurring: false }],
    hrAttendance: [], hrPayroll: [], settings: [], hrRewardsPenalties: [], hrAdvances: [],
  };
  state.sync.mockResolvedValue({ employees: 1, written: 0, removed: 0 });
  state.compute.mockImplementation(async () => ({ days: state.days, leaveDays: new Map(), punches: [], appliedCorrections: new Map() }));
});
afterEach(() => vi.useRealTimers());

describe("review18 #2: official holiday payroll overtime", () => {
  it("pays all completed engine holiday hours without attendance deductions, including mid-day gaps", async () => {
    const day = completedDay();
    expect(day).toMatchObject({ status: "holiday", workedMinutes: 240, overtimeMinutes: 240, isWorkingDay: false });
    const original = JSON.stringify(day);
    state.days = [day];
    await generate();
    expect(state.rows.hrPayroll[0]).toMatchObject({ overtimePay: 8_000, deductions: 0, netSalary: 308_000, currency: "IQD" });
    expect(JSON.stringify(day)).toBe(original);
    expect(state.compute).toHaveBeenCalledWith(expect.objectContaining({ from: "2026-10-01", to: "2026-10-26", storeId: "synthetic-store" }));
  });

  it.each(["absent", "half_day", "late"])("waives legacy holiday %s deductions but retains known overtime", async status => {
    state.trackingStartDate = null;
    state.rows.hrAttendance = [legacy(status, date, "2")];
    await generate();
    expect(state.rows.hrPayroll[0]).toMatchObject({ overtimePay: 4_000, deductions: 0, netSalary: 304_000 });
    expect(state.compute).not.toHaveBeenCalled();
  });

  it("does not invent overtime for no punches, IN-only, OUT-only, or below-threshold holiday work", async () => {
    state.days = [engineDay([]), engineDay([{ kind: "in", time: at(date, "10:00") }]), engineDay([{ kind: "out", time: at(date, "14:00") }]), engineDay([{ kind: "in", time: at(date, "10:00") }, { kind: "out", time: at(date, "10:20") }])];
    expect(state.days.every(day => day.overtimeMinutes === 0)).toBe(true);
    await generate();
    expect(state.rows.hrPayroll[0]).toMatchObject({ overtimePay: 0, deductions: 0, netSalary: 300_000 });
  });

  it("uses engine sources once rather than also paying their disposable projection, and refreshes without accumulation", async () => {
    state.days = [completedDay()];
    state.rows.hrAttendance = [legacy("present", date, "4")];
    await generate();
    const id = state.rows.hrPayroll[0].id;
    await generate();
    await generate();
    expect(state.rows.hrPayroll).toHaveLength(1);
    expect(state.rows.hrPayroll[0]).toMatchObject({ id, overtimePay: 8_000, deductions: 0, netSalary: 308_000 });
  });

  it("keeps automatic salary/hour fallback, custom official hours and USD without conversion", async () => {
    state.days = [completedDay()];
    Object.assign(state.rows.hrEmployees[0], { baseSalary: 300, salaryCurrency: "USD" });
    state.rows.hrShifts[0].overtimePricePerHour = 0;
    state.rows.hrShiftDays = [{ shiftId: "synthetic-shift", dayOfWeek: weekdayOf(date), customOfficialHours: "4" }];
    await generate();
    expect(state.rows.hrPayroll[0]).toMatchObject({ currency: "USD", overtimePay: 15, deductions: 0, netSalary: 315 });
  });

  it("respects the disabled overtime-pay policy while keeping completed attendance minutes intact", async () => {
    state.days = [completedDay()];
    disableOvertime();
    await generate();
    expect(state.rows.hrPayroll[0]).toMatchObject({ overtimePay: 0, deductions: 0, netSalary: 300_000 });
    expect(state.days[0].overtimeMinutes).toBe(240);
  });

  it("keeps earlier overtime eligible but applies the policy at a known Baghdad checkout across midnight", async () => {
    disableOvertime("2026-10-08");
    state.days = [completedDay()];
    await generate();
    expect(state.rows.hrPayroll[0].overtimePay).toBe(8_000);
    state.days = [engineDay([{ kind: "in", time: at(date, "22:00") }, { kind: "out", time: at("2026-10-08", "02:00") }], { shift: { ...shift, startTime: "22:00", endTime: "06:00" } })];
    expect(state.days[0].overtimeMinutes).toBe(240);
    await generate();
    expect(state.rows.hrPayroll[0]).toMatchObject({ overtimePay: 0, deductions: 0 });
  });

  it.each(["confirmed", "paid"])("does not rewrite a %s payroll or any prior-period payroll", async status => {
    state.days = [completedDay()];
    const locked = { id: "synthetic-locked", storeId: "synthetic-store", employeeId: "synthetic-employee", month: 10, year: 2026, status, currency: "IQD", overtimePay: 123, netSalary: 300_123 };
    const previous = { ...locked, id: "synthetic-previous", month: 9, status: "draft", overtimePay: 456 };
    state.rows.hrPayroll = [locked, previous];
    const before = JSON.stringify(state.rows.hrPayroll);
    await generate();
    expect(JSON.stringify(state.rows.hrPayroll)).toBe(before);
    expect(state.writes).toEqual([]);
    expect(state.compute).not.toHaveBeenCalled();
  });

  it("does not reset a legacy draft or modify an earlier draft while creating the current payroll", async () => {
    state.days = [completedDay()];
    const previous = { id: "synthetic-previous", storeId: "synthetic-store", employeeId: "synthetic-employee", month: 9, year: 2026, status: "draft", overtimePay: 456 };
    state.rows.hrPayroll = [previous];
    await generate();
    expect(state.rows.hrPayroll[0]).toEqual(previous);
    const current = state.rows.hrPayroll[1];
    current.calculationSnapshot = null;
    current.overtimePay = 123;
    const before = JSON.stringify(current);
    state.writes = [];
    await generate();
    expect(JSON.stringify(state.rows.hrPayroll[1])).toBe(before);
    expect(state.writes).toEqual([]);
  });

  it("retains ordinary working-day absence deductions and overtime unchanged", async () => {
    state.trackingStartDate = null;
    state.rows.hrAttendance = [legacy("absent", "2026-10-08"), { ...legacy("present", "2026-10-09", "1"), lateMinutes: 0, earlyLeaveMinutes: 0 }];
    await generate();
    expect(state.rows.hrPayroll[0]).toMatchObject({ deductions: 10_000, overtimePay: 2_000, netSalary: 292_000 });
  });
});
