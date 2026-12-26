import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, any>;
type Predicate = {
  type: "eq" | "and";
  field?: string;
  value?: unknown;
  conditions?: Predicate[];
};

const mocks = vi.hoisted(() => ({
  data: {} as Record<string, Row[]>,
  permissions: {} as Record<string, Row | undefined>,
  inserted: [] as { table: string; values: Row }[],
  updated: [] as { table: string; values: Row }[],
  locks: [] as { table: string; mode: string }[],
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  transaction: vi.fn(),
  report: vi.fn(),
}));

const table = (name: string, fields: string[]) =>
  Object.assign(
    Object.fromEntries(fields.map(field => [field, `${name}.${field}`])),
    { __tableName: name }
  );
const tableName = (value: { __tableName?: string } | string) =>
  typeof value === "string" ? value : value.__tableName || "";
const columnName = (field: string) => field.split(".").at(-1)!;

const schema = {
  userPermissions: table("userPermissions", ["userId"]),
  subscriptions: table("subscriptions", ["storeId"]),
  hrEmployees: table("employees", [
    "id",
    "storeId",
    "name",
    "phone",
    "email",
    "departmentId",
    "jobTitle",
    "employmentType",
    "hireDate",
    "endDate",
    "baseSalary",
    "salaryCurrency",
    "dateOfBirth",
    "gender",
    "nationalId",
    "address",
    "emergencyContactName",
    "emergencyContactPhone",
    "emergencyContactRelation",
    "status",
    "notes",
    "isArchived",
    "updatedAt",
  ]),
};

function matches(row: Row, predicate?: Predicate): boolean {
  if (!predicate) return true;
  if (predicate.type === "and")
    return (predicate.conditions || []).every(condition =>
      matches(row, condition)
    );
  return row[columnName(predicate.field || "")] === predicate.value;
}

function selectChain(selection?: Record<string, unknown>): any {
  let source = "";
  let predicate: Predicate | undefined;
  const resolve = () => {
    if (source === "userPermissions") {
      const userId = (predicate as any)?.value as string | undefined;
      const permission = userId ? mocks.permissions[userId] : undefined;
      return permission ? [{ ...permission }] : [];
    }
    const rows = (mocks.data[source] || []).filter(row =>
      matches(row, predicate)
    );
    if (!selection) return rows.map(row => ({ ...row }));
    return rows.map(row =>
      Object.fromEntries(
        Object.entries(selection).map(([key, field]) => [
          key,
          row[columnName(String(field))],
        ])
      )
    );
  };
  const chain: any = {};
  chain.from = vi.fn((target: { __tableName?: string } | string) => {
    source = tableName(target);
    return chain;
  });
  chain.where = vi.fn((nextPredicate: Predicate) => {
    predicate = nextPredicate;
    return chain;
  });
  chain.orderBy = vi.fn(() => chain);
  chain.for = vi.fn((mode: string) => {
    mocks.locks.push({ table: source, mode });
    return Promise.resolve(resolve());
  });
  chain.limit = vi.fn((limit: number) => {
    const limited: any = { ...chain };
    limited.for = vi.fn((mode: string) => {
      mocks.locks.push({ table: source, mode });
      return Promise.resolve(resolve().slice(0, limit));
    });
    limited.then = (
      ok: (rows: Row[]) => unknown,
      fail?: (error: unknown) => unknown
    ) => Promise.resolve(resolve().slice(0, limit)).then(ok, fail);
    return limited;
  });
  chain.then = (
    ok: (rows: Row[]) => unknown,
    fail?: (error: unknown) => unknown
  ) => Promise.resolve(resolve()).then(ok, fail);
  return chain;
}

vi.mock("./db", () => ({
  db: {
    select: mocks.select,
    insert: mocks.insert,
    update: mocks.update,
    transaction: mocks.transaction,
  },
  schema,
  // `undefined` models the ordinary no-subscription path without contacting a database.
  queryCache: {
    get: vi.fn(async () => undefined),
    set: vi.fn(async () => undefined),
    invalidate: vi.fn(async () => undefined),
  },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
}));

vi.mock("drizzle-orm", () => ({
  eq: vi.fn((field: string, value: unknown): Predicate => ({
    type: "eq",
    field,
    value,
  })),
  and: vi.fn((...conditions: Predicate[]): Predicate => ({
    type: "and",
    conditions,
  })),
  desc: vi.fn(),
  sql: vi.fn(),
  inArray: vi.fn(),
  gte: vi.fn(),
  lte: vi.fn(),
  lt: vi.fn(),
  or: vi.fn(),
  count: vi.fn(),
}));

