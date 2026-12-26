import { beforeEach, describe, expect, it, vi } from "vitest";
import { businessDate } from "../shared/businessDate";
import {
  createSimpleMaintenanceSnapshot,
  readSimpleMaintenanceSnapshot,
} from "../shared/simpleMaintenance";

const mocks = vi.hoisted(() => ({
  queue: [] as unknown[][],
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  values: vi.fn(),
  set: vi.fn(),
  where: vi.fn(),
  deleteWhere: vi.fn(),
  locks: [] as string[],
  transaction: vi.fn(),
  cash: vi.fn(),
  journal: vi.fn(),
}));

function selectChain(): any {
  const chain: any = {};
  chain.from = vi.fn(() => chain);
  chain.innerJoin = vi.fn(() => chain);
  chain.where = vi.fn(() => chain);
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

vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: async () => undefined })); // CSH-08: per-store finance lock is covered by the real-SQL suite
vi.mock("./db", () => ({
  db: {
    select: mocks.select,
    insert: mocks.insert,
    update: mocks.update,
    delete: mocks.remove,
    transaction: mocks.transaction,
  },
  queryCache: {
    get: vi.fn(async () => undefined),
    set: vi.fn(async () => undefined),
  },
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
      eventType: "event.eventType",
      createdAt: "event.created",
    },
    inventory: {
      id: "inventory.id",
      storeId: "inventory.store",
      productType: "inventory.type",
      quantity: "inventory.quantity",
      reservedQuantity: "inventory.reserved",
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
    debtTransactions: { id: "debtTransaction.id", debtId: "debtTransaction.debtId", externalMaintenanceId: "debtTransaction.repair" },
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
  eq: vi.fn((...args) => ({ eq: args })),
  and: vi.fn((...args) => ({ and: args })),
  ne: vi.fn(),
  desc: vi.fn(),
  sql: Object.assign(
    vi.fn(() => ({})),
    { join: vi.fn(() => ({})) }
  ),
  gte: vi.fn(),
  lte: vi.fn(),
  like: vi.fn(),
  or: vi.fn(),
  inArray: vi.fn((...args) => ({ inArray: args })),
}));
vi.mock("./permissionMiddleware", () => ({
  requirePermission:
    () =>
    async ({ next }: any) =>
      next(),
  userHasPermission: vi.fn(
    async (user: any, permission: string) =>
      user.permissions?.[permission] !== false
  ),
}));
vi.mock("./operationalAttribution", () => ({
  resolveOperationalAttribution: vi.fn(async ({ userId }: any) => ({
    userId,
    employeeId: null,
  })),
}));
vi.mock("./accountingPeriodGuard", async original => ({
  ...await original<typeof import("./accountingPeriodGuard")>(),
  assertAccountingPeriodOpen: vi.fn(async () => undefined),
}));
vi.mock("./financePostingService", () => ({
  addCashTransaction: mocks.cash,
  addJournalEntry: mocks.journal,
  requireCashTransaction: async (params: any) => {
    const result = await mocks.cash(params);
    if (!result) {
      const { TRPCError } = await import("@trpc/server");
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: params.closedMessage,
      });
    }
    return result;
  },
}));

const { externalMaintenanceRouter } = await import("./maintenanceRouter");

const baseContext = {
  req: {} as any,
  res: {} as any,
  user: {
    userId: "owner-a",
    storeId: "store-a",
    role: "store_admin" as const,
    name: "مالك",
  },
};
const uuid = "5e1f3cb2-3e29-4c38-8f14-29426c220001";
const manualPricing = {
  partDescription: "شاشة",
  partSource: "manual" as const,
  quantity: 1,
  partCharge: 30_000,
  laborCharge: 20_000,
  actualPartCost: null,
  actualLaborCost: 0,
};
const noPartPricing = {
  partSource: "none" as const,
  quantity: 1,
  partCharge: 0,
  laborCharge: 0,
  actualPartCost: null,
  actualLaborCost: 0,
};
function snapshot(pricing = manualPricing) {
  return JSON.stringify(
    createSimpleMaintenanceSnapshot({
      ...pricing,
      chargeAmount: pricing.partCharge + pricing.laborCharge,
    })
  );
}
function repair(overrides: Record<string, unknown> = {}) {
  return {
    id: "repair-a",
    storeId: "store-a",
    receivedByUserId: "owner-a",
    customerName: "عميل",
    customerPhone: null,
    deviceModel: "iPhone",
    deviceColor: null,
    deviceImei: null,
    issueDescription: "شاشة",
    privacyAcknowledged: true,
    expectedCompletionDate: null,
    notes: null,
    workflowTemplateSnapshot: snapshot(),
    partsCost: null,
    laborCost: 0,
    chargeAmount: 50_000,
    status: "received",
    ...overrides,
  };
}
function caller(overrides: Record<string, unknown> = {}) {
  return externalMaintenanceRouter.createCaller({
    ...baseContext,
    user: { ...baseContext.user, ...overrides },
  } as any);
}
function queue(...rows: unknown[][]) {
  mocks.queue.push(...rows);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.queue.length = 0;
  mocks.locks.length = 0;
  mocks.select.mockImplementation(selectChain);
  mocks.values.mockReturnValue({
    onDuplicateKeyUpdate: vi.fn(async () => undefined),
  });
  mocks.insert.mockReturnValue({ values: mocks.values });
  mocks.where.mockResolvedValue({ affectedRows: 1 });
  mocks.set.mockReturnValue({ where: mocks.where });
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
  mocks.cash.mockResolvedValue({ id: "cash-a" });
  mocks.journal.mockResolvedValue({ id: "journal-a", sequenceNumber: 1 });
});

