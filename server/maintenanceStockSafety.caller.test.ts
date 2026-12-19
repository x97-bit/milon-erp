import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSimpleMaintenanceSnapshot } from "../shared/simpleMaintenance";

const mocks = vi.hoisted(() => ({
  queue: [] as unknown[][],
  locks: [] as string[],
  whereConditions: [] as unknown[],
  select: vi.fn(),
  insert: vi.fn(),
  values: vi.fn(),
  update: vi.fn(),
  set: vi.fn(),
  remove: vi.fn(),
  deleteWhere: vi.fn(),
  transaction: vi.fn(),
}));

function selectChain(): any {
  const chain: any = {};
  chain.from = vi.fn(() => chain);
  chain.where = vi.fn((condition) => {
    mocks.whereConditions.push(condition);
    return chain;
  });
  chain.orderBy = vi.fn(() => chain);
  chain.limit = vi.fn(() => chain);
  chain.offset = vi.fn(() => chain);
  chain.for = vi.fn((mode: string) => {
    mocks.locks.push(mode);
    return chain;
  });
  chain.then = (resolve: any, reject: any) =>
    Promise.resolve(mocks.queue.shift() || []).then(resolve, reject);
  return chain;
}

vi.mock("./db", () => ({
  db: {
    select: mocks.select,
    insert: mocks.insert,
    update: mocks.update,
    delete: mocks.remove,
    transaction: mocks.transaction,
  },
  queryCache: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined) },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
  schema: {
    externalMaintenance: {
      id: "repair.id",
      storeId: "repair.storeId",
      status: "repair.status",
      customerPhone: "repair.phone",
      customerName: "repair.customer",
      chargeAmount: "repair.charge",
    },
    externalMaintenanceParts: {
      id: "part.id",
      externalMaintenanceId: "part.repair",
      inventoryId: "part.inventory",
    },
    maintenance: {
      id: "maintenance.id",
      storeId: "maintenance.storeId",
      status: "maintenance.status",
    },
    maintenanceParts: { id: "maintenancePart.id" },
    maintenanceReceivableLocks: {
      id: "lock.id",
      storeId: "lock.store",
      customerKey: "lock.customer",
    },
    maintenanceEvents: {
      id: "event.id",
      storeId: "event.store",
      maintenanceType: "event.type",
      maintenanceId: "event.repair",
      createdAt: "event.created",
    },
    inventory: {
      id: "inventory.id",
      storeId: "inventory.store",
      status: "inventory.status",
      productType: "inventory.productType",
      quantity: "inventory.quantity",
      reservedQuantity: "inventory.reservedQuantity",
      name: "inventory.name",
      model: "inventory.model",
    },
    inventoryMovements: { id: "movement.id" },
    maintenancePartRequests: {
      storeId: "request.store",
      externalMaintenanceId: "request.repair",
      depositAmount: "request.deposit",
      depositRefundAmount: "request.refund",
    },
    warrantyClaims: {
      id: "claim.id",
      storeId: "claim.store",
      maintenanceId: "claim.repair",
      decision: "claim.decision",
      status: "claim.status",
    },
    debts: {
      id: "debt.id",
      storeId: "debt.store",
      customerPhone: "debt.phone",
      customerName: "debt.name",
      direction: "debt.direction",
      status: "debt.status",
      currency: "debt.currency",
    },
    debtTransactions: { id: "debtTransaction.id" },
    users: undefined,
    hrEmployees: undefined,
    subscriptions: { storeId: "subscription.store" },
    cashRegisterSessions: {},
    cashTransactions: {},
    journalEntries: {},
    journalSequences: {},
  },
}));

vi.mock("drizzle-orm", () => ({
  eq: vi.fn((...args) => ({ type: "eq", args })),
  and: vi.fn((...conditions) => ({ type: "and", conditions })),
  or: vi.fn((...conditions) => ({ type: "or", conditions })),
  like: vi.fn((...args) => ({ type: "like", args })),
  ne: vi.fn(),
  desc: vi.fn(),
  sql: Object.assign(
    vi.fn((strings: TemplateStringsArray, ...params: unknown[]) => ({
      type: "sql",
      text: strings.join("?"),
      params,
    })),
    { join: vi.fn(() => ({})) }
  ),
  gte: vi.fn(),
  lte: vi.fn(),
  inArray: vi.fn((...args) => ({ type: "inArray", args })),
}));

