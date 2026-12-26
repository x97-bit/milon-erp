import { beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "../drizzle/schema";

const mocks = vi.hoisted(() => ({ queue: [] as unknown[][], select: vi.fn(), insert: vi.fn(), update: vi.fn(), values: vi.fn(), set: vi.fn(), cash: vi.fn(), journal: vi.fn(), lock: vi.fn() }));
function chain(): any {
  const result: any = {};
  let table: unknown;
  result.from = vi.fn((value: unknown) => { table = value; return result; });
  result.where = vi.fn(() => result); result.orderBy = vi.fn(() => result);
  result.limit = vi.fn(() => result);
  result.for = vi.fn((mode: string) => { mocks.lock(table, mode); return result; });
  result.then = (resolve: any, reject: any) => Promise.resolve(table === schema.stores ? [{ id: "store-a" }] : mocks.queue.shift() || []).then(resolve, reject);
  return result;
}

vi.mock("./db", async () => ({
  db: { select: mocks.select, insert: mocks.insert, update: mocks.update, transaction: vi.fn(async (callback: any) => callback({ select: mocks.select, insert: mocks.insert, update: mocks.update })) },
  schema: await import("../drizzle/schema"),
  queryCache: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined) }, CACHE_TTL: { SUBSCRIPTION: 60_000 },
}));
vi.mock("./accountingPeriodGuard", async (importOriginal) => ({ ...await importOriginal<typeof import("./accountingPeriodGuard")>(), assertAccountingPeriodOpen: vi.fn(async () => undefined) }));
vi.mock("./financePostingService", () => ({ addCashTransaction: mocks.cash, addJournalEntry: mocks.journal, requireCashTransaction: async ({ closedMessage, ...params }: any) => { const result = await (mocks.cash as any)(params); if (!result) { const { TRPCError } = await import("@trpc/server"); throw new TRPCError({ code: "PRECONDITION_FAILED", message: closedMessage || "القاصة مغلقة" }); } return result; } }));
vi.mock("./middleware/auditTrail", () => ({ auditPurchaseCreate: (opts: any) => opts.next(), auditPurchaseDelete: (opts: any) => opts.next() }));

const { supplierPaymentsRouter } = await import("./supplierRouter");
const context = { req: {} as any, res: {} as any, user: { userId: "owner-a", storeId: "store-a", role: "store_admin" as const, name: "مالك" } };
const queue = (...items: unknown[][]) => mocks.queue.push(...items);

