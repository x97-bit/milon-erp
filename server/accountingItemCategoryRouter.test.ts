import { beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({ invoices: [] as unknown[], refunds: [] as unknown[], legacy: [] as unknown[] }));
vi.mock("./trpc", async () => {
  const { initTRPC } = await import("@trpc/server");
  const t = initTRPC.context<any>().create();
  return { router: t.router, protectedProcedure: t.procedure };
});
vi.mock("./permissionMiddleware", () => ({ requirePermission: () => ({ next }: any) => next() }));
vi.mock("./db", async () => {
  const schema = await import("../drizzle/schema");
  return { schema, db: { select: (fields: any) => {
    let table: unknown;
    const rows = () => {
      if ("invoiceId" in fields) return fixture.invoices;
      if ("returnId" in fields) return fixture.refunds;
      if ("overlapsInvoice" in fields) return fixture.legacy;
      if (table === schema.externalMaintenance) return ["totalRevenue" in fields ? { totalRevenue: 50, totalCost: 20, count: 1 } : { total: "count" in fields ? 50 : 20, totalCost: 20, count: 1 }];
      if (table === schema.expenses) return [{ category: "rent", totalDinar: 7, total: 7, count: 1 }];
      if ("date" in fields) return [{ date: "2026-12-18", totalDinar: 144, count: 1 }];
      return [];
    };
    const chain: any = {};
    for (const key of ["leftJoin", "innerJoin", "where", "groupBy", "orderBy", "limit"]) chain[key] = () => chain;
    chain.from = (value: unknown) => { table = value; return chain; };
    chain.then = (resolve: any, reject: any) => Promise.resolve(rows()).then(resolve, reject);
    return chain;
  } } };
});
vi.mock("./financePostingService", () => ({ addCashTransaction: vi.fn(), addJournalEntry: vi.fn(), getLiveTillBalance: vi.fn(), requireCashTransaction: vi.fn() }));
vi.mock("./accountingPeriodGuard", () => ({ assertAccountingPeriodOpen: vi.fn(), parseCanonicalBusinessDate: (value: string) => value }));
vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: vi.fn() }));
vi.mock("./customerStatement", () => ({ buildCustomerStatement: vi.fn() }));
vi.mock("./customerProfileGate", () => ({ customerDirectoryEnabled: vi.fn() }));
vi.mock("./supplierStatement", () => ({ buildSupplierStatement: vi.fn() }));
vi.mock("./dailyMoneyReport", () => ({ loadDailyMoneyReport: vi.fn() }));
vi.mock("./accountingPeriodAuthorization", () => ({ assertAccountingPeriodOwner: vi.fn() }));
vi.mock("./accountingExport", () => ({ assembleConsolidatedAccountingExport: vi.fn() }));
vi.mock("./accountingFragments", async importOriginal => ({
  ...await importOriginal<typeof import("./accountingFragments")>(),
  operatingCostsOutsideExpenses: vi.fn(async () => ({ payrollIQD: 3, payrollUSD: 11, payrollCount: 1, warrantyRefunds: 2, warrantyReplacementCost: 4, warrantyCount: 2, totalIQD: 9 })),
}));
const { accountingRouter } = await import("./accountingRouter");
const caller = () => accountingRouter.createCaller({ req: {} as any, res: {} as any, user: { userId: "owner", storeId: "store-a", role: "store_admin", name: "متجر" } });

beforeEach(() => {
  fixture.invoices = [
    { invoiceId: "i", invoiceRevenue: 144, invoiceRevenueUSD: 2, itemId: "a", productType: "phone", priceDinar: 100, quantity: 1, purchaseCostDinar: 60 },
    { invoiceId: "i", invoiceRevenue: 144, invoiceRevenueUSD: 2, itemId: "b", productType: "accessory", priceDinar: 20, quantity: 3, purchaseCostDinar: 8 },
  ];
  fixture.refunds = [{ returnId: "r", itemId: "b", productType: "accessory", refundAmountDinar: 18, quantity: 1, purchaseCostDinar: 8 }];
  fixture.legacy = [{ id: "old", totalPrice: 10, quantity: 2, purchasePriceDinar: 3, overlapsInvoice: 0 }];
});