vi.mock("./permissionMiddleware", () => ({
  requirePermission: () => async ({ next }: any) => next(),
  userHasPermission: vi.fn(
    async (user: any, permission: string) => user.permissions?.[permission] !== false
  ),
}));
vi.mock("./operationalAttribution", () => ({
  resolveOperationalAttribution: vi.fn(async ({ userId }: any) => ({
    userId,
    employeeId: "employee-a",
  })),
}));
vi.mock("./accountingPeriodGuard", () => ({
  assertAccountingPeriodOpen: vi.fn(async () => undefined),
}));
vi.mock("./cashRegisterRouter", () => ({
  addCashTransaction: vi.fn(),
  addJournalEntry: vi.fn(),
  requireCashTransaction: vi.fn(),
}));
vi.mock("./maintenanceWorkflow", () => ({
  appendMaintenanceEvent: vi.fn(async () => undefined),
  assertMaintenanceTransition: vi.fn(),
}));

const { externalMaintenanceRouter, maintenanceListRouter } = await import("./maintenanceRouter");

const context = {
  req: {} as any,
  res: {} as any,
  user: {
    userId: "owner-a",
    storeId: "store-a",
    role: "store_admin" as const,
    name: "مالك المتجر",
  },
};

const inventoryPricing = {
  partDescription: "شاشة",
  partSource: "inventory" as const,
  inventoryId: "part-a",
  quantity: 2,
  partCharge: 30_000,
  laborCharge: 20_000,
  actualPartCost: null,
  actualLaborCost: 0,
};

function repair(overrides: Record<string, unknown> = {}) {
  return {
    id: "repair-a",
    storeId: "store-a",
    receivedByUserId: "owner-a",
    customerName: "عميل",
    customerPhone: null,
    deviceModel: "Pixel",
    deviceColor: null,
    deviceImei: null,
    issueDescription: "شاشة",
    privacyAcknowledged: true,
    expectedCompletionDate: null,
    notes: null,
    workflowTemplateSnapshot: JSON.stringify(
      createSimpleMaintenanceSnapshot({
        ...inventoryPricing,
        chargeAmount: inventoryPricing.partCharge + inventoryPricing.laborCharge,
      })
    ),
    partsCost: null,
    laborCost: 0,
    chargeAmount: 50_000,
    status: "in_progress",
    ...overrides,
  };
}

function caller(user: Record<string, unknown> = {}) {
  return externalMaintenanceRouter.createCaller({
    ...context,
    user: { ...context.user, ...user },
  } as any);
}

function queue(...rows: unknown[][]) {
  mocks.queue.push(...rows);
}

function allConditions(value: any): any[] {
  if (!value || typeof value !== "object") return [];
  if (value.type === "and" || value.type === "or") {
    return [value, ...value.conditions.flatMap((condition: any) => allConditions(condition))];
  }
  return [value];
}

