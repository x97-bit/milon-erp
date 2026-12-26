import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";

type Predicate = {
  type: string;
  field?: string;
  value?: unknown;
  values?: unknown[];
  conditions?: Predicate[];
};
type Row = Record<string, any>;

const mocks = vi.hoisted(() => ({
  data: {} as Record<string, Row[]>,
  inserted: [] as { table: string; values: unknown }[],
  updated: [] as { table: string; values: Row }[],
  locks: [] as { table: string; mode: string }[],
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  transaction: vi.fn(),
  syncPayrollAttendance: vi.fn(async () => ({
    employees: 1,
    written: 1,
    removed: 0,
  })),
  getAttendanceSettings: vi.fn(async () => ({ trackingStartDate: null })),
  computeEmployeeRange: vi.fn(async () => ({ days: [], leaveDays: new Map() })),
}));

const table = (name: string, fields: string[]) =>
  Object.assign(
    Object.fromEntries(fields.map(field => [field, `${name}.${field}`])),
    { __tableName: name }
  );
const tableName = (target: { __tableName?: string } | string) =>
  typeof target === "string" ? target : target.__tableName || (target as any)[Symbol.for("drizzle:Name")] || "";
const columnName = (field: any): string => typeof field === "string" ? field.split(".").at(-1)! : Object.entries(field?.table ?? {}).find(([, value]) => value === field)?.[0] ?? "";

function matches(row: Row, predicate?: Predicate): boolean {
  if (!predicate) return true;
  if (predicate.type === "and")
    return (predicate.conditions || []).every(condition =>
      matches(row, condition)
    );
  if (predicate.type === "or")
    return (predicate.conditions || []).some(condition => matches(row, condition));
  const value = row[columnName(predicate.field || "")];
  if (predicate.type === "eq") return value === predicate.value;
  if (predicate.type === "in") return (predicate.values || []).includes(value);
  if (predicate.type === "gte") return String(value) >= String(predicate.value);
  if (predicate.type === "lte") return String(value) <= String(predicate.value);
  if (predicate.type === "lt") return String(value) < String(predicate.value);
  if (predicate.type === "isNull") return value === null || value === undefined;
  return true;
}

function selectChain(selection?: Record<string, unknown>): any {
  const result: any = {};
  let source = "";
  let predicate: Predicate | undefined;
  const resolve = () => {
    const rows = (mocks.data[source] || []).filter(row =>
      matches(row, predicate)
    );
    if (
      selection &&
      Object.values(selection).some((value: any) => value?.type === "count")
    )
      return [{ count: rows.length }];
    if (!selection) return rows.map(row => ({ ...row }));
    return rows.map(row =>
      Object.fromEntries(
        Object.entries(selection).map(([key, column]) => [
          key,
          row[columnName(column)],
        ])
      )
    );
  };
  result.from = vi.fn((target: { __tableName?: string } | string) => {
    source = tableName(target);
    return result;
  });
  result.where = vi.fn((next: Predicate) => {
    predicate = next;
    return result;
  });
  result.orderBy = vi.fn(() => result);
  result.groupBy = vi.fn(() => result);
  result.limit = vi.fn((limit: number) => {
    const limited: any = { ...result };
    limited.then = (
      ok: (value: unknown) => unknown,
      fail?: (reason: unknown) => unknown
    ) => Promise.resolve(resolve().slice(0, limit)).then(ok, fail);
    limited.for = result.for;
    return limited;
  });
  result.for = vi.fn((mode: string) => {
    mocks.locks.push({ table: source, mode });
    return result;
  });
  result.then = (
    ok: (value: unknown) => unknown,
    fail?: (reason: unknown) => unknown
  ) => Promise.resolve(resolve()).then(ok, fail);
  return result;
}

