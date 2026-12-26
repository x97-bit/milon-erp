import { beforeEach, describe, expect, it, vi } from "vitest";
import { queuedStatementTransport } from "./statementSqlTransport.mock";

const mocks = vi.hoisted(() => ({
  selectQueue: [] as unknown[][],
  select: vi.fn(),
  whereCalls: [] as unknown[][],
}));

let transport: ReturnType<typeof queuedStatementTransport>;
function selectChain(): any {
  const chain: any = {};
  let table = "";
  chain.from = vi.fn((value: any) => { table = value?.__name ?? value?.[Symbol.for("drizzle:Name")] ?? (value?.id === "id" ? "suppliers" : "other"); return chain; });
  chain.innerJoin = vi.fn(() => chain);
  chain.where = vi.fn((...conditions) => {
    mocks.whereCalls.push(conditions);
    return chain;
  });
  chain.groupBy = vi.fn(() => chain);
  chain.orderBy = vi.fn(() => chain);
  chain.limit = vi.fn(() => chain);
  chain.then = (resolve: any, reject: any) => Promise.resolve().then(() => {
    const rows = transport.select(table) ?? mocks.selectQueue.shift() ?? [];
    transport.selected(table, rows);
    return rows;
  }).then(resolve, reject);
  return chain;
}

vi.mock("../drizzle/rem24opening", () => ({ supplierOpeningProofs: { __name: "xm_supplier_opening_proofs", storeId: "openingStoreId", supplierId: "openingSupplierId" } }));
vi.mock("./db", () => ({
  db: { select: mocks.select, execute: (query: any) => transport.execute(query), transaction: (callback: any) => callback({ select: mocks.select, execute: (query: any) => transport.execute(query) }) },
  queryCache: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined) },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
  schema: {
    journalEntries: { storeId: "storeId", entryDate: "entryDate", entryType: "entryType", debitAmountIQD: "debitAmountIQD", creditAmountIQD: "creditAmountIQD" },
    sales: { storeId: "storeId", totalPriceDinar: "totalPriceDinar", saleDate: "saleDate", id: "id", saleType: "saleType" },
    accessoriesSales: { storeId: "storeId", totalPrice: "totalPrice", saleDate: "saleDate" },
    externalMaintenance: { storeId: "storeId", chargeAmount: "chargeAmount", completedDate: "completedDate", deliveredAt: "deliveredAt", paymentMethod: "paymentMethod", status: "status" },
    expenses: { storeId: "storeId", amountDinar: "amountDinar", expenseDate: "expenseDate" },
    supplierPayments: { id: "supplierPaymentId", supplierId: "supplierPaymentSupplierId", storeId: "storeId", paymentDate: "paymentDate", amountOriginal: "amountOriginal" },
    financialReversals: { storeId: "reversalStoreId", sourceType: "reversalSourceType", sourceId: "reversalSourceId" },
    debtPayments: { debtId: "debtId", amount: "amount", paymentDate: "paymentDate" },
    installmentPayments: { installmentId: "installmentId", amount: "amount", paymentDate: "paymentDate" },
    deliveryTransactions: { storeId: "storeId", amountDinar: "amountDinar", transactionType: "transactionType", transactionDate: "transactionDate" },
    returns: { storeId: "storeId", refundAmountDinar: "refundAmountDinar", returnDate: "returnDate", status: "status" },
    debts: { id: "id", storeId: "storeId", status: "status", createdAt: "createdAt", customerName: "customerName" },
    installments: { id: "id", storeId: "storeId", status: "status", createdAt: "createdAt", customerName: "customerName" },
    debtTransactions: { debtId: "debtId" },
    installmentTransactions: { installmentId: "installmentId" },
    suppliers: { id: "id", storeId: "storeId", name: "name" },
    deliveryCompanies: { storeId: "storeId", pendingBalanceDinar: "pendingBalanceDinar" },
    subscriptions: { storeId: "storeId" },
    auditLog: { id: "auditId", storeId: "auditStoreId", resource: "auditResource", action: "auditAction", resourceId: "auditResourceId" },
    cashRegisterTransactions: {
      storeId: "cashRegisterTransactions.storeId",
      transactionType: "cashRegisterTransactions.transactionType",
      direction: "cashRegisterTransactions.direction",
      amountIQD: "cashRegisterTransactions.amountIQD",
      createdAt: "cashRegisterTransactions.createdAt",
    },
  },
}));

