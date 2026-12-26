import { beforeEach, describe, expect, it, vi } from "vitest";
import { installmentDueDate } from "../shared/installmentDueDate";

// Only external persistence and unrelated posting are synthetic. Both create
// procedures, their input validators, permissions and calendar logic are real.
const mocks = vi.hoisted(() => ({
  rows: [] as unknown[][],
  writes: [] as Array<{ table: unknown; value: any }>,
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  transaction: vi.fn(),
  period: vi.fn(async () => undefined),
  cash: vi.fn(async () => ({ id: "cash-test" })),
  journal: vi.fn(async () => ({ id: "journal-test" })),
}));

vi.mock("./db", async () => ({
  schema: await import("../drizzle/schema"),
  db: { select: mocks.select, insert: mocks.insert, update: mocks.update, transaction: mocks.transaction },
  queryCache: { get: vi.fn(), set: vi.fn(), invalidate: vi.fn() },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
}));
vi.mock("./auth", () => ({
  logAuditEvent: vi.fn(async () => undefined), credentialVersion: vi.fn(), credentialsMatch: vi.fn(), isSessionActive: vi.fn(),
}));
vi.mock("./financePostingService", () => ({
  addCashTransaction: mocks.cash,
  addJournalEntry: mocks.journal,
  assertSalesTillOpen: vi.fn(async () => ({ sessionId: "till-test" })),
  requireCashTransaction: mocks.cash,
}));
vi.mock("./accountingPeriodGuard", async (importOriginal) => ({
  ...await importOriginal<typeof import("./accountingPeriodGuard")>(),
  assertAccountingPeriodOpen: mocks.period,
}));
vi.mock("./operationalAttribution", () => ({
  resolveOperationalAttribution: vi.fn(async ({ userId }: any) => ({ userId, employeeId: null })),
}));
vi.mock("./customerLoyalty", () => ({
  earnSaleLoyalty: vi.fn(async () => ({ loyaltyPointsEarned: 0, loyaltyCustomerId: null, spinEligible: false, discountEligible: false, discountPoints: 0, customerTotalPoints: 0 })),
  reverseSaleLoyalty: vi.fn(), legacyLoyaltyOnly: vi.fn(),
}));
vi.mock("./notificationRouter", () => ({ createStoreNotification: vi.fn() }));

const { installmentsInlineRouter } = await import("./installmentsInlineRouter");
const { salesRouter } = await import("./salesRouter");
const { schema } = await import("./db");
const context = {
  req: {} as any, res: {} as any,
  user: { userId: "review4-owner", storeId: "review4-store", role: "admin" as const, name: "مالك الاختبار" },
};

// The existing queue represents business reads, including the unique invoice probe.
function selectChain(fields?: any): any {
  if (fields?.storeId && fields?.key && fields?.value) {
    const locked: any = { from: () => locked, where: () => locked, limit: () => locked,
      for: async (mode: string) => {
        expect(mode).toBe("update");
        return [{ storeId: "system", key: "sales_sn_sequence_lock", value: "0" }];
      } };
    return locked;
  }
  const chain: any = {};
  for (const method of ["from", "where", "limit", "for", "orderBy", "groupBy", "offset"]) {
    chain[method] = vi.fn(() => chain);
  }
  chain.then = (resolve: any, reject: any) => Promise.resolve(mocks.rows.shift() ?? []).then(resolve, reject);
  return chain;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.rows.length = 0;
  mocks.writes.length = 0;
  mocks.select.mockImplementation(selectChain);
  mocks.insert.mockImplementation((table: unknown) => ({
    values: vi.fn(async (value: any) => { mocks.writes.push({ table, value }); return {}; }),
  }));
  mocks.update.mockImplementation(() => ({ set: vi.fn(() => ({ where: vi.fn(async () => [{affectedRows:1}]) })) }));
  mocks.transaction.mockImplementation(async (callback: any) => callback({ execute: vi.fn(async () => ({ affectedRows: 1 })),
    select: mocks.select, insert: mocks.insert, update: mocks.update,
  }));
});

