import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildNewEmployeePermissions, DELEGABLE_EMPLOYEE_PERMISSION_KEYS, enabledEmployeePermissionKeys,
  OWNER_ONLY_EMPLOYEE_PERMISSION_KEYS, RESTRICTED_EMPLOYEE_PERMISSIONS,
} from "../shared/employeePermissions";
import { employeeEditableKeys, ownerOnlyPermissionKeys } from "../client/src/config/employeePermissionCatalog";

const mocks = vi.hoisted(() => ({
  selectQueue: [] as unknown[][],
  insertCalls: [] as Array<{ table: unknown; values: Record<string, unknown> }>,
  transaction: vi.fn(),
  audit: vi.fn(),
}));

function selectChain(): any {
  const chain: any = {};
  chain.from = vi.fn(() => chain);
  chain.where = vi.fn(() => chain);
  chain.orderBy = vi.fn(() => chain);
  chain.limit = vi.fn(() => Promise.resolve(mocks.selectQueue.shift() || []));
  chain.then = (resolve: any, reject: any) => Promise.resolve(mocks.selectQueue.shift() || []).then(resolve, reject);
  return chain;
}

const schema = vi.hoisted(() => ({
  users: { openId: "openId", username: "username", employeeId: "employeeId", storeId: "storeId", role: "role", isActive: "isActive" },
  userPermissions: { id: "id", userId: "userId" },
  hrEmployees: { id: "id", storeId: "storeId", status: "status", isArchived: "isArchived", name: "name" },
  subscriptions: { storeId: "storeId" },
  stores: { id: "id", isActive: "isActive" },
}));

function txLike() {
  return {
    select: vi.fn(selectChain),
    insert: vi.fn((table: unknown) => ({
      values: vi.fn(async (values: Record<string, unknown>) => { mocks.insertCalls.push({ table, values }); return {}; }),
    })),
    update: vi.fn(() => ({ set: vi.fn(() => ({ where: vi.fn(async () => ({})) })) })),
  };
}

vi.mock("./db", () => ({
  db: {
    select: vi.fn(selectChain),
    insert: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    transaction: mocks.transaction,
  },
  // undefined = cached "no subscription" row, so the subscription gate lets the call through
  queryCache: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined), invalidate: vi.fn(async () => undefined) },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
  schema,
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
  generateToken: vi.fn(() => "token"),
  setSessionCookie: vi.fn(),
  clearSessionCookie: vi.fn(),
  checkLoginRateLimit: vi.fn(() => ({ allowed: true })),
  resetLoginRateLimit: vi.fn(),
  logAuditEvent: mocks.audit,
  getRealClientIp: vi.fn(() => "127.0.0.1"),
  credentialVersion: vi.fn(() => undefined),
  revokePrincipalSessions: vi.fn(async () => undefined),
  revokeSession: vi.fn(async () => undefined),
}));
vi.mock("bcryptjs", () => ({ default: { hash: vi.fn(async () => "bcrypt-hash"), compare: vi.fn(async () => true) } }));

const { usersRouter } = await import("./usersRouter");

const ownerContext = {
  req: {} as any,
  res: {} as any,
  user: { userId: "owner-a", storeId: "store-a", role: "store_admin" as const, name: "مالك المتجر" },
};
const systemAdminContext = {
  req: {} as any,
  res: {} as any,
  user: { userId: "platform", storeId: "default", role: "admin" as const, name: "مدير النظام" },
};
const activeProfile = { id: "employee-a", storeId: "store-a", status: "active", isArchived: false, name: "موظف أ" };

function permissionRow() {
  const call = mocks.insertCalls.find(({ table }) => table === schema.userPermissions);
  return call?.values as Record<string, unknown> | undefined;
}

describe("shared new-employee permission builder", () => {
  it("delegable + owner-only keys cover the whole permission row and match the UI catalog", () => {
    const all = Object.keys(RESTRICTED_EMPLOYEE_PERMISSIONS).sort();
    expect([...DELEGABLE_EMPLOYEE_PERMISSION_KEYS, ...OWNER_ONLY_EMPLOYEE_PERMISSION_KEYS].sort()).toEqual(all);
    expect([...DELEGABLE_EMPLOYEE_PERMISSION_KEYS].sort()).toEqual([...employeeEditableKeys].sort());
    expect([...OWNER_ONLY_EMPLOYEE_PERMISSION_KEYS].sort()).toEqual([...ownerOnlyPermissionKeys].sort());
  });

  it("starts from the least-privilege baseline and applies only explicit booleans", () => {
    expect(buildNewEmployeePermissions()).toEqual({ ...RESTRICTED_EMPLOYEE_PERMISSIONS });
    const row = buildNewEmployeePermissions({ salesAdd: false, maintenanceView: true, hrAttendanceView: true });
    expect(row.salesAdd).toBe(false);
    expect(row.salesView).toBe(true);
    expect(row.maintenanceView).toBe(true);
    expect(row.hrAttendanceView).toBe(true);
    expect(row.accountingManage).toBe(false);
  });

  it("never turns on owner-only flags, even if a caller smuggles them in", () => {
    const row = buildNewEmployeePermissions({ usersManage: true, backupAccess: true, usersView: true } as any);
    for (const key of OWNER_ONLY_EMPLOYEE_PERMISSION_KEYS) expect(row[key]).toBe(false);
    expect(enabledEmployeePermissionKeys(row)).toEqual(["salesView", "salesAdd", "inventoryView"]);
  });
});

