import { beforeEach, describe, expect, it, vi } from "vitest";

type Predicate = { type: string; field?: string; value?: unknown; values?: unknown[]; conditions?: Predicate[] };

const mocks = vi.hoisted(() => ({
  data: {} as Record<string, Record<string, unknown>[]>,
  inserted: [] as { table: string; values: unknown }[],
  updated: [] as { table: string; values: unknown }[],
  locks: [] as { table: string; mode: string }[],
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  transaction: vi.fn(),
}));

const columnName = (field: string) => field.split(".").at(-1)!;
function matches(row: Record<string, unknown>, predicate?: Predicate): boolean {
  if (!predicate) return true;
  if (predicate.type === "and") return (predicate.conditions || []).every((condition) => matches(row, condition));
  const value = row[columnName(predicate.field || "")];
  if (predicate.type === "eq") return value === predicate.value;
  if (predicate.type === "in") return (predicate.values || []).includes(value);
  if (predicate.type === "gte") return String(value) >= String(predicate.value);
  if (predicate.type === "lte") return String(value) <= String(predicate.value);
  return true;
}

function rowsFor(table: string, predicate?: Predicate) {
  return (mocks.data[table] || []).filter((row) => matches(row, predicate));
}

function chain(selection?: Record<string, unknown>): any {
  const result: any = {};
  let table = "";
  let predicate: Predicate | undefined;
  result.from = vi.fn((nextTable: { __tableName?: string } | string) => { table = typeof nextTable === "string" ? nextTable : nextTable.__tableName || ""; return result; });
  result.where = vi.fn((nextPredicate: Predicate) => { predicate = nextPredicate; return result; });
  result.orderBy = vi.fn(() => result);
  result.groupBy = vi.fn(() => result);
  result.limit = vi.fn(() => result);
  result.for = vi.fn((mode: string) => { mocks.locks.push({ table, mode }); return result; });
  result.then = (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => {
    const rows = rowsFor(table, predicate);
    const value = selection && Object.values(selection).some((entry: any) => entry?.type === "count")
      ? [{ count: rows.length }]
      : rows;
    return Promise.resolve(value).then(resolve, reject);
  };
  return result;
}

const table = (name: string, fields: string[]) => Object.assign(
  Object.fromEntries(fields.map((field) => [field, `${name}.${field}`])),
  { __tableName: name },
);

vi.mock("./db", () => {
  const schema = {
    settings: table("settings", ["id", "storeId", "key", "value"]),
    stores: table("stores", ["id"]),
    hrEmployees: table("employees", ["id", "storeId", "status", "isArchived"]),
    hrLeaveTypes: table("leaveTypes", ["id", "storeId", "isActive"]),
    hrLeaveApplications: table("leaveApplications", ["id", "storeId", "employeeId", "leaveTypeId", "status", "createdAt"]),
    hrLeaveBalances: table("leaveBalances", ["id", "storeId", "employeeId", "leaveTypeId", "year"]),
    hrAdvances: table("advances", ["id", "storeId", "employeeId", "status", "numberOfInstallments"]),
    hrAdvanceInstallments: table("advanceInstallments", ["id", "advanceId", "installmentNumber", "dueDate", "isPaid"]),
    hrPayroll: table("payroll", ["id", "storeId", "employeeId", "month", "year", "status"]),
    hrShifts: table("shifts", ["id", "storeId"]),
    hrShiftDays: table("shiftDays", ["shiftId"]),
    hrHolidays: table("holidays", ["storeId"]),
    hrAttendance: table("attendance", ["storeId", "date"]),
    hrRewardsPenalties: table("rewardsPenalties", ["storeId", "date", "id"]),
    hrNotifications: table("notifications", ["id", "storeId"]),
    hrDepartments: table("departments", ["id", "storeId", "isArchived", "name"]),
    users: table("users", ["storeId", "employeeId", "role", "isActive", "openId"]),
    sales: table("sales", ["storeId", "status", "saleDate", "userId", "performedByEmployeeId", "totalPriceDinar"]),
    externalMaintenance: table("externalMaintenance", ["storeId"]),
    maintenance: table("maintenance", ["storeId"]),
    cashRegisterTransactions: table("cashRegisterTransactions", ["storeId"]),
    journalEntries: table("journalEntries", ["storeId"]),
    financialReversals: table("financialReversals", ["id", "storeId", "sourceType", "sourceId"]),
    subscriptions: table("subscriptions", ["storeId"]),
  };
  const db: any = {
    select: mocks.select,
    insert: mocks.insert,
    update: mocks.update,
    transaction: mocks.transaction,
  };
  return { db, schema, queryCache: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined) }, CACHE_TTL: { SUBSCRIPTION: 60_000 } };
});