describe("simple maintenance stock safety", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.queue.length = 0;
    mocks.locks.length = 0;
    mocks.whereConditions.length = 0;
    mocks.select.mockImplementation(selectChain);
    mocks.values.mockReturnValue({ onDuplicateKeyUpdate: vi.fn(async () => undefined) });
    mocks.insert.mockReturnValue({ values: mocks.values });
    mocks.set.mockReturnValue({ where: vi.fn(async () => ({ affectedRows: 1 })) });
    mocks.update.mockReturnValue({ set: mocks.set });
    mocks.deleteWhere.mockResolvedValue({ affectedRows: 1 });
    mocks.remove.mockReturnValue({ where: mocks.deleteWhere });
    mocks.transaction.mockImplementation(async (callback: any) =>
      callback({
        select: mocks.select,
        insert: mocks.insert,
        update: mocks.update,
        delete: mocks.remove,
      })
    );
  });

  it("rejects an accessory selected at receipt without writing stock consumption or a repair", async () => {
    queue(
      [],
      [],
      [{
        id: "accessory-a",
        storeId: "store-a",
        status: "in_stock",
        productType: "accessory",
        name: "شاحن",
        quantity: 5,
        reservedQuantity: 0,
        totalCostDinar: 8_000,
        purchasePriceDinar: 8_000,
      }]
    );

    await expect(
      caller().simpleReceive({
        clientRequestId: "5e1f3cb2-3e29-4c38-8f14-29426c220001",
        customerName: "عميل",
        deviceModel: "Pixel",
        issueDescription: "شاشة",
        privacyAcknowledged: true,
        pricing: inventoryPricing,
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    // The row is locked before type/availability/cost validation, so a real
    // accessory fixture proves the rejection happens before any new repair or
    // inventory consumption is written.
    expect(mocks.locks).toContain("update");
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.set).not.toHaveBeenCalled();
    expect(mocks.values).not.toHaveBeenCalledWith(
      expect.objectContaining({ workflowTemplateSnapshot: expect.any(String) })
    );
    expect(mocks.values).not.toHaveBeenCalledWith(
      expect.objectContaining({ movementType: expect.any(String) })
    );
  });

  it("uses quantity net of reservations and refuses an unknown inventory cost before posting consumption", async () => {
    queue(
      [repair()],
      [{
        id: "part-a",
        storeId: "store-a",
        status: "in_stock",
        productType: "spare_part",
        name: "شاشة",
        quantity: 3,
        reservedQuantity: 2,
        totalCostDinar: 8_000,
        purchasePriceDinar: 8_000,
      }]
    );
    await expect(caller().simpleComplete({ id: "repair-a" })).rejects.toMatchObject({
      code: "CONFLICT",
    });
    expect(mocks.values).not.toHaveBeenCalledWith(
      expect.objectContaining({ movementType: "out" })
    );

    queue(
      [repair()],
      [{
        id: "part-a",
        storeId: "store-a",
        status: "in_stock",
        productType: "spare_part",
        name: "شاشة",
        quantity: 4,
        reservedQuantity: 0,
        totalCostDinar: null,
        purchasePriceDinar: null,
      }]
    );
    await expect(caller().simpleComplete({ id: "repair-a" })).rejects.toMatchObject({
      code: "CONFLICT",
      message: "تكلفة قطعة المخزون غير معروفة",
    });
    expect(mocks.values).not.toHaveBeenCalledWith(
      expect.objectContaining({ movementType: "out" })
    );
  });

  it("requires maintenance-parts permission to unlink a frozen inventory selection", async () => {
    queue([repair({ status: "received" })]);

    await expect(
      caller({
        role: "user",
        permissions: { maintenancePrice: true, maintenanceParts: false },
      }).simpleUpdate({
        id: "repair-a",
        customerName: "عميل",
        deviceModel: "Pixel",
        issueDescription: "استبدال الشاشة",
        pricing: {
          partDescription: "قطعة يدوية",
          partSource: "manual",
          quantity: 1,
          partCharge: 30_000,
          laborCharge: 20_000,
          actualPartCost: null,
          actualLaborCost: 0,
        },
      })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("rejects an accessory in internal maintenance addPart before stock or movement writes", async () => {
    queue(
      [{ id: "maintenance-a", storeId: "store-a", status: "in_progress" }],
      [{
        id: "accessory-a",
        storeId: "store-a",
        status: "in_stock",
        productType: "accessory",
        name: "شاحن",
        quantity: 5,
        purchasePriceDinar: 8_000,
        imei: null,
      }]
    );

    await expect(
      maintenanceListRouter.createCaller(context as any).addPart({
        maintenanceId: "maintenance-a",
        inventoryId: "accessory-a",
        quantity: 1,
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    expect(mocks.locks).toContain("update");
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.set).not.toHaveBeenCalled();
    expect(mocks.values).not.toHaveBeenCalledWith(
      expect.objectContaining({ movementType: expect.any(String) })
    );
  });

  it("rejects an accessory selected during simple update without changing stock or recording a movement", async () => {
    queue(
      [repair({ status: "received" })],
      [{
        id: "accessory-a",
        storeId: "store-a",
        status: "in_stock",
        productType: "accessory",
        name: "شاحن",
        quantity: 5,
        reservedQuantity: 0,
        totalCostDinar: 8_000,
        purchasePriceDinar: 8_000,
      }]
    );

    await expect(
      caller().simpleUpdate({
        id: "repair-a",
        customerName: "عميل",
        deviceModel: "Pixel",
        issueDescription: "استبدال الشاشة",
        pricing: { ...inventoryPricing, inventoryId: "accessory-a" },
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.set).not.toHaveBeenCalled();
    expect(mocks.values).not.toHaveBeenCalledWith(
      expect.objectContaining({ movementType: expect.any(String) })
    );
  });

  it("rejects an accessory frozen into a simple completion without stock or movement writes", async () => {
    queue(
      [repair({ status: "in_progress" })],
      [{
        id: "accessory-a",
        storeId: "store-a",
        status: "in_stock",
        productType: "accessory",
        name: "شاحن",
        quantity: 5,
        reservedQuantity: 0,
        totalCostDinar: 8_000,
        purchasePriceDinar: 8_000,
      }]
    );

    await expect(caller().simpleComplete({ id: "repair-a" })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });

    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.set).not.toHaveBeenCalled();
    expect(mocks.values).not.toHaveBeenCalledWith(
      expect.objectContaining({ externalMaintenanceId: "repair-a" })
    );
    expect(mocks.values).not.toHaveBeenCalledWith(
      expect.objectContaining({ movementType: expect.any(String) })
    );
  });

  it("posts one attributed spare-part out movement and restores a historical accessory consumption", async () => {
    queue(
      [repair()],
      [{
        id: "part-a",
        storeId: "store-a",
        status: "in_stock",
        productType: "spare_part",
        name: "قطعة",
        quantity: 5,
        reservedQuantity: 0,
        totalCostDinar: 7_000,
        purchasePriceDinar: 6_000,
        imei: null,
      }],
      []
    );
    await expect(caller().simpleComplete({ id: "repair-a" })).resolves.toMatchObject({
      alreadyCompleted: false,
      record: { partsCost: 14_000 },
    });
    const completedSnapshot = mocks.set.mock.calls.find(
      ([row]) => row?.status === "completed"
    )?.[0]?.workflowTemplateSnapshot;
    expect(
      JSON.parse(completedSnapshot).pricing.partDescription
    ).toBe("قطعة");
    expect(mocks.values).toHaveBeenCalledWith(
      expect.objectContaining({
        movementType: "out",
        quantity: 2,
        referenceType: "external_maintenance",
        referenceId: "repair-a",
        performedByUserId: "owner-a",
        performedByEmployeeId: "employee-a",
      })
    );

    queue(
      [repair({ status: "completed" })],
      [{
        id: "consumption-a",
        externalMaintenanceId: "repair-a",
        inventoryId: "part-a",
        partName: "ملحق تاريخي",
        quantity: 2,
      }],
      [{
        id: "part-a",
        storeId: "store-a",
        status: "sold",
        productType: "accessory",
        name: "ملحق تاريخي",
        quantity: 0,
        imei: null,
      }]
    );
    await expect(
      caller().simpleCancel({ id: "repair-a", reason: "إلغاء العميل للصيانة" })
    ).resolves.toMatchObject({ alreadyCancelled: false });
    expect(mocks.values).toHaveBeenCalledWith(
      expect.objectContaining({
        movementType: "in",
        quantity: 2,
        productName: "ملحق تاريخي",
        productType: "accessory",
        referenceType: "external_maintenance",
        referenceId: "repair-a",
        performedByUserId: "owner-a",
        performedByEmployeeId: "employee-a",
      })
    );
  });

  it("keeps the options contract backward compatible, searches only spare parts, and appends one eligible selected item", async () => {
    queue(
      [{
        id: "part-search",
        name: "شاشة Pixel",
        model: "Pixel 8",
        productType: "spare_part",
        availableQuantity: 3,
      }],
      [{
        id: "part-selected",
        name: "بطارية Pixel",
        model: "Pixel 8",
        productType: "spare_part",
        availableQuantity: 1,
      }]
    );

    await expect(
      caller().partInventoryOptions({
        search: "Pixel",
        selectedId: "part-selected",
      })
    ).resolves.toEqual([
      expect.objectContaining({ id: "part-search", availableQuantity: 3 }),
      expect.objectContaining({ id: "part-selected", availableQuantity: 1 }),
    ]);
    expect(mocks.select).toHaveBeenCalledTimes(2);
    const predicates = mocks.whereConditions.flatMap(allConditions);
    expect(predicates).toContainEqual({
      type: "eq",
      args: ["inventory.store", "store-a"],
    });
    expect(predicates).toContainEqual({
      type: "eq",
      args: ["inventory.status", "in_stock"],
    });
    expect(predicates).toContainEqual({
      type: "eq",
      args: ["inventory.productType", "spare_part"],
    });
    expect(predicates).not.toContainEqual({
      type: "inArray",
      args: ["inventory.productType", ["spare_part", "accessory"]],
    });
    expect(predicates).toContainEqual({
      type: "like",
      args: ["inventory.name", "%Pixel%"],
    });
    expect(predicates).toContainEqual({
      type: "like",
      args: ["inventory.model", "%Pixel%"],
    });
    expect(predicates).toContainEqual({
      type: "eq",
      args: ["inventory.id", "part-selected"],
    });
  });

  it("does not append an accessory through the selected-inventory fallback", async () => {
    queue(
      [{
        id: "part-search",
        name: "شاشة Pixel",
        model: "Pixel 8",
        productType: "spare_part",
        availableQuantity: 3,
      }],
      []
    );

    await expect(
      caller().partInventoryOptions({
        search: "Pixel",
        selectedId: "accessory-selected",
      })
    ).resolves.toEqual([
      expect.objectContaining({ id: "part-search", productType: "spare_part" }),
    ]);
    expect(mocks.select).toHaveBeenCalledTimes(2);
    const predicates = mocks.whereConditions.flatMap(allConditions);
    expect(predicates).toContainEqual({
      type: "eq",
      args: ["inventory.productType", "spare_part"],
    });
    expect(predicates).toContainEqual({
      type: "eq",
      args: ["inventory.id", "accessory-selected"],
    });
    expect(predicates).not.toContainEqual({
      type: "inArray",
      args: ["inventory.productType", ["spare_part", "accessory"]],
    });
  });
});