vi.mock("./db", () => {
  const schema = {
    settings: table("settings", ["id", "storeId", "key", "value"]),
    stores: table("stores", ["id", "name"]),
    hrEmployees: table("employees", [
      "id",
      "storeId",
      "status",
      "isArchived",
      "baseSalary",
      "salaryCurrency",
      "shiftId",
    ]),
    hrPayroll: table("payroll", [
      "id",
      "storeId",
      "employeeId",
      "month",
      "year",
      "baseSalary",
      "overtimePay",
      "bonuses",
      "deductions",
      "advancesDeducted",
      "netSalary",
      "currency",
      "status",
      "bonusNotes",
      "deductionNotes",
      "notes",
      "calculationSnapshot",
      "updatedAt",
    ]),
    hrShifts: table("shifts", [
      "id",
      "storeId",
      "officialHours",
      "absentDeductionDays",
      "lateDeductionPerMinute",
      "earlyLeaveDeductionPerMinute",
      "overtimePricePerHour",
    ]),
    hrShiftDays: table("shiftDays", [
      "id",
      "shiftId",
      "dayOfWeek",
      "customOfficialHours",
    ]),
    hrHolidays: table("holidays", [
      "id",
      "storeId",
      "date",
      "isRecurring",
      "recurringMonthDay",
    ]),
    hrAttendance: table("attendance", [
      "id",
      "storeId",
      "employeeId",
      "date",
      "status",
      "lateMinutes",
      "earlyLeaveMinutes",
      "overtimeHours",
      "source",
    ]),
    hrRewardsPenalties: table("rewardsPenalties", [
      "id",
      "storeId",
      "employeeId",
      "date",
      "type",
      "amount",
      "payrollId",
    ]),
    hrAdvances: table("advances", [
      "id",
      "storeId",
      "employeeId",
      "status",
      "numberOfInstallments",
      "amount",
      "currency",
      "totalPaid",
      "remainingAmount",
      "deductedFromPayrollId",
      "updatedAt",
    ]),
    hrAdvanceInstallments: table("advanceInstallments", [
      "id",
      "advanceId",
      "dueDate",
      "isPaid",
      "amount",
      "payrollId",
      "paidDate",
    ]),
    hrNotifications: table("notifications", ["id", "storeId"]),
    hrDepartments: table("departments", [
      "id",
      "storeId",
      "isArchived",
      "name",
    ]),
    hrLeaveTypes: table("leaveTypes", ["id", "storeId"]),
    hrLeaveApplications: table("leaveApplications", ["id", "storeId"]),
    hrLeaveBalances: table("leaveBalances", ["id", "storeId"]),
    users: table("users", ["id", "storeId"]),
    sales: table("sales", ["id", "storeId"]),
    externalMaintenance: table("externalMaintenance", ["id", "storeId"]),
    maintenance: table("maintenance", ["id", "storeId"]),
    cashRegisterTransactions: table("cashRegisterTransactions", [
      "id",
      "storeId",
    ]),
    journalEntries: table("journalEntries", ["id", "storeId"]),
    financialReversals: table("financialReversals", ["id", "storeId"]),
    auditLog: table("auditLog", [
      "id",
      "storeId",
      "userId",
      "action",
      "resource",
      "resourceId",
      "details",
    ]),
    subscriptions: table("subscriptions", ["storeId"]),
  };
  return {
    db: {
      select: mocks.select,
      insert: mocks.insert,
      update: mocks.update,
      transaction: mocks.transaction,
    },
    schema,
    queryCache: {
      get: vi.fn(async () => undefined),
      set: vi.fn(async () => undefined),
    },
    CACHE_TTL: { SUBSCRIPTION: 60_000 },
  };
});

vi.mock("drizzle-orm", () => ({
  eq: vi.fn((field: string, value: unknown): Predicate => ({
    type: "eq",
    field,
    value,
  })),
  and: vi.fn((...conditions: Predicate[]): Predicate => ({
    type: "and",
    conditions: conditions.filter(Boolean),
  })),
  inArray: vi.fn((field: string, values: unknown[]): Predicate => ({
    type: "in",
    field,
    values,
  })),
  gte: vi.fn((field: string, value: unknown): Predicate => ({
    type: "gte",
    field,
    value,
  })),
  lte: vi.fn((field: string, value: unknown): Predicate => ({
    type: "lte",
    field,
    value,
  })),
  lt: vi.fn((field: string, value: unknown): Predicate => ({
    type: "lt",
    field,
    value,
  })),
  or: vi.fn((...conditions: Predicate[]): Predicate => ({
    type: "or",
    conditions,
  })),
  desc: vi.fn(),
  count: vi.fn(() => ({ type: "count" })),
  sql: vi.fn(
    (strings: TemplateStringsArray, ...values: unknown[]): Predicate =>
      strings.join("?").includes("IS NULL")
        ? { type: "isNull", field: String(values[0]) }
        : { type: "sql" }
  ),
}));
vi.mock("./permissionMiddleware", () => ({
  requirePermission:
    (...permissions: string[]) =>
    async ({ ctx, next }: any) => {
      const manager = ["admin", "root", "store_admin"].includes(ctx.user.role);
      if (
        !manager &&
        !permissions.every(permission =>
          (ctx.user.permissions || []).includes(permission)
        )
      ) {
        throw new TRPCError({ code: "FORBIDDEN" });
      }
      return next();
    },
}));
vi.mock("./financePostingService", () => ({
  addCashTransaction: vi.fn(),
  addJournalEntry: vi.fn(),
}));
vi.mock("./accountingPeriodGuard", () => ({
  assertAccountingPeriodOpen: vi.fn(),
}));
vi.mock("./attendance/service", () => ({
  syncPayrollAttendance: mocks.syncPayrollAttendance,
  syncStoreAttendance: vi.fn(),
  getAttendanceSettings: mocks.getAttendanceSettings,
  computeEmployeeRange: mocks.computeEmployeeRange,
  isValidAttendanceDate: vi.fn(),
  todayInBaghdad: vi.fn(() => "2026-10-26"),
}));

