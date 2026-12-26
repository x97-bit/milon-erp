import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ rows: {} as Record<string, any[]>, cash: vi.fn(), journal: vi.fn(), writes: [] as any[], reads: [] as any[] }));
vi.mock("./trpc", async () => {
  const { initTRPC } = await import("@trpc/server");
  const t = initTRPC.context<any>().create();
  return { router: t.router, protectedProcedure: t.procedure };
});
vi.mock("./permissionMiddleware", async () => {
  const { initTRPC } = await import("@trpc/server");
  const t = initTRPC.create();
  return { requirePermission: () => t.middleware(({ next }) => next()), requireAnyPermission: () => t.middleware(({ next }) => next()) };
});
vi.mock("./storeFinanceLock", () => ({ lockStoreFinance: async () => undefined }));
vi.mock("./accountingPeriodGuard", () => ({ assertAccountingPeriodOpen: async () => undefined }));
vi.mock("./accountingHistoryGuard", () => ({ assertSaleHistoryWritable: async () => undefined }));
vi.mock("./customerLoyalty", () => ({ reverseSaleLoyalty: async () => undefined }));
vi.mock("./imeiGuard", () => ({ normalizeImei: () => null, assertImeisAvailable: async () => undefined }));
vi.mock("./financePostingService", () => ({ addCashTransaction: state.cash, assertSalesTillOpen: async () => undefined, requireCashTransaction: state.cash, addJournalEntry: state.journal }));
vi.mock("drizzle-orm", () => ({
  eq: (a: any, b: any) => (row: any) => row[a.key] === b,
  ne: (a: any, b: any) => (row: any) => row[a.key] !== b,
  inArray: (a: any, b: any[]) => (row: any) => b.includes(row[a.key]),
  and: (...fns: any[]) => (row: any) => fns.filter(Boolean).every(fn => fn(row)),
  desc: (a: any) => a, sql: Object.assign(() => undefined, { join: () => undefined }),
}));
vi.mock("./db", () => {
  const schema = new Proxy({}, { get: (_target, name: string) => new Proxy({ table: name }, { get: (table: any, key: string) => key === "table" ? name : { table: name, key } }) });
  const executor: any = {
    select: (fields?: any) => {
      let table: string; let filter = (_row: any) => true; let limit = Infinity;
      const run = () => {
        state.reads.push({ table, fields });
        const rows = (state.rows[table] || []).filter(filter).slice(0, limit);
        return rows.map(row => fields ? Object.fromEntries(Object.entries(fields).map(([key, col]: any) => [key, row[col.key]])) : { ...row });
      };
      const chain: any = {
        from: (t: any) => { table = t.table; return chain; },
        where: (fn: any) => { filter = fn; return chain; },
        limit: (n: number) => { limit = n; return chain; }, orderBy: () => chain,
        for: () => Promise.resolve(run()), then: (ok: any, fail: any) => Promise.resolve(run()).then(ok, fail),
      };
      return chain;
    },
    insert: (table: any) => ({ values: async (values: any) => {
      state.writes.push({ table: table.table, values });
      (state.rows[table.table] ||= []).push({ ...values }); return {};
    } }),
    update: (table: any) => ({ set: (values: any) => ({ where: async (fn: any) => {
      state.writes.push({ table: table.table, set: values });
      for (const row of state.rows[table.table] || []) if (fn(row)) Object.assign(row, values);
      return {};
    } }) }),
  };
  executor.transaction = async (fn: any) => {
    const snapshot = structuredClone(state.rows);
    try { return await fn(executor); } catch (e) { state.rows = snapshot; throw e; }
  };
  return { db: executor, schema };
});

