import { beforeEach, describe, expect, it, vi } from "vitest";
import { businessDate } from "../shared/businessDate";

const mocks = vi.hoisted(() => ({
  selectQueue: [] as Array<unknown[] | ((condition: unknown) => unknown[])>,
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  values: vi.fn(),
  set: vi.fn(),
  onDuplicateKeyUpdate: vi.fn(),
  transaction: vi.fn(),
  audit: vi.fn(),
  bcryptCompare: vi.fn(),
  credentialVersion: vi.fn((credential: string | null | undefined) => credential ? "credential-version" : undefined),
  generateToken: vi.fn(() => "signed-session-token"),
  setSessionCookie: vi.fn(),
  clearSessionCookie: vi.fn(),
  revokePrincipalSessions: vi.fn(async () => undefined),
  revokeSession: vi.fn(async () => undefined),
  loginRateLimit: vi.fn(),
  whereCalls: [] as unknown[],
}));

function selectChain(): any {
  const chain: any = {};
  let whereCondition: unknown;
  chain.from = vi.fn(() => chain);
  chain.where = vi.fn((condition) => { whereCondition = condition; mocks.whereCalls.push(condition); return chain; });
  chain.orderBy = vi.fn(() => chain);
  chain.groupBy = vi.fn(() => chain);
  const nextRows = () => {
    const next = mocks.selectQueue.shift() || [];
    return typeof next === "function" ? next(whereCondition) : next;
  };
  chain.limit = vi.fn(() => Promise.resolve(nextRows()));
  chain.then = (resolve: any, reject: any) => Promise.resolve(nextRows()).then(resolve, reject);
  return chain;
}

vi.mock("./db", () => ({
  db: {
    select: mocks.select,
    insert: mocks.insert,
    update: mocks.update,
    transaction: mocks.transaction,
  },
  queryCache: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined), invalidate: vi.fn(async () => undefined) },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
  schema: {
    users: { openId: "openId", username: "username", email: "email", password: "password", employeeId: "employeeId", storeId: "storeId", role: "role", displayName: "displayName", isActive: "isActive", lastLogin: "lastLogin", lastSignedIn: "lastSignedIn", createdAt: "createdAt" },
    userPermissions: { id: "id", userId: "userId" },
    hrEmployees: { id: "id", storeId: "storeId", status: "status", isArchived: "isArchived", name: "name", jobTitle: "jobTitle", departmentId: "departmentId" },
    hrAttendance: { id: "id", storeId: "storeId", employeeId: "employeeId", date: "date", status: "status", checkInTime: "checkInTime", checkOutTime: "checkOutTime", workingHours: "workingHours", overtimeHours: "overtimeHours", notes: "notes", markedBy: "markedBy", updatedAt: "updatedAt" },
    sales: { userId: "userId", performedByEmployeeId: "performedByEmployeeId", totalPriceDinar: "totalPriceDinar", storeId: "storeId", status: "status", saleDate: "saleDate" },
    externalMaintenance: { storeId: "storeId", receivedByEmployeeId: "receivedByEmployeeId", startedByEmployeeId: "startedByEmployeeId", completedByEmployeeId: "completedByEmployeeId", deliveredByEmployeeId: "deliveredByEmployeeId", chargeAmount: "chargeAmount", receivedDate: "receivedDate", startedAt: "startedAt", completedDate: "completedDate", deliveredAt: "deliveredAt" },
    maintenance: { storeId: "storeId", createdByEmployeeId: "createdByEmployeeId", completedByEmployeeId: "completedByEmployeeId", maintenanceDate: "maintenanceDate", completedAt: "completedAt" },
    cashRegisterTransactions: { storeId: "storeId", employeeId: "employeeId", direction: "direction", amountIQD: "amountIQD", createdAt: "createdAt" },
    journalEntries: { storeId: "storeId", employeeId: "employeeId", createdAt: "createdAt" },
    hrDepartments: { id: "id", name: "name", storeId: "storeId", isArchived: "isArchived" },
    hrNotifications: { id: "id", storeId: "storeId", recipientId: "recipientId", type: "type", message: "message" },
    subscriptions: { storeId: "storeId" },
    stores: { id: "id", isActive: "isActive" },
  },
}));

