import { beforeEach, describe, expect, it, vi } from "vitest";
import { queuedStatementTransport } from "./statementSqlTransport.mock";

const mocks = vi.hoisted(() => ({
  selectQueue: [] as unknown[][],
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  values: vi.fn(),
  set: vi.fn(),
  execute: vi.fn(),
  transaction: vi.fn(),
  cash: vi.fn(),
  journal: vi.fn(),
  periodGuard: vi.fn(),
  whereConditions: [] as unknown[],
  innerJoin: vi.fn(),
  eq: vi.fn((left, right) => ({ operator: "eq", left, right })),
  and: vi.fn((...conditions) => ({ operator: "and", conditions })),
  gte: vi.fn((left, right) => ({ operator: "gte", left, right })),
  lt: vi.fn((left, right) => ({ operator: "lt", left, right })),
}));

let transport: ReturnType<typeof queuedStatementTransport>;
function selectChain(): any {
  const chain: any = {};
  let table = "";
  chain.from = vi.fn((value: any) => { table = value?.__name ?? (value?.id === "supplierId" ? "suppliers" : "other"); return chain; });
  chain.innerJoin = vi.fn((...args) => {
    mocks.innerJoin(...args);
    return chain;
  });
  chain.where = vi.fn((condition) => {
    mocks.whereConditions.push(condition);
    return chain;
  });
  chain.groupBy = vi.fn(() => chain);
  chain.orderBy = vi.fn(() => chain);
  chain.limit = vi.fn(() => chain);
  chain.for = vi.fn(() => Promise.resolve(mocks.selectQueue.shift() || []));
  chain.then = (resolve: any, reject: any) => Promise.resolve().then(() => {
    const rows = transport.select(table) ?? mocks.selectQueue.shift() ?? [];
    transport.selected(table, rows);
    return rows;
  }).then(resolve, reject);
  return chain;
}

vi.mock("../drizzle/rem24opening", () => ({ supplierOpeningProofs: { __name: "xm_supplier_opening_proofs", storeId: "openingStoreId", supplierId: "openingSupplierId" } }));
vi.mock("./db", () => ({
  db: {
    select: mocks.select,
    insert: mocks.insert,
    update: mocks.update,
    execute: mocks.execute,
    transaction: mocks.transaction,
  },
  schema: {
    debts: { id: "debtId", storeId: "debtStoreId", totalAmount: "totalAmount", paidAmount: "paidAmount", remainingAmount: "remainingAmount", status: "debtStatus", updatedAt: "updatedAt", createdAt: "debtCreatedAt" },
    debtPayments: { id: "debtPaymentId", debtId: "debtPaymentDebtId", createdAt: "debtPaymentCreatedAt" },
    debtTransactions: { debtId: "debtTransactionDebtId", createdAt: "debtTransactionCreatedAt" },
    cashRegisterTransactions: { storeId: "cashStoreId", direction: "cashDirection", createdAt: "cashCreatedAt", transactionType: "cashTransactionType", amountIQD: "cashAmountIQD" },
    suppliers: { id: "supplierId", storeId: "supplierStoreId", name: "supplierName" },
    financialReversals: { storeId: "reversalStoreId", sourceType: "reversalSourceType", sourceId: "reversalSourceId" },
    auditLog: { id: "auditId", storeId: "auditStoreId", resource: "auditResource", action: "auditAction", resourceId: "auditResourceId" },
  },
  queryCache: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined) },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
}));

vi.mock("drizzle-orm", () => ({
  eq: mocks.eq,
  and: mocks.and,
  gte: mocks.gte,
  lt: mocks.lt,
  lte: vi.fn(),
  desc: vi.fn(),
  between: vi.fn(),
  sum: vi.fn(),
  count: vi.fn(() => "count"),
  inArray: vi.fn(),
  sql: Object.assign(
    vi.fn((strings: TemplateStringsArray, ...values: any[]) => ({ strings: Array.from(strings), values })),
    { join: (values: any[]) => values, raw: (text: string) => ({ strings: [text], values: [] }) },
  ),
}));
vi.mock("./accountingPeriodGuard", () => ({ assertAccountingPeriodOpen: mocks.periodGuard }));
vi.mock("./financePostingService", () => ({ addCashTransaction: mocks.cash, addJournalEntry: mocks.journal, requireCashTransaction: async ({ closedMessage, ...params }: any) => { const result = await (mocks.cash as any)(params); if (!result) { const { TRPCError } = await import("@trpc/server"); throw new TRPCError({ code: "PRECONDITION_FAILED", message: closedMessage || "القاصة مغلقة" }); } return result; } }));