vi.mock("drizzle-orm", () => ({
  eq: vi.fn((field: string, value: unknown): Predicate => ({ type: "eq", field, value })),
  and: vi.fn((...conditions: Predicate[]): Predicate => ({ type: "and", conditions })),
  inArray: vi.fn((field: string, values: unknown[]): Predicate => ({ type: "in", field, values })),
  gte: vi.fn((field: string, value: unknown): Predicate => ({ type: "gte", field, value })),
  lte: vi.fn((field: string, value: unknown): Predicate => ({ type: "lte", field, value })),
  desc: vi.fn(),
  like: vi.fn(),
  count: vi.fn(() => ({ type: "count" })),
  sql: vi.fn(),
}));
vi.mock("./permissionMiddleware", () => ({ requirePermission: () => async ({ next }: any) => next() }));
const __cashMock = vi.hoisted(() => ({ cash: vi.fn() }));
vi.mock("./financePostingService", () => ({ addCashTransaction: __cashMock.cash, addJournalEntry: vi.fn(), requireCashTransaction: async ({ closedMessage, ...params }: any) => { const result = await (__cashMock.cash as any)(params); if (!result) { const { TRPCError } = await import("@trpc/server"); throw new TRPCError({ code: "PRECONDITION_FAILED", message: closedMessage || "القاصة مغلقة" }); } return result; } }));
vi.mock("./accountingPeriodGuard", () => ({ assertAccountingPeriodOpen: vi.fn(async () => undefined) }));
// Smart attendance sync is covered by attendance.integration.ts; these tests mock the DB without its tables.
vi.mock("./attendance/service", () => ({
  syncPayrollAttendance: vi.fn(async () => ({ employees: 0, written: 0, removed: 0 })),
  syncStoreAttendance: vi.fn(async () => ({ employees: 0, written: 0, removed: 0 })),
  getAttendanceSettings: vi.fn(async () => ({ trackingStartDate: null })),
  computeEmployeeRange: vi.fn(async () => ({ days: [], leaveDays: new Map() })),
  isValidAttendanceDate: (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date) && new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) === date,
}));

const { hrRouter } = await import("./hrRouter");
const context = { req: {} as any, res: {} as any, user: { userId: "owner-a", storeId: "store-a", role: "store_admin" as const, name: "مالك أ" } };

function configureDatabase() {
  mocks.select.mockImplementation((selection?: Record<string, unknown>) => chain(selection));
  mocks.insert.mockImplementation((target: { __tableName?: string } | string) => ({
    values: vi.fn(async (values: unknown) => {
      mocks.inserted.push({ table: typeof target === "string" ? target : target.__tableName || "", values });
      return { affectedRows: 1 };
    }),
  }));
  mocks.update.mockImplementation((target: { __tableName?: string } | string) => ({
    set: vi.fn((values: Record<string, unknown>) => ({
      where: vi.fn(async (predicate: Predicate) => {
        const tableName = typeof target === "string" ? target : target.__tableName || "";
        for (const row of rowsFor(tableName, predicate)) Object.assign(row, values);
        mocks.updated.push({ table: tableName, values });
        return { affectedRows: 1 };
      }),
    })),
  }));
  mocks.transaction.mockImplementation(async (callback: (tx: any) => unknown) => callback({
    select: mocks.select,
    insert: mocks.insert,
    update: mocks.update,
  }));
}