describe("users.create with permissions chosen at creation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.selectQueue.length = 0;
    mocks.insertCalls.length = 0;
    mocks.transaction.mockImplementation(async (callback: any) => callback(txLike()));
    mocks.audit.mockResolvedValue(undefined);
  });

  it("stores exactly the ticked permissions in the same transaction as the account", async () => {
    // username lookup, then the HR profile lookup inside the transaction, then the linked-account check
    mocks.selectQueue.push([], [activeProfile], []);
    const caller = usersRouter.createCaller(ownerContext);
    await expect(caller.create({
      username: "seller-a",
      password: "12345678",
      role: "user",
      employeeId: "employee-a",
      permissions: { salesView: true, salesAdd: true, salesEdit: true, inventoryView: false, maintenanceView: true, maintenanceReceive: true },
    })).resolves.toMatchObject({ success: true });

    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    const users = mocks.insertCalls.filter(({ table }) => table === schema.users);
    expect(users).toHaveLength(1);
    const row = permissionRow();
    expect(row).toBeDefined();
    expect(row!.userId).toBe(users[0].values.openId);
    expect(row).toMatchObject({
      salesView: true, salesAdd: true, salesEdit: true, inventoryView: false,
      maintenanceView: true, maintenanceReceive: true,
      accountingManage: false, usersView: false, usersManage: false, backupAccess: false,
    });
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({
      action: "user_created",
      details: expect.objectContaining({
        permissionsSource: "chosen_at_creation",
        grantedPermissions: ["salesView", "salesAdd", "salesEdit", "maintenanceView", "maintenanceReceive"],
      }),
    }));
  });

  it("keeps the least-privilege default when no permissions are sent (older clients)", async () => {
    mocks.selectQueue.push([], [activeProfile], []);
    const caller = usersRouter.createCaller(ownerContext);
    await caller.create({ username: "seller-b", password: "12345678", role: "user", employeeId: "employee-a" });
    expect(permissionRow()).toMatchObject({ ...RESTRICTED_EMPLOYEE_PERMISSIONS });
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({
      details: expect.objectContaining({ permissionsSource: "default_baseline", grantedPermissions: ["salesView", "salesAdd", "inventoryView"] }),
    }));
  });

  it.each(OWNER_ONLY_EMPLOYEE_PERMISSION_KEYS)("rejects the owner-only key %s instead of granting it", async (key) => {
    mocks.selectQueue.push([], [activeProfile], []);
    const caller = usersRouter.createCaller(ownerContext);
    await expect(caller.create({
      username: "sneaky", password: "12345678", role: "user", employeeId: "employee-a",
      permissions: { [key]: true } as any,
    })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(mocks.insertCalls).toHaveLength(0);
  });

  it("rejects unknown keys and non-boolean values", async () => {
    const caller = usersRouter.createCaller(ownerContext);
    await expect(caller.create({
      username: "typo", password: "12345678", role: "user", employeeId: "employee-a",
      permissions: { salesViewAll: true } as any,
    })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.create({
      username: "typo", password: "12345678", role: "user", employeeId: "employee-a",
      permissions: { salesAdd: "yes" } as any,
    })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.insertCalls).toHaveLength(0);
  });

  it("refuses non-employee roles from the store page, for every caller role", async () => {
    const caller = usersRouter.createCaller(systemAdminContext);
    await expect(caller.create({
      username: "ops-admin", password: "12345678", role: "admin",
      permissions: { salesView: true },
    })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller.create({
      username: "ops-admin2", password: "12345678", role: "store_admin",
    })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(usersRouter.createCaller(ownerContext).create({
      username: "owner-two", password: "12345678", role: "store_admin",
    })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.insertCalls).toHaveLength(0);
  });
});

describe("users.list store isolation", () => {
  const storeAEmployee = {
    openId: "emp-a", username: "ahmed", displayName: "أحمد", role: "user", isActive: true,
    lastLogin: null, createdAt: new Date(), storeName: null, storeId: "store-a", employeeId: null,
  };
  const leakedRows = [
    storeAEmployee,
    { ...storeAEmployee, openId: "emp-b", username: "other-store", storeId: "store-b" },
    { ...storeAEmployee, openId: "owner-b", username: "owner-b", role: "store_admin", storeId: "store-b" },
    { ...storeAEmployee, openId: "platform", username: "admin", role: "admin", storeId: "store-a" },
  ];
  beforeEach(async () => {
    vi.clearAllMocks();
    mocks.selectQueue.length = 0;
    const { eq, and } = await import("drizzle-orm");
    (eq as any).mockClear();
    (and as any).mockClear();
  });

  it("a platform admin account attached to a store sees only that store's employees", async () => {
    // Even if the SQL scope were bypassed, the post-filter must drop other stores and non-employees.
    mocks.selectQueue.push(leakedRows);
    const { eq } = await import("drizzle-orm");
    const caller = usersRouter.createCaller({
      ...systemAdminContext,
      user: { ...systemAdminContext.user, storeId: "store-a" },
    });
    const rows = await caller.list();
    expect(rows.map((row) => row.openId)).toEqual(["emp-a"]);
    const eqArgs = (eq as any).mock.calls.map((call: unknown[]) => call);
    expect(eqArgs).toContainEqual([schema.users.storeId, "store-a"]);
    expect(eqArgs).toContainEqual([schema.users.role, "user"]);
  });

  it("a store owner sees only its own store's employees", async () => {
    mocks.selectQueue.push(leakedRows);
    const rows = await usersRouter.createCaller(ownerContext).list();
    expect(rows.map((row) => row.openId)).toEqual(["emp-a"]);
  });

  it("returns nothing when the caller has no store", async () => {
    const caller = usersRouter.createCaller({
      ...systemAdminContext,
      user: { ...systemAdminContext.user, storeId: "" },
    });
    expect(await caller.list()).toEqual([]);
  });
});
