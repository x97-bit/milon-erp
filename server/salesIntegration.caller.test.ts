import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  selectQueue: [] as unknown[][],
  till: vi.fn(async () => ({ sessionId: "cash-a" })),
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
  values: vi.fn(),
  rowLock: vi.fn(),
  set: vi.fn(),
  cash: vi.fn(),
  journal: vi.fn(),
  audit: vi.fn(),
  assertAccountingPeriodOpen: vi.fn(async () => undefined),
  parseCanonicalBusinessDate: vi.fn(),
}));

// The existing queue represents business reads, including the unique invoice probe.
let lockedStock: any[] | undefined;
function selectChain(fields?: any): any {
  let table: unknown;
  let predicate: unknown;
  const chain: any = {};
  chain.from = vi.fn((source) => { table = source; return chain; });
  chain.where = vi.fn((condition) => { predicate = condition; return chain; });
  chain.orderBy = vi.fn(() => chain);
  chain.groupBy = vi.fn(() => chain);
  chain.offset = vi.fn(() => chain);
  chain.limit = vi.fn(() => chain);
  chain.for = vi.fn(async (mode: string) => {
    expect(mode).toBe("update");
    mocks.rowLock(table, predicate);
    if (fields?.storeId && fields?.key && fields?.value) {
      return [{ storeId: "system", key: "sales_sn_sequence_lock", value: "0" }];
    }
    // The store mutex is not a business read and must not consume a sale row.
    if (table === schema.warranties && fields?.saleItemId) return [];
    if (table === schema.stores) return [{ id: "store-a" }];
    if (table === schema.inventory) {
      // The writer validates the snapshot a second time under the same lock.
      if (lockedStock && (predicate as any)?.args?.length === 2) return structuredClone(lockedStock);
      const rows=mocks.selectQueue.shift() || [];
      if ((predicate as any)?.args?.length > 2) lockedStock=structuredClone(rows);
      return rows;
    }
    return mocks.selectQueue.shift() || [];
  });
  chain.then = (resolve: any, reject: any) => Promise.resolve(mocks.selectQueue.shift() || []).then(resolve, reject);
  return chain;
}

vi.mock("./db", () => ({
  db: { select: mocks.select, insert: mocks.insert, update: mocks.update, delete: mocks.delete, transaction: vi.fn(async (callback: any) => callback({ execute: vi.fn(async () => ({ affectedRows: 1 })), select: mocks.select, insert: mocks.insert, update: mocks.update, delete: mocks.delete })) },
  queryCache: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined) },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
  schema: {
    stores: { id: "stores.id" },
    accountingPeriods: { id: "accountingPeriods.id", storeId: "accountingPeriods.storeId", status: "accountingPeriods.status", periodStart: "periodStart", periodEnd: "periodEnd" },
    userPermissions: { userId: "userId" },
    sales: { id: "id", storeId: "storeId", createdAt: "createdAt", invoiceNumber: "invoiceNumber", paymentMethod: "paymentMethod", saleType: "saleType", status: "status" },
    saleItems: { id: "id", saleId: "saleId", storeId: "storeId", status: "status", returnedQuantity: "returnedQuantity" },
    inventory: { id: "id", storeId: "storeId", status: "status", saleId: "saleId", purchaseId: "purchaseId", quantity: "quantity", reservedQuantity: "reservedQuantity", itemStatus: "itemStatus" },
    inventoryMovements: { id: "id" },
    supplierPurchases: { id: "id", status: "status", storeId: "storeId" },
    installments: { id: "id", storeId: "storeId", status: "status" },
    installmentPayments: { id: "id" },
    installmentTransactions: { id: "installmentTransactions.id" },
    debts: { id: "id", storeId: "storeId", customerPhone: "customerPhone", customerName: "customerName", status: "status", currency: "currency" },
    debtTransactions: { id: "id" },
    deliveryTransactions: { id: "id" },
    deliveryCompanies: { id: "id", pendingBalanceDinar: "pendingBalanceDinar", totalDeliveries: "totalDeliveries", storeId: "storeId", isActive: "isActive" },
    loyaltySettings: { storeId: "storeId", isActive: "isActive" },
    loyaltyCustomers: { storeId: "storeId", phone: "phone", id: "id" },
    pointsTransactions: { id: "id", storeId: "storeId", invoiceId: "invoiceId" },
    raffles: { storeId: "storeId", status: "status" },
    warranties: { id:"id",saleItemId:"saleItemId",storeId: "storeId", warrantyNumber: "warrantyNumber", saleId: "saleId", status: "status" },
    returns: { saleId: "saleId", storeId: "storeId", status: "status" },
    exchanges: { id: "id", saleId: "saleId", storeId: "storeId", status: "status", originalItemId: "originalItemId" },
    cashRegisterTransactions: { storeId: "storeId", referenceType: "referenceType", referenceId: "referenceId" },
    subscriptions: { storeId: "storeId" },
  },
}));