vi.mock("drizzle-orm", () => ({
  eq: vi.fn((...args) => ({ type: "eq", args })),
  ne: vi.fn((...args) => ({ type: "ne", args })),
  and: vi.fn((...args) => ({ type: "and", args })),
  desc: vi.fn((value) => ({ type: "desc", value })),
  sql: vi.fn(),
  inArray: vi.fn((...args) => ({ type: "inArray", args })),
  gte: vi.fn(),
  lte: vi.fn(),
  count: vi.fn(),
  like: vi.fn(),
}));

vi.mock("./auth", () => ({
  hashPassword: vi.fn(),
  verifyPassword: vi.fn(),
  generateToken: mocks.generateToken,
  setSessionCookie: mocks.setSessionCookie,
  clearSessionCookie: mocks.clearSessionCookie,
  checkLoginRateLimit: mocks.loginRateLimit,
  resetLoginRateLimit: vi.fn(),
  logAuditEvent: mocks.audit,
  getRealClientIp: vi.fn(() => "127.0.0.1"),
  credentialVersion: mocks.credentialVersion,
  revokePrincipalSessions: mocks.revokePrincipalSessions,
  revokeSession: mocks.revokeSession,
}));

vi.mock("bcryptjs", () => ({ default: { hash: vi.fn(async () => "bcrypt-hash"), compare: mocks.bcryptCompare } }));

const { usersRouter } = await import("./usersRouter");
const { hrRouter } = await import("./hrRouter");

const storeOwnerContext = {
  req: {} as any,
  res: {} as any,
  user: { userId: "owner-a", storeId: "store-a", role: "store_admin" as const, name: "مالك المتجر" },
};

function queue(...results: unknown[][]) {
  mocks.selectQueue.push(...results);
}

