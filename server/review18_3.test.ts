import { beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  contract: {} as Record<string, any>,
  payments: [] as Record<string, any>[],
  updates: [] as Record<string, any>[],
  tx: {} as any,
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  transaction: vi.fn(),
  cash: vi.fn(),
  journal: vi.fn(),
  period: vi.fn(),
  lock: vi.fn(),
  eq: vi.fn((left: unknown, right: unknown) => ({ left, right })),
  and: vi.fn((...clauses: unknown[]) => ({ clauses })),
}));

vi.mock("drizzle-orm", async importOriginal => ({
  ...await importOriginal<typeof import("drizzle-orm")>(),
  eq: fixture.eq,
  and: fixture.and,
}));
vi.mock("./db", async () => ({
  schema: await import("../drizzle/schema"),
  db: {
    select: fixture.select,
    insert: fixture.insert,
    update: fixture.update,
    transaction: fixture.transaction,
  },
  queryCache: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined) },
  CACHE_TTL: { SUBSCRIPTION: 60000 },
}));
vi.mock("./financePostingService", () => ({
  addCashTransaction: fixture.cash,
  addJournalEntry: fixture.journal,
}));
vi.mock("./accountingPeriodGuard", () => ({ assertAccountingPeriodOpen: fixture.period }));

// Keep the actual protectedProcedure, permission middleware, validation,
// currency conversion, date helper and receipt posting; only I/O is mocked.
const { installmentsInlineRouter } = await import("./installmentsInlineRouter");
const schema = await import("../drizzle/schema");
const context = {
  req: {} as any,
  res: {} as any,
  user: { userId: "review18-owner", storeId: "review18-store", role: "store_admin" as const, name: "مالك الاختبار" },
};
const caller = installmentsInlineRouter.createCaller(context);

function selectChain(): any {
  let table: unknown;
  let condition: any;
  const chain: any = {
    from: vi.fn((value: unknown) => { table = value; return chain; }),
    where: vi.fn((value: unknown) => { condition = value; return chain; }),
    limit: vi.fn(() => chain),
    for: fixture.lock.mockImplementation(() => chain),
    then: (resolve: any, reject: any) => {
      const clauses = condition?.clauses || [];
      const owned = clauses.some((clause: any) => clause.left === schema.installments.storeId && clause.right === fixture.contract.storeId);
      const identified = clauses.some((clause: any) => clause.left === schema.installments.id && clause.right === fixture.contract.id);
      const rows = table === schema.installments && owned && identified ? [{ ...fixture.contract }] : [];
      return Promise.resolve(rows).then(resolve, reject);
    },
  };
  return chain;
}

async function pay(amount: number, paymentDate = "2026-12-15", paymentMethod: "cash" | "card" | "transfer" = "card") {
  return caller.addPayment({ installmentId: fixture.contract.id, amount, paymentDate, paymentMethod });
}
function lastUpdate() { return fixture.updates.at(-1)!; }
function lastPayment() { return fixture.payments.at(-1)!; }

beforeEach(() => {
  vi.clearAllMocks();
  fixture.contract = {
    id: "review18-contract", storeId: "review18-store", customerName: "عميل اختبار",
    currency: "IQD", status: "active", totalPrice: "110000", downPayment: "10000",
    monthlyPayment: "25000", numberOfMonths: 4, paidAmount: "10000", remainingAmount: "100000",
    paidMonths: 0, startDate: "2026-01-31", nextPaymentDate: "2026-02-28",
  };
  fixture.payments = [];
  fixture.updates = [];
  fixture.select.mockImplementation(selectChain);
  fixture.insert.mockImplementation((table: unknown) => ({ values: async (value: Record<string, any>) => {
    expect(table).toBe(schema.installmentPayments);
    fixture.payments.push(value);
  } }));
  fixture.update.mockImplementation((table: unknown) => ({ set: (value: Record<string, any>) => ({ where: async () => {
    expect(table).toBe(schema.installments);
    fixture.updates.push(value);
    Object.assign(fixture.contract, value);
  } }) }));
  fixture.tx = { select: fixture.select, insert: fixture.insert, update: fixture.update };
  fixture.transaction.mockImplementation(async (callback: any) => {
    const snapshot = { ...fixture.contract };
    const paymentCount = fixture.payments.length;
    try { return await callback(fixture.tx); }
    catch (error) { fixture.contract = snapshot; fixture.payments.length = paymentCount; throw error; }
  });
  fixture.period.mockResolvedValue(undefined);
  fixture.cash.mockResolvedValue({ id: "review18-cash" });
  fixture.journal.mockResolvedValue({ id: "review18-journal" });
});