const { hrRouter } = await import("./hrRouter");
const manager = {
  req: {} as any,
  res: {} as any,
  user: {
    userId: "owner-a",
    storeId: "store-a",
    role: "store_admin" as const,
    name: "المدير",
  },
};
const viewer = {
  req: {} as any,
  res: {} as any,
  user: {
    userId: "viewer-a",
    storeId: "store-a",
    role: "user" as const,
    name: "مشاهد",
    permissions: [] as string[],
  },
};

function configureDatabase() {
  mocks.select.mockImplementation((selection?: Record<string, unknown>) =>
    selectChain(selection)
  );
  mocks.insert.mockImplementation(
    (target: { __tableName?: string } | string) => ({
      values: vi.fn(async (values: unknown) => {
        const name = tableName(target);
        const rows = (Array.isArray(values) ? values : [values]).map(value => ({
          ...(value as Row),
        }));
        mocks.data[name] = [...(mocks.data[name] || []), ...rows];
        mocks.inserted.push({ table: name, values });
        return { affectedRows: rows.length };
      }),
    })
  );
  mocks.update.mockImplementation(
    (target: { __tableName?: string } | string) => ({
      set: vi.fn((values: Row) => ({
        where: vi.fn(async (predicate: Predicate) => {
          const name = tableName(target);
          const affected = (mocks.data[name] || []).filter(row =>
            matches(row, predicate)
          );
          affected.forEach(row => Object.assign(row, values));
          mocks.updated.push({ table: name, values });
          return { affectedRows: affected.length };
        }),
      })),
    })
  );
  mocks.transaction.mockImplementation(async (callback: (tx: any) => unknown) =>
    callback({
      select: mocks.select,
      insert: mocks.insert,
      update: mocks.update,
    })
  );
}

function seedEmployee(id = "employee-a", storeId = "store-a") {
  return {
    id,
    storeId,
    status: "active",
    isArchived: false,
    baseSalary: 300_000,
    salaryCurrency: "IQD",
    shiftId: null,
  };
}
function period() {
  return { month: 10, year: 2026 };
}

