import { beforeEach, describe, expect, it, vi } from "vitest";

type Predicate = { type: string; field?: string; value?: unknown; values?: unknown[]; conditions?: Predicate[] };
type Row = Record<string, any>;

const mocks = vi.hoisted(() => ({
  data: {} as Record<string, Row[]>,
  inserted: [] as { table: string; values: unknown }[],
  updated: [] as { table: string; values: Row }[],
  deleted: [] as { table: string; predicate?: Predicate }[],
  transactions: 0,
  locks: [] as { table: string; mode: string }[],
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
  transaction: vi.fn(),
}));

const attendanceMocks = vi.hoisted(() => ({
  syncPayrollAttendance: vi.fn(async () => ({ employees: 0, written: 0, removed: 0 })),
  syncStoreAttendance: vi.fn(),
  getAttendanceSettings: vi.fn(async () => ({ trackingStartDate: null })),
  computeEmployeeRange: vi.fn(),
  isValidAttendanceDate: vi.fn(),
}));

const columnName = (field: string) => field.split(".").at(-1)!;
const tableName = (table: { __tableName?: string } | string) => typeof table === "string" ? table : table.__tableName || "";
const table = (name: string, fields: string[]) => Object.assign(
  Object.fromEntries(fields.map((field) => [field, `${name}.${field}`])),
  { __tableName: name },
);

function matches(row: Row, predicate?: Predicate): boolean {
  if (!predicate) return true;
  if (predicate.type === "and") return (predicate.conditions || []).every((condition) => matches(row, condition));
  const value = row[columnName(predicate.field || "")];
  if (predicate.type === "eq") return value === predicate.value;
  if (predicate.type === "in") return (predicate.values || []).includes(value);
  return true;
}

function project(rows: Row[], selection?: Record<string, unknown>): Row[] {
  if (!selection) return rows.map((row) => ({ ...row }));
  const entries = Object.entries(selection);
  if (entries.some(([, value]) => (value as any)?.type === "count")) {
    const groupField = entries.find(([, value]) => typeof value === "string")?.[1] as string | undefined;
    const groups = new Map<unknown, Row[]>();
    for (const row of rows) {
      const key = groupField ? row[columnName(groupField)] : "all";
      groups.set(key, [...(groups.get(key) || []), row]);
    }
    // SQL COUNT() without GROUP BY returns one zero-valued aggregate row on empty input.
    if (!groupField && groups.size === 0) groups.set("all", []);
    return [...groups.entries()].map(([key, grouped]) => Object.fromEntries(entries.map(([name, value]) => [
      name,
      (value as any)?.type === "count" ? grouped.length : key,
    ])));
  }
  return rows.map((row) => Object.fromEntries(entries.map(([name, value]) => [name, row[columnName(String(value))]])));
}

function selectChain(selection?: Record<string, unknown>): any {
  const result: any = {};
  let source = "";
  let predicate: Predicate | undefined;
  const resolve = () => project((mocks.data[source] || []).filter((row) => matches(row, predicate)), selection);
  result.from = vi.fn((nextTable: { __tableName?: string } | string) => { source = tableName(nextTable); return result; });
  result.where = vi.fn((nextPredicate: Predicate) => { predicate = nextPredicate; return result; });
  result.orderBy = vi.fn(() => result);
  result.groupBy = vi.fn(() => result);
  result.limit = vi.fn((limit: number) => {
    const limited: any = { ...result };
    limited.then = (ok: (value: unknown) => unknown, fail?: (reason: unknown) => unknown) => Promise.resolve(resolve().slice(0, limit)).then(ok, fail);
    limited.for = result.for;
    return limited;
  });
  result.for = vi.fn((mode: string) => { mocks.locks.push({ table: source, mode }); return result; });
  result.then = (ok: (value: unknown) => unknown, fail?: (reason: unknown) => unknown) => Promise.resolve(resolve()).then(ok, fail);
  return result;
}

