import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { businessDate } from "../shared/businessDate";

const mocks = vi.hoisted(() => ({
  selectQueue: [] as unknown[][],
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  values: vi.fn(),
  set: vi.fn(),
  transaction: vi.fn(),
  locks: [] as string[],
  cash: vi.fn(),
  journal: vi.fn(),
  finance: vi.fn(),
  period: vi.fn(),
}));

function selectChain(): any {
  const chain: any = {};
  chain.from = vi.fn(() => chain);
  chain.where = vi.fn(() => chain);
  chain.orderBy = vi.fn(() => chain);
  chain.limit = vi.fn(() => chain);
  chain.for = vi.fn((mode: string) => { mocks.locks.push(mode); return Promise.resolve(mocks.selectQueue.shift() || []); });
  chain.then = (resolve: any, reject: any) => Promise.resolve(mocks.selectQueue.shift() || []).then(resolve, reject);
  return chain;
}

vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: mocks.finance })); // Real lock waits are covered by the isolated SQL probe.
vi.mock("./db", () => ({
  db: {
    select: mocks.select,
    insert: mocks.insert,
    update: mocks.update,
    transaction: mocks.transaction,
  },
  schema: {
    stores: { id: "store.id" },
    sales: { id: "sale.id", storeId: "sale.storeId", status: "sale.status", totalPriceDinar: "sale.totalPriceDinar", saleType: "sale.saleType" },
    saleItems: { id: "saleItem.id", saleId: "saleItem.saleId", storeId: "saleItem.storeId", priceDinar: "saleItem.priceDinar", quantity: "saleItem.quantity" },
    returns: { id: "return.id", storeId: "return.storeId", saleId: "return.saleId", status: "return.status" },
    exchanges: { id: "exchange.id", storeId: "exchange.storeId", saleId: "exchange.saleId", status: "exchange.status" },
    cashRegisterTransactions: { storeId: "cash.storeId", referenceType: "cash.referenceType", referenceId: "cash.referenceId" },
    warranties: {
      id: "warranty.id", storeId: "warranty.storeId", saleId: "warranty.saleId", saleItemId: "warranty.saleItemId", status: "warranty.status",
      endDate: "warranty.endDate", warrantyNumber: "warranty.warrantyNumber", customerPhone: "warranty.customerPhone",
      customerName: "warranty.customerName", deviceImei: "warranty.deviceImei", deviceName: "warranty.deviceName",
      createdAt: "warranty.createdAt",
    },
    warrantyClaims: {
      id: "claim.id", storeId: "claim.storeId", warrantyId: "claim.warrantyId", status: "claim.status",
      decision: "claim.decision", claimNumber: "claim.claimNumber", createdAt: "claim.createdAt", maintenanceId: "claim.maintenanceId", refundAmount: "claim.refundAmount",
    },
    externalMaintenance: { id: "maintenance.id", storeId: "maintenance.storeId", status: "maintenance.status" },
    inventory: { id: "inventory.id", storeId: "inventory.storeId", status: "inventory.status", productType: "inventory.productType", quantity: "inventory.quantity", reservedQuantity: "inventory.reservedQuantity", name: "inventory.name", model: "inventory.model", imei: "inventory.imei" },
    inventoryMovements: { id: "movement.id" },
    maintenanceEvents: { id: "event.id", storeId: "event.storeId" },
    userPermissions: {},
    subscriptions: { storeId: "subscription.storeId" },
  },
  queryCache: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined) },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
}));

vi.mock("drizzle-orm", () => ({
  eq: vi.fn((...args) => ({ type: "eq", args })),
  ne: vi.fn((...args) => ({ type: "ne", args })),
  inArray: vi.fn((...args) => ({ type: "inArray", args })),
  and: vi.fn((...args) => ({ type: "and", args })),
  or: vi.fn((...args) => ({ type: "or", args })),
  like: vi.fn(), gte: vi.fn(), lte: vi.fn(), desc: vi.fn(), count: vi.fn(),
  sql: Object.assign(vi.fn(), { join: vi.fn() }),
}));

vi.mock("./financePostingService", () => ({ addCashTransaction: mocks.cash, addJournalEntry: mocks.journal, requireCashTransaction: async ({ closedMessage, ...params }: any) => { const result = await (mocks.cash as any)(params); if (!result) { const { TRPCError } = await import("@trpc/server"); throw new TRPCError({ code: "PRECONDITION_FAILED", message: closedMessage || "القاصة مغلقة" }); } return result; } }));
vi.mock("./accountingPeriodGuard", () => ({ assertAccountingPeriodOpen: mocks.period }));
vi.mock("./operationalAttribution", () => ({ resolveOperationalAttribution: vi.fn(async ({ userId }: any) => ({ userId, employeeId: "employee-a" })) }));