describe("category accounting route aggregate contracts (synthetic reads only)", () => {
  it("daily retains totals, expenses, maintenance and operating costs while reclassifying mixed sales", async () => {
    const report = await caller().reports.daily({ date: "2026-12-18" });
    expect(report.revenue).toMatchObject({ phoneSales: 90, accessories: 64, invoiceSales: 144, externalMaintenance: 50, returns: 18, total: 186, phoneSalesUSD: 2 });
    // R2: phonePurchase remains the legacy all-merchandise compatibility alias;
    // exact product classification is retained separately and must still reconcile.
    expect(report.costs).toMatchObject({ phonePurchase: 82, phones: 60, accessories: 22, externalMaintenance: 20, expenses: 7, payroll: 3, payrollUSD: 11, returns: 8, total: 118 });
    expect(report.itemBreakdown.categories.phones.netCost).toBe(60);
    expect(report.itemBreakdown.categories.accessories.netCost).toBe(22);
    expect(report.costs.phonePurchase).toBe(report.itemBreakdown.totals.netCost);
    expect(report.profit).toMatchObject({ gross: 84, net: 68 });
    expect(report.counts).toMatchObject({ invoices: 1, phoneSales: 1, accessories: 2, returns: 1 });
  });

  it("period matches daily category and aggregate values, keeping the dailySales aggregate contract", async () => {
    const daily = await caller().reports.daily({ date: "2026-12-18" });
    const period = await caller().reports.period({ startDate: "2026-12-18", endDate: "2026-12-18" });
    expect(period.revenue).toEqual(daily.revenue);
    expect(period.costs).toEqual(daily.costs);
    expect(period.profit).toEqual(daily.profit);
    expect(period.itemBreakdown).toEqual(daily.itemBreakdown);
    expect(period.dailySales).toEqual([{ date: "2026-12-18", revenue: 144, count: 1 }]);
  });

  it("P&L net cost equals category nets plus maintenance, with no second return subtraction", async () => {
    const report = await caller().profitAndLoss({ dateFrom: "2026-12-18", dateTo: "2026-12-18" });
    expect(report.revenue).toMatchObject({ sales: 90, accessories: 64, invoiceSales: 144, invoiceSalesCount: 1, returns: 18, total: 186 });
    expect(report.cost).toMatchObject({ phones: 60, accessories: 22, maintenance: 20, returns: 8, total: 102 });
    expect(report.grossProfit).toBe(84);
    expect(report.netProfit).toBe(68);
    expect(report.operatingCosts).toMatchObject({ total: 9, payrollUSD: 11 });
  });

  it("overview uses the identical categories rather than treating every posted invoice as phones", async () => {
    const report = await caller().overview({ period: "today" });
    expect(report.revenue).toMatchObject({ phones: 90, accessories: 64, total: 186 });
    expect(report.costs).toMatchObject({ purchases: 60, accessories: 22, total: 118 });
    expect(report.profit).toMatchObject({ gross: 84, net: 68 });
  });

  it("exposes spare, other, unknown and adjustments without losing any gross category value", async () => {
    fixture.invoices = [
      { invoiceId: "s", invoiceRevenue: 20, itemId: "s", productType: "spare_part", priceDinar: 10, quantity: 2, purchaseCostDinar: 3 },
      { invoiceId: "o", invoiceRevenue: 10, itemId: "o", productType: "other", priceDinar: 10, quantity: 1, purchaseCostDinar: 2 },
      { invoiceId: "u", invoiceRevenue: 15, itemId: "u", productType: "new", priceDinar: 15, quantity: 1, purchaseCostDinar: 4 },
      { invoiceId: "m", invoiceRevenue: 7, itemId: null },
    ];
    fixture.refunds = []; fixture.legacy = [];
    const report = await caller().reports.daily({ date: "2026-12-18" });
    expect(report.revenue).toMatchObject({ phoneSales: 0, accessories: 0, spareParts: 20, other: 10, unknown: 15, invoiceAdjustments: 7, total: 102 });
    expect(report.costs).toMatchObject({ phonePurchase: 12, phones: 0, accessories: 0, spareParts: 6, other: 2, unknown: 4, total: 48 });
    expect(report.itemBreakdown.categories.phones.netCost).toBe(0);
    expect(report.costs.phonePurchase).toBe(report.itemBreakdown.totals.netCost);
  });

  it("retains negative net categories on a return-only reporting day", async () => {
    fixture.invoices = []; fixture.legacy = [];
    const report = await caller().reports.daily({ date: "2026-12-18" });
    expect(report.itemBreakdown.categories.accessories).toMatchObject({ netRevenue: -18, netCost: -8 });
    expect(report.revenue.total).toBe(32);
    expect(report.costs.accessories).toBe(-8);
    expect(report.profit).toMatchObject({ gross: 20, net: 4 });
  });
});