vi.mock("./db", () => {
  const schema = {
    settings: table("settings", ["id", "storeId", "key", "value"]),
    hrShifts: table("shifts", ["id", "storeId", "name", "startTime", "endTime", "allowedDelayMinutes", "overtimeStartAfterMinutes", "overtimePricePerHour", "lateDeductionPerMinute", "earlyLeaveDeductionPerMinute", "absentDeductionDays", "officialHours", "breakDurationMinutes", "isActive", "createdAt"]),
    hrShiftDays: table("shiftDays", ["id", "shiftId", "dayOfWeek", "isWorkDay", "customStartTime", "customEndTime", "customOfficialHours"]),
    hrEmployees: table("employees", ["id", "storeId", "name", "jobTitle", "shiftId", "status", "isArchived", "phone", "baseSalary"]),
    stores: table("stores", ["id"]),
    hrPayroll: table("payroll", ["id", "storeId", "employeeId", "month", "year", "baseSalary", "overtimePay", "bonuses", "deductions", "advancesDeducted", "netSalary", "currency", "status"]),
    hrHolidays: table("holidays", ["id", "storeId", "date", "isRecurring", "recurringMonthDay"]),
    hrAttendance: table("attendance", ["id", "storeId", "employeeId", "date", "status", "lateMinutes", "earlyLeaveMinutes", "overtimeHours", "source"]),
    hrRewardsPenalties: table("rewardsPenalties", ["id", "storeId", "employeeId", "date", "type", "amount", "payrollId"]),
    hrAdvances: table("advances", ["id", "storeId", "employeeId", "status", "numberOfInstallments", "amount", "totalPaid", "remainingAmount"]),
    hrAdvanceInstallments: table("advanceInstallments", ["id", "advanceId", "dueDate", "isPaid", "amount"]),
    subscriptions: table("subscriptions", ["storeId"]),
  };
  return {
    db: { select: mocks.select, insert: mocks.insert, update: mocks.update, delete: mocks.delete, transaction: mocks.transaction },
    schema,
    // undefined models the normal free/not-yet-configured subscription path
    // without weakening the production subscription gate.
    queryCache: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined) },
    CACHE_TTL: { SUBSCRIPTION: 60_000 },
  };
});

vi.mock("drizzle-orm", () => ({
  eq: vi.fn((field: string, value: unknown): Predicate => ({ type: "eq", field, value })),
  and: vi.fn((...conditions: Predicate[]): Predicate => ({ type: "and", conditions })),
  inArray: vi.fn((field: string, values: unknown[]): Predicate => ({ type: "in", field, values })),
  desc: vi.fn(),
  gte: vi.fn(),
  lte: vi.fn(),
  lt: vi.fn(),
  or: vi.fn(),
  sql: vi.fn(),
  count: vi.fn(() => ({ type: "count" })),
}));
vi.mock("./permissionMiddleware", () => ({ requirePermission: () => async ({ next }: any) => next() }));
vi.mock("./financePostingService", () => ({ addCashTransaction: vi.fn(), addJournalEntry: vi.fn() }));
vi.mock("./accountingPeriodGuard", () => ({ assertAccountingPeriodOpen: vi.fn() }));
vi.mock("./attendance/service", () => ({
  syncPayrollAttendance: attendanceMocks.syncPayrollAttendance,
  syncStoreAttendance: attendanceMocks.syncStoreAttendance,
  getAttendanceSettings: attendanceMocks.getAttendanceSettings,
  computeEmployeeRange: attendanceMocks.computeEmployeeRange,
  isValidAttendanceDate: attendanceMocks.isValidAttendanceDate,
}));

const { hrRouter } = await import("./hrRouter");
const context = { req: {} as any, res: {} as any, user: { userId: "owner-a", storeId: "store-a", role: "store_admin" as const, name: "مالك" } };

function configureDatabase() {
  mocks.select.mockImplementation((selection?: Record<string, unknown>) => selectChain(selection));
  mocks.insert.mockImplementation((target: { __tableName?: string } | string) => ({
    values: vi.fn(async (values: unknown) => {
      const targetName = tableName(target);
      mocks.inserted.push({ table: targetName, values });
      const rows = Array.isArray(values) ? values : [values];
      mocks.data[targetName] = [...(mocks.data[targetName] || []), ...rows.map((row) => ({ ...(row as Row) }))];
      return { affectedRows: rows.length };
    }),
  }));
  mocks.update.mockImplementation((target: { __tableName?: string } | string) => ({
    set: vi.fn((values: Row) => ({
      where: vi.fn(async (predicate: Predicate) => {
        const targetName = tableName(target);
        for (const row of mocks.data[targetName] || []) if (matches(row, predicate)) Object.assign(row, values);
        mocks.updated.push({ table: targetName, values });
        return { affectedRows: 1 };
      }),
    })),
  }));
  mocks.delete.mockImplementation((target: { __tableName?: string } | string) => ({
    where: vi.fn(async (predicate: Predicate) => {
      const targetName = tableName(target);
      mocks.data[targetName] = (mocks.data[targetName] || []).filter((row) => !matches(row, predicate));
      mocks.deleted.push({ table: targetName, predicate });
      return { affectedRows: 1 };
    }),
  }));
  mocks.transaction.mockImplementation(async (callback: (tx: any) => unknown) => {
    mocks.transactions++;
    return callback({ select: mocks.select, insert: mocks.insert, update: mocks.update, delete: mocks.delete });
  });
}