vi.mock("./financePostingService", () => ({
  addCashTransaction: vi.fn(),
  addJournalEntry: vi.fn(),
}));
vi.mock("./accountingPeriodGuard", () => ({
  assertAccountingPeriodOpen: vi.fn(),
}));
vi.mock("./attendance/service", () => ({
  syncPayrollAttendance: vi.fn(),
  syncStoreAttendance: vi.fn(),
  getAttendanceSettings: vi.fn(),
  computeEmployeeRange: vi.fn(),
  isValidAttendanceDate: vi.fn(),
}));
vi.mock("./hrPayrollAttendanceReport", () => ({
  buildHrPayrollAttendanceReport: mocks.report,
}));

const { hrRouter } = await import("./hrRouter");
const { clearPermissionsCache } = await import("./permissionMiddleware");

type Role = "admin" | "root" | "store_admin" | "user";
function caller(userId: string, role: Role = "user") {
  return hrRouter.createCaller({
    // Deliberately no headers: createCaller's documented internal path still runs
    // protectedProcedure and permissionMiddleware without a live-session database lookup.
    req: {} as any,
    res: {} as any,
    user: { userId, storeId: "store-a", role, name: userId },
  } as any);
}

function employee(id: string, storeId: string, extra: Row = {}): Row {
  return {
    id,
    storeId,
    name: id === "employee-a" ? "أحمد" : "موظف آخر",
    phone: "0700",
    jobTitle: "بائع",
    employmentType: "full_time",
    hireDate: "2026-01-01",
    baseSalary: 100_000,
    salaryCurrency: "IQD",
    status: "active",
    isArchived: false,
    ...extra,
  };
}

