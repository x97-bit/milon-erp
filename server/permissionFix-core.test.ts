import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildNewEmployeePermissions,
  pickDelegableEmployeePermissions,
} from "../shared/employeePermissions";

const mocks = vi.hoisted(() => ({
  users: new Map<string, Record<string, any>>(),
  permissionRows: new Map<string, Record<string, any>>(),
  insertCalls: [] as Array<{ table: unknown; values: Record<string, unknown> }>,
  updateCalls: [] as Array<{ table: unknown; values: Record<string, unknown>; condition: any }>,
  events: [] as string[],
  transaction: vi.fn(),
  revoke: vi.fn(),
  clearPrincipal: vi.fn(),
  audit: vi.fn(),
}));

const schema = vi.hoisted(() => ({
  users: { openId: "users.openId", username: "users.username" },
  userPermissions: { userId: "permissions.userId" },
  subscriptions: { storeId: "subscriptions.storeId" },
}));

function rowsFor(table: unknown, condition: any): Record<string, any>[] {
  const userId = condition?.value;
  if (table === schema.users) {
    const user = mocks.users.get(userId);
    return user ? [user] : [];
  }
  if (table === schema.userPermissions) {
    const permissions = mocks.permissionRows.get(userId);
    return permissions ? [permissions] : [];
  }
  return [];
}

function selectChain(): any {
  let table: unknown;
  let condition: any;
  const chain: any = {
    from: vi.fn((value: unknown) => {
      table = value;
      return chain;
    }),
    where: vi.fn((value: unknown) => {
      condition = value;
      return chain;
    }),
    for: vi.fn(() => chain),
    limit: vi.fn(() => Promise.resolve(rowsFor(table, condition))),
    then: (resolve: any, reject: any) => Promise.resolve(rowsFor(table, condition)).then(resolve, reject),
  };
  return chain;
}

function databaseExecutor() {
  return {
    select: vi.fn(selectChain),
    insert: vi.fn((table: unknown) => ({
      values: vi.fn(async (values: Record<string, unknown>) => {
        mocks.insertCalls.push({ table, values });
        if (table === schema.userPermissions) {
          mocks.permissionRows.set(String(values.userId), { ...values });
        }
        return {};
      }),
    })),
    update: vi.fn((table: unknown) => ({
      set: vi.fn((values: Record<string, unknown>) => ({
        where: vi.fn(async (condition: any) => {
          mocks.updateCalls.push({ table, values, condition });
          if (table === schema.userPermissions) {
            const userId = String(condition?.value);
            mocks.permissionRows.set(userId, { ...mocks.permissionRows.get(userId), ...values });
          }
          return {};
        }),
      })),
    })),
  };
}

const db = vi.hoisted(() => {
  const executor = databaseExecutor();
  return {
    ...executor,
    transaction: mocks.transaction,
  };
});

vi.mock("./db", () => ({
  db,
  schema,
  queryCache: { get: vi.fn(), set: vi.fn(), invalidate: vi.fn() },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
  metricsCollector: {},
}));

vi.mock("drizzle-orm", () => ({
  eq: vi.fn((column, value) => ({ column, value })),
  and: vi.fn((...conditions) => ({ conditions })),
  desc: vi.fn(),
  inArray: vi.fn(),
  ne: vi.fn(),
  sql: vi.fn(),
}));

vi.mock("./auth", () => ({
  hashPassword: vi.fn(),
  verifyPassword: vi.fn(),
  generateToken: vi.fn(() => "token"),
  setSessionCookie: vi.fn(),
  clearSessionCookie: vi.fn(),
  checkLoginRateLimit: vi.fn(() => ({ allowed: true })),
  resetLoginRateLimit: vi.fn(),
  logAuditEvent: mocks.audit,
  getRealClientIp: vi.fn(() => "127.0.0.1"),
  credentialVersion: vi.fn(),
  revokePrincipalSessions: mocks.revoke,
  revokeSession: vi.fn(),
}));

vi.mock("bcryptjs", () => ({ default: { hash: vi.fn(), compare: vi.fn() } }));

const { permissionsRouter } = await import("./usersRouter");

const ownerContext = {
  req: {} as any,
  res: {} as any,
  user: { userId: "owner-a", storeId: "store-a", role: "store_admin" as const, name: "مالك أ" },
};

function employee(openId = "employee-a", storeId = "store-a") {
  return { openId, username: openId, role: "user", storeId };
}

function storedPermissions(overrides: Record<string, boolean> = {}) {
  return {
    id: "permissions-a",
    userId: "employee-a",
    ...buildNewEmployeePermissions(),
    ...overrides,
  };
}

function caller() {
  return permissionsRouter.createCaller(ownerContext);
}

