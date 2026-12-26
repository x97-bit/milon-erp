import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ queue: [] as unknown[][], locks: [] as string[], select: vi.fn(), insert: vi.fn(), values: vi.fn(), update: vi.fn(), set: vi.fn(), cash: vi.fn(), journal: vi.fn() }));
function chain(): any {
  const result: any = {};
  result.from = vi.fn(() => result); result.where = vi.fn(() => result); result.orderBy = vi.fn(() => result);
  result.for = vi.fn((mode: string) => { mocks.locks.push(mode); return Promise.resolve(mocks.queue.shift() || []); });
  // Keep the query builder alive for `limit(1).for("update")`; awaiting a
  // limited nonlocking query is handled by the thenable below.
  result.limit = vi.fn(() => result);
  result.then = (resolve: any, reject: any) => Promise.resolve(mocks.queue.shift() || []).then(resolve, reject);
  return result;
}
vi.mock("./db", async () => ({
  db: { select: mocks.select, insert: mocks.insert, update: mocks.update, transaction: vi.fn(async (callback: any) => callback({ select: mocks.select, insert: mocks.insert, update: mocks.update })) },
  queryCache: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined) }, CACHE_TTL: { SUBSCRIPTION: 60_000 },
  schema: await import("../drizzle/schema"),
}));
vi.mock("./accountingPeriodGuard", () => ({ assertAccountingPeriodOpen: vi.fn(async () => undefined), parseCanonicalBusinessDate: (value: string) => value }));
vi.mock("./financePostingService", () => ({ addCashTransaction: mocks.cash, addJournalEntry: mocks.journal, requireCashTransaction: async ({ closedMessage, ...params }: any) => { const result = await (mocks.cash as any)(params); if (!result) { const { TRPCError } = await import("@trpc/server"); throw new TRPCError({ code: "PRECONDITION_FAILED", message: closedMessage || "القاصة مغلقة" }); } return result; } }));
const { hrRouter } = await import("./hrRouter");
const context = { req: {} as any, res: {} as any, user: { userId: "owner-a", storeId: "store-a", role: "store_admin" as const, name: "مالك" } };
function queue(...values: unknown[][]) { mocks.queue.push(...values); }

const confirmedPayroll = (overrides: Record<string, unknown> = {}) => ({
  id: "payroll-a", storeId: "store-a", employeeId: "employee-a", status: "confirmed",
  netSalary: 100_000, currency: "IQD", month: 9, year: 2026,
  baseSalary: 100_000, overtimePay: 0, bonuses: 0, deductions: 0, advancesDeducted: 0,
  calculationSnapshot: null,
  ...overrides,
});

/** Store → employee → payroll → accepted timeline/correction source reads. */
function queueFinalization(payroll: Record<string, unknown>, punches: unknown[][] = [[]], corrections: unknown[][] = [[]]) {
  queue(
    [{ id: "store-a" }],
    [{ employeeId: "employee-a" }],
    [{ id: "employee-a" }],
    [payroll],
    ...punches,
    ...corrections,
  );
}