const { exchangesRouter, returnsRouter } = await import("./returnsRouter");
const { calculateReturnEligibility } = await import("../shared/returnEligibility");
const context = { user: { userId: "owner", storeId: "A", role: "store_admin", name: "Owner" } } as any;
const exchange = (difference: number, originalItemId = "item") => exchangesRouter.createCaller(context).create({ saleId: "sale", originalItemId, newInventoryId: "replacement", exchangeDate: "2026-12-18", priceDifferenceDinar: difference });
const refund = (amount = 0, saleItemId = "item", quantity = 1) => returnsRouter.createCaller(context).create({ saleId: "sale", saleItemId, returnDate: "2026-12-18", refundAmountDinar: amount, quantity });
function setup(type = "cash", method = "cash") {
  // Explicit fixture acquisition costs: the original sale snapshot agrees with
  // its stock row, and the replacement has its own historical acquisition cost.
  state.rows = {
    sales: [{ id: "sale", storeId: "A", invoiceNumber: "SN1", customerName: "Customer", saleType: type, paymentMethod: method, totalPriceDinar: 90000, subtotalDinar: 100000, discountAmount: 10000, status: "posted", linkedDebtId: type === "credit" || type === "partial" ? "debt" : null, linkedInstallmentId: type === "installment" ? "plan" : null, deliveryCompanyId: type === "delivery" ? "carrier" : null }],
    saleItems: [{ id: "item", saleId: "sale", storeId: "A", inventoryId: "original", quantity: 1, returnedQuantity: 0, priceDinar: 100000, priceUSD: 0, purchaseCostDinar: 50000, status: "sold", productType: "phone", name: "Original" }],
    inventory: [{ id: "original", storeId: "A", productType: "phone", quantity: 1, status: "sold", totalCostDinar: 50000 }, { id: "replacement", storeId: "A", productType: "phone", quantity: 1, status: "in_stock", name: "Replacement", totalCostDinar: 30000 }],
    debts: [{ id: "debt", storeId: "A", totalAmount: "90000", paidAmount: "30000", remainingAmount: "60000", currency: "IQD", direction: "receivable", status: "active" }],
    debtTransactions: [{ id: "charge", debtId: "debt", saleId: "sale", amount: "90000", type: "purchase" }],
    debtPayments: [{ id: "paid", debtId: "debt", amount: "30000", paymentMethod: method, createdAt: new Date() }],
    installments: [{ id: "plan", storeId: "A", currency: "IQD", totalPrice: "90000", paidAmount: "30000", remainingAmount: "60000", status: "active", nextPaymentDate: "2027-01-18" }],
    installmentPayments: [{ id: "paid", installmentId: "plan", amount: "30000", paymentMethod: method, createdAt: new Date() }],
    deliveryCompanies: [{ id: "carrier", storeId: "A", pendingBalanceDinar: 10000, totalDeliveries: 1 }],
    deliveryTransactions: [{ id: "delivery", storeId: "A", saleId: "sale", deliveryCompanyId: "carrier", transactionType: "sale", amountDinar: 90000 }],
    exchanges: [], returns: [],
    cashRegisterTransactions: [{ id: "sale-cash", storeId: "A", referenceType: "sale", referenceId: "sale", transactionType: "sale", direction: "in", amountIQD: 90000, amountUSD: 0 }],
    journalEntries: [{ id: "sale-journal", storeId: "A", referenceType: "sale", referenceId: "sale", entryType: "sale", debitAmountIQD: 90000, creditAmountIQD: 0 }],
  };
}
beforeEach(() => {
  vi.clearAllMocks(); state.writes = []; state.reads = [];
  state.cash.mockImplementation(async (params: any) => {
    state.rows.cashRegisterTransactions.push({ ...params, executor: undefined, id: `cash-${state.cash.mock.calls.length}` }); return { id: "cash" };
  });
  state.journal.mockImplementation(async (params: any) => {
    state.rows.journalEntries.push({ ...params, executor: undefined, id: `journal-${state.journal.mock.calls.length}` }); return { id: "journal" };
  });
  setup();
});