describe("permission-fix core save contract", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.users.clear();
    mocks.permissionRows.clear();
    mocks.insertCalls.length = 0;
    mocks.updateCalls.length = 0;
    mocks.events.length = 0;
    mocks.transaction.mockImplementation(async (callback: any) => {
      const result = await callback(databaseExecutor());
      mocks.events.push("commit");
      return result;
    });
    mocks.revoke.mockImplementation(async () => { mocks.events.push("revoke"); });
    mocks.clearPrincipal.mockImplementation(async () => { mocks.events.push("principal-cache"); });
    mocks.audit.mockImplementation(async () => { mocks.events.push("audit"); });
    mocks.users.set("employee-a", employee());
  });

  it("exports only delegable booleans and retains omission for UI patch payloads", () => {
    expect(pickDelegableEmployeePermissions({
      salesEdit: false,
      inventoryManage: true,
      usersManage: true,
      madeUpPermission: true,
    } as any)).toEqual({ salesEdit: false, inventoryManage: true });
    expect(pickDelegableEmployeePermissions({ salesEdit: undefined })).toEqual({});
  });

  it("updates only supplied flags and preserves legacy child, journal, and owner-only values", async () => {
    mocks.permissionRows.set("employee-a", storedPermissions({
      maintenanceReceive: true,
      maintenanceDiagnose: true,
      journalView: true,
      usersManage: true,
    }));

    await expect(caller().save({ userId: "employee-a", permissions: { maintenanceManage: true } })).resolves.toEqual({ success: true });

    const saved = mocks.permissionRows.get("employee-a")!;
    expect(saved.maintenanceManage).toBe(true);
    expect(saved.maintenanceReceive).toBe(true);
    expect(saved.maintenanceDiagnose).toBe(true);
    expect(saved.journalView).toBe(true);
    expect(saved.usersManage).toBe(true);
    expect(mocks.updateCalls).toHaveLength(1);
    expect(mocks.updateCalls[0].values).toMatchObject({ maintenanceManage: true });
    expect(mocks.updateCalls[0].values).not.toHaveProperty("maintenanceReceive");
    // Session revoke and the truthful audit occur only after the transaction
    // callback has completed. Principal-cache invalidation is verified by the
    // implementation's existing unit coverage; it is not an instrumented mock here.
    expect(mocks.events).toEqual(["commit", "revoke", "audit"]);
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({
      action: "permission_changed",
      details: { grants: ["maintenanceManage"], revokes: [], createdBaseline: false },
    }));
  });

  it("persists an explicit false without changing unrelated existing grants", async () => {
    mocks.permissionRows.set("employee-a", storedPermissions({ salesEdit: true, hrPayrollView: true }));

    await caller().save({ userId: "employee-a", permissions: { salesEdit: false } });

    const saved = mocks.permissionRows.get("employee-a")!;
    expect(saved.salesEdit).toBe(false);
    expect(saved.hrPayrollView).toBe(true);
    expect(mocks.updateCalls[0].values).toMatchObject({ salesEdit: false });
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({
      details: { grants: [], revokes: ["salesEdit"], createdBaseline: false },
    }));
  });

  it("inserts the restricted baseline plus only the submitted partial patch, never database defaults", async () => {
    await caller().save({ userId: "employee-a", permissions: { salesAdd: false, inventoryManage: true } });

    expect(mocks.updateCalls).toHaveLength(0);
    expect(mocks.insertCalls).toHaveLength(1);
    const inserted = mocks.insertCalls[0].values;
    expect(inserted).toMatchObject({
      userId: "employee-a",
      salesView: true,
      salesAdd: false,
      inventoryManage: true,
      accountingView: false,
      hrPayrollView: false,
      usersView: false,
      usersManage: false,
      backupAccess: false,
    });
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({
      details: { grants: ["inventoryManage"], revokes: ["salesAdd"], createdBaseline: true },
    }));
  });

  it("rejects unknown or owner-only true input before opening a transaction or performing callbacks", async () => {
    await expect(caller().save({ userId: "employee-a", permissions: { usersManage: true } as any }))
      .rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller().save({ userId: "employee-a", permissions: { inventedPermission: true } as any }))
      .rejects.toMatchObject({ code: "BAD_REQUEST" });

    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(mocks.insertCalls).toHaveLength(0);
    expect(mocks.updateCalls).toHaveLength(0);
    expect(mocks.revoke).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("accepts historical owner-only false but neither clears legacy grants nor writes a no-op", async () => {
    mocks.permissionRows.set("employee-a", storedPermissions({ usersView: true, usersManage: true, backupAccess: true }));

    await caller().save({ userId: "employee-a", permissions: { usersManage: false, usersView: false, backupAccess: false } as any });

    expect(mocks.permissionRows.get("employee-a")).toMatchObject({ usersView: true, usersManage: true, backupAccess: true });
    expect(mocks.updateCalls).toHaveLength(0);
    expect(mocks.revoke).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("checks tenant ownership under the transaction lock and does not write a foreign target", async () => {
    mocks.users.set("employee-a", employee("employee-a", "store-b"));

    await expect(caller().save({ userId: "employee-a", permissions: { inventoryManage: true } }))
      .rejects.toMatchObject({ code: "FORBIDDEN" });

    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(mocks.insertCalls).toHaveLength(0);
    expect(mocks.updateCalls).toHaveLength(0);
    expect(mocks.revoke).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });
});