describe("simple maintenance contracts", () => {
  it("strictly classifies only frozen product snapshots and preserves the 30k + 20k customer price without labor expense", () => {
    const valid = createSimpleMaintenanceSnapshot({
      ...manualPricing,
      chargeAmount: 50_000,
    });
    expect(readSimpleMaintenanceSnapshot(JSON.stringify(valid))).toMatchObject({
      pricing: {
        partCharge: 30_000,
        laborCharge: 20_000,
        chargeAmount: 50_000,
        actualLaborCost: 0,
      },
      costRecorded: false,
    });
    expect(
      readSimpleMaintenanceSnapshot(
        JSON.stringify({ ...valid, unexpected: true })
      )
    ).toBeNull();
    expect(
      readSimpleMaintenanceSnapshot(
        JSON.stringify({
          ...valid,
          pricing: { ...valid.pricing, chargeAmount: 49_999 },
        })
      )
    ).toBeNull();
    expect(
      readSimpleMaintenanceSnapshot(
        JSON.stringify({
          ...valid,
          pricing: { ...valid.pricing, quantity: 1001 },
        })
      )
    ).toBeNull();
  });

  it("allows unpriced receive without price access but requires price access as soon as pricing is supplied", async () => {
    const unpriced = caller({
      role: "user",
      permissions: { maintenancePrice: false, maintenanceParts: false },
    });
    await expect(
      unpriced.simpleReceive({
        clientRequestId: uuid,
        customerName: "عميل",
        deviceModel: "Pixel",
        issueDescription: "فحص",
        privacyAcknowledged: true,
        pricing: noPartPricing,
      })
    ).resolves.toMatchObject({
      alreadyReceived: false,
      record: { chargeAmount: 0, laborCost: 0 },
    });
    expect(mocks.values).toHaveBeenCalledWith(
      expect.objectContaining({
        partsCost: null,
        laborCost: 0,
        chargeAmount: 0,
      })
    );
    await expect(
      unpriced.simpleReceive({
        clientRequestId: "7238d0f4-6439-4e6c-a6a1-217ac0f1e0cb",
        customerName: "عميل",
        deviceModel: "Pixel",
        issueDescription: "فحص",
        privacyAcknowledged: true,
        pricing: manualPricing,
      })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("requires price permission to update a supplied all-zero pricing object, preventing a zero-reset bypass", async () => {
    const unpriced = caller({
      role: "user",
      permissions: { maintenancePrice: false },
    });
    await expect(
      unpriced.simpleUpdate({
        id: "repair-a",
        customerName: "عميل",
        deviceModel: "Pixel",
        issueDescription: "فحص",
        pricing: noPartPricing,
      })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("rejects invalid calendar dates, over-limit prices, non-inventory quantities, and inventory requests without parts permission", async () => {
    const c = caller();
    await expect(
      c.simpleReceive({
        clientRequestId: uuid,
        customerName: "عميل",
        deviceModel: "Pixel",
        issueDescription: "فحص",
        privacyAcknowledged: true,
        expectedCompletionDate: "2026-02-31",
        pricing: noPartPricing,
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      c.simpleReceive({
        clientRequestId: uuid,
        customerName: "عميل",
        deviceModel: "Pixel",
        issueDescription: "فحص",
        privacyAcknowledged: true,
        pricing: {
          ...manualPricing,
          partCharge: 2_000_000_000,
          laborCharge: 1,
        },
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      c.simpleReceive({
        clientRequestId: uuid,
        customerName: "عميل",
        deviceModel: "Pixel",
        issueDescription: "فحص",
        privacyAcknowledged: true,
        pricing: { ...manualPricing, quantity: 2 },
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    const noParts = caller({
      role: "user",
      permissions: { maintenancePrice: true, maintenanceParts: false },
    });
    await expect(
      noParts.simpleReceive({
        clientRequestId: uuid,
        customerName: "عميل",
        deviceModel: "Pixel",
        issueDescription: "فحص",
        privacyAcknowledged: true,
        pricing: {
          ...manualPricing,
          partSource: "inventory",
          inventoryId: "part-a",
          actualPartCost: null,
        },
      })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("uses a tenant-scoped generated receive ID and lock, retries only the original caller payload, and permits the same UUID in another tenant", async () => {
    const c = caller();
    const input = {
      clientRequestId: uuid,
      customerName: "عميل",
      deviceModel: "Pixel",
      issueDescription: "فحص",
      privacyAcknowledged: true as const,
      pricing: manualPricing,
    };
    const first = await c.simpleReceive(input);
    const inserted = mocks.values.mock.calls.find(
      ([row]) => row?.workflowTemplateSnapshot
    )?.[0];
    expect(inserted.id).toMatch(/^[a-f0-9]{64}$/);
    expect(inserted.id).not.toBe(uuid);
    expect(mocks.values).toHaveBeenCalledWith(
      expect.objectContaining({
        id: inserted.id,
        storeId: "store-a",
        customerKey: inserted.id,
      })
    );

    queue(
      [],
      [
        repair({
          id: inserted.id,
          deviceModel: "Pixel",
          issueDescription: "فحص",
        }),
      ]
    );
    await expect(c.simpleReceive(input)).resolves.toMatchObject({
      alreadyReceived: true,
      record: { id: inserted.id },
    });
    queue(
      [],
      [
        repair({
          id: inserted.id,
          customerName: "مختلف",
          deviceModel: "Pixel",
          issueDescription: "فحص",
        }),
      ]
    );
    await expect(c.simpleReceive(input)).rejects.toMatchObject({
      code: "CONFLICT",
    });

    const other = externalMaintenanceRouter.createCaller({
      ...baseContext,
      user: { ...baseContext.user, storeId: "store-b" },
    } as any);
    await other.simpleReceive(input);
    const ids = mocks.values.mock.calls
      .map(([row]) => row?.id)
      .filter(id => typeof id === "string" && /^[a-f0-9]{64}$/.test(id));
    expect(new Set(ids).size).toBeGreaterThanOrEqual(2);
  });

  it("completes without QA or legacy bypass, consumes an inventory quantity once at total cost, and retry does not consume twice", async () => {
    const inventoryPricing = {
      partDescription: "شاشة",
      partSource: "inventory" as const,
      inventoryId: "part-a",
      quantity: 2,
      partCharge: 30_000,
      laborCharge: 20_000,
      actualPartCost: null,
      actualLaborCost: 0,
      chargeAmount: 50_000,
    };
    queue(
      [
        repair({
          status: "in_progress",
          workflowTemplateSnapshot: JSON.stringify(
            createSimpleMaintenanceSnapshot(inventoryPricing)
          ),
        }),
      ],
      [
        {
          id: "part-a",
          storeId: "store-a",
          productType: "spare_part",
          name: "شاشة",
          quantity: 5,
          reservedQuantity: 0,
          totalCostDinar: 7_000,
          purchasePriceDinar: 6_000,
          imei: null,
        },
      ],
      []
    );
    const c = caller();
    await expect(c.simpleComplete({ id: "repair-a" })).resolves.toMatchObject({
      alreadyCompleted: false,
      record: { partsCost: 14_000, laborCost: 0, chargeAmount: 50_000 },
    });
    const completionUpdate = mocks.set.mock.calls.find(
      ([row]) => row?.status === "completed"
    )?.[0];
    expect(completionUpdate).toMatchObject({
      partsCost: 14_000,
      laborCost: 0,
      chargeAmount: 50_000,
    });
    expect(
      readSimpleMaintenanceSnapshot(completionUpdate.workflowTemplateSnapshot)
        ?.pricing.actualPartCost
    ).toBe(14_000);
    expect(mocks.values).toHaveBeenCalledWith(
      expect.objectContaining({
        externalMaintenanceId: "repair-a",
        inventoryId: "part-a",
        quantity: 2,
        costDinar: 7_000,
      })
    );
    expect(mocks.values).toHaveBeenCalledWith(
      expect.objectContaining({
        movementType: "out",
        quantity: 2,
        referenceId: "repair-a",
      })
    );

    queue([
      repair({
        status: "completed",
        workflowTemplateSnapshot: completionUpdate.workflowTemplateSnapshot,
        partsCost: 14_000,
      }),
    ]);
    await expect(c.simpleComplete({ id: "repair-a" })).resolves.toMatchObject({
      alreadyCompleted: true,
    });
    expect(
      mocks.values.mock.calls.filter(
        ([row]) => row?.externalMaintenanceId === "repair-a"
      )
    ).toHaveLength(1);
  });

  it("requires price access for completion even when the frozen pricing is zero", async () => {
    const c = caller({
      role: "user",
      permissions: { maintenancePrice: false, maintenanceParts: true },
    });
    queue([
      repair({
        status: "in_progress",
        workflowTemplateSnapshot: snapshot(noPartPricing),
      }),
    ]);
    await expect(c.simpleComplete({ id: "repair-a" })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect(mocks.transaction).toHaveBeenCalledTimes(1);
  });

  it("cancels an inventory-completed repair once, restoring stock and keeping the second cancel idempotent", async () => {
    const inventoryPricing = {
      partDescription: "شاشة",
      partSource: "inventory" as const,
      inventoryId: "part-a",
      quantity: 2,
      partCharge: 0,
      laborCharge: 0,
      actualPartCost: 14_000,
      actualLaborCost: 0,
      chargeAmount: 0,
    };
    const completedRepair = repair({
      status: "completed",
      partsCost: 14_000,
      chargeAmount: 0,
      workflowTemplateSnapshot: JSON.stringify(createSimpleMaintenanceSnapshot(inventoryPricing)),
    });
    queue(
      [completedRepair],
      [], // Service-deposit guard reads immutable events before consumed parts.
      [], // No persisted debt source.
      [], // No delivery or technician settlement events.
      [], // No part requests or outstanding part deposits.
      [
        {
          id: "used-a",
          externalMaintenanceId: "repair-a",
          inventoryId: "part-a",
          partName: "شاشة",
          quantity: 2,
          costDinar: 7_000,
        },
      ],
      [
        {
          id: "part-a",
          storeId: "store-a",
          quantity: 3,
          productType: "spare_part",
          status: "in_stock",
          imei: null,
        },
      ]
    );
    const c = caller();
    await expect(
      c.simpleCancel({ id: "repair-a", reason: "الزبون ألغى الطلب", returnedParts: [{ partId: "used-a", quantity: 2, confirmationReference: "signed-part-return-a" }] })
    ).resolves.toMatchObject({
      alreadyCancelled: false,
      record: { ...completedRepair, status: "cancelled", cancellationReason: "الزبون ألغى الطلب" },
    });
    expect(mocks.set).toHaveBeenCalledWith(
      expect.objectContaining({ quantity: 5, status: "in_stock" })
    );
    expect(mocks.values).toHaveBeenCalledWith(
      expect.objectContaining({
        movementType: "in",
        quantity: 2,
        referenceType: "maintenance_part_return",
      })
    );
    expect(mocks.values.mock.calls.map(([row]) => row).filter(row => row?.movementType)).toEqual([{
      id: expect.any(String),
      storeId: "store-a",
      inventoryItemId: "part-a",
      movementType: "in",
      quantity: 2,
      productName: "شاشة",
      productType: "spare_part",
      imei: null,
      source: "external_maintenance",
      destination: "inventory",
      referenceType: "maintenance_part_return",
      referenceId: "repair-a",
      performedBy: "مالك",
      performedByUserId: "owner-a",
      performedByEmployeeId: null,
      notes: "استرجاع فعلي للقطعة used-a — signed-part-return-a",
      movementDate: businessDate(),
    }]);
    expect(mocks.set.mock.calls).toEqual([
      [{ quantity: 5, status: "in_stock" }],
      [{ status: "cancelled", cancellationReason: "الزبون ألغى الطلب", cancelledAt: expect.any(Date), cancelledByUserId: "owner-a", cancelledByEmployeeId: null }],
    ]);
    const stockPostings = mocks.values.mock.calls.map(([row]) => row).filter(row => row?.inventoryIdentity);
    expect(stockPostings).toEqual([expect.objectContaining({inventoryIdentity:"inventory:part-a",signedDelta:2,quantityBefore:3,quantityAfter:5,unitCostDinar:7000,valuationDeltaDinar:"14000",sourceType:"maintenance_part_return",sourceDocument:"repair-a",actorId:"owner-a"})]);
    const events = mocks.values.mock.calls.map(([row]) => row).filter(row => row?.maintenanceType);
    expect(events).toEqual([{
      id: expect.any(String),
      storeId: "store-a",
      maintenanceType: "external",
      maintenanceId: "repair-a",
      eventType: "simple_cancelled",
      fromStatus: "completed",
      toStatus: "cancelled",
      reason: "الزبون ألغى الطلب",
      metadata: expect.any(String),
      performedByUserId: "owner-a",
      performedByEmployeeId: null,
    }]);
    expect(JSON.parse(events[0].metadata)).toEqual({
      returnedParts: [{ partId: "used-a", inventoryId: "part-a", quantity: 2, unitCostIqd: 7_000, confirmationReference: "signed-part-return-a" }],
      repairRevenueIqd: 0,
      diagnosticFeeIqd: 0,
    });
    const cancelledRepair = { ...completedRepair, status: "cancelled", cancellationReason: "الزبون ألغى الطلب" };
    queue([cancelledRepair]);
    await expect(
      c.simpleCancel({ id: "repair-a", reason: "الزبون ألغى الطلب" })
    ).resolves.toMatchObject({ alreadyCancelled: true, record: cancelledRepair });
    expect(
      mocks.values.mock.calls.filter(
        ([row]) => row?.referenceType === "maintenance_part_return" && row?.movementType === "in"
      )
    ).toHaveLength(1);
    expect(mocks.values).toHaveBeenCalledTimes(3); // movement + append-only stock posting + maintenance event
    expect(mocks.set).toHaveBeenCalledTimes(2);
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(mocks.cash).not.toHaveBeenCalled();
    expect(mocks.journal).not.toHaveBeenCalled();
  });

  it("routes a simple completed repair to delivery without QA while legacy completion still requires QA, and delivery retry writes no duplicate cash, debt, or journal", async () => {
    const simpleCompleted = repair({ status: "completed" });
    queue([simpleCompleted], [{ deposits: 0 }], []);
    const c = caller();
    await expect(
      c.deliver({ id: "repair-a", paymentMethod: "cash" })
    ).resolves.toMatchObject({ success: true, amountCollected: 50_000 });
    expect(mocks.cash).toHaveBeenCalledTimes(1);
    expect(mocks.journal).toHaveBeenCalledTimes(1);
    const deliveryEvent = mocks.values.mock.calls.find(([row]) => row?.eventType === "delivered")?.[0];
    expect(deliveryEvent).toMatchObject({ maintenanceId: "repair-a", maintenanceType: "external", eventType: "delivered" });
    expect(JSON.parse(deliveryEvent.metadata)).toMatchObject({ amount: 50_000, depositApplied: 0, originalChargeAmount: 50_000, cashTransactionId: "cash-a", journalEntryId: "journal-a" });
    const delivered = repair({ status: "delivered", paymentMethod: "cash", cashTransactionId: "cash-a", journalEntryId: "journal-a" });
    queue([delivered], []);
    await expect(c.deliver({ id: "repair-a", paymentMethod: "cash" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED", message: "إيصال التسليم التاريخي مفقود؛ راجع السجل ولا تعاود القبض" });
    expect(mocks.cash).toHaveBeenCalledTimes(1);
    expect(mocks.journal).toHaveBeenCalledTimes(1);
    queue([
      repair({
        status: "delivered",
        paymentMethod: "cash",
        cashTransactionId: "cash-a",
        journalEntryId: "journal-a",
      }),
    ], [deliveryEvent]);
    await expect(
      c.deliver({ id: "repair-a", paymentMethod: "cash" })
    ).resolves.toMatchObject({
      alreadyDelivered: true,
      cashTransactionId: "cash-a",
      journalEntryId: "journal-a",
    });
    expect(mocks.cash).toHaveBeenCalledTimes(1);
    expect(mocks.journal).toHaveBeenCalledTimes(1);

    queue([
      {
        ...repair({
          workflowTemplateSnapshot: null,
          status: "completed",
          qaStatus: "not_started",
        }),
      },
    ]);
    await expect(
      c.deliver({ id: "legacy-a", paymentMethod: "cash" })
    ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });
});