describe("supplier payment atomic workflow", () => {
  beforeEach(() => {
    vi.clearAllMocks(); mocks.queue.length = 0; mocks.select.mockImplementation(chain);
    mocks.values.mockResolvedValue({}); mocks.insert.mockImplementation(() => ({ values: mocks.values }));
    mocks.set.mockReturnValue({ where: vi.fn().mockResolvedValue([{ affectedRows: 1 }]) }); mocks.update.mockImplementation(() => ({ set: mocks.set }));
    mocks.cash.mockResolvedValue({ id: "cash-supplier" }); mocks.journal.mockResolvedValue({ id: "journal-supplier" });
  });

  it("rejects a supplier outside the caller store before any financial effect", async () => {
    queue([]);
    await expect(supplierPaymentsRouter.createCaller(context).create({ supplierId: "foreign", paymentDate: "2026-09-04", paymentCurrency: "IQD", amountOriginal: 10_000, paymentMethod: "cash" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(mocks.values).not.toHaveBeenCalled(); expect(mocks.cash).not.toHaveBeenCalled(); expect(mocks.journal).not.toHaveBeenCalled();
  });

  it("rejects an overpayment before changing balance, cash, journal, or statement", async () => {
    queue([{ id: "supplier-a", storeId: "store-a", name: "مورد", balanceIQD: 5_000 }]);
    await expect(supplierPaymentsRouter.createCaller(context).create({ supplierId: "supplier-a", paymentDate: "2026-09-04", paymentCurrency: "IQD", amountOriginal: 5_001, paymentMethod: "cash" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.set).not.toHaveBeenCalled(); expect(mocks.values).not.toHaveBeenCalled(); expect(mocks.cash).not.toHaveBeenCalled();
  });

  it("records a cash payment with store scope and linked cash and journal references", async () => {
    queue([{ id: "supplier-a", storeId: "store-a", name: "مورد", balanceIQD: 25_000 }]);
    await expect(supplierPaymentsRouter.createCaller(context).create({ supplierId: "supplier-a", paymentDate: "2026-09-04", paymentCurrency: "IQD", amountOriginal: 10_000, paymentMethod: "cash" })).resolves.toMatchObject({ cashTransactionId: "cash-supplier", journalEntryId: "journal-supplier", remainingBalance: 15_000 });
    expect(mocks.cash).toHaveBeenCalledWith(expect.objectContaining({ transactionType: "supplier_payment", direction: "out", referenceType: "supplier_payment", executor: expect.anything() }));
    expect(mocks.journal).toHaveBeenCalledWith(expect.objectContaining({ entryType: "supplier_payment", creditAmountIQD: 10_000, referenceType: "supplier_payment", executor: expect.anything() }));
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ storeId: "store-a", supplierId: "supplier-a", cashTransactionId: "cash-supplier", journalEntryId: "journal-supplier" }));
  });

  it("requires a transfer reference and avoids a cash movement for a bank transfer", async () => {
    await expect(supplierPaymentsRouter.createCaller(context).create({ supplierId: "supplier-a", paymentDate: "2026-09-04", paymentCurrency: "USD", amountOriginal: 10, paymentMethod: "bank_transfer" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    queue([{ id: "supplier-a", storeId: "store-a", name: "مورد", balanceUSD: "100" }]);
    await expect(supplierPaymentsRouter.createCaller(context).create({ supplierId: "supplier-a", paymentDate: "2026-09-04", paymentCurrency: "USD", amountOriginal: 10, paymentMethod: "bank_transfer", reference: "TRX-001" })).resolves.toMatchObject({ cashTransactionId: null, remainingBalance: 90 });
    expect(mocks.cash).not.toHaveBeenCalled();
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ reference: "TRX-001", cashTransactionId: null, journalEntryId: "journal-supplier" }));
  });

  it("reverses an approved cash payment instead of deleting its source event", async () => {
    queue(
      [{ id: "payment-a", storeId: "store-a", supplierId: "supplier-a", paymentCurrency: "IQD", amountOriginal: "10000", cashTransactionId: "cash-original", journalEntryId: "journal-original" }],
      [],
      [{ id: "supplier-a", storeId: "store-a", name: "مورد", balanceIQD: 15_000 }],
    );
    await expect(supplierPaymentsRouter.createCaller(context).void({ id: "payment-a", reason: "تسجيل مكرر", reversalDate: "2026-09-05" })).resolves.toMatchObject({ success: true, reversalCashTransactionId: "cash-supplier", reversalJournalEntryId: "journal-supplier" });
    expect(mocks.lock).toHaveBeenCalledWith(schema.stores, "update");
    expect(mocks.lock.mock.invocationCallOrder[0]).toBeLessThan(mocks.cash.mock.invocationCallOrder[0]);
    expect(mocks.cash).toHaveBeenCalledWith(expect.objectContaining({ transactionType: "supplier_payment_reversal", direction: "in", referenceType: "financial_reversal", executor: expect.anything() }));
    expect(mocks.journal).toHaveBeenCalledWith(expect.objectContaining({ entryType: "supplier_payment_reversal", debitAmountIQD: 10_000, referenceType: "financial_reversal", executor: expect.anything() }));
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ storeId: "store-a", sourceType: "supplier_payment", sourceId: "payment-a", sourceCashTransactionId: "cash-original", sourceJournalEntryId: "journal-original" }));
  });

  it("rejects a duplicate reversal under the store lock before any new financial effect", async () => {
    queue(
      [{ id: "payment-a", storeId: "store-a", supplierId: "supplier-a", paymentCurrency: "IQD", amountOriginal: "10000", cashTransactionId: "cash-original", journalEntryId: "journal-original" }],
      [{ id: "already-reversed" }],
    );
    await expect(supplierPaymentsRouter.createCaller(context).void({ id: "payment-a", reason: "تسجيل مكرر", reversalDate: "2026-09-05" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mocks.lock).toHaveBeenCalledWith(schema.stores, "update");
    expect(mocks.values).not.toHaveBeenCalled();
    expect(mocks.set).not.toHaveBeenCalled();
    expect(mocks.cash).not.toHaveBeenCalled();
    expect(mocks.journal).not.toHaveBeenCalled();
  });

  it("rejects a cash reversal when the till is closed without writing a reversal or changing supplier balance", async () => {
    queue(
      [{ id: "payment-a", storeId: "store-a", supplierId: "supplier-a", paymentCurrency: "IQD", amountOriginal: "10000", cashTransactionId: "cash-original", journalEntryId: "journal-original" }],
      [],
      [{ id: "supplier-a", storeId: "store-a", name: "مورد", balanceIQD: 15_000 }],
    );
    mocks.cash.mockResolvedValueOnce(null);
    await expect(supplierPaymentsRouter.createCaller(context).void({ id: "payment-a", reason: "تسجيل مكرر", reversalDate: "2026-09-05" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(mocks.values).not.toHaveBeenCalled();
    expect(mocks.set).not.toHaveBeenCalled();
    expect(mocks.journal).not.toHaveBeenCalled();
  });

  it("rejects direct deletion so an approved payment keeps its audit trail", async () => {
    await expect(supplierPaymentsRouter.createCaller(context).delete("payment-a")).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});
