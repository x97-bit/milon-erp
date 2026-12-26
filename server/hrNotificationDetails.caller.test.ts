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

describe("HR notification detail procedures", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.data = {};
    mocks.inserted = [];
    mocks.updated = [];
    mocks.locks = [];
    configureDatabase();
  });

  it("returns an advance with its installments only inside the caller's store", async () => {
    mocks.data.employees = [{ id: "employee-a", storeId: "store-a", name: "موظف تركيبي" }];
    mocks.data.advances = [
      { id: "advance-a", storeId: "store-a", employeeId: "employee-a", amount: 300000, currency: "IQD", status: "approved", requestDate: "2026-09-01", reason: null, numberOfInstallments: 2, monthlyInstallment: 150000, totalPaid: 0, remainingAmount: 300000 },
      { id: "advance-b", storeId: "store-b", employeeId: "employee-b", amount: 999, currency: "IQD", status: "approved", requestDate: "2026-09-01", numberOfInstallments: 1, monthlyInstallment: 999, totalPaid: 0, remainingAmount: 999 },
    ];
    mocks.data.advanceInstallments = [
      { id: "inst-1", advanceId: "advance-a", installmentNumber: 1, amount: 150000, dueDate: "2026-10-01", isPaid: false },
    ];
    const caller = hrRouter.createCaller(context);
    const advance = await caller.advances.get({ id: "advance-a" });
    expect(advance).toMatchObject({ id: "advance-a", employeeName: "موظف تركيبي", amount: 300000, status: "approved" });
    expect(advance.installments).toEqual([expect.objectContaining({ id: "inst-1", isPaid: false })]);
    await expect(caller.advances.get({ id: "advance-b" })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("scopes leave and reward/penalty detail lookups to the caller's store", async () => {
    mocks.data.employees = [{ id: "employee-a", storeId: "store-a", name: "موظف تركيبي" }];
    mocks.data.leaveTypes = [{ id: "type-a", storeId: "store-a", name: "إجازة سنوية" }];
    mocks.data.leaveApplications = [
      { id: "leave-a", storeId: "store-a", employeeId: "employee-a", leaveTypeId: "type-a", startDate: "2026-09-01", endDate: "2026-09-02", totalDays: 2, status: "approved" },
      { id: "leave-b", storeId: "store-b", employeeId: "employee-b", leaveTypeId: "type-b", startDate: "2026-09-01", endDate: "2026-09-02", totalDays: 2, status: "approved" },
    ];
    mocks.data.rewardsPenalties = [
      { id: "rp-a", storeId: "store-a", employeeId: "employee-a", type: "penalty", amount: 5000, date: "2026-09-03", payrollId: null },
      { id: "rp-b", storeId: "store-b", employeeId: "employee-b", type: "reward", amount: 5000, date: "2026-09-03" },
    ];
    const caller = hrRouter.createCaller(context);
    await expect(caller.leaves.get({ id: "leave-a" })).resolves.toMatchObject({ leaveTypeName: "إجازة سنوية", totalDays: 2 });
    await expect(caller.leaves.get({ id: "leave-b" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(caller.rewardsPenalties.get({ id: "rp-a" })).resolves.toMatchObject({ type: "penalty", includedInPayroll: false });
    await expect(caller.rewardsPenalties.get({ id: "rp-b" })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("records a reward with an amount-free notification and rejects a foreign employee", async () => {
    mocks.data.employees = [
      { id: "employee-a", storeId: "store-a", name: "موظف تركيبي" },
      { id: "employee-b", storeId: "store-b", name: "موظف آخر" },
    ];
    const caller = hrRouter.createCaller(context);
    await expect(caller.rewardsPenalties.create({ employeeId: "employee-b", type: "reward", amount: 25000, date: "2026-09-04" }))
      .rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.inserted).toHaveLength(0);

    const { id } = await caller.rewardsPenalties.create({ employeeId: "employee-a", type: "reward", amount: 25000, date: "2026-09-04" });
    expect(mocks.inserted.filter((record) => record.table === "rewardsPenalties")).toHaveLength(1);
    const notification = mocks.inserted.find((record) => record.table === "notifications")?.values as Record<string, unknown>;
    expect(notification).toMatchObject({ storeId: "store-a", type: "reward_recorded", relatedEntityId: id });
    expect(String(notification.message)).not.toContain("25");
  });
});
