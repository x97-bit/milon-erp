import { beforeEach, describe, expect, it, vi } from "vitest";

const mockSelect = vi.fn();
const mockInsert = vi.fn();
const mockUpdate = vi.fn();

vi.mock("./db", () => ({
  db: {
    select: mockSelect,
    insert: mockInsert,
    update: mockUpdate,
  },
  schema: {
    users: { openId: "openId" },
    userPermissions: { userId: "userId" },
    subscriptions: { storeId: "storeId" },
  },
  queryCache: { get: vi.fn(), set: vi.fn() },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
  metricsCollector: {},
}));

vi.mock("drizzle-orm", () => ({
  eq: vi.fn(() => ({ type: "eq" })),
  and: vi.fn(),
  desc: vi.fn(),
  sql: vi.fn(),
}));

const { permissionsRouter } = await import("./usersRouter");
const { applyEmployeePermissionPreset, buildEmployeePermissionsPayload, employeePermissionPresets } = await import("../client/src/lib/employeePermissionsUi");

const ownerContext = {
  req: {} as any,
  res: {} as any,
  user: {
    userId: "owner-a",
    storeId: "default",
    role: "store_admin" as const,
    name: "Store A Owner",
  },
};

function mockSelectResult(result: unknown[]) {
  mockSelect.mockReturnValue({
    from: vi.fn().mockReturnValue({
      where: vi.fn().mockResolvedValue(result),
    }),
  });
}

describe("permissions router caller enforcement", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockInsert.mockReturnValue({ values: vi.fn().mockResolvedValue({}) });
  });

  it("denies a store owner reading an employee from another store", async () => {
    mockSelectResult([{ openId: "employee-b", role: "user", storeId: "store-b" }]);
    const caller = permissionsRouter.createCaller(ownerContext);

    await expect(caller.get({ userId: "employee-b" })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it("denies a store owner writing permissions for an employee from another store", async () => {
    mockSelectResult([{ openId: "employee-b", role: "user", storeId: "store-b" }]);
    const caller = permissionsRouter.createCaller(ownerContext);

    await expect(
      caller.save({
        userId: "employee-b",
        permissions: {
          salesView: true,
          salesAdd: true,
          salesEdit: false,
          salesDelete: false,
          inventoryView: true,
          inventoryManage: false,
          purchasesView: false,
          purchasesManage: false,
          suppliersView: false,
          suppliersManage: false,
          maintenanceView: false,
          maintenanceManage: false,
          reportsView: false,
          settingsAccess: false,
          trashAccess: false,
        },
      })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it("denies a checkbox preset payload when its target employee is outside the owner's store", async () => {
    mockSelectResult([{ openId: "employee-b", role: "user", storeId: "store-b" }]);
    const checkboxPayload = buildEmployeePermissionsPayload(applyEmployeePermissionPreset([
      { id: "salesView", enabled: false }, { id: "salesAdd", enabled: false }, { id: "salesEdit", enabled: false }, { id: "salesDelete", enabled: false },
      { id: "inventoryView", enabled: false }, { id: "inventoryManage", enabled: false }, { id: "purchasesView", enabled: false }, { id: "purchasesManage", enabled: false },
      { id: "suppliersView", enabled: false }, { id: "suppliersManage", enabled: false }, { id: "maintenanceView", enabled: false }, { id: "maintenanceManage", enabled: false },
      { id: "reportsView", enabled: false }, { id: "settingsAccess", enabled: false }, { id: "trashAccess", enabled: false },
    ], employeePermissionPresets.seller));
    const caller = permissionsRouter.createCaller(ownerContext);

    await expect(caller.save({ userId: "employee-b", permissions: checkboxPayload as any })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it("denies a checkbox preset payload for a same-store administrative account", async () => {
    mockSelectResult([{ openId: "manager-a", role: "store_admin", storeId: "default" }]);
    const checkboxPayload = buildEmployeePermissionsPayload(applyEmployeePermissionPreset([
      { id: "salesView", enabled: false }, { id: "salesAdd", enabled: false }, { id: "salesEdit", enabled: false }, { id: "salesDelete", enabled: false },
      { id: "inventoryView", enabled: false }, { id: "inventoryManage", enabled: false }, { id: "purchasesView", enabled: false }, { id: "purchasesManage", enabled: false },
      { id: "suppliersView", enabled: false }, { id: "suppliersManage", enabled: false }, { id: "maintenanceView", enabled: false }, { id: "maintenanceManage", enabled: false },
      { id: "reportsView", enabled: false }, { id: "settingsAccess", enabled: false }, { id: "trashAccess", enabled: false },
    ], employeePermissionPresets.seller));
    const caller = permissionsRouter.createCaller(ownerContext);

    await expect(caller.save({ userId: "manager-a", permissions: checkboxPayload as any })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it("returns the restricted baseline through permissions.get for a legacy employee without a row", async () => {
    mockSelectResult([]);
    const legacyEmployeeContext = {
      ...ownerContext,
      user: {
        userId: "legacy-employee",
        storeId: "default",
        role: "user" as const,
        name: "Legacy Employee",
      },
    };
    const caller = permissionsRouter.createCaller(legacyEmployeeContext);

    await expect(caller.get()).resolves.toMatchObject({
      salesView: true,
      salesAdd: true,
      inventoryView: true,
      salesEdit: false,
      inventoryManage: false,
      reportsView: false,
      accountingView: false,
      settingsAccess: false,
      backupAccess: false,
    });
  });
});