describe("review18 #3: completed months from exact collections, not receipts", () => {
  it("keeps one due month across partial receipts, corrects the old counter, and never labels them down payments", async () => {
    fixture.contract.paidMonths = 3; // Legacy receipt-count corruption.
    await pay(10000);
    expect(lastUpdate()).toMatchObject({ paidMonths: 0, nextPaymentDate: "2026-02-28", paidAmount: "20000", remainingAmount: "90000" });
    expect(lastPayment().monthNumber).toBe(1);
    await pay(14999, "2026-12-16");
    expect(lastUpdate()).toMatchObject({ paidMonths: 0, nextPaymentDate: "2026-02-28" });
    await pay(1, "2026-12-17");
    expect(lastUpdate()).toMatchObject({ paidMonths: 1, nextPaymentDate: "2026-03-31", paidAmount: "35000" });
    expect(fixture.payments.map(row => row.monthNumber)).toEqual([1, 1, 1]);
    expect(fixture.lock).toHaveBeenCalledWith("update");
    expect(fixture.period).toHaveBeenLastCalledWith(expect.objectContaining({ effectiveDate: "2026-12-17", executor: fixture.tx }));
  });

  it("counts several completed months in one receipt and anchors the due date to the original day", async () => {
    await pay(50000, "2026-02-02");
    expect(lastUpdate()).toMatchObject({ paidMonths: 2, nextPaymentDate: "2026-04-30" });
    await pay(25000, "2026-02-03");
    expect(lastUpdate()).toMatchObject({ paidMonths: 3, nextPaymentDate: "2026-05-31" });
    expect(lastPayment().monthNumber).toBe(3);
  });

  it.each(["مرتبط بفاتورة POS-TEST", "عقد يدوي"])("excludes the already posted down payment for %s", async notes => {
    fixture.contract.notes = notes;
    fixture.contract.downPayment = "60000";
    fixture.contract.paidAmount = "60000";
    fixture.contract.totalPrice = "160000";
    await pay(10000);
    expect(lastUpdate()).toMatchObject({ paidMonths: 0, nextPaymentDate: "2026-02-28" });
    expect(fixture.payments).toHaveLength(1);
    expect(lastPayment()).toMatchObject({ amount: "10000", monthNumber: 1 });
  });

  it("does not count a return/discount reduction as paid months or recompute the agreed monthly payment", async () => {
    Object.assign(fixture.contract, { totalPrice: "60000", paidAmount: "20000", remainingAmount: "40000", paidMonths: 2, notes: "تسوية مرتجع" });
    await pay(10000);
    expect(lastUpdate()).toMatchObject({ paidMonths: 0, nextPaymentDate: "2026-02-28", remainingAmount: "30000" });
    expect(fixture.contract.monthlyPayment).toBe("25000");
    await pay(30000);
    expect(lastUpdate()).toMatchObject({ paidMonths: 4, nextPaymentDate: null, status: "completed", remainingAmount: "0" });
  });

  it("finishes the exact rounded USD remainder and posts USD only without cash", async () => {
    Object.assign(fixture.contract, { currency: "USD", totalPrice: "100.00", downPayment: "0.00", monthlyPayment: "33.34", numberOfMonths: 3, paidAmount: "66.68", remainingAmount: "33.32", paidMonths: 2 });
    await pay(33.31);
    expect(lastUpdate()).toMatchObject({ paidMonths: 2, paidAmount: "99.99", remainingAmount: "0.01", nextPaymentDate: "2026-04-30" });
    await pay(0.01, "2026-12-16", "transfer");
    expect(lastUpdate()).toMatchObject({ paidMonths: 3, paidAmount: "100.00", remainingAmount: "0.00", nextPaymentDate: null, status: "completed" });
    expect(fixture.cash).not.toHaveBeenCalled();
    expect(fixture.journal).toHaveBeenLastCalledWith(expect.objectContaining({ debitAmountIQD: 0, debitAmountUSD: 0.01, executor: fixture.tx }));
  });

  it("uses exact USD cents at a partial-month boundary", async () => {
    Object.assign(fixture.contract, { currency: "USD", totalPrice: "1.30", downPayment: "0.10", monthlyPayment: "0.30", paidAmount: "0.10", remainingAmount: "1.20" });
    await pay(0.29);
    expect(lastUpdate().paidMonths).toBe(0);
    await pay(0.01);
    expect(lastUpdate()).toMatchObject({ paidMonths: 1, paidAmount: "0.40", remainingAmount: "0.90", nextPaymentDate: "2026-03-31" });
  });

  it.each([
    { monthlyPayment: "0" }, { monthlyPayment: null }, { downPayment: null },
    { startDate: "2026-02-30" }, { numberOfMonths: 0 }, { numberOfMonths: null },
    { totalPrice: "99999" }, { downPayment: "20000" },
  ])("does not invent a schedule when evidence is unreliable: %j", async invalid => {
    Object.assign(fixture.contract, invalid, { paidMonths: 2, nextPaymentDate: "2026-06-30" });
    await pay(10000);
    expect(lastUpdate()).not.toHaveProperty("paidMonths");
    expect(lastUpdate()).not.toHaveProperty("nextPaymentDate");
    expect(fixture.contract).toMatchObject({ paidMonths: 2, nextPaymentDate: "2026-06-30" });
    expect(lastPayment().monthNumber).toBeNull();
    expect(fixture.journal).toHaveBeenCalledTimes(1);
  });

  it("does not derive months from a missing paid balance coerced to zero by legacy monetary handling", async () => {
    Object.assign(fixture.contract, { totalPrice: "100000", downPayment: "0", paidAmount: null, paidMonths: 2 });
    await pay(10000);
    expect(lastUpdate()).not.toHaveProperty("paidMonths");
    expect(lastUpdate()).not.toHaveProperty("nextPaymentDate");
    expect(lastPayment().monthNumber).toBeNull();
  });

  it("clears the due date on full collection without fabricating unknown months", async () => {
    Object.assign(fixture.contract, { monthlyPayment: null, paidMonths: 2 });
    await pay(100000);
    expect(lastUpdate()).toMatchObject({ status: "completed", remainingAmount: "0", nextPaymentDate: null });
    expect(lastUpdate()).not.toHaveProperty("paidMonths");
    expect(lastPayment().monthNumber).toBeNull();
  });

  it("retains tenant isolation and never writes another store's contract", async () => {
    fixture.contract.storeId = "other-store";
    await expect(pay(10000)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(fixture.insert).not.toHaveBeenCalled();
    expect(fixture.update).not.toHaveBeenCalled();
    expect(fixture.eq).toHaveBeenCalledWith(schema.installments.storeId, "review18-store");
  });

  it("retains overpayment and precision validation", async () => {
    await expect(pay(100001)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(pay(0.5)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    Object.assign(fixture.contract, { currency: "USD", totalPrice: "100.00", downPayment: "0.00", paidAmount: "0.00", remainingAmount: "100.00" });
    await expect(pay(1.001)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(fixture.insert).not.toHaveBeenCalled();
    expect(fixture.journal).not.toHaveBeenCalled();
  });

  it("keeps cash collection and journal within the same transaction", async () => {
    await pay(10000, "2026-12-15", "cash");
    expect(fixture.cash).toHaveBeenCalledWith(expect.objectContaining({ amountIQD: 10000, amountUSD: 0, executor: fixture.tx }));
    expect(fixture.journal).toHaveBeenCalledWith(expect.objectContaining({ debitAmountIQD: 10000, debitAmountUSD: 0, entryDate: "2026-12-15", executor: fixture.tx }));
  });

  it("does not weaken closed-period, closed-cash or authentication guards", async () => {
    fixture.period.mockRejectedValueOnce(new Error("closed accounting period"));
    await expect(pay(10000)).rejects.toThrow("closed accounting period");
    expect(fixture.insert).not.toHaveBeenCalled();
    fixture.cash.mockResolvedValueOnce(null);
    await expect(pay(10000, "2026-12-15", "cash")).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(fixture.contract.paidAmount).toBe("10000");
    expect(fixture.payments).toHaveLength(0);
    expect(fixture.journal).not.toHaveBeenCalled();
    await expect(installmentsInlineRouter.createCaller({ ...context, user: null }).addPayment({ installmentId: fixture.contract.id, amount: 1, paymentDate: "2026-12-15" })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