vi.mock("drizzle-orm", () => ({
  eq: vi.fn((...args) => ({ type: "eq", args })),
  ne: vi.fn(),
  desc: vi.fn((value) => ({ type: "desc", value })),
  sql: Object.assign(vi.fn((strings: TemplateStringsArray, ...args: any[]) => ({ type: "sql", text: strings.join("?"), args })), { join: vi.fn() }),
  and: vi.fn((...args) => ({ type: "and", args })),
  count: vi.fn(), gte: vi.fn(), lte: vi.fn(), like: vi.fn(), or: vi.fn(), inArray: vi.fn(), sum: vi.fn(), countDistinct: vi.fn(),
}));

vi.mock("./accountingPeriodGuard", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./accountingPeriodGuard")>();
  mocks.parseCanonicalBusinessDate.mockImplementation(actual.parseCanonicalBusinessDate);
  return {
    ...actual,
    assertAccountingPeriodOpen: mocks.assertAccountingPeriodOpen,
    parseCanonicalBusinessDate: mocks.parseCanonicalBusinessDate,
  };
});
vi.mock("./financePostingService", () => ({ assertSalesTillOpen: mocks.till, addCashTransaction: mocks.cash, addJournalEntry: mocks.journal, requireCashTransaction: async ({ closedMessage, ...params }: any) => { const result = await (mocks.cash as any)(params); if (!result) { const { TRPCError } = await import("@trpc/server"); throw new TRPCError({ code: "PRECONDITION_FAILED", message: closedMessage || "القاصة مغلقة" }); } return result; } }));
vi.mock("./auth", () => ({ logAuditEvent: mocks.audit }));
vi.mock("./notificationRouter", () => ({ createStoreNotification: vi.fn(async () => undefined) }));

const { salesRouter } = await import("./salesRouter");
const { db, schema } = await import("./db");

const ownerContext = {
  req: {} as any,
  res: {} as any,
  user: { userId: "owner-a", storeId: "store-a", role: "store_admin" as const, name: "مالك المتجر" },
};

function queue(...results: unknown[][]) {
  mocks.selectQueue.push(...results);
}

function saleInput(overrides: Record<string, unknown> = {}) {
  return {
    sellerName: "موظف المبيعات",
    customerName: "عميل الاختبار",
    saleDate: "2026-09-03",
    paymentMethod: "cash" as const,
    saleType: "cash" as const,
    warrantyDays: 0,
    items: [{ inventoryId: "inventory-a", productType: "phone" as const, name: "iPhone", quantity: 1, priceDinar: 100_000, priceUSD: 0 }],
    ...overrides,
  };
}