const { warrantyRouter } = await import("./warrantyRouter");

const ownerContext = {
  req: {} as any,
  res: {} as any,
  user: { userId: "owner-a", storeId: "store-a", role: "store_admin" as const, name: "مالك المتجر" },
};

function queue(...results: unknown[][]) {
  mocks.selectQueue.push(...results);
}

function queueRefundHistory(priorRefund: number, collected = 300_000) {
  queue(
    [{ id: "sale-a", storeId: "store-a", status: "posted", totalPriceDinar: 300_000, subtotalDinar: 300_000, saleType: "cash", paymentMethod: "cash" }],
    [{ id: "item-a", saleId: "sale-a", storeId: "store-a", quantity: 1, returnedQuantity: 0, priceDinar: 300_000, status: "sold" }], [], [],
    [{ id: "warranty-a", saleItemId: null }],
    [{ id: "prior-claim", warrantyId: "warranty-a", refundAmount: priorRefund }],
    [{ id: "sale-receipt", direction: "in", amountIQD: collected, amountUSD: 0 }],
  );
}

describe("warranty atomic and tenant-safe workflow", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.selectQueue.length = 0;
    mocks.locks.length = 0;
    mocks.select.mockImplementation(selectChain);
    mocks.values.mockResolvedValue([{ affectedRows: 1 }]);
    mocks.insert.mockImplementation(() => ({ values: mocks.values }));
    mocks.set.mockReturnValue({ where: vi.fn().mockResolvedValue([{ affectedRows: 1 }]) });
    mocks.update.mockImplementation(() => ({ set: mocks.set }));
    mocks.transaction.mockImplementation(async (callback: any) => callback({
      select: mocks.select, insert: mocks.insert, update: mocks.update,
    }));
    mocks.cash.mockResolvedValue({ id: "cash-a", sessionId: "session-a" });
    mocks.journal.mockResolvedValue({ id: "journal-a", sequenceNumber: 4 });
    mocks.finance.mockResolvedValue(undefined);
    mocks.period.mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => expect(mocks.selectQueue).toEqual([]));

  it("rejects issuing a warranty for a sale outside the caller store", async () => {
    queue([]);
    const caller = warrantyRouter.createCaller(ownerContext);
    await expect(caller.create({
      saleId: "foreign-sale", customerName: "عميل", deviceName: "هاتف", startDate: "2026-09-07", durationDays: 30,
    })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.locks).toEqual(["update"]);
    expect(mocks.values).not.toHaveBeenCalled();
  });

  it("approves a claim, creates its repair and immutable event, and links them in one transaction", async () => {
    queue(
      [{ id: "claim-a", storeId: "store-a", warrantyId: "warranty-a", claimNumber: "CL-1", problemDescription: "عطل", decision: "pending", status: "open", maintenanceId: null, technicianName: null }],
      [{ id: "warranty-a", storeId: "store-a", warrantyNumber: "WR-1", customerName: "عميل", customerPhone: "0770", deviceName: "iPhone", deviceModel: "15", deviceColor: "أسود", deviceImei: "imei", warrantyType: "screen", endDate: "2027-01-01" }],
    );
    const caller = warrantyRouter.createCaller(ownerContext);
    await expect(caller.updateClaim({ id: "claim-a", decision: "approved" })).resolves.toMatchObject({
      success: true, maintenanceId: expect.any(String),
    });
    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ storeId: "store-a", status: "received", chargeAmount: 0 }));
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ eventType: "warranty_claim_approved", maintenanceType: "external" }));
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ decision: "approved", status: "in_progress", maintenanceId: expect.any(String) }));
  });

  it("refuses to approve a claim that is not in the caller store", async () => {
    queue([]);
    const caller = warrantyRouter.createCaller(ownerContext);
    await expect(caller.updateClaim({ id: "foreign-claim", decision: "approved" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mocks.values).not.toHaveBeenCalled();
  });

  it("prevents a second open warranty claim for the same warranty", async () => {
    queue(
      [{ id: "store-a" }],
      [{ id: "warranty-a", storeId: "store-a", status: "active", endDate: "2099-01-01" }],
      [{ id: "existing-claim" }],
    );
    const caller = warrantyRouter.createCaller(ownerContext);
    await expect(caller.createClaim({
      warrantyId: "warranty-a", problemDescription: "العطل مستمر", problemCategory: "screen",
    })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mocks.values).not.toHaveBeenCalled();
    expect(mocks.locks).toEqual(["update", "update"]);
  });

  it("rejects caller-controlled claim cost or direct resolution fields", async () => {
    const caller = warrantyRouter.createCaller(ownerContext);
    await expect(caller.updateClaim({ id: "claim-a", costDinar: 1, resolution: "refunded" } as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.select).not.toHaveBeenCalled();
  });

  it("rejects a warranty replacement inventory item outside the caller store", async () => {
    queue(
      [{ id: "claim-a", storeId: "store-a", warrantyId: "warranty-a", claimNumber: "CL-1", decision: "approved", status: "in_progress", maintenanceId: "repair-a" }],
      [{ id: "warranty-a", storeId: "store-a", saleId: "sale-a", saleItemId: null, customerName: "عميل" }],
      [{ id: "repair-a", storeId: "store-a", status: "cancelled" }],
      [],
    );
    const caller = warrantyRouter.createCaller(ownerContext);
    await expect(caller.resolveClaim({ id: "claim-a", resolution: "replaced", inventoryId: "foreign-device", resolutionNotes: "استبدال الجهاز بعد تعذر الإصلاح", resolutionEvidence: "إقرار استلام موقع" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.values).not.toHaveBeenCalled();
  });

  it("rejects an accessory as a warranty replacement device", async () => {
    queue(
      [{ id: "claim-a", storeId: "store-a", warrantyId: "warranty-a", claimNumber: "CL-1", decision: "approved", status: "in_progress", maintenanceId: "repair-a" }],
      [{ id: "warranty-a", storeId: "store-a", saleId: "sale-a", saleItemId: null, customerName: "عميل" }],
      [{ id: "repair-a", storeId: "store-a", status: "cancelled" }],
      [{ id: "accessory-a", storeId: "store-a", status: "in_stock", productType: "accessory", quantity: 5, reservedQuantity: 0, name: "شاحن" }],
    );
    const caller = warrantyRouter.createCaller(ownerContext);
    await expect(caller.resolveClaim({ id: "claim-a", resolution: "replaced", inventoryId: "accessory-a", resolutionNotes: "استبدال غير صحيح", resolutionEvidence: "قرار موثق" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.values).not.toHaveBeenCalled();
  });

  it("consumes one same-store replacement item and records its source cost", async () => {
    queue(
      [{ id: "claim-a", storeId: "store-a", warrantyId: "warranty-a", claimNumber: "CL-1", decision: "approved", status: "in_progress", maintenanceId: "repair-a" }],
      [{ id: "warranty-a", storeId: "store-a", saleId: "sale-a", saleItemId: null, customerName: "عميل" }],
      [{ id: "repair-a", storeId: "store-a", status: "cancelled" }],
      [{ id: "device-a", storeId: "store-a", status: "in_stock", productType: "phone", quantity: 1, reservedQuantity: 0, name: "iPhone 15", imei: "imei-new", totalCostDinar: 500_000, purchasePriceDinar: 480_000 }],
    );
    const caller = warrantyRouter.createCaller(ownerContext);
    await expect(caller.resolveClaim({ id: "claim-a", resolution: "replaced", inventoryId: "device-a", resolutionNotes: "استبدال الجهاز بعد تعذر الإصلاح", resolutionEvidence: "إقرار استلام موقع" })).resolves.toMatchObject({ success: true, resolution: "replaced", resolutionInventoryId: "device-a", costDinar: 500_000 });
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ movementType: "out", referenceType: "warranty_replacement", referenceId: "claim-a" }));
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ status: "resolved", resolution: "replaced", resolutionInventoryId: "device-a", costDinar: 500_000, resolvedByEmployeeId: "employee-a" }));
  });

  it("blocks a warranty refund above the remaining original sale value", async () => {
    queue(
      [{ id: "claim-a", storeId: "store-a", warrantyId: "warranty-a", claimNumber: "CL-1", decision: "approved", status: "in_progress", maintenanceId: "repair-a" }],
      [{ id: "warranty-a", storeId: "store-a", saleId: "sale-a", saleItemId: null, customerName: "عميل" }],
      [{ id: "repair-a", storeId: "store-a", status: "cancelled" }],
    );
    queueRefundHistory(50_000);
    const caller = warrantyRouter.createCaller(ownerContext);
    await expect(caller.resolveClaim({ id: "claim-a", resolution: "refunded", refundAmount: 260_000, refundPaymentMethod: "electronic", refundReference: "RF-100", resolutionNotes: "استرداد بعد تعذر الإصلاح", resolutionEvidence: "تحويل إلكتروني موثق" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mocks.cash).not.toHaveBeenCalled();
    expect(mocks.journal).not.toHaveBeenCalled();
  });

  it("records a cash warranty refund with cash and journal traces", async () => {
    queue(
      [{ id: "claim-a", storeId: "store-a", warrantyId: "warranty-a", claimNumber: "CL-1", decision: "approved", status: "in_progress", maintenanceId: "repair-a" }],
      [{ id: "warranty-a", storeId: "store-a", saleId: "sale-a", saleItemId: null, customerName: "عميل" }],
      [{ id: "repair-a", storeId: "store-a", status: "cancelled" }],
    );
    queueRefundHistory(20_000);
    const caller = warrantyRouter.createCaller(ownerContext);
    await expect(caller.resolveClaim({ id: "claim-a", resolution: "refunded", refundAmount: 100_000, refundPaymentMethod: "cash", resolutionNotes: "استرداد بعد تعذر الإصلاح", resolutionEvidence: "سند قبض موقع" })).resolves.toMatchObject({ success: true, resolution: "refunded", refundAmount: 100_000, cashTransactionId: "cash-a", journalEntryId: "journal-a" });
    expect(mocks.cash).toHaveBeenCalledWith(expect.objectContaining({ direction: "out", amountIQD: 100_000, referenceType: "warranty_claim", referenceId: "claim-a", executor: expect.anything() }));
    expect(mocks.journal).toHaveBeenCalledWith(expect.objectContaining({ creditAmountIQD: 100_000, referenceType: "warranty_claim", referenceId: "claim-a", executor: expect.anything() }));
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ status: "resolved", resolution: "refunded", refundAmount: 100_000, cashTransactionId: "cash-a", journalEntryId: "journal-a" }));
  });

  it("refuses the incomplete legacy sale fixture rather than treating its gross total as refund evidence", async () => {
    queue(
      [{ id: "claim-a", storeId: "store-a", warrantyId: "warranty-a", decision: "approved", status: "in_progress", maintenanceId: null }],
      [{ id: "warranty-a", storeId: "store-a", saleId: "sale-a", saleItemId: null }],
      [{ totalPriceDinar: 300_000, saleType: "cash" }],
    );
    await expect(warrantyRouter.createCaller(ownerContext).resolveClaim({ id: "claim-a", resolution: "refunded", refundAmount: 100_000, refundPaymentMethod: "cash", resolutionNotes: "قرار استرداد موثق", resolutionEvidence: "سند استرداد" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(mocks.cash).not.toHaveBeenCalled();
    expect(mocks.journal).not.toHaveBeenCalled();
    expect(mocks.values).not.toHaveBeenCalled();
    expect(mocks.set).not.toHaveBeenCalled();
  });

  it("refuses a complete posted invoice when its receipts cannot evidence the sale collection", async () => {
    queue(
      [{ id: "claim-a", storeId: "store-a", warrantyId: "warranty-a", decision: "approved", status: "in_progress", maintenanceId: null }],
      [{ id: "warranty-a", storeId: "store-a", saleId: "sale-a", saleItemId: null }],
    );
    queueRefundHistory(20_000, 299_999);
    await expect(warrantyRouter.createCaller(ownerContext).resolveClaim({ id: "claim-a", resolution: "refunded", refundAmount: 100_000, refundPaymentMethod: "cash", resolutionNotes: "قرار استرداد موثق", resolutionEvidence: "سند استرداد" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mocks.cash).not.toHaveBeenCalled();
    expect(mocks.journal).not.toHaveBeenCalled();
    expect(mocks.set).not.toHaveBeenCalled();
  });

  it("routes credit and installment warranty refunds to the formal sales-return settlement flow", async () => {
    queue(
      [{ id: "claim-a", storeId: "store-a", warrantyId: "warranty-a", claimNumber: "CL-1", decision: "approved", status: "in_progress", maintenanceId: "repair-a" }],
      [{ id: "warranty-a", storeId: "store-a", saleId: "sale-a", saleItemId: null, customerName: "عميل" }],
      [{ id: "repair-a", storeId: "store-a", status: "cancelled" }],
      [{ totalPriceDinar: 300_000, saleType: "credit" }],
    );
    const caller = warrantyRouter.createCaller(ownerContext);
    await expect(caller.resolveClaim({ id: "claim-a", resolution: "refunded", refundAmount: 100_000, refundPaymentMethod: "cash", resolutionNotes: "استرداد بعد تعذر الإصلاح", resolutionEvidence: "قرار موثق" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(mocks.cash).not.toHaveBeenCalled();
    expect(mocks.journal).not.toHaveBeenCalled();
  });

  it("locks store finance before claim and repair rows when recognising repaired warranty cost", async () => {
    queue(
      [{ id: "claim-a", warrantyId: "warranty-a", decision: "approved", status: "in_progress", maintenanceId: "repair-a", resolvedDate: null }],
      [{ id: "repair-a", status: "completed", completedDate: "2026-01-03", partsCost: 20000, laborCost: 15000 }],
    );
    await expect(warrantyRouter.createCaller(ownerContext).syncMaintenanceStatus({ claimId: "claim-a" })).resolves.toMatchObject({ synced: true, newStatus: "resolved" });
    expect(mocks.finance).toHaveBeenCalledWith("store-a", expect.anything());
    expect(mocks.finance.mock.invocationCallOrder[0]).toBeLessThan(mocks.select.mock.invocationCallOrder[0]);
    expect(mocks.locks).toEqual(["update", "update"]);
    expect(mocks.period).toHaveBeenCalledWith(expect.objectContaining({ storeId: "store-a", effectiveDate: "2026-01-03", executor: expect.anything() }));
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ resolvedDate: "2026-01-03", costDinar: 35000 }));
  });

  it("refuses first repair resolution dated in a closed period without financial or claim updates", async () => {
    queue(
      [{ id: "claim-a", warrantyId: "warranty-a", decision: "approved", status: "in_progress", maintenanceId: "repair-a", resolvedDate: null }],
      [{ id: "repair-a", status: "completed", completedDate: "2026-01-03", partsCost: 20000, laborCost: 15000 }],
    );
    mocks.period.mockImplementation(async ({ effectiveDate }: any) => {
      if (effectiveDate === "2026-01-03") throw new Error("الفترة مقفلة");
    });
    await expect(warrantyRouter.createCaller(ownerContext).syncMaintenanceStatus({ claimId: "claim-a" })).rejects.toThrow("الفترة مقفلة");
    expect(mocks.period).toHaveBeenCalledWith(expect.objectContaining({ effectiveDate: businessDate() }));
    expect(mocks.set).not.toHaveBeenCalled();
    expect(mocks.values).not.toHaveBeenCalled();
    expect(mocks.cash).not.toHaveBeenCalled();
    expect(mocks.journal).not.toHaveBeenCalled();
  });

  it("closes an already resolved claim in a closed period without rewriting its cost or date", async () => {
    queue(
      [{ id: "claim-a", warrantyId: "warranty-a", decision: "approved", status: "resolved", resolution: "repaired", maintenanceId: "repair-a", resolvedDate: "2026-01-03", costDinar: 35000 }],
      [{ id: "repair-a", status: "delivered", completedDate: "2026-01-04", partsCost: 99000, laborCost: 40000 }],
    );
    mocks.period.mockRejectedValue(new Error("الفترة مقفلة"));
    await expect(warrantyRouter.createCaller(ownerContext).syncMaintenanceStatus({ claimId: "claim-a" })).resolves.toMatchObject({ synced: true, newStatus: "closed" });
    const update = mocks.set.mock.calls[0][0];
    expect(update.status).toBe("closed");
    expect(update).not.toHaveProperty("costDinar");
    expect(update).not.toHaveProperty("resolvedDate");
    expect(update).not.toHaveProperty("resolution");
    expect(mocks.period).not.toHaveBeenCalled();
    expect(mocks.cash).not.toHaveBeenCalled();
    expect(mocks.journal).not.toHaveBeenCalled();
  });

  it("locks claim metadata updates before taking any claim row lock", async () => {
    queue([{ id: "claim-a", decision: "approved", status: "in_progress", maintenanceId: "repair-a" }]);
    await warrantyRouter.createCaller(ownerContext).updateClaim({ id: "claim-a", technicianName: "فني" });
    expect(mocks.finance.mock.invocationCallOrder[0]).toBeLessThan(mocks.select.mock.invocationCallOrder[0]);
    expect(mocks.period).not.toHaveBeenCalled();
  });
});