vi.mock("drizzle-orm", () => ({
  eq: vi.fn((...args) => ({ type: "eq", args })),
  and: vi.fn((...args) => ({ type: "and", args })),
  desc: vi.fn((value) => ({ type: "desc", value })),
  sql: Object.assign(vi.fn((strings: TemplateStringsArray, ...values: any[]) => ({ strings: Array.from(strings), values })), { join: (values: any[]) => values, raw: (text: string) => ({ strings: [text], values: [] }) }),
  sum: vi.fn(), count: vi.fn(), gte: vi.fn(), lte: vi.fn(), lt: vi.fn(), like: vi.fn(), or: vi.fn(), inArray: vi.fn(),
}));

const { accountingRouter } = await import("./accountingRouter");

const ownerContext = {
  req: {} as any,
  res: {} as any,
  user: { userId: "owner-a", storeId: "store-a", role: "store_admin" as const, name: "مالك المتجر" },
};

function queue(...results: unknown[][]) {
  mocks.selectQueue.push(...results);
}

function cashRegisterCashFlowQueue(inflows: unknown[] = [], outflows: unknown[] = []) {
  // The report intentionally makes exactly these two aggregate queries: cash in and cash out.
  queue(inflows, outflows);
}

function cashFlowFilters(queryIndex: number): any[] {
  return ((mocks.whereCalls[queryIndex]?.[0] as any)?.args || []);
}