describe("employee account integration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.selectQueue.length = 0;
    mocks.whereCalls.length = 0;
    mocks.select.mockImplementation(selectChain);
    mocks.values.mockResolvedValue({});
    mocks.set.mockReturnValue({ where: vi.fn().mockResolvedValue({}) });
    mocks.insert.mockImplementation(() => ({ values: mocks.values }));
    mocks.update.mockImplementation(() => ({ set: mocks.set }));
    mocks.transaction.mockImplementation(async (callback: any) => callback({
      select: mocks.select,
      insert: mocks.insert,
      update: mocks.update,
    }));
    mocks.audit.mockResolvedValue(undefined);
    mocks.bcryptCompare.mockResolvedValue(true);
    mocks.loginRateLimit.mockReturnValue({ allowed: true });
  });

  it("rejects linking an HR profile that does not belong to the store", async () => {
    queue([], []);
    const caller = usersRouter.createCaller(storeOwnerContext);

    await expect(caller.create({ username: "employee-a", password: "12345678", role: "user", employeeId: "employee-b" }))
      .rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.values).not.toHaveBeenCalled();
  });

  it("rejects terminated profiles and leaves no account write behind", async () => {
    queue([], [{ id: "employee-a", storeId: "store-a", status: "terminated", isArchived: false }]);
    const caller = usersRouter.createCaller(storeOwnerContext);

    await expect(caller.create({ username: "employee-a", password: "12345678", role: "user", employeeId: "employee-a" }))
      .rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.values).not.toHaveBeenCalled();
  });

  it("rejects a second account for an already linked employee profile", async () => {
    queue(
      [],
      [{ id: "employee-a", storeId: "store-a", status: "active", isArchived: false, name: "موظف أ" }],
      [{ openId: "existing-account" }],
    );
    const caller = usersRouter.createCaller(storeOwnerContext);

    await expect(caller.create({ username: "employee-a", password: "12345678", role: "user", employeeId: "employee-a" }))
      .rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.values).not.toHaveBeenCalled();
  });

  it("persists the matching employeeId only after an active same-store profile is validated", async () => {
    queue(
      [],
      [{ id: "employee-a", storeId: "store-a", status: "active", isArchived: false, name: "موظف أ" }],
      [],
    );
    const caller = usersRouter.createCaller(storeOwnerContext);

    await expect(caller.create({ username: "employee-a", password: "12345678", role: "user", employeeId: "employee-a" }))
      .resolves.toMatchObject({ success: true });
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ employeeId: "employee-a", displayName: "موظف أ", storeId: "store-a" }));
  });

  it("signs an active employee in by username and sets the secure session", async () => {
    queue([{
      openId: "account-a",
      username: "employee-a",
      password: "$2a$12$hash",
      role: "user",
      storeId: "store-a",
      displayName: "موظف أ",
      storeName: "متجر أ",
      logoUrl: null,
      isActive: true,
    }], [{ isActive: true }]);
    const caller = usersRouter.createCaller({ ...storeOwnerContext, user: null } as any);

    await expect(caller.login({ username: "employee-a", password: "123456", rememberMe: false }))
      .resolves.toMatchObject({
        success: true,
        user: { openId: "account-a", role: "user", storeId: "store-a" },
        permissions: { userId: "account-a", salesView: true, inventoryView: true, usersView: false },
    });
    expect(mocks.bcryptCompare).toHaveBeenCalledWith("123456", "$2a$12$hash");
    expect(mocks.credentialVersion).toHaveBeenCalledWith("$2a$12$hash");
    expect(mocks.generateToken).toHaveBeenCalledWith(expect.objectContaining({
      userId: "account-a",
      credentialVersion: "credential-version",
    }));
    expect(mocks.setSessionCookie).toHaveBeenCalledWith(storeOwnerContext.res, "signed-session-token", false);
    expect(mocks.setSessionCookie).toHaveBeenCalledTimes(1);
  });

  it("keeps an existing four-character account code valid at sign-in", async () => {
    queue([{
      openId: "legacy-code-account",
      username: "existing-owner",
      password: "$2a$12$hash",
      role: "store_admin",
      storeId: "store-a",
      displayName: "مالك قائم",
      storeName: "متجر أ",
      logoUrl: null,
      isActive: true,
    }], [{ isActive: true }]);
    const caller = usersRouter.createCaller({ ...storeOwnerContext, user: null } as any);

    await expect(caller.login({ username: "existing-owner", password: "1234", rememberMe: false }))
      .resolves.toMatchObject({ success: true, user: { openId: "legacy-code-account", role: "store_admin" } });
    expect(mocks.bcryptCompare).toHaveBeenCalledWith("1234", "$2a$12$hash");
    expect(mocks.setSessionCookie).toHaveBeenCalledTimes(1);
  });

  it("supports a unique email as a case-insensitive login identifier", async () => {
    queue([], [{
      openId: "account-a",
      username: "employee-a",
      email: "employee@example.com",
      password: "$2a$12$hash",
      role: "user",
      storeId: "store-a",
      displayName: "موظف أ",
      storeName: "متجر أ",
      logoUrl: null,
      isActive: true,
    }], [{ isActive: true }]);
    const caller = usersRouter.createCaller({ ...storeOwnerContext, user: null } as any);

    await expect(caller.login({ username: "Employee@Example.COM", password: "123456" }))
      .resolves.toMatchObject({ success: true, user: { username: "employee-a" } });
    expect(mocks.whereCalls).toContainEqual({ type: "eq", args: ["username", "employee@example.com"] });
    expect(mocks.setSessionCookie).toHaveBeenCalledTimes(1);
  });

  it("logs the authenticated user out and clears the HttpOnly session cookie", async () => {
    const caller = usersRouter.createCaller(storeOwnerContext);

    await expect(caller.logout()).resolves.toEqual({ success: true });
    expect(mocks.revokeSession).toHaveBeenCalledWith(storeOwnerContext.user);
    expect(mocks.revokeSession.mock.invocationCallOrder[0]).toBeLessThan(mocks.clearSessionCookie.mock.invocationCallOrder[0]);
    expect(mocks.clearSessionCookie).toHaveBeenCalledWith(storeOwnerContext.res);
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({
      userId: "owner-a",
      storeId: "store-a",
      action: "logout",
    }));
  });

  it("returns the linked HR profile and today's attendance while retaining an explicit unlinked state", async () => {
    queue(
      [
        { openId: "account-a", username: "employee-a", role: "user", storeId: "store-a", employeeId: "employee-a" },
        { openId: "legacy-a", username: "legacy", role: "user", storeId: "store-a", employeeId: null },
      ],
      [{ id: "employee-a", storeId: "store-a", name: "موظف أ", jobTitle: "بائع", departmentId: null, status: "active", isArchived: false }],
      [{ employeeId: "employee-a", date: businessDate(), status: "present", checkInTime: "09:00", checkOutTime: null }],
    );
    const caller = usersRouter.createCaller(storeOwnerContext);

    await expect(caller.list()).resolves.toEqual([
      expect.objectContaining({
        openId: "account-a",
        employeeProfile: expect.objectContaining({ id: "employee-a", name: "موظف أ", jobTitle: "بائع" }),
        attendance: expect.objectContaining({ today: expect.objectContaining({ status: "present" }) }),
      }),
      expect.objectContaining({ openId: "legacy-a", employeeProfile: null, attendance: null }),
    ]);
  });

  it("never attaches an HR profile or attendance from a different store to a store-owner account list", async () => {
    queue(
      [{ openId: "account-a", username: "employee-a", role: "user", storeId: "store-a", employeeId: "employee-b" }],
      [{ id: "employee-b", storeId: "store-b", name: "خاص بمتجر آخر", jobTitle: "مدير", departmentId: null, status: "active", isArchived: false }],
      [{ employeeId: "employee-b", date: new Date().toISOString().slice(0, 10), status: "present", checkInTime: "09:00", checkOutTime: null }],
    );
    const caller = usersRouter.createCaller(storeOwnerContext);

    await expect(caller.list()).resolves.toEqual([
      expect.objectContaining({ openId: "account-a", employeeProfile: null, attendance: null }),
    ]);
  });

  it("disables the linked login when the HR profile becomes terminated", async () => {
    queue([{ id: "employee-a", storeId: "store-a", status: "active", isArchived: false }]);
    const caller = hrRouter.createCaller(storeOwnerContext);

    await expect(caller.employees.update({ id: "employee-a", status: "terminated" })).resolves.toEqual({ success: true });
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ isActive: false }));
  });

  it("has no manual attendance entry: attendance is written only by accepted punches", async () => {
    const caller = hrRouter.createCaller(storeOwnerContext) as any;
    await expect(caller.attendance.markBulk({
      date: "2026-09-03",
      records: [{ employeeId: "employee-a", status: "present" }],
    })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const procedures = Object.keys((hrRouter as any)._def.procedures);
    expect(procedures).not.toContain("attendance.markBulk");
    expect(procedures).toContain("attendance.list");
    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(mocks.values).not.toHaveBeenCalled();
  });
  it("returns same-store employee evidence across posted sales, maintenance lifecycle, cash, journal, and attendance", async () => {
    queue(
      [{ id: "employee-a", name: "موظف أ", jobTitle: "فني", departmentId: null }],
      [{ userId: "user-a", employeeId: "employee-a" }],
      [{ userId: "user-a", employeeId: "employee-a", total: 120_000 }],
      [{ employeeId: "employee-a", status: "present" }],
      [{ receivedByEmployeeId: "employee-a", startedByEmployeeId: "employee-a", completedByEmployeeId: "employee-a", deliveredByEmployeeId: "employee-a", chargeAmount: 50_000, receivedDate: "2026-09-01", startedAt: new Date("2026-09-02T08:00:00Z"), completedDate: "2026-09-03", deliveredAt: new Date("2026-09-05T09:00:00Z") }],
      [{ createdByEmployeeId: "employee-a", completedByEmployeeId: "employee-a", maintenanceDate: "2026-09-01", completedAt: new Date("2026-09-04T08:00:00Z") }],
      [{ employeeId: "employee-a", direction: "in", amountIQD: 50_000 }],
      [{ employeeId: "employee-a" }],
    );
    const caller = hrRouter.createCaller(storeOwnerContext);
    const [row] = await caller.employees.performance({ dateFrom: "2026-09-01", dateTo: "2026-09-30" });

    expect(row.sales).toEqual({ count: 1, totalDinar: 120_000 });
    expect(row.maintenance).toEqual({ received: 1, inProgress: 1, completed: 1, delivered: 1, chargeAmount: 50_000 });
    expect(row.internalMaintenance).toEqual({ opened: 1, completed: 1 });
    expect(row.cash).toEqual({ transactions: 1, cashInIQD: 50_000, cashOutIQD: 0 });
    expect(row.journal).toEqual({ entries: 1 });
    expect(row.attendance).toEqual({ present: 1, late: 0, absent: 0 });
  });

  it("does not attribute an unlinked owner account's operational rows to an HR employee", async () => {
    queue(
      [{ id: "employee-a", name: "موظف أ", jobTitle: "بائع", departmentId: null }],
      [{ userId: "owner-a", employeeId: null }],
      [{ userId: "owner-a", employeeId: null, total: 250_000 }],
      [], [], [], [], [],
    );
    const caller = hrRouter.createCaller(storeOwnerContext);
    const [row] = await caller.employees.performance({ dateFrom: "2026-09-01", dateTo: "2026-09-30" });

    expect(row.sales).toEqual({ count: 0, totalDinar: 0 });
    expect(row.linkedAccount).toBe(false);
  });

  it("excludes a voided sale from totals when posted and voided rows coexist in the source", async () => {
    queue(
      [{ id: "employee-a", name: "موظف أ", jobTitle: "بائع", departmentId: null }],
      [{ userId: "user-a", employeeId: "employee-a" }],
      (condition) => JSON.stringify(condition).includes('"status","posted"')
        ? [{ userId: "user-a", employeeId: "employee-a", total: 120_000, status: "posted" }]
        : [
            { userId: "user-a", employeeId: "employee-a", total: 120_000, status: "posted" },
            { userId: "user-a", employeeId: "employee-a", total: 900_000, status: "voided" },
          ],
      [], [], [], [], [],
    );
    const caller = hrRouter.createCaller(storeOwnerContext);
    const [row] = await caller.employees.performance({ dateFrom: "2026-09-01", dateTo: "2026-09-30" });

    expect(row.sales).toEqual({ count: 1, totalDinar: 120_000 });
    expect(mocks.whereCalls.some((condition) => JSON.stringify(condition).includes('"status","posted"'))).toBe(true);
  });

  it("counts maintenance delivery in its actual delivery period instead of the completion period", async () => {
    queue(
      [{ id: "employee-a", name: "موظف أ", jobTitle: "فني", departmentId: null }],
      [{ userId: "user-a", employeeId: "employee-a" }],
      [], [],
      [{ receivedByEmployeeId: "employee-a", startedByEmployeeId: "employee-a", completedByEmployeeId: "employee-a", deliveredByEmployeeId: "employee-a", chargeAmount: 50_000, receivedDate: "2026-09-01", startedAt: new Date("2026-09-02T08:00:00Z"), completedDate: "2026-09-03", deliveredAt: new Date("2026-10-05T09:00:00Z") }],
      [],
      [], [],
    );
    const caller = hrRouter.createCaller(storeOwnerContext);
    const [row] = await caller.employees.performance({ dateFrom: "2026-10-01", dateTo: "2026-10-31" });

    expect(row.maintenance).toEqual({ received: 0, inProgress: 0, completed: 0, delivered: 1, chargeAmount: 50_000 });
  });
});