describe("sales cross-module integration", () => {
  beforeEach(() => {
    lockedStock=undefined;
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-05T12:00:00.000Z"));
    vi.clearAllMocks();
    mocks.selectQueue.length = 0;
    mocks.select.mockImplementation(selectChain);
    mocks.values.mockResolvedValue([{ affectedRows: 1 }]);
    mocks.insert.mockImplementation(() => ({ values: mocks.values }));
    mocks.set.mockReturnValue({ where: vi.fn().mockResolvedValue([{ affectedRows: 1 }]) });
    mocks.update.mockImplementation(() => ({ set: mocks.set }));
    mocks.delete.mockImplementation(() => ({ where: vi.fn().mockResolvedValue([{ affectedRows: 1 }]) }));
    (db.transaction as any).mockImplementation(async (callback: any) => callback({ execute: vi.fn(async () => ({ affectedRows: 1 })), select: mocks.select, insert: mocks.insert, update: mocks.update, delete: mocks.delete }));
    mocks.till.mockResolvedValue({ sessionId: "session-a" });
    mocks.cash.mockResolvedValue({ id: "cash-a", sessionId: "session-a" });
    mocks.journal.mockResolvedValue({ id: "journal-a", sequenceNumber: 1 });
    mocks.audit.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("creates a cash sale with one source sale, inventory movement, cash reference, and journal reference", async () => {
    queue([{ id: "inventory-a", storeId: "store-a", productType: "phone", name: "iPhone", status: "in_stock", quantity: 1, reservedQuantity: 0, totalCostDinar: 70_000, purchasePriceDinar: 65_000, purchaseId: null }], []);
    const caller = salesRouter.createCaller(ownerContext);

    await expect(caller.create(saleInput())).resolves.toMatchObject({ invoiceNumber: "SN0001" });
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ storeId: "store-a", invoiceNumber: "SN0001", saleType: "cash" }));
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ referenceType: "sale", destination: "sale", storeId: "store-a" }));
    expect(mocks.cash).toHaveBeenCalledWith(expect.objectContaining({ referenceType: "sale", amountIQD: 100_000 }));
    expect(mocks.journal).toHaveBeenCalledWith(expect.objectContaining({ referenceType: "sale", debitAmountIQD: 100_000 }));
    expect(mocks.parseCanonicalBusinessDate).toHaveBeenCalledWith("2026-09-03");
    expect(mocks.assertAccountingPeriodOpen).toHaveBeenCalledWith(expect.objectContaining({
      storeId: "store-a",
      effectiveDate: "2026-09-03",
      executor: expect.anything(),
    }));
  });

  it("links a credit sale to the explicitly selected customer account and preserves its source reference", async () => {
    queue(
      // The selected debtor is locked and its ownership checked before inventory.
      [{ id: "debt-a", storeId: "store-a", customerProfileId: null, customerName: "عميل الاختبار", customerPhone: null, direction: "receivable", currency: "IQD", status: "active", totalAmount: "50", paidAmount: "0", legacyOpeningTotalAmount: null }],
      [{ id: "inventory-a", storeId: "store-a", productType: "phone", name: "iPhone", status: "in_stock", quantity: 1, reservedQuantity: 0, totalCostDinar: 70_000, purchaseId: null }],
      [],
      [],
    );
    const caller = salesRouter.createCaller(ownerContext);

    await expect(caller.create(saleInput({ saleType: "credit", existingDebtId: "debt-a" }))).resolves.toMatchObject({ invoiceNumber: "SN0001" });
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ debtId: "debt-a", saleId: expect.any(String), type: "purchase" }));
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ linkedDebtId: "debt-a" }));
    expect(mocks.cash).not.toHaveBeenCalled();
    expect(mocks.journal).toHaveBeenCalledWith(expect.objectContaining({ referenceType: "sale" }));
  });

  it("links an installment sale to its contract and records the cash down payment as an installment collection, not a cash sale", async () => {
    queue([{ id: "inventory-a", storeId: "store-a", productType: "phone", name: "iPhone", status: "in_stock", quantity: 1, reservedQuantity: 0, totalCostDinar: 70_000, purchaseId: null }], []);
    const caller = salesRouter.createCaller(ownerContext);

    await expect(caller.create(saleInput({ saleType: "installment", installmentMonths: 2, installmentDownPayment: 10_000 }))).resolves.toMatchObject({ invoiceNumber: "SN0001" });
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ customerName: "عميل الاختبار", numberOfMonths: 2, remainingAmount: "90000" }));
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ monthNumber: 0, amount: "10000" }));
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ linkedInstallmentId: expect.any(String) }));
    // The cash down payment reaches the till once as an installment collection,
    // never as an immediate cash sale of the full invoice.
    expect(mocks.cash).toHaveBeenCalledTimes(1);
    expect(mocks.cash).toHaveBeenCalledWith(expect.objectContaining({ transactionType: "installment_collection", direction: "in", amountIQD: 10_000, referenceType: "installment_payment" }));
    expect(mocks.cash).not.toHaveBeenCalledWith(expect.objectContaining({ transactionType: "sale" }));
    expect(mocks.journal).toHaveBeenCalledWith(expect.objectContaining({ entryType: "installment_collection", debitAmountIQD: 10_000 }));
  });

  it("links a delivery sale to the delivery company receivable and excludes it from cash collection", async () => {
    queue(
      // Carrier ownership/active status is locked before inventory validation.
      [{ id: "carrier-a" }],
      [{ id: "inventory-a", storeId: "store-a", productType: "phone", name: "iPhone", status: "in_stock", quantity: 1, reservedQuantity: 0, totalCostDinar: 70_000, purchaseId: null }],
      [],
    );
    const caller = salesRouter.createCaller(ownerContext);

    await expect(caller.create(saleInput({ saleType: "delivery", deliveryCompanyId: "carrier-a", deliveryFee: 2_000 }))).resolves.toMatchObject({ invoiceNumber: "SN0001" });
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ deliveryCompanyId: "carrier-a", transactionType: "sale", amountDinar: 100_000 }));
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ linkedDeliveryId: expect.any(String) }));
    expect(mocks.cash).not.toHaveBeenCalled();
    expect(mocks.rowLock).toHaveBeenNthCalledWith(2, schema.deliveryCompanies, {
      type: "and", args: [
        { type: "eq", args: [schema.deliveryCompanies.id, "carrier-a"] },
        { type: "eq", args: [schema.deliveryCompanies.storeId, "store-a"] },
        { type: "eq", args: [schema.deliveryCompanies.isActive, true] },
      ],
    });
    expect(mocks.rowLock).toHaveBeenNthCalledWith(3, schema.inventory, {
      type: "and", args: [
        { type: "eq", args: [schema.inventory.id, "inventory-a"] },
        { type: "eq", args: [schema.inventory.storeId, "store-a"] },
        { type: "sql", text: "NOT EXISTS (SELECT 1 FROM maintenance AS sale_maintenance WHERE sale_maintenance.store_id = ? AND sale_maintenance.status NOT IN ('completed','cancelled') AND (sale_maintenance.inventory_id = ? OR sale_maintenance.purchase_id = ?))", args: ["store-a", schema.inventory.id, schema.inventory.purchaseId] },
      ],
    });
    expect(mocks.till.mock.invocationCallOrder[0]).toBeLessThan(mocks.rowLock.mock.invocationCallOrder[1]);
    expect(mocks.rowLock.mock.invocationCallOrder[2]).toBeLessThan(mocks.insert.mock.invocationCallOrder[0]);
  });

  it("sells one unit from quantity stock and keeps the remaining row available", async () => {
    queue(
      [{ id: "inventory-a", storeId: "store-a", productType: "accessory", name: "شاحن", model: null, color: "أسود", imei: null, storage: null, status: "in_stock", quantity: 5, reservedQuantity: 0, totalCostDinar: 10_000, purchaseId: null }],
      [],
    );
    const caller = salesRouter.createCaller(ownerContext);

    await expect(caller.create(saleInput({ items: [{ inventoryId: "inventory-a", productType: "phone", name: "اسم مزور", quantity: 1, priceDinar: 15_000, priceUSD: 0 }] }))).resolves.toMatchObject({ invoiceNumber: "SN0001" });
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ quantity: 4, status: "in_stock", saleId: null }));
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ inventoryId: "inventory-a", productType: "accessory", name: "شاحن", quantity: 1, purchaseCostDinar: 10_000 }));
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ movementType: "out", quantity: 1, productName: "شاحن", productType: "accessory" }));
  });

  it("marks quantity stock sold only when the last unit is consumed", async () => {
    queue(
      [{ id: "inventory-a", storeId: "store-a", productType: "spare_part", name: "شاشة", status: "in_stock", quantity: 2, reservedQuantity: 0, totalCostDinar: 20_000, purchaseId: null }],
      [],
    );
    const caller = salesRouter.createCaller(ownerContext);

    await caller.create(saleInput({ items: [{ inventoryId: "inventory-a", productType: "spare_part", name: "شاشة", quantity: 2, priceDinar: 30_000, priceUSD: 0 }] }));
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ quantity: 0, status: "sold", saleId: null }));
  });

  it.each([
    ["cash", { saleType: "cash" }],
    ["electronic", { paymentMethod: "electronic", paymentReference: "TRX-889" }],
    ["credit", { saleType: "credit" }],
    ["installment", { saleType: "installment", installmentMonths: 2, installmentDownPayment: 0 }],
    ["delivery", { saleType: "delivery", deliveryCompanyId: "carrier-a" }],
  ])("refuses a %s sale while the till is closed, before any write", async (_label, overrides) => {
    const { TRPCError } = await import("@trpc/server");
    mocks.till.mockRejectedValueOnce(new TRPCError({ code: "PRECONDITION_FAILED", message: "القاصة مغلقة" }));
    const caller = salesRouter.createCaller(ownerContext);
    await expect(caller.create(saleInput(overrides))).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(mocks.till).toHaveBeenCalledTimes(1);
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.cash).not.toHaveBeenCalled();
    expect(mocks.journal).not.toHaveBeenCalled();
  });
  it("requires a transfer reference for money received electronically now", async () => {
    const caller = salesRouter.createCaller(ownerContext);
    await expect(caller.create(saleInput({ paymentMethod: "electronic" }))).rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringContaining("رقم الحوالة") });
    await expect(caller.create(saleInput({ paymentMethod: "electronic", paymentReference: "  ab " }))).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.create(saleInput({ paymentMethod: "electronic", saleType: "installment", installmentMonths: 2, installmentDownPayment: 5_000 }))).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.till).not.toHaveBeenCalled();
    expect(mocks.insert).not.toHaveBeenCalled();
  });
  it("lets an employee record a sale only on today's Baghdad date", async () => {
    const employeeContext = { ...ownerContext, user: { ...ownerContext.user, userId: "seller-a", role: "user" as const, name: "بائع" } };
    const caller = salesRouter.createCaller(employeeContext as any);
    queue([{ userId: "seller-a", salesAdd: true }]); // permission row (cached for the second call)
    // System time is 2026-09-05 12:00 UTC (15:00 Baghdad); saleInput defaults to 2026-09-03.
    await expect(caller.create(saleInput())).rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringContaining("بتاريخ اليوم") });
    await expect(caller.create(saleInput({ saleDate: "2026-09-06" }))).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.till).not.toHaveBeenCalled();
    expect(mocks.insert).not.toHaveBeenCalled();
  });
  it("rejects missing or cross-store inventory before creating any financial record", async () => {
    queue([]);
    const caller = salesRouter.createCaller(ownerContext);

    await expect(caller.create(saleInput({ items: [{ inventoryId: "inventory-other", productType: "accessory", name: "شاحن", quantity: 1, priceDinar: 15_000, priceUSD: 0 }] }))).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.cash).not.toHaveBeenCalled();
    expect(mocks.journal).not.toHaveBeenCalled();
  });

  it("rejects insufficient quantity before inserting the sale", async () => {
    queue([{ id: "inventory-a", storeId: "store-a", productType: "accessory", name: "شاحن", status: "in_stock", quantity: 2, reservedQuantity: 0, totalCostDinar: 10_000 }]);
    const caller = salesRouter.createCaller(ownerContext);

    await expect(caller.create(saleInput({ items: [{ inventoryId: "inventory-a", productType: "accessory", name: "شاحن", quantity: 3, priceDinar: 15_000, priceUSD: 0 }] }))).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it("rejects duplicate inventory rows before opening a partial sale", async () => {
    const caller = salesRouter.createCaller(ownerContext);
    const duplicate = { inventoryId: "inventory-a", productType: "accessory" as const, name: "شاحن", quantity: 1, priceDinar: 15_000, priceUSD: 0 };

    await expect(caller.create(saleInput({ items: [duplicate, duplicate] }))).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.select).not.toHaveBeenCalled();
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it("rejects selling more than one unit from a serialized phone row", async () => {
    queue([{ id: "inventory-a", storeId: "store-a", productType: "phone", name: "iPhone", status: "in_stock", quantity: 1, reservedQuantity: 0, totalCostDinar: 70_000 }]);
    const caller = salesRouter.createCaller(ownerContext);

    await expect(caller.create(saleInput({ items: [{ inventoryId: "inventory-a", productType: "phone", name: "iPhone", quantity: 2, priceDinar: 100_000, priceUSD: 0 }] }))).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it("restores only the unreturned remainder when a quantity sale is voided", async () => {
    queue(
      [{ id: "sale-a", storeId: "store-a", saleDate: "2026-09-03", invoiceNumber: "SN0012", customerName: "عميل", customerPhone: null, saleType: "cash", paymentMethod: "cash", totalPriceDinar: 45_000, totalPriceUSD: "0", status: "posted", linkedDebtId: null, linkedInstallmentId: null, deliveryCompanyId: null }],
      [], // no closed period overlaps the original sale and effective void dates
      [{ id: "item-a", storeId: "store-a", saleId: "sale-a", inventoryId: "inventory-a", productType: "accessory", name: "شاحن", imei: null, quantity: 3, returnedQuantity: 1 }],
      [{ refundAmountDinar: 15_000 }],
      [{ id: "cash-original", direction: "in", amountIQD: 45_000 }],
      [], // completed exchanges on the invoice
      [{ id: "inventory-a", storeId: "store-a", purchaseId: null, productType: "accessory", status: "in_stock", itemStatus: "in_stock", saleId: null, quantity: 3, reservedQuantity: 0 }],
    );
    const caller = salesRouter.createCaller(ownerContext);

    await expect(caller.delete({ id: "sale-a", reason: "إلغاء الكمية المتبقية بعد مرتجع جزئي" })).resolves.toMatchObject({ success: true, status: "voided" });
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ quantity: 5, status: "in_stock" }));
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ movementType: "in", quantity: 2, referenceType: "sale_void" }));
    expect(mocks.cash).toHaveBeenCalledTimes(1);
    expect(mocks.cash).toHaveBeenCalledWith(expect.objectContaining({ transactionType: "sale_void", direction: "out", amountIQD: 30_000 }));
    expect(mocks.journal).toHaveBeenCalledWith(expect.objectContaining({ entryType: "sale_void", creditAmountIQD: 30_000, entryDate: "2026-09-05" }));
  });

  it("voids a posted cash sale atomically instead of deleting its source record", async () => {
    queue(
      [{ id: "sale-a", storeId: "store-a", saleDate: "2026-09-03", invoiceNumber: "SN0009", customerName: "عميل", customerPhone: null, saleType: "cash", paymentMethod: "cash", totalPriceDinar: 100_000, totalPriceUSD: "0", status: "posted", linkedDebtId: null, linkedInstallmentId: null, deliveryCompanyId: null }],
      [], // no closed period overlaps the original sale and effective void dates
      [{ id: "item-a", storeId: "store-a", saleId: "sale-a", inventoryId: "inventory-a", productType: "phone", name: "iPhone", imei: "IMEI-1", quantity: 1, returnedQuantity: 0 }],
      [],
      [{ id: "cash-original", direction: "in", amountIQD: 100_000 }],
      [], // completed exchanges on the invoice
      [{ id: "inventory-a", storeId: "store-a", purchaseId: null, productType: "phone", imei: "IMEI-1", status: "sold", itemStatus: "sold", saleId: "sale-a", quantity: 1, reservedQuantity: 0 }],
      [], [], // no other active inventory or purchase holds the restored IMEI
    );
    const caller = salesRouter.createCaller(ownerContext);

    const reason = "تم تسجيل الفاتورة بالخطأ";
    await expect(caller.delete({ id: "sale-a", reason })).resolves.toMatchObject({ success: true, status: "voided" });
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ referenceType: "sale_void", referenceId: expect.stringMatching(/^void-/) }));
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ status: "voided", voidReason: reason }));
    expect(mocks.cash).toHaveBeenCalledWith(expect.objectContaining({ transactionType: "sale_void", direction: "out", amountIQD: 100_000, description: expect.stringContaining(reason) }));
    expect(mocks.journal).toHaveBeenCalledWith(expect.objectContaining({ entryType: "sale_void", referenceType: "sale_void", description: expect.stringContaining(reason) }));
    expect(mocks.parseCanonicalBusinessDate).toHaveBeenCalledWith("2026-09-05");
    expect(mocks.assertAccountingPeriodOpen).toHaveBeenCalledWith(expect.objectContaining({
      storeId: "store-a",
      effectiveDate: "2026-09-05",
      executor: expect.anything(),
    }));
    expect(mocks.delete).not.toHaveBeenCalled();
  });

  it("voids an installment sale with its contract and warranty effects preserved as reversals", async () => {
    queue(
      [{ id: "sale-installment", storeId: "store-a", saleDate: "2026-09-03", invoiceNumber: "SN0010", customerName: "عميل قسط", customerPhone: null, saleType: "installment", paymentMethod: "cash", totalPriceDinar: 90_000, totalPriceUSD: "0", status: "posted", linkedDebtId: null, linkedInstallmentId: "installment-a", deliveryCompanyId: null }],
      [], // no closed period overlaps the original sale and effective void dates
      [{ id: "item-installment", storeId: "store-a", saleId: "sale-installment", inventoryId: "inventory-a", productType: "phone", name: "iPhone", imei: "IMEI-2", quantity: 1, returnedQuantity: 0 }],
      [],
      [],
      [], // completed exchanges on the invoice
      [{ id: "inventory-a", storeId: "store-a", purchaseId: null, productType: "phone", imei: "IMEI-2", status: "sold", itemStatus: "sold", saleId: "sale-installment", quantity: 1, reservedQuantity: 0 }],
      [], [], // no other active inventory or purchase holds the restored IMEI
      [{ id: "installment-a", storeId: "store-a", totalPrice: "90000", paidAmount: "0", notes: "" }],
    );
    const caller = salesRouter.createCaller(ownerContext);

    await expect(caller.delete({ id: "sale-installment", reason: "طلب الزبون إلغاء عقد الأقساط" })).resolves.toMatchObject({ success: true, status: "voided" });
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ installmentId: "installment-a", type: "void", saleId: "sale-installment" }));
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ status: "cancelled" }));
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ status: "voided" }));
  });

  it("reverses purchase loyalty points when the source sale is voided", async () => {
    queue(
      [{ id: "sale-loyalty", storeId: "store-a", saleDate: "2026-09-03", invoiceNumber: "SN0011", customerName: "عميل ولاء", customerPhone: "07700000000", saleType: "cash", paymentMethod: "cash", totalPriceDinar: 50_000, totalPriceUSD: "0", status: "posted", linkedDebtId: null, linkedInstallmentId: null, deliveryCompanyId: null }],
      [], // no closed period overlaps the original sale and effective void dates
      [{ id: "item-loyalty", storeId: "store-a", saleId: "sale-loyalty", inventoryId: "inventory-a", productType: "phone", name: "iPhone", imei: "IMEI-3", quantity: 1, returnedQuantity: 0 }],
      [],
      [],
      [], // completed exchanges on the invoice
      [{ id: "inventory-a", storeId: "store-a", purchaseId: null, productType: "phone", imei: "IMEI-3", status: "sold", itemStatus: "sold", saleId: "sale-loyalty", quantity: 1, reservedQuantity: 0 }],
      [], [], // no other active inventory or purchase holds the restored IMEI
      [{ reason: "purchase", pointsAdded: 10, pointsDeducted: 0 }],
      [{ id: "loyalty-a", storeId: "store-a", phone: "07700000000", customerProfileId: null, totalPoints: 20, lifetimePoints: 20 }],
    );
    const caller = salesRouter.createCaller(ownerContext);

    await expect(caller.delete({ id: "sale-loyalty", reason: "إلغاء العملية وإعادة نقاط الولاء" })).resolves.toMatchObject({ success: true, status: "voided" });
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ invoiceId: "sale-loyalty", pointsDeducted: 10, reason: "void" }));
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ totalPoints: 10, lifetimePoints: 10 }));
  });

  it("rejects an empty or unclear cancellation reason before reading or mutating sale data", async () => {
    const caller = salesRouter.createCaller(ownerContext);

    await expect(caller.delete({ id: "sale-a", reason: "  " })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.delete({ id: "sale-a", reason: "لا" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.select).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("rejects a posted sale-item price or quantity edit instead of recalculating a mutable invoice", async () => {
    queue([{ id: "sale-a", storeId: "store-a", saleDate: "2026-09-03", status: "posted" }], []);
    const caller = salesRouter.createCaller(ownerContext);

    await expect(caller.updateItem({
      saleId: "sale-a",
      itemId: "item-a",
      data: { priceDinar: 125_000, quantity: 2 },
    })).rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringContaining("لا يمكن تعديل الكمية أو السعر") });
    expect(mocks.rowLock).toHaveBeenNthCalledWith(1, schema.stores, { type: "eq", args: [schema.stores.id, "store-a"] });
    expect(mocks.rowLock).toHaveBeenNthCalledWith(2, schema.sales, {
      type: "and", args: [
        { type: "eq", args: [schema.sales.id, "sale-a"] },
        { type: "eq", args: [schema.sales.storeId, "store-a"] },
      ],
    });
    expect(mocks.update).not.toHaveBeenCalled();
  });
});