function configureDatabase() {
  mocks.select.mockImplementation((selection?: Record<string, unknown>) =>
    selectChain(selection)
  );
  mocks.insert.mockImplementation(
    (target: { __tableName?: string } | string) => ({
      values: vi.fn(async (values: Row) => {
        const targetName = tableName(target);
        mocks.inserted.push({ table: targetName, values });
        mocks.data[targetName] = [
          ...(mocks.data[targetName] || []),
          { ...values },
        ];
        return { affectedRows: 1 };
      }),
    })
  );
  mocks.update.mockImplementation(
    (target: { __tableName?: string } | string) => ({
      set: vi.fn((values: Row) => ({
        where: vi.fn(async (predicate: Predicate) => {
          const targetName = tableName(target);
          let affectedRows = 0;
          for (const row of mocks.data[targetName] || []) {
            if (matches(row, predicate)) {
              Object.assign(row, values);
              affectedRows++;
            }
          }
          mocks.updated.push({ table: targetName, values });
          return { affectedRows };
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

const validCreate = {
  name: "موظف جديد",
  hireDate: "2026-01-01",
  baseSalary: 100_000,
  salaryCurrency: "IQD",
};
const invalidSalaries = [
  1.5,
  -1,
  2_147_483_648,
  Number.NaN,
  Number.POSITIVE_INFINITY,
];

describe("HR employee salary caller contract", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearPermissionsCache();
    mocks.data = { employees: [] };
    mocks.permissions = {};
    mocks.inserted = [];
    mocks.updated = [];
    mocks.locks = [];
    configureDatabase();
  });

  it("uses the real permission middleware to deny attendance-only users employee list, get, and update", async () => {
    mocks.permissions["attendance-only"] = {
      userId: "attendance-only",
      hrAttendanceView: true,
      hrAttendanceManage: true,
    };
    mocks.data.employees = [employee("employee-a", "store-a")];
    const attendanceOnly = caller("attendance-only");

    await expect(attendanceOnly.employees.list()).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(
      attendanceOnly.employees.getById({ id: "employee-a" })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      attendanceOnly.employees.update({ id: "employee-a", baseSalary: 125_000 })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.updated).toEqual([]);
  });

  it("lets hrEmployeesView read only its store's employees and never update them", async () => {
    mocks.permissions["hr-view"] = { userId: "hr-view", hrEmployeesView: true };
    mocks.data.employees = [
      employee("employee-a", "store-a"),
      employee("employee-b", "store-b"),
      employee("employee-archived", "store-a", { isArchived: true }),
    ];
    const viewOnly = caller("hr-view");

    await expect(viewOnly.employees.list({ status: "all" })).resolves.toEqual([
      expect.objectContaining({ id: "employee-a", storeId: "store-a" }),
    ]);
    await expect(
      viewOnly.employees.getById({ id: "employee-a" })
    ).resolves.toMatchObject({ id: "employee-a", storeId: "store-a" });
    await expect(
      viewOnly.employees.getById({ id: "employee-b" })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      viewOnly.employees.update({ id: "employee-a", baseSalary: 125_000 })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.updated).toEqual([]);
  });

  it("allows hrEmployeesManage to atomically change only a same-store employee's salary and currency", async () => {
    mocks.permissions["hr-manage"] = {
      userId: "hr-manage",
      hrEmployeesManage: true,
    };
    mocks.data.employees = [
      employee("employee-a", "store-a", {
        notes: "لا يتغير",
        departmentId: "dept-a",
      }),
    ];

    await expect(
      caller("hr-manage").employees.update({
        id: "employee-a",
        baseSalary: 125_000,
        salaryCurrency: "USD",
      })
    ).resolves.toEqual({ success: true });

    expect(mocks.data.employees).toEqual([
      expect.objectContaining({
        id: "employee-a",
        storeId: "store-a",
        name: "أحمد",
        phone: "0700",
        jobTitle: "بائع",
        employmentType: "full_time",
        hireDate: "2026-01-01",
        baseSalary: 125_000,
        salaryCurrency: "USD",
        notes: "لا يتغير",
        departmentId: "dept-a",
      }),
    ]);
    expect(mocks.updated).toEqual([
      expect.objectContaining({
        table: "employees",
        values: expect.objectContaining({
          baseSalary: 125_000,
          salaryCurrency: "USD",
        }),
      }),
    ]);
    expect(Object.keys(mocks.updated[0]!.values).sort()).toEqual([
      "baseSalary",
      "salaryCurrency",
      "updatedAt",
    ]);
    expect(mocks.locks).toEqual([]);
  });

  it("returns NOT_FOUND and writes nothing when a managed employee belongs to another store", async () => {
    mocks.permissions["hr-manage"] = {
      userId: "hr-manage",
      hrEmployeesManage: true,
    };
    mocks.data.employees = [employee("employee-b", "store-b")];

    await expect(
      caller("hr-manage").employees.update({
        id: "employee-b",
        baseSalary: 125_000,
      })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mocks.data.employees[0]).toMatchObject({
      baseSalary: 100_000,
      salaryCurrency: "IQD",
    });
    expect(mocks.updated).toEqual([]);
  });

  it("rejects fractional, negative, overflow, NaN, Infinity, and unsupported-currency salaries before create or update writes", async () => {
    mocks.permissions["hr-manage"] = {
      userId: "hr-manage",
      hrEmployeesManage: true,
    };
    mocks.data.employees = [employee("employee-a", "store-a")];
    const manager = caller("hr-manage");

    for (const baseSalary of invalidSalaries) {
      await expect(
        manager.employees.create({ ...validCreate, baseSalary })
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
      await expect(
        manager.employees.update({ id: "employee-a", baseSalary })
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
    await expect(
      manager.employees.create({ ...validCreate, salaryCurrency: "EUR" as any })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      manager.employees.update({
        id: "employee-a",
        salaryCurrency: "EUR" as any,
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    expect(mocks.inserted).toEqual([]);
    expect(mocks.updated).toEqual([]);
    expect(mocks.data.employees[0]).toMatchObject({
      baseSalary: 100_000,
      salaryCurrency: "IQD",
    });
  });

  it("requires BOTH payroll and attendance permission before the combined report builder can run", async () => {
    for (const userId of ["attendance-report-only", "payroll-report-only"]) {
      mocks.permissions[userId] = {
        userId,
        hrAttendanceView: userId.startsWith("attendance"),
        hrPayrollView: userId.startsWith("payroll"),
      };
      await expect(
        caller(userId).payroll.attendanceReport({ month: 10, year: 2026 })
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    expect(mocks.report).not.toHaveBeenCalled();
  });

  it("passes only the signed-in tenant and the validated period to the report, even for a branch manager", async () => {
    mocks.permissions["branch-report-manager"] = {
      userId: "branch-report-manager",
      hrAttendanceView: true,
      hrPayrollView: true,
    };
    const safeReport = {
      employees: [],
      totalsByCurrency: [],
      store: { name: "متجر صناعي" },
    };
    mocks.report.mockResolvedValueOnce(safeReport);
    const branch = hrRouter.createCaller({
      req: {} as any,
      res: {} as any,
      user: {
        userId: "branch-report-manager",
        storeId: "store-a",
        role: "branch_manager",
        name: "مدير صناعي",
      },
    } as any);
    await expect(
      branch.payroll.attendanceReport({
        month: 10,
        year: 2026,
        employeeId: "employee-a",
      })
    ).resolves.toEqual(safeReport);
    expect(mocks.report).toHaveBeenCalledWith("store-a", {
      month: 10,
      year: 2026,
      employeeId: "employee-a",
    });
    expect(JSON.stringify(safeReport)).not.toMatch(
      /journal|dailyFinancial|اليومية/
    );
    await expect(
      branch.payroll.attendanceReport({
        month: 10,
        year: 2026,
        storeId: "store-b",
      } as any)
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});