beforeEach(() => {
  // This fixture and its asOf expectations describe October 26, not the host day.
  // Fake Date only: ordinary timers and the production payroll code stay unchanged.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-26T12:00:00.000Z"));
  vi.clearAllMocks();
  mocks.data = {
    stores: [{ id: "store-a", name: "متجر أ" }],
    employees: [seedEmployee()],
    payroll: [],
    shifts: [],
    shiftDays: [],
    holidays: [],
    attendance: [],
    rewardsPenalties: [],
    advances: [],
    advanceInstallments: [],
  };
  mocks.inserted = [];
  mocks.updated = [];
  mocks.locks = [];
  configureDatabase();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("payroll.generate safe draft refresh", () => {
  it("generates once, then refreshes changed attendance in place with the same payroll id", async () => {
    const caller = hrRouter.createCaller(manager);
    await expect(caller.payroll.generate(period())).resolves.toEqual({
      success: true,
      count: 1,
    });
    const first = mocks.data.payroll[0];
    const id = first.id;
    const initialUpdatedAt = first.updatedAt;
    expect(first).toMatchObject({
      employeeId: "employee-a",
      deductions: 0,
      netSalary: 300_000,
      status: "draft",
    });
    expect(first.notes).toBeUndefined();
    expect(first.calculationSnapshot).toMatchObject({
      version: 1,
      preserveHumanCalculationNotes: false,
    });

    mocks.data.attendance.push({
      id: "absence-a",
      storeId: "store-a",
      employeeId: "employee-a",
      date: "2026-10-10",
      status: "absent",
      source: "punch",
      overtimeHours: "0",
    });
    const refreshed = await caller.payroll.generate(period());

    expect(refreshed).toMatchObject({
      success: true,
      count: 1,
      created: 0,
      updated: 1,
      locked: 0,
      inactiveReviewCount: 0,
      asOf: "2026-10-26",
    });
    expect(mocks.data.payroll).toHaveLength(1);
    expect(mocks.data.payroll[0]).toMatchObject({
      id,
      deductions: 10_000,
      netSalary: 290_000,
    });
    expect(mocks.data.payroll[0].updatedAt).not.toBe(initialUpdatedAt);
    expect(
      mocks.inserted.filter(write => write.table === "payroll")
    ).toHaveLength(1);
    expect(mocks.syncPayrollAttendance).toHaveBeenCalledTimes(2);
  });

  it("retains first-run advance entitlement and never deducts it twice across repeated refreshes", async () => {
    mocks.data.advances.push({
      id: "advance-a",
      storeId: "store-a",
      employeeId: "employee-a",
      status: "approved",
      numberOfInstallments: 1,
      amount: 40_000,
      currency: "IQD",
      totalPaid: 0,
      remainingAmount: 40_000,
      deductedFromPayrollId: null,
      requestDate: "2026-09-01",
    });
    mocks.data.xm_hr_advance_funding = [{ id: "funding-a", storeId: "store-a", advanceId: "advance-a", kind: "opening", amount: 40_000, currency: "IQD", effectiveDate: "2026-09-01", reference: "Synthetic delivery receipt", actorId: "owner-a", reversedAt: null }];
    const caller = hrRouter.createCaller(manager);
    await caller.payroll.generate(period());
    const payroll = mocks.data.payroll[0];
    expect(payroll).toMatchObject({
      advancesDeducted: 40_000,
      netSalary: 260_000,
    });
    expect(mocks.data.advances[0]).toMatchObject({
      status: "deducted",
      deductedFromPayrollId: payroll.id,
    });
    const advanceWriteCount = mocks.updated.filter(
      write => write.table === "advances"
    ).length;

    await caller.payroll.generate(period());
    await caller.payroll.generate(period());

    expect(mocks.data.payroll).toHaveLength(1);
    expect(mocks.data.payroll[0]).toMatchObject({
      id: payroll.id,
      advancesDeducted: 40_000,
      netSalary: 260_000,
    });
    expect(mocks.data.advances[0]).toMatchObject({
      status: "deducted",
      deductedFromPayrollId: payroll.id,
    });
    expect(
      mocks.updated.filter(write => write.table === "advances")
    ).toHaveLength(advanceWriteCount);
  });

  it("leaves confirmed payroll untouched, reports it as locked, and refreshes only the other active draft", async () => {
    mocks.data.employees.push(seedEmployee("employee-b"));
    const caller = hrRouter.createCaller(manager);
    await caller.payroll.generate(period());
    const draftA = mocks.data.payroll.find(
      payroll => payroll.employeeId === "employee-a"
    )!;
    const lockedB = mocks.data.payroll.find(
      payroll => payroll.employeeId === "employee-b"
    )!;
    lockedB.status = "confirmed";
    lockedB.netSalary = 123_456;
    mocks.data.attendance.push({
      id: "absence-a",
      storeId: "store-a",
      employeeId: "employee-a",
      date: "2026-10-10",
      status: "absent",
      source: "punch",
      overtimeHours: "0",
    });

    const refreshed = await caller.payroll.generate(period());

    expect(refreshed).toMatchObject({
      success: true,
      count: 1,
      created: 0,
      updated: 1,
      locked: 1,
      inactiveReviewCount: 0,
    });
    expect(refreshed).toMatchObject({ warning: expect.stringContaining("1") });
    expect(
      mocks.data.payroll.find(payroll => payroll.employeeId === "employee-a")
    ).toMatchObject({ id: draftA.id, deductions: 10_000 });
    expect(
      mocks.data.payroll.find(payroll => payroll.employeeId === "employee-b")
    ).toMatchObject({
      id: lockedB.id,
      status: "confirmed",
      netSalary: 123_456,
    });
    expect(
      mocks.updated.filter(write => write.table === "payroll")
    ).toHaveLength(1);
  });

  it("reports a legacy draft for manager review by default without overwriting financial or human-note fields", async () => {
    mocks.data.payroll.push({
      id: "legacy-a",
      storeId: "store-a",
      employeeId: "employee-a",
      month: 10,
      year: 2026,
      status: "draft",
      baseSalary: 300_000,
      overtimePay: 0,
      bonuses: 10_000,
      deductions: 0,
      advancesDeducted: 40_000,
      netSalary: 270_000,
      currency: "IQD",
      bonusNotes: "تعديل مدير",
      deductionNotes: "خصم يدوي",
      notes: "ملاحظة بشرية",
      calculationSnapshot: null,
    });
    mocks.data.attendance.push({
      id: "absence-a",
      storeId: "store-a",
      employeeId: "employee-a",
      date: "2026-10-10",
      status: "absent",
      source: "punch",
      overtimeHours: "0",
    });

    await expect(
      hrRouter.createCaller(manager).payroll.generate(period())
    ).resolves.toMatchObject({
      success: true,
      count: 0,
      legacyReviewCount: 1,
      manualReviewCount: 0,
      warning: expect.stringContaining("بحاجة مراجعة"),
    });
    expect(mocks.data.payroll[0]).toMatchObject({
      id: "legacy-a",
      bonuses: 10_000,
      advancesDeducted: 40_000,
      notes: "ملاحظة بشرية",
      deductions: 0,
    });
    expect(
      mocks.updated.filter(write => write.table === "payroll")
    ).toHaveLength(0);
    expect(
      mocks.inserted.filter(write => write.table === "auditLog")
    ).toHaveLength(0);
  });

  it("requires explicit review policy to recalculate legacy/manual drafts, preserves advances and human notes, and audits before/after", async () => {
    mocks.data.payroll.push({
      id: "legacy-a",
      storeId: "store-a",
      employeeId: "employee-a",
      month: 10,
      year: 2026,
      status: "draft",
      baseSalary: 300_000,
      overtimePay: 0,
      bonuses: 10_000,
      deductions: 0,
      advancesDeducted: 40_000,
      netSalary: 270_000,
      currency: "IQD",
      bonusNotes: "مكافأة يدوية",
      deductionNotes: "خصم يدوي",
      notes: "ملاحظة بشرية",
      calculationSnapshot: null,
    });
    mocks.data.attendance.push({
      id: "absence-a",
      storeId: "store-a",
      employeeId: "employee-a",
      date: "2026-10-10",
      status: "absent",
      source: "punch",
      overtimeHours: "0",
    });

    const result = await hrRouter
      .createCaller(manager)
      .payroll.generate({ ...period(), refreshPolicy: "recalculate_drafts" });

    expect(result).toMatchObject({
      success: true,
      count: 1,
      updated: 1,
      legacyReviewCount: 0,
      manualReviewCount: 0,
      recalculatedWithReviewCount: 1,
    });
    expect(mocks.data.payroll[0]).toMatchObject({
      id: "legacy-a",
      bonuses: 0,
      deductions: 10_000,
      advancesDeducted: 40_000,
      netSalary: 250_000,
      bonusNotes: "مكافأة يدوية",
      deductionNotes: "خصم يدوي",
      notes: "ملاحظة بشرية",
      calculationSnapshot: { version: 1, preserveHumanCalculationNotes: true },
    });
    const audit = mocks.data.auditLog[0];
    expect(audit).toMatchObject({
      action: "hr_payroll_draft_recalculated_after_review",
      resourceId: "legacy-a",
      storeId: "store-a",
      userId: "owner-a",
    });
    expect(JSON.parse(audit.details)).toMatchObject({
      policy: "recalculate_drafts",
      advancesPreserved: true,
      humanNotesPreserved: true,
      before: { advancesDeducted: 40_000 },
      after: { advancesDeducted: 40_000, deductions: 10_000 },
    });
  });

  it("rejects automatic refresh if an employee currency changed, without relabeling the stored draft or writing advances", async () => {
    const caller = hrRouter.createCaller(manager);
    await caller.payroll.generate(period());
    const original = { ...mocks.data.payroll[0] };
    mocks.data.employees[0].salaryCurrency = "USD";
    mocks.data.attendance.push({
      id: "absence-a",
      storeId: "store-a",
      employeeId: "employee-a",
      date: "2026-10-10",
      status: "absent",
      source: "punch",
      overtimeHours: "0",
    });
    mocks.updated = [];

    await expect(caller.payroll.generate(period())).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: expect.stringContaining("عملة الموظف"),
    });
    expect(mocks.data.payroll[0]).toMatchObject({
      id: original.id,
      currency: "IQD",
      deductions: 0,
      netSalary: 300_000,
    });
    expect(mocks.updated).toHaveLength(0);
  });

  it("rejects a calculated amount outside signed INT range before inserting payroll", async () => {
    mocks.data.employees[0].baseSalary = 2_147_483_648;

    await expect(
      hrRouter.createCaller(manager).payroll.generate(period())
    ).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: expect.stringContaining("خارج نطاق"),
    });
    expect(mocks.data.payroll).toHaveLength(0);
    expect(
      mocks.inserted.filter(write => write.table === "payroll")
    ).toHaveLength(0);
  });

  it("enforces permission and store ownership, and serializes the active employee set with the period rows", async () => {
    await expect(
      hrRouter.createCaller(viewer).payroll.generate(period())
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.syncPayrollAttendance).not.toHaveBeenCalled();

    mocks.data.employees.push(seedEmployee("employee-b", "store-b"));
    mocks.data.advances.push({
      id: "foreign-advance",
      storeId: "store-b",
      employeeId: "employee-b",
      status: "approved",
      numberOfInstallments: 1,
      amount: 99_999,
      currency: "IQD",
      totalPaid: 0,
      remainingAmount: 99_999,
      deductedFromPayrollId: null,
    });
    await expect(
      hrRouter.createCaller(manager).payroll.generate(period())
    ).resolves.toEqual({ success: true, count: 1 });

    expect(mocks.data.payroll).toHaveLength(1);
    expect(mocks.data.payroll[0]).toMatchObject({
      storeId: "store-a",
      employeeId: "employee-a",
      advancesDeducted: 0,
    });
    expect(
      mocks.data.advances.find(advance => advance.id === "foreign-advance")
    ).toMatchObject({ status: "approved", deductedFromPayrollId: null });
    expect(mocks.locks).toEqual(
      expect.arrayContaining([
        { table: "stores", mode: "update" },
        { table: "employees", mode: "update" },
        { table: "payroll", mode: "update" },
      ])
    );
  });

  it("locks the store before syncing and calculates tracked attendance from the authoritative range, not a stale projection", async () => {
    mocks.data.attendance.push({
      id: "stale-before-correction",
      storeId: "store-a",
      employeeId: "employee-a",
      date: "2026-10-10",
      status: "absent",
      source: "punch",
      overtimeHours: "0",
    });
    mocks.getAttendanceSettings.mockResolvedValue({
      trackingStartDate: "2026-10-01",
    });
    mocks.computeEmployeeRange.mockResolvedValue({
      days: [
        {
          date: "2026-10-10",
          status: "present",
          firstIn: 1,
          lastOut: 2,
          lateMinutes: 0,
          earlyLeaveMinutes: 0,
          overtimeMinutes: 0,
          halfDayAbsence: false,
          isWorkingDay: true,
        },
      ],
      leaveDays: new Map(),
    });
    mocks.syncPayrollAttendance.mockImplementation(async () => {
      // Old code ran this before db.transaction() and therefore before the
      // checkout-correction-compatible tenant serialization point.
      expect(mocks.locks).toEqual([{ table: "stores", mode: "update" }]);
      return { employees: 1, written: 1, removed: 0 };
    });

    await expect(
      hrRouter.createCaller(manager).payroll.generate(period())
    ).resolves.toEqual({ success: true, count: 1 });

    expect(mocks.computeEmployeeRange).toHaveBeenCalledWith(
      expect.objectContaining({
        storeId: "store-a",
        from: "2026-10-01",
        to: "2026-10-26",
      })
    );
    // The old tracked projection says absent (a 10,000 IQD deduction). The
    // range captured after the store lock says present, and controls payroll.
    expect(mocks.data.payroll[0]).toMatchObject({
      deductions: 0,
      netSalary: 300_000,
    });
  });

  it("preserves saved shift deductions and overtime pricing when the tracked range is authoritative", async () => {
    mocks.data.employees[0] = {
      ...mocks.data.employees[0],
      baseSalary: 3_000_000,
      shiftId: "shift-a",
    };
    mocks.data.shifts.push({
      id: "shift-a",
      storeId: "store-a",
      officialHours: "8",
      absentDeductionDays: "1.5",
      lateDeductionPerMinute: 100,
      earlyLeaveDeductionPerMinute: 50,
      overtimePricePerHour: 20_000,
    });
    mocks.getAttendanceSettings.mockResolvedValue({
      trackingStartDate: "2026-10-01",
    });
    mocks.computeEmployeeRange.mockResolvedValue({
      days: [
        {
          date: "2026-10-01",
          status: "absent",
          firstIn: null,
          lastOut: null,
          lateMinutes: 0,
          earlyLeaveMinutes: 0,
          overtimeMinutes: 0,
          halfDayAbsence: false,
          isWorkingDay: true,
        },
        {
          date: "2026-10-02",
          status: "present",
          firstIn: 1,
          lastOut: 2,
          lateMinutes: 12,
          earlyLeaveMinutes: 0,
          overtimeMinutes: 0,
          halfDayAbsence: false,
          isWorkingDay: true,
        },
        {
          date: "2026-10-03",
          status: "present",
          firstIn: 1,
          lastOut: 2,
          lateMinutes: 0,
          earlyLeaveMinutes: 7,
          overtimeMinutes: 0,
          halfDayAbsence: false,
          isWorkingDay: true,
        },
        {
          date: "2026-10-04",
          status: "present",
          firstIn: 1,
          lastOut: 2,
          lateMinutes: 0,
          earlyLeaveMinutes: 0,
          overtimeMinutes: 150,
          halfDayAbsence: false,
          isWorkingDay: true,
        },
      ],
      leaveDays: new Map(),
    });

    await expect(
      hrRouter.createCaller(manager).payroll.generate(period())
    ).resolves.toEqual({ success: true, count: 1 });

    expect(mocks.data.payroll[0]).toMatchObject({
      // Existing formula: 1 × 100,000 × 1.5 + 12 × 100 + 7 × 50;
      // overtime remains 2.5 × 20,000 from the saved shift rule.
      deductions: 151_550,
      overtimePay: 50_000,
      netSalary: 2_898_450,
    });
  });

  it("fails closed on duplicate employee-period rows before any overwrite", async () => {
    mocks.data.payroll.push(
      {
        id: "dup-a",
        storeId: "store-a",
        employeeId: "employee-a",
        month: 10,
        year: 2026,
        status: "draft",
      },
      {
        id: "dup-b",
        storeId: "store-a",
        employeeId: "employee-a",
        month: 10,
        year: 2026,
        status: "draft",
      }
    );

    await expect(
      hrRouter.createCaller(manager).payroll.generate(period())
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mocks.updated).toHaveLength(0);
    expect(mocks.inserted).toHaveLength(0);
  });
});
describe("DBP-09: payroll range fan-out is bounded", () => {
  it("computes many employees' attendance ranges with at most PAYROLL_RANGE_CONCURRENCY in flight", async () => {
    const { PAYROLL_RANGE_CONCURRENCY } = await import("./hrRouter");
    mocks.data.employees = Array.from({ length: 12 }, (_, i) => seedEmployee(`employee-${i}`));
    mocks.getAttendanceSettings.mockResolvedValue({ trackingStartDate: "2026-10-01" });
    let inFlight = 0, peak = 0;
    mocks.computeEmployeeRange.mockImplementation(async () => {
      inFlight++; peak = Math.max(peak, inFlight);
      await Promise.resolve(); await Promise.resolve();
      inFlight--;
      return { days: [], leaveDays: new Map() };
    });
    await expect(hrRouter.createCaller(manager).payroll.generate(period())).resolves.toMatchObject({ success: true, count: 12 });
    expect(mocks.computeEmployeeRange).toHaveBeenCalledTimes(12);
    // Safe invariant: never more than 4 employee range reads at once (old code ran all 12 together).
    expect(peak).toBeLessThanOrEqual(4);
    expect(peak).toBeLessThanOrEqual(PAYROLL_RANGE_CONCURRENCY ?? 4);
  });
});