const { debtRouter } = await import("./debtRouter");
const { accountingRouter } = await import("./accountingRouter");

const context = {
  req: {} as any,
  res: {} as any,
  user: { userId: "owner-a", storeId: "store-a", role: "store_admin" as const, name: "مالك" },
};
const tx = {
  select: mocks.select,
  insert: mocks.insert,
  update: mocks.update,
  execute: mocks.execute,
};

function queue(...rows: unknown[][]) {
  mocks.selectQueue.push(...rows);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.selectQueue.length = 0;
  mocks.whereConditions.length = 0;
  transport = queuedStatementTransport(mocks.selectQueue);
  mocks.select.mockImplementation(selectChain);
  mocks.values.mockResolvedValue({});
  mocks.insert.mockImplementation(() => ({ values: mocks.values }));
  mocks.set.mockReturnValue({ where: vi.fn().mockResolvedValue({}) });
  mocks.update.mockImplementation(() => ({ set: mocks.set }));
  mocks.execute.mockImplementation(transport.execute);
  mocks.transaction.mockImplementation(async (callback: any) => callback(tx));
  mocks.periodGuard.mockResolvedValue(undefined);
  mocks.cash.mockResolvedValue({ id: "cash-1" });
  mocks.journal.mockResolvedValue({ id: "journal-1" });
});