describe("R1 production router accounting regression", () => {
  it("rejects the reported 95,000 refund against 90,000 actually charged before inventory writes", async () => {
    await expect(exchange(-95000)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(state.writes).toEqual([]); expect(state.cash).not.toHaveBeenCalled();
    expect(state.rows.inventory[0].status).toBe("sold");
  });
  it("safely clamps a legacy direct-return gross request and persists only the actual net payout", async () => {
    await refund(95000);
    expect(state.rows.returns[0].refundAmountDinar).toBe(90000);
    expect(state.cash).toHaveBeenCalledWith(expect.objectContaining({ direction: "out", amountIQD: 90000 }));
    expect(state.journal).toHaveBeenCalledWith(expect.objectContaining({ entryType: "sale_return", creditAmountIQD: 90000 }));
  });
  it("returns exactly the discounted net charge automatically", async () => {
    await refund();
    expect(state.rows.returns[0].refundAmountDinar).toBe(90000);
    expect(state.cash).toHaveBeenCalledWith(expect.objectContaining({ direction: "out", amountIQD: 90000 }));
  });
  it("keeps replacement net value through consecutive exchanges and final return", async () => {
    const first = await exchange(-40000);
    state.rows.inventory.find(i => i.id === "replacement").status = "in_stock";
    const second = await exchange(10000, first.newItemId);
    await refund(0, second.newItemId);
    const netCash = state.cash.mock.calls.reduce((sum, [p]) => sum + (p.direction === "out" ? p.amountIQD : -p.amountIQD), 0);
    expect(netCash).toBe(90000);
    expect(state.rows.returns[0].refundAmountDinar).toBe(60000);
  });
  it.each(["credit", "installment"])("reduces %s receivable before refunding only evidenced collections", async type => {
    setup(type, "card"); await refund();
    expect(state.cash).not.toHaveBeenCalled();
    const payments = state.rows[type === "credit" ? "debtPayments" : "installmentPayments"];
    expect(payments.reduce((s, p) => s + Number(p.amount), 0)).toBe(0);
    expect(payments.at(-1)).toMatchObject({ amount: "-30000.00", paymentMethod: "card" });
    expect(state.journal).toHaveBeenCalledWith(expect.objectContaining({ entryType: "sale_refund", creditAmountIQD: 30000 }));
    if (type === "installment") expect(state.rows.installments[0].nextPaymentDate).toBeNull();
  });
  it("never guesses a delivery cash refund from unrelated aggregate settlements", async () => {
    setup("delivery"); await refund();
    expect(state.cash).not.toHaveBeenCalled();
    expect(state.rows.deliveryCompanies[0].pendingBalanceDinar).toBe(-80000);
    expect(state.rows.deliveryTransactions.at(-1).amountDinar).toBe(-90000);
  });
  it("rejects missing linked financial records without touching stock", async () => {
    setup("credit"); state.rows.sales[0].linkedDebtId = null;
    await expect(exchange(-1000)).rejects.toBeDefined(); expect(state.writes).toEqual([]);
  });
  it("rolls back inventory, return and account changes when the financial posting fails", async () => {
    const original = structuredClone(state.rows); state.cash.mockRejectedValue(new Error("Till unavailable"));
    await expect(refund()).rejects.toThrow("Till unavailable"); expect(state.rows).toEqual(original);
  });
  it("does not accept a foreign-store invoice", async () => {
    state.rows.sales[0].storeId = "B";
    await expect(exchange(0)).rejects.toMatchObject({ code: "NOT_FOUND" }); expect(state.writes).toEqual([]);
  });
  it("quotes discounted adjustment separately from actual credit collections without writes", async () => {
    setup("credit");
    const quote = await returnsRouter.createCaller(context).refundQuote({ saleId: "sale", saleItemId: "item", quantity: 1 });
    expect(quote).toEqual({ maximumRefund: 90000, maximumPayout: 30000, currency: "IQD" });
    expect(state.writes).toEqual([]); expect(state.cash).not.toHaveBeenCalled();
  });
  it.each(["cash", "card"])("requires actual %s collection evidence before a refund", async method => {
    setup("cash", method);
    if (method === "cash") state.rows.cashRegisterTransactions = []; else state.rows.journalEntries = [];
    await expect(refund()).rejects.toMatchObject({ code: "CONFLICT" });
    expect(state.writes.filter(w => w.table === "inventory")).toEqual([]);
  });
  it("preserves electronic exchange top-up and refund money without using cash", async () => {
    setup("cash", "card"); const changed = await exchange(20000); await refund(0, changed.newItemId);
    expect(state.cash).not.toHaveBeenCalled();
    expect(state.journal).toHaveBeenCalledWith(expect.objectContaining({ entryType: "sale_down_payment", debitAmountIQD: 20000 }));
    expect(state.journal).toHaveBeenCalledWith(expect.objectContaining({ entryType: "sale_refund", creditAmountIQD: 110000 }));
  });
  it.each(["credit", "installment"])("refuses unsupported or missing %s payment history before stock changes", async type => {
    setup(type); state.rows[type === "credit" ? "debtPayments" : "installmentPayments"] = [];
    await expect(exchange(-1000)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(state.writes).toEqual([]); expect(state.cash).not.toHaveBeenCalled();
  });
  it("caps a partially returned discounted quantity across consecutive refunds", async () => {
    Object.assign(state.rows.saleItems[0], { productType: "accessory", quantity: 3, priceDinar: 33333 });
    Object.assign(state.rows.sales[0], { subtotalDinar: 99999, discountAmount: 9999 });
    Object.assign(state.rows.inventory[0], { productType: "accessory", quantity: 0 });
    await refund(0, "item", 1);
    expect(state.rows.returns[0].refundAmountDinar).toBe(30000);
    const quote = await returnsRouter.createCaller(context).refundQuote({ saleId: "sale", saleItemId: "item", quantity: 2 });
    expect(quote.maximumRefund).toBe(60000);
    await refund(0, "item", 2);
    expect(state.rows.cashRegisterTransactions.filter(r => r.direction === "out").reduce((sum, r) => sum + r.amountIQD, 0)).toBe(90000);
    expect(state.rows.inventory[0].quantity).toBe(3);
    await expect(refund()).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
  it("does not reallocate one item's discount onto another after an exchange", async () => {
    Object.assign(state.rows.sales[0], { totalPriceDinar: 180000, subtotalDinar: 200000, discountAmount: 20000 });
    state.rows.cashRegisterTransactions[0].amountIQD = 180000;
    state.rows.saleItems.push({ ...state.rows.saleItems[0], id: "other", inventoryId: "other-stock" });
    state.rows.inventory.push({ ...state.rows.inventory[0], id: "other-stock" });
    const changed = await exchange(-40000);
    const quote = await returnsRouter.createCaller(context).refundQuote({ saleId: "sale", saleItemId: "other", quantity: 1 });
    expect(quote.maximumRefund).toBe(90000);
    await refund(0, changed.newItemId); await refund(0, "other");
    expect(state.rows.returns.map(r => r.refundAmountDinar).sort((a, b) => a - b)).toEqual([50000, 90000]);
  });
  it("settles partial invoices debt-first and refunds electronic collections on their actual channel", async () => {
    setup("partial", "card");
    Object.assign(state.rows.debts[0], { totalAmount: "60000", paidAmount: "10000", remainingAmount: "50000" });
    state.rows.debtTransactions[0].amount = "60000";
    state.rows.debtPayments[0].amount = "10000";
    state.rows.journalEntries.push({ id: "upfront", storeId: "A", referenceType: "sale", referenceId: "sale", entryType: "sale_down_payment", debitAmountIQD: 30000 });
    const quote = await returnsRouter.createCaller(context).refundQuote({ saleId: "sale", saleItemId: "item", quantity: 1 });
    expect(quote).toMatchObject({ maximumRefund: 90000, maximumPayout: 40000 });
    const changed = await exchange(-20000);
    expect(state.rows.debts[0]).toMatchObject({ totalAmount: "40000", paidAmount: "10000", remainingAmount: "30000" });
    await refund(0, changed.newItemId);
    expect(state.rows.debts[0]).toMatchObject({ totalAmount: "0", paidAmount: "0", remainingAmount: "0" });
    expect(state.rows.debtPayments.at(-1)).toMatchObject({ amount: "-10000.00", paymentMethod: "card" });
    expect(state.cash).not.toHaveBeenCalled();
    expect(state.journal.mock.calls.filter(([p]) => p.entryType === "sale_refund").reduce((sum, [p]) => sum + p.creditAmountIQD, 0)).toBe(40000);
  });
  it("keeps unrelated shared debt charges intact when reversing a credit invoice", async () => {
    setup("credit"); Object.assign(state.rows.debts[0], { totalAmount: "140000", paidAmount: "100000", remainingAmount: "40000" });
    state.rows.debtPayments[0].amount = "100000";
    state.rows.debtTransactions.push({ id: "other", debtId: "debt", saleId: "other-sale", amount: "50000" });
    await refund();
    expect(state.rows.debts[0]).toMatchObject({ totalAmount: "50000", paidAmount: "50000", remainingAmount: "0" });
    expect(state.cash).toHaveBeenCalledWith(expect.objectContaining({ amountIQD: 50000 }));
  });
  it("rejects cross-store account links and non-IQD contracts", async () => {
    setup("installment"); state.rows.installments[0].currency = "USD";
    await expect(exchange(-1000)).rejects.toMatchObject({ code: "CONFLICT" }); expect(state.writes).toEqual([]);
    setup("credit"); state.rows.debts[0].storeId = "B";
    await expect(exchange(-1000)).rejects.toMatchObject({ code: "CONFLICT" }); expect(state.writes).toEqual([]);
  });
  it("rechecks stale amounts after another completed return", async () => {
    Object.assign(state.rows.saleItems[0], { productType: "accessory", quantity: 2, priceDinar: 50000 });
    Object.assign(state.rows.inventory[0], { productType: "accessory", quantity: 0 });
    await refund(0, "item", 1);
    await refund(50000, "item", 1);
    expect(state.rows.returns.filter(r => r.status === "completed").map(r => r.refundAmountDinar)).toEqual([45000, 45000]);
    expect(state.rows.cashRegisterTransactions.filter(r => r.direction === "out").reduce((sum, r) => sum + r.amountIQD, 0)).toBe(90000);
  });
  it("retains a display-only legacy USD line price but never records a USD payout", async () => {
    state.rows.saleItems[0].priceUSD = 100;
    await refund();
    expect(state.rows.returns[0]).toMatchObject({ refundAmountDinar: 90000, refundAmountUSD: 0 });
    expect(state.cash).toHaveBeenCalledWith(expect.objectContaining({ amountIQD: 90000 }));
    expect(state.cash.mock.calls.some(([p]) => Number(p.amountUSD || 0) !== 0)).toBe(false);
  });
  it("caps the next refund after a legacy over-refund even when its old till posting is missing", async () => {
    Object.assign(state.rows.sales[0], { totalPriceDinar: 180000, subtotalDinar: 200000, discountAmount: 20000 });
    state.rows.cashRegisterTransactions[0].amountIQD = 180000;
    state.rows.saleItems.push({ ...state.rows.saleItems[0], id: "other", inventoryId: "other-stock" });
    state.rows.inventory.push({ ...state.rows.inventory[0], id: "other-stock" });
    Object.assign(state.rows.saleItems[0], { status: "returned", returnedQuantity: 1 });
    state.rows.returns.push({ id: "legacy", storeId: "A", saleId: "sale", saleItemId: "item", quantity: 1, refundAmountDinar: 100000, refundAmountUSD: 0, status: "completed" });
    await refund(100000, "other");
    expect(state.rows.returns.at(-1).refundAmountDinar).toBe(80000);
    expect(state.rows.returns.reduce((sum, r) => sum + r.refundAmountDinar, 0)).toBe(180000);
  });
});

describe("R1 shared history safety and precision", () => {
  const history = () => ({ totalPriceDinar: 10, discountAmount: 2, items: [{ id: "a", quantity: 3, priceDinar: 4, returnedQuantity: 0, status: "sold" }], returns: [] as any[], exchanges: [] as any[] });
  it("telescopes fractional per-unit shares exactly to whole IQD net", () => {
    const h = history(); const amounts: number[] = [];
    for (let unit = 0; unit < 3; unit++) {
      const amount = calculateReturnEligibility(h, "a", 1).maximumRefund; amounts.push(amount);
      h.returns.push({ saleItemId: "a", quantity: 1, refundAmountDinar: amount });
      h.items[0].returnedQuantity++;
    }
    expect(amounts).toEqual([3, 4, 3]); expect(amounts.reduce((s, n) => s + n, 0)).toBe(10);
  });
  it.each(["orphan", "duplicate", "negative", "usd", "unexplained-quantity"])("fails closed for %s history", kind => {
    const h = history();
    if (kind === "orphan") h.exchanges.push({ originalItemId: "a", newItemId: "missing", priceDifferenceDinar: -1 });
    if (kind === "duplicate") h.items.push({ ...h.items[0] });
    if (kind === "negative") h.exchanges.push({ originalItemId: "a", newItemId: "b", priceDifferenceDinar: -20 });
    if (kind === "usd") h.returns.push({ saleItemId: "a", quantity: 1, refundAmountDinar: 1, refundAmountUSD: 0.01 });
    if (kind === "unexplained-quantity") h.items[0].returnedQuantity = 1;
    expect(() => calculateReturnEligibility(h, "a", 1)).toThrow();
  });
});