describe("accounting behavior for external maintenance delivery", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.selectQueue.length = 0;
    mocks.whereCalls.length = 0;
    transport = queuedStatementTransport(mocks.selectQueue);
    mocks.select.mockImplementation(selectChain);
  });

  it("reports cash-register maintenance collection while retaining cash-out totals and the caller's tenant scope", async () => {
    cashRegisterCashFlowQueue(
      [{ transactionType: "maintenance_collection", total: "25000", count: "1" }],
      [{ transactionType: "expense", total: "4000", count: "1" }],
    );
    const caller = accountingRouter.createCaller(ownerContext);

    await expect(caller.cashFlow({ dateFrom: "2026-09-01", dateTo: "2026-09-03" })).resolves.toMatchObject({
      source: "direct",
      totalIn: 25_000,
      totalOut: 4_000,
      netFlow: 21_000,
      inflows: [expect.objectContaining({ type: "maintenance_collection", total: 25_000, count: 1 })],
      outflows: [expect.objectContaining({ type: "expense", total: 4_000, count: 1 })],
    });

    // The two queries must both be restricted to the authenticated store; no report input can select another tenant.
    expect(mocks.select).toHaveBeenCalledTimes(2);
    expect(cashFlowFilters(0)).toEqual(expect.arrayContaining([
      { type: "eq", args: ["cashRegisterTransactions.storeId", "store-a"] },
      { type: "eq", args: ["cashRegisterTransactions.direction", "in"] },
    ]));
    expect(cashFlowFilters(1)).toEqual(expect.arrayContaining([
      { type: "eq", args: ["cashRegisterTransactions.storeId", "store-a"] },
      { type: "eq", args: ["cashRegisterTransactions.direction", "out"] },
    ]));
  });

  it("does not infer cash for a card or credit repair delivery when no drawer movement was recorded, while receivables retain credit", async () => {
    // Card and credit deliveries create no cash-register row; only an actual drawer movement may enter cash flow.
    cashRegisterCashFlowQueue();
    const caller = accountingRouter.createCaller(ownerContext);
    await expect(caller.cashFlow({ dateFrom: "2026-09-01", dateTo: "2026-09-03" })).resolves.toMatchObject({
      source: "direct",
      totalIn: 0,
      inflows: [],
    });

    queue(
      [{ id: "debt-maint-a", customerName: "عميل", totalAmount: "25000", remainingAmount: "25000", dueDate: null, currency: "IQD" }],
      [],
      [],
    );
    await expect(caller.receivables()).resolves.toMatchObject({
      debts: { total: 25_000, items: [expect.objectContaining({ id: "debt-maint-a", remaining: 25_000 })] },
      grandTotal: 25_000,
    });
  });

  // Business days turn at 21:00 UTC. Use independent, fixed expectations on
  // either side of Baghdad midnight, not the UTC date of the test runner.
  it.each([
    ["2026-12-16T20:59:59Z", "2026-12-16"],
    ["2026-12-16T21:00:00Z", "2026-12-17"],
  ])("classifies due balances by age and places the oldest balance first for collection at %s", async (instant, dueToday) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date(instant));
      queue(
        [{ id: "debt-old", customerName: "عميل متأخر", totalAmount: "50000", remainingAmount: "50000", dueDate: "2026-05-01", currency: "IQD" }],
        [{ id: "installment-current", customerName: "عميل قسط", totalPrice: "30000", remainingAmount: "30000", nextPaymentDate: dueToday, paidMonths: 1, numberOfMonths: 3 }],
        [],
      );
      const caller = accountingRouter.createCaller(ownerContext);
      const report = await caller.receivables();
      expect(report.aging).toMatchObject({ overdue_90_plus: 50_000, current: 30_000 });
      expect(report.collectionPriority[0]).toMatchObject({ id: "debt-old", daysOverdue: expect.any(Number), agingBucket: "overdue_90_plus" });
      expect(report.aging.overdue_1_30).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("builds an ascending customer ledger with an authoritative running balance", async () => {
    queue(
      [{ id: "debt-a", customerName: "عميل", totalAmount: "10000", paidAmount: "2500", remainingAmount: "7500", dueDate: "2026-10-01", currency: "IQD" }],
      [],
      [{ id: "debt-txn-a", debtId: "debt-a", type: "purchase", amount: "10000", description: "بيع آجل", transactionDate: "2026-09-01" }],
      [{ payment: { id: "debt-payment-a", debtId: "debt-a", amount: "2500", paymentDate: "2026-09-02", notes: "دفعة" }, debt: { id: "debt-a", currency: "IQD" } }],
    );
    const caller = accountingRouter.createCaller(ownerContext);
    const ledger = await caller.statements.customer({ customerName: "عميل" });
    expect(ledger.closingBalance).toBe(7_500);
    expect(ledger.entries).toEqual([
      expect.objectContaining({ type: "purchase", debit: 10_000, runningBalance: 10_000 }),
      expect.objectContaining({ type: "debt_payment", credit: 2_500, runningBalance: 7_500 }),
    ]);
    expect(ledger.auditStatus).toBe("matched");
    expect(mocks.selectQueue).toHaveLength(0);
  });

  it("builds a supplier ledger using purchase unit cost multiplied by quantity", async () => {
    queue(
      [{ id: "supplier-a", name: "مورد" }],
      [{ id: "purchase-a", purchaseDate: "2026-09-01", name: "بطارية", priceIQD: 10_000, quantity: 2, imei: null }],
      [{ id: "payment-a", paymentDate: "2026-09-02", paymentCurrency: "IQD", amountOriginal: "5000", exchangeRateAtPayment: "0", reference: "REC-1" }],
      [], // No payment reversals.
      [], // No dated purchase corrections.
      [], // No approved opening carry.
    );
    const caller = accountingRouter.createCaller(ownerContext);
    const ledger = await caller.statements.supplier({ supplierId: "supplier-a" });
    expect(ledger.closingBalance).toBe(15_000);
    expect(ledger.entries).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: "purchase", quantity: 2, debit: 20_000, runningBalance: 20_000 }),
      expect.objectContaining({ type: "payment", credit: 5_000, runningBalance: 15_000 }),
    ]));
  });
});