describe("HR tenant isolation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.data = {};
    mocks.inserted = [];
    mocks.updated = [];
    mocks.locks = [];
    configureDatabase();
  });

  it("rejects a foreign employee or leave type before inserting a leave request", async () => {
    mocks.data.employees = [{ id: "employee-b", storeId: "store-b", status: "active", isArchived: false }];
    mocks.data.leaveTypes = [{ id: "leave-type-b", storeId: "store-b", isActive: true }];

    const caller = hrRouter.createCaller(context);
    await expect(caller.leaves.create({ employeeId: "employee-b", leaveTypeId: "leave-type-b", startDate: "2026-09-01", endDate: "2026-09-02", totalDays: 2 }))
      .rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.inserted.filter((record) => record.table === "leaveApplications")).toHaveLength(0);

    mocks.data.employees = [{ id: "employee-a", storeId: "store-a", status: "active", isArchived: false }];
    await expect(caller.leaves.create({ employeeId: "employee-a", leaveTypeId: "leave-type-b", startDate: "2026-09-01", endDate: "2026-09-02", totalDays: 2 }))
      .rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.inserted.filter((record) => record.table === "leaveApplications")).toHaveLength(0);
  });

  it("does not approve a leave request owned by another store", async () => {
    mocks.data.leaveApplications = [{
      id: "leave-b", storeId: "store-b", employeeId: "employee-b", leaveTypeId: "leave-type-b",
      startDate: "2026-09-01", endDate: "2026-09-02", totalDays: 2, status: "pending",
    }];

    await expect(hrRouter.createCaller(context).leaves.approve({ id: "leave-b" }))
      .rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mocks.updated).toHaveLength(0);
    expect(mocks.inserted.filter((record) => record.table === "notifications")).toHaveLength(0);
  });

  it("does not expose installments for an advance owned by another store", async () => {
    mocks.data.advances = [{ id: "advance-b", storeId: "store-b", employeeId: "employee-b", status: "approved" }];
    mocks.data.advanceInstallments = [{ id: "installment-b", advanceId: "advance-b", installmentNumber: 1, amount: 10_000, dueDate: "2026-09-15", isPaid: false }];

    await expect(hrRouter.createCaller(context).installments.listByAdvance({ advanceId: "advance-b" }))
      .rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mocks.select).toHaveBeenCalledTimes(1);
  });

  it("does not mutate a foreign installment even though the child ID is globally resolvable", async () => {
    mocks.data.advances = [{ id: "advance-b", storeId: "store-b", employeeId: "employee-b", amount: 10_000, totalPaid: 0, status: "approved" }];
    mocks.data.advanceInstallments = [{ id: "installment-b", advanceId: "advance-b", installmentNumber: 1, amount: 10_000, dueDate: "2026-09-15", isPaid: false }];

    await expect(hrRouter.createCaller(context).installments.markPaid({ installmentId: "installment-b" }))
      .rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mocks.updated).toHaveLength(0);
    expect(mocks.data.advanceInstallments[0].isPaid).toBe(false);
  });

  it("generates store A payroll without consuming store B's due advance installment", async () => {
    mocks.data.stores = [{ id: "store-a" }];
    mocks.data.payroll = [];
    mocks.data.employees = [{ id: "employee-a", storeId: "store-a", status: "active", isArchived: false, baseSalary: 100_000, salaryCurrency: "IQD", shiftId: null }];
    mocks.data.shifts = [];
    mocks.data.holidays = [];
    mocks.data.attendance = [];
    mocks.data.rewardsPenalties = [];
    mocks.data.advances = [{ id: "advance-b", storeId: "store-b", employeeId: "employee-b", amount: 25_000, totalPaid: 0, status: "approved", numberOfInstallments: 2 }];
    mocks.data.advanceInstallments = [{ id: "installment-b", advanceId: "advance-b", installmentNumber: 1, amount: 25_000, dueDate: "2026-09-15", isPaid: false }];

    await expect(hrRouter.createCaller(context).payroll.generate({ month: 9, year: 2026 }))
      .resolves.toMatchObject({ success: true, count: 1 });

    const payrollInsert = mocks.inserted.find((record) => record.table === "payroll");
    expect(payrollInsert?.values).toEqual([expect.objectContaining({ storeId: "store-a", employeeId: "employee-a", advancesDeducted: 0 })]);
    expect(mocks.data.advanceInstallments[0].isPaid).toBe(false);
    expect(mocks.updated.filter((record) => record.table === "advanceInstallments" || record.table === "advances")).toHaveLength(0);
    expect(mocks.locks).toEqual(expect.arrayContaining([
      { table: "stores", mode: "update" },
      { table: "employees", mode: "update" },
    ]));
  });
});