describe("payroll payment traceability", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-11-25T10:00:00Z"));
    vi.clearAllMocks(); mocks.queue.length = 0; mocks.locks.length = 0; mocks.select.mockImplementation(chain);
    mocks.values.mockResolvedValue({}); mocks.insert.mockImplementation(() => ({ values: mocks.values }));
    mocks.set.mockReturnValue({ where: vi.fn().mockResolvedValue({ affectedRows: 1 }) }); mocks.update.mockImplementation(() => ({ set: mocks.set }));
    mocks.cash.mockResolvedValue({ id: "cash-payroll" }); mocks.journal.mockResolvedValue({ id: "journal-payroll" });
  });
  afterEach(() => vi.useRealTimers());

  it("refuses payment of a draft payroll before any cash or journal effect", async () => {
    queueFinalization({ ...confirmedPayroll(), status: "draft" });
    const caller = hrRouter.createCaller(context);
    await expect(caller.payroll.markPaid({ ids: ["payroll-a"], paymentMethod: "cash" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.cash).not.toHaveBeenCalled(); expect(mocks.journal).not.toHaveBeenCalled();
    expect(mocks.locks).toEqual(["update", "update", "update"]);
  });

  it("rejects incomplete entitlement evidence instead of treating a net-only fixture as valid payroll", async () => {
    queueFinalization(confirmedPayroll({ baseSalary: undefined }));
    await expect(hrRouter.createCaller(context).payroll.markPaid({ ids: ["payroll-a"], paymentMethod: "cash" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(mocks.cash).not.toHaveBeenCalled();
    expect(mocks.journal).not.toHaveBeenCalled();
    expect(mocks.values).not.toHaveBeenCalled();
    expect(mocks.set).not.toHaveBeenCalled();
    expect(mocks.locks).toEqual(["update", "update", "update"]);
  });

  it("pays a confirmed payroll with linked cash and journal records", async () => {
    queueFinalization(confirmedPayroll());
    queue([{ id: "employee-a", name: "موظف" }]);
    const caller = hrRouter.createCaller(context);
    await expect(caller.payroll.markPaid({ ids: ["payroll-a"], paymentMethod: "cash" })).resolves.toMatchObject({ success: true, count: 1 });
    expect(mocks.cash).toHaveBeenCalledWith(expect.objectContaining({ transactionType: "payroll_payment", direction: "out", amountIQD: 100_000, referenceType: "payroll", referenceId: "payroll-a" }));
    expect(mocks.journal).toHaveBeenCalledWith(expect.objectContaining({ entryType: "payroll_payment", creditAmountIQD: 100_000, referenceType: "payroll", referenceId: "payroll-a" }));
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ status: "paid", cashTransactionId: "cash-payroll", journalEntryId: "journal-payroll" }));
    expect(mocks.locks).toEqual(["update", "update", "update", "update", "update"]);
    expect(mocks.values).toHaveBeenCalledTimes(1);
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ storeId: "store-a", payrollId: "payroll-a", paymentEventId: "payroll-a:journal-payroll", kind: "payment", effectiveDate: "2026-11-25", currency: "IQD", amount: 100_000, advancesDeducted: 0, journalEntryId: "journal-payroll" }));
  });

  it("requires and records a bank transfer reference without creating a cash-register movement", async () => {
    const caller = hrRouter.createCaller(context);
    await expect(caller.payroll.markPaid({ ids: ["payroll-a"], paymentMethod: "bank_transfer" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mocks.cash).not.toHaveBeenCalled();

    queueFinalization(confirmedPayroll());
    queue([{ id: "employee-a", name: "موظف" }]);
    await expect(caller.payroll.markPaid({ ids: ["payroll-a"], paymentMethod: "bank_transfer", paymentReference: "TRX-202609-01" })).resolves.toMatchObject({ success: true });
    expect(mocks.cash).not.toHaveBeenCalled();
    expect(mocks.journal).toHaveBeenCalledWith(expect.objectContaining({ description: expect.stringContaining("TRX-202609-01") }));
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ paymentReference: "TRX-202609-01", cashTransactionId: null }));
    expect(mocks.locks).toEqual(["update", "update", "update", "update", "update"]);
  });

  it("blocks an actual final accepted IN before cash or journal effects without relying on payroll evidence metadata", async () => {
    queueFinalization(
      confirmedPayroll({ month: 10, year: 2026, calculationSnapshot: null }),
      [[{ id: "in-0900", workDate: "2026-10-11", kind: "in", serverTime: 1 }]],
      [[]],
    );
    const caller = hrRouter.createCaller(context);
    await expect(caller.payroll.markPaid({ ids: ["payroll-a"], paymentMethod: "cash" })).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
      message: expect.stringContaining("انصراف غير مسجل"),
    });
    expect(mocks.cash).not.toHaveBeenCalled();
    expect(mocks.journal).not.toHaveBeenCalled();
    expect(mocks.locks).toEqual(["update", "update", "update", "update", "update"]);
  });

  it("reverses a paid payroll without deleting its source record and returns it to confirmed", async () => {
    vi.setSystemTime(new Date("2026-09-05T10:00:00Z"));
    queue(
      [{ id: "store-a" }],
      [confirmedPayroll({ status: "paid", paidAt: new Date("2026-09-01T10:00:00Z"), cashTransactionId: "cash-original", journalEntryId: "journal-original" })],
      [],
      [{ id: "employee-a", storeId: "store-a", name: "موظف" }],
      [], // No immutable cost event yet: snapshot the linked legacy paid event.
    );
    const caller = hrRouter.createCaller(context);
    await expect(caller.payroll.voidPayment({ id: "payroll-a", reason: "تحويل مزدوج", reversalDate: "2026-09-05" })).resolves.toMatchObject({ success: true, reversalCashTransactionId: "cash-payroll", reversalJournalEntryId: "journal-payroll" });
    expect(mocks.cash).toHaveBeenCalledWith(expect.objectContaining({ transactionType: "payroll_payment_reversal", direction: "in", amountIQD: 100_000, referenceType: "financial_reversal" }));
    expect(mocks.journal).toHaveBeenCalledWith(expect.objectContaining({ entryType: "payroll_payment_reversal", debitAmountIQD: 100_000, referenceType: "financial_reversal" }));
    expect(mocks.set).toHaveBeenCalledWith(expect.objectContaining({ status: "confirmed", cashTransactionId: null, journalEntryId: null }));
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ sourceType: "payroll_payment", sourceId: "payroll-a:journal-original" /* HRP-07: payroll id + paid journal event */, sourceCashTransactionId: "cash-original", sourceJournalEntryId: "journal-original" }));
    expect(mocks.values).toHaveBeenCalledTimes(3);
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ payrollId: "payroll-a", paymentEventId: "payroll-a:journal-original", kind: "payment", effectiveDate: "2026-09-01", amount: 100_000, journalEntryId: "journal-original" }));
    expect(mocks.values).toHaveBeenCalledWith(expect.objectContaining({ payrollId: "payroll-a", paymentEventId: "payroll-a:journal-original", kind: "reversal", effectiveDate: "2026-09-05", amount: -100_000, journalEntryId: "journal-payroll" }));
    expect(mocks.locks).toEqual(["update", "update", "update"]);
  });
});