function seedActiveShiftAndEmployees() {
  mocks.data.shifts = [{ id: "shift-a", storeId: "store-a", startTime: "08:00", endTime: "16:00", isActive: true }];
  mocks.data.employees = [
    { id: "employee-a", storeId: "store-a", name: "أحمد", jobTitle: "بائع", status: "active", isArchived: false, shiftId: null, phone: "0700", baseSalary: 999999 },
    { id: "employee-b", storeId: "store-a", name: "سارة", jobTitle: null, status: "active", isArchived: false, shiftId: "shift-a" },
  ];
}

describe("hr.shifts hardened backend contract", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.data = {};
    mocks.inserted = [];
    mocks.updated = [];
    mocks.deleted = [];
    mocks.transactions = 0;
    mocks.locks = [];
    configureDatabase();
  });

  it("rejects invalid clocks, fractional/duplicate weekdays, incomplete custom pairs, and equal base times before writing", async () => {
    const caller = hrRouter.createCaller(context);
    const base = { name: "صباحي", startTime: "08:00", endTime: "16:00" };
    await expect(caller.shifts.create({ ...base, startTime: "99:99" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.shifts.create({ ...base, days: [{ dayOfWeek: 1.5, isWorkDay: true }] })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.shifts.create({ ...base, days: [{ dayOfWeek: 1, isWorkDay: true }, { dayOfWeek: 1, isWorkDay: false }] })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.shifts.create({ ...base, days: [{ dayOfWeek: 1, isWorkDay: true, customStartTime: "09:00" }] })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.shifts.create({ ...base, days: [{ dayOfWeek: 1, isWorkDay: true, customStartTime: "09:00", customEndTime: "09:00" }] })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.shifts.create({ ...base, startTime: "08:00", endTime: "08:00" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.transactions).toBe(0);
    expect(mocks.inserted).toHaveLength(0);
  });

  it("creates overnight shifts and their days together in one transaction", async () => {
    const result = await hrRouter.createCaller(context).shifts.create({
      name: "ليلي", startTime: "22:00", endTime: "06:00",
      days: [{ dayOfWeek: 6, isWorkDay: true, customStartTime: "23:00", customEndTime: "05:00", customOfficialHours: 6.5 }],
    });
    expect(result.id).toBeTypeOf("string");
    expect(mocks.transactions).toBe(1);
    expect(mocks.inserted.map((entry) => entry.table)).toEqual(["shifts", "shiftDays"]);
    expect((mocks.inserted[1]?.values as Row[])[0]).toMatchObject({ dayOfWeek: 6, customStartTime: "23:00", customEndTime: "05:00", customOfficialHours: "6.5" });
  });

  it("persists every financial shift rule, including zero values, on create", async () => {
    await hrRouter.createCaller(context).shifts.create({
      name: "صفرية", startTime: "08:00", endTime: "16:00",
      lateDeductionPerMinute: 0,
      earlyLeaveDeductionPerMinute: 0,
      absentDeductionDays: 0,
      overtimePricePerHour: 0,
      overtimeStartAfterMinutes: 0,
    });

    expect(mocks.inserted).toHaveLength(1);
    expect(mocks.inserted[0]).toMatchObject({
      table: "shifts",
      values: expect.objectContaining({
        lateDeductionPerMinute: 0,
        earlyLeaveDeductionPerMinute: 0,
        absentDeductionDays: "0",
        overtimePricePerHour: 0,
        overtimeStartAfterMinutes: 0,
      }),
    });
  });

  it("merges one-sided time updates with stored times and never replaces days for a missing or invalid shift", async () => {
    mocks.data.shifts = [{ id: "shift-a", storeId: "store-a", startTime: "08:00", endTime: "16:00", isActive: true }];
    mocks.data.shiftDays = [{ id: "day-a", shiftId: "shift-a", dayOfWeek: 1, isWorkDay: true }];
    const caller = hrRouter.createCaller(context);

    await expect(caller.shifts.update({ id: "shift-a", startTime: "16:00", days: [] })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.data.shiftDays).toHaveLength(1);
    expect(mocks.deleted).toHaveLength(0);

    await expect(caller.shifts.update({ id: "foreign-shift", days: [] })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mocks.data.shiftDays).toHaveLength(1);
    expect(mocks.deleted).toHaveLength(0);
  });

  it("updates only submitted financial rules, preserves days, and retains explicit zeroes", async () => {
    mocks.data.shifts = [{
      id: "shift-a", storeId: "store-a", startTime: "08:00", endTime: "16:00", isActive: true,
      lateDeductionPerMinute: 100, earlyLeaveDeductionPerMinute: 50, absentDeductionDays: "1",
      overtimePricePerHour: 20_000, overtimeStartAfterMinutes: 30,
    }];
    mocks.data.shiftDays = [{ id: "day-a", shiftId: "shift-a", dayOfWeek: 1, isWorkDay: true }];

    await expect(hrRouter.createCaller(context).shifts.update({
      id: "shift-a",
      lateDeductionPerMinute: 0,
      earlyLeaveDeductionPerMinute: 0,
      absentDeductionDays: 0,
      overtimePricePerHour: 0,
      overtimeStartAfterMinutes: 0,
    })).resolves.toEqual({ success: true });

    expect(mocks.deleted).toHaveLength(0);
    expect(mocks.inserted.filter((entry) => entry.table === "shiftDays")).toHaveLength(0);
    expect(mocks.data.shiftDays).toEqual([{ id: "day-a", shiftId: "shift-a", dayOfWeek: 1, isWorkDay: true }]);
    expect(mocks.updated).toContainEqual(expect.objectContaining({
      table: "shifts",
      values: expect.objectContaining({
        lateDeductionPerMinute: 0,
        earlyLeaveDeductionPerMinute: 0,
        absentDeductionDays: "0",
        overtimePricePerHour: 0,
        overtimeStartAfterMinutes: 0,
      }),
    }));
  });

  it("does not update or replace days when a financial update targets a foreign-store shift", async () => {
    mocks.data.shifts = [{ id: "shift-b", storeId: "store-b", startTime: "08:00", endTime: "16:00", isActive: true }];
    mocks.data.shiftDays = [{ id: "day-b", shiftId: "shift-b", dayOfWeek: 1, isWorkDay: true }];

    await expect(hrRouter.createCaller(context).shifts.update({
      id: "shift-b", lateDeductionPerMinute: 0, earlyLeaveDeductionPerMinute: 0,
      absentDeductionDays: 0, overtimePricePerHour: 0, overtimeStartAfterMinutes: 0,
    })).rejects.toMatchObject({ code: "NOT_FOUND" });

    expect(mocks.updated).toHaveLength(0);
    expect(mocks.deleted).toHaveLength(0);
    expect(mocks.inserted).toHaveLength(0);
    expect(mocks.data.shiftDays).toEqual([{ id: "day-b", shiftId: "shift-b", dayOfWeek: 1, isWorkDay: true }]);
  });

  it("does not detach employees or delete days when the shift belongs to another store", async () => {
    mocks.data.shifts = [{ id: "shift-b", storeId: "store-b", startTime: "08:00", endTime: "16:00", isActive: true }];
    mocks.data.shiftDays = [{ id: "day-b", shiftId: "shift-b", dayOfWeek: 1, isWorkDay: true }];
    mocks.data.employees = [{ id: "employee-a", storeId: "store-a", status: "active", isArchived: false, shiftId: "shift-b" }];

    await expect(hrRouter.createCaller(context).shifts.delete({ id: "shift-b" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mocks.data.employees[0].shiftId).toBe("shift-b");
    expect(mocks.data.shiftDays).toHaveLength(1);
    expect(mocks.updated).toHaveLength(0);
    expect(mocks.deleted).toHaveLength(0);
  });

  it("atomically validates the active same-store shift and every active employee before assignment", async () => {
    seedActiveShiftAndEmployees();
    mocks.data.employees.push({ id: "employee-foreign", storeId: "store-b", status: "active", isArchived: false, shiftId: null });
    const caller = hrRouter.createCaller(context);

    await expect(caller.shifts.assignToEmployee({ employeeId: "employee-a", shiftId: "missing" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.shifts.bulkAssign({ employeeIds: ["employee-a", "employee-foreign"], shiftId: "shift-a" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.data.employees.find((employee) => employee.id === "employee-a")?.shiftId).toBeNull();
    expect(mocks.updated).toHaveLength(0);

    await expect(caller.shifts.bulkAssign({ employeeIds: ["employee-a", "employee-b"], shiftId: "shift-a" })).resolves.toEqual({ success: true });
    expect(mocks.data.employees.filter((employee) => employee.storeId === "store-a").every((employee) => employee.shiftId === "shift-a")).toBe(true);

    await expect(caller.shifts.assignToEmployee({ employeeId: "employee-a", shiftId: null })).resolves.toEqual({ success: true });
    expect(mocks.data.employees.find((employee) => employee.id === "employee-a")?.shiftId).toBeNull();
  });

  it("returns schedule metadata on list and a privacy-minimized active same-store roster", async () => {
    seedActiveShiftAndEmployees();
    mocks.data.shifts[0].name = "الصباح";
    mocks.data.shifts[0].createdAt = new Date("2026-01-01T00:00:00.000Z");
    mocks.data.shiftDays = [{ id: "day-a", shiftId: "shift-a", dayOfWeek: 1, isWorkDay: true }];
    mocks.data.employees.push({ id: "employee-inactive", storeId: "store-a", name: "قديم", jobTitle: "بائع", status: "inactive", isArchived: false, shiftId: "shift-a", phone: "secret", baseSalary: 1 });
    mocks.data.employees.push({ id: "employee-foreign", storeId: "store-b", name: "أجنبي", jobTitle: "بائع", status: "active", isArchived: false, shiftId: "shift-a", phone: "secret", baseSalary: 1 });

    const caller = hrRouter.createCaller(context);
    await expect(caller.shifts.list()).resolves.toEqual([expect.objectContaining({
      id: "shift-a", name: "الصباح", startTime: "08:00", endTime: "16:00", assignedCount: 1,
      days: [expect.objectContaining({ id: "day-a", dayOfWeek: 1 })],
    })]);
    await expect(caller.shifts.roster()).resolves.toEqual([
      { id: "employee-a", name: "أحمد", jobTitle: "بائع", shiftId: null },
      { id: "employee-b", name: "سارة", jobTitle: null, shiftId: "shift-a" },
    ]);
  });

  it("uses the existing payroll.generate calculation with the saved shift deduction rules", async () => {
    mocks.data.stores = [{ id: "store-a" }];
    mocks.data.employees = [{
      id: "employee-a", storeId: "store-a", name: "أحمد", status: "active", isArchived: false,
      shiftId: "shift-a", baseSalary: 3_000_000, salaryCurrency: "IQD",
    }];
    mocks.data.shifts = [{
      id: "shift-a", storeId: "store-a", officialHours: "8", absentDeductionDays: "1.5",
      lateDeductionPerMinute: 100, earlyLeaveDeductionPerMinute: 50, overtimePricePerHour: 20_000,
    }];
    mocks.data.attendance = [
      { id: "absence", storeId: "store-a", employeeId: "employee-a", date: "2026-10-01", status: "absent", source: "punch", overtimeHours: "0" },
      { id: "late", storeId: "store-a", employeeId: "employee-a", date: "2026-10-02", status: "late", source: "punch", lateMinutes: 12, overtimeHours: "0" },
      { id: "early", storeId: "store-a", employeeId: "employee-a", date: "2026-10-03", status: "present", source: "punch", earlyLeaveMinutes: 7, overtimeHours: "0" },
      { id: "overtime", storeId: "store-a", employeeId: "employee-a", date: "2026-10-04", status: "present", source: "punch", overtimeHours: "2.5" },
    ];

    await expect(hrRouter.createCaller(context).payroll.generate({ month: 10, year: 2026 }))
      .resolves.toEqual({ success: true, count: 1 });

    expect(attendanceMocks.syncPayrollAttendance).toHaveBeenCalledWith("store-a", 2026, 10);
    const [generated] = mocks.data.payroll;
    expect(generated).toMatchObject({
      employeeId: "employee-a",
      overtimePay: 50_000,
      deductions: 151_550,
      netSalary: 2_898_450,
    });
  });
});