const cases = [
  ["2026-01-31", 1, "2026-02-28"],
  ["2024-01-31", 1, "2024-02-29"],
  ["2026-01-30", 1, "2026-02-28"],
  ["2026-03-31", 1, "2026-04-30"],
  ["2026-12-31", 1, "2027-01-31"],
  ["2026-01-31", 2, "2026-03-31"],
  ["2026-01-30", 2, "2026-03-30"],
  ["2024-02-29", 12, "2025-02-28"],
  ["2026-06-15", 1, "2026-07-15"],
  ["2026-01-31", 0, "2026-01-31"],
  ["2026-03-31", -1, "2026-02-28"],
] as const;

describe("review18 #4 calendar-month installment due dates", () => {
  it.each(cases)("%s plus %s month(s) is %s", (start, months, expected) => {
    expect(installmentDueDate(start, months)).toBe(expected);
  });

  it("always anchors each month to the original start day, including after February", () => {
    expect([1, 2, 3, 4, 5].map(months => installmentDueDate("2026-01-31", months))).toEqual([
      "2026-02-28", "2026-03-31", "2026-04-30", "2026-05-31", "2026-06-30",
    ]);
    expect(installmentDueDate("2026-02-28", 1)).toBe("2026-03-28");
  });

  it.each(["2026-02-30", "2026-2-01", "not-a-date"])("rejects invalid calendar input %s", start => {
    expect(() => installmentDueDate(start, 1)).toThrow(RangeError);
  });

  it.each([NaN, Infinity, 1.5])("rejects a non-integer month offset %s", months => {
    expect(() => installmentDueDate("2026-01-31", months)).toThrow(RangeError);
  });

  it.each([
    ["IQD", 100000, "100000"],
    ["USD", 100.25, "100.25"],
  ] as const)("creates a real %s contract without overflowing February or changing money", async (currency, totalPrice, storedTotal) => {
    await installmentsInlineRouter.createCaller(context).create({
      customerName: "عميل", itemDescription: "هاتف", currency, totalPrice,
      downPayment: 0, numberOfMonths: 3, startDate: "2026-01-31",
    });
    const contracts = mocks.writes.filter(write => write.table === schema.installments);
    expect(contracts).toHaveLength(1);
    expect(contracts[0].value).toMatchObject({
      storeId: "review4-store", startDate: "2026-01-31", nextPaymentDate: "2026-02-28",
      currency, totalPrice: storedTotal, remainingAmount: storedTotal, paidMonths: 0,
    });
    expect(mocks.period).toHaveBeenCalledWith(expect.objectContaining({ effectiveDate: "2026-01-31", executor: expect.anything() }));
  });

  it.each([
    ["2026-01-31", "2026-02-28"],
    ["2024-01-31", "2024-02-29"],
    ["2026-03-31", "2026-04-30"],
    ["2026-12-31", "2027-01-31"],
  ])("creates an installment sale on %s with first due date %s", async (saleDate, nextPaymentDate) => {
    const inventory = {
      id: "inventory-test", storeId: "review4-store", productType: "phone", name: "هاتف",
      status: "in_stock", quantity: 1, reservedQuantity: 0, totalCostDinar: 70000, purchaseId: null,
    };
    // Validation, the unique invoice probe, then issueSaleStock's locking
    // refresh: the current row must still match the validated inventory snapshot.
    mocks.rows.push([inventory], [], [{ ...inventory }]);
    await expect(salesRouter.createCaller(context).create({
      sellerName: "موظف", customerName: "عميل", saleDate, paymentMethod: "cash",
      saleType: "installment", installmentMonths: 3, installmentDownPayment: 0, warrantyDays: 0,
      items: [{ inventoryId: "inventory-test", productType: "phone", name: "هاتف", quantity: 1, priceDinar: 100000, priceUSD: 0 }],
    })).resolves.toMatchObject({ invoiceNumber: "SN0001", totalPriceDinar: 100000 });
    const contracts = mocks.writes.filter(write => write.table === schema.installments);
    expect(contracts).toHaveLength(1);
    expect(contracts[0].value).toMatchObject({
      storeId: "review4-store", startDate: saleDate, nextPaymentDate,
      currency: "IQD", totalPrice: "100000", remainingAmount: "100000", numberOfMonths: 3,
    });
    expect(mocks.period).toHaveBeenCalledWith(expect.objectContaining({ effectiveDate: saleDate, executor: expect.anything() }));
    expect(mocks.rows).toHaveLength(0);
    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(mocks.update.mock.calls.filter(([table]) => table === schema.inventory)).toHaveLength(1);
  });
});