describe("finance audit remediations", () => {
  it("rejects a cash debt collection without an open cash session before journal posting", async () => {
    mocks.cash.mockResolvedValue(null);
    queue([{ id: "debt-a", storeId: "store-a", customerName: "عميل", currency: "IQD", totalAmount: "100", paidAmount: "0" }]);

    await expect(debtRouter.createCaller(context).recordPayment({
      debtId: "debt-a",
      amount: 25,
      paymentDate: "2026-10-02",
      paymentMethod: "cash",
    })).rejects.toMatchObject({ code: "CONFLICT" });

    expect(mocks.cash).toHaveBeenCalledWith(expect.objectContaining({
      storeId: "store-a",
      transactionType: "debt_collection",
      direction: "in",
      executor: tx,
    }));
    expect(mocks.journal).not.toHaveBeenCalled();
  });

  it("scopes sale-profit items through the owning sale's server-authoritative store", async () => {
    queue([]);

    await expect(accountingRouter.createCaller(context).reports.saleProfit({ saleId: "sale-other-store" })).resolves.toEqual([]);

    expect(mocks.innerJoin).toHaveBeenCalledTimes(1);
    expect(mocks.whereConditions[0]).toEqual(expect.objectContaining({
      operator: "and",
      conditions: expect.arrayContaining([
        expect.objectContaining({ operator: "eq", left: expect.anything(), right: "sale-other-store" }),
        expect.objectContaining({ operator: "eq", left: expect.anything(), right: "store-a" }),
      ]),
    }));
  });

  it("derives IQD cash flow only from tenant-scoped cash-register movements in a Baghdad business-day interval", async () => {
    queue(
      [{ transactionType: "debt_collection", total: "25000", count: "1" }],
      [{ transactionType: "expense", total: "5000", count: "1" }],
    );

    await expect(accountingRouter.createCaller(context).cashFlow({ dateFrom: "2026-09-30", dateTo: "2026-09-30" })).resolves.toMatchObject({
      source: "direct",
      inflows: [{ type: "debt_collection", total: 25_000, count: 1 }],
      outflows: [{ type: "expense", total: 5_000, count: 1 }],
      totalIn: 25_000,
      totalOut: 5_000,
      netFlow: 20_000,
    });

    expect(mocks.select).toHaveBeenCalledTimes(2);
    expect(mocks.eq).toHaveBeenCalledWith("cashStoreId", "store-a");
    // Business day 2026-09-30 in Baghdad (UTC+03:00) starts at 21:00 UTC the previous evening.
    expect(mocks.gte).toHaveBeenCalledWith("cashCreatedAt", new Date("2026-09-29T21:00:00.000Z"));
    expect(mocks.lt).toHaveBeenCalledWith("cashCreatedAt", new Date("2026-09-30T21:00:00.000Z"));
  });

  it("reports supplier closing balance through dateTo while exposing the current balance separately", async () => {
    queue(
      [{ id: "supplier-a", name: "مورد" }],
      [
        { id: "purchase-before", purchaseDate: "2026-08-31", name: "هاتف", priceIQD: 100_000, quantity: 1, imei: null },
        { id: "purchase-after", purchaseDate: "2026-10-01", name: "هاتف", priceIQD: 200_000, quantity: 1, imei: null },
      ],
      [{ id: "payment-in-range", paymentDate: "2026-09-15", paymentCurrency: "IQD", amountOriginal: "25000", exchangeRateAtPayment: "0", reference: "REC-1" }],
      [], // No payment reversals.
      [], // No dated purchase corrections.
      [], // No approved opening carry.
    );

    await expect(accountingRouter.createCaller(context).statements.supplier({
      supplierId: "supplier-a",
      dateFrom: "2026-09-01",
      dateTo: "2026-09-30",
    })).resolves.toMatchObject({
      entries: [expect.objectContaining({ id: "payment-payment-in-range", runningBalance: 75_000 })],
      closingBalance: 75_000,
      currentBalance: 275_000,
    });
  });

  it("dates purchase corrections independently of the original principal and excludes later corrections from closing", async () => {
    const original = Object.freeze({ id: "purchase-a", storeId: "store-a", supplierId: "supplier-a", purchaseDate: "2026-08-20",
      purchaseCurrency: "IQD", priceOriginal: "100000", priceIQD: 100_000, quantity: 1, name: "هاتف", imei: null });
    const corrections = [
      ["correction-before", "2026-08-31", 1, 10_000, 100_000, 110_000],
      ["correction-in-range", "2026-09-15", 2, 20_000, 110_000, 130_000],
      ["correction-after", "2026-10-01", 3, 30_000, 130_000, 160_000],
    ].map(([id, effectiveDate, sequence, delta, before, after]) => ({ id, storeId: "store-a", resourceId: "purchase-a",
      details: JSON.stringify({ version: 2, storeId: "store-a", purchaseId: "purchase-a", supplierId: "supplier-a",
        effectiveDate, reason: "تصحيح فاتورة المورد", sequence, currency: "IQD", delta,
        before: { ...original, priceOriginal: String(before), priceIQD: before },
        after: { ...original, priceOriginal: String(after), priceIQD: after },
        inventoryPolicy: "remaining_stock_only", historicalSaleCostRecalculated: false }) }));
    queue([{ id: "supplier-a", name: "مورد" }], [original], [], [], corrections, []);

    const result = await accountingRouter.createCaller(context).statements.supplier({ supplierId: "supplier-a", dateFrom: "2026-09-01", dateTo: "2026-09-30" });
    expect(result).toMatchObject({ openingBalance: 110_000, closingBalance: 130_000, currentBalance: 160_000 });
    expect(result.entries).toEqual([expect.objectContaining({ type: "purchase_correction", date: "2026-09-15", debit: 20_000, credit: 0, runningBalance: 130_000 })]);
    expect(original).toMatchObject({ priceOriginal: "100000", priceIQD: 100_000, purchaseDate: "2026-08-20" });
    expect(mocks.selectQueue).toHaveLength(0);
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.cash).not.toHaveBeenCalled();
    expect(mocks.journal).not.toHaveBeenCalled();
  });
});
