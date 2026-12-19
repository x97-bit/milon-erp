// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Condition = { kind: string; column?: string; value?: any; clauses?: Condition[] };
const state = vi.hoisted(() => ({
  rows: {} as Record<string, any[]>, calls: [] as Array<{ table: string; condition: Condition }>,
  select: vi.fn(), write: vi.fn(), cash: vi.fn(), journal: vi.fn(),
  data: null as any, language: "en", loading: false, error: false,
}));
function table(name: string, columns: string[]) {
  return Object.fromEntries([["__name", name], ...columns.map(column => [column, `${name}.${column}`])]);
}
function matches(row: any, condition: Condition): boolean {
  if (condition.kind === "and") return (condition.clauses || []).every(part => matches(row, part));
  const [name, column] = condition.column!.split(".");
  const own = row.reversal ? (name === "financialReversals" ? row.reversal : row.payment) : row;
  if (condition.kind === "eq") return own[column] === condition.value;
  if (condition.kind === "gte") return own[column] >= condition.value;
  if (condition.kind === "lte") return own[column] <= condition.value;
  return true;
}
function selectChain(): any {
  let name = "";
  let condition: Condition = { kind: "and", clauses: [] };
  const chain: any = {};
  chain.from = (source: any) => { name = source.__name; return chain; };
  chain.where = (where: Condition) => { condition = where; state.calls.push({ table: name, condition }); return chain; };
  chain.innerJoin = () => chain;
  chain.orderBy = () => chain;
  chain.limit = () => chain;
  chain.then = (resolve: any, reject: any) => Promise.resolve((state.rows[name] || []).filter(row => matches(row, condition))).then(resolve, reject);
  return chain;
}
vi.mock("./db", () => ({
  db: { select: state.select, insert: state.write, update: state.write, delete: state.write, execute: state.write, transaction: state.write },
  schema: {
    suppliers: table("suppliers", ["id", "storeId", "balanceUSD", "balanceIQD"]),
    supplierPurchases: table("supplierPurchases", ["id", "storeId", "supplierId", "purchaseDate"]),
    supplierPayments: table("supplierPayments", ["id", "storeId", "supplierId", "paymentDate"]),
    financialReversals: table("financialReversals", ["id", "storeId", "sourceType", "sourceId", "reversalDate"]),
    userPermissions: table("userPermissions", ["userId"]),
  },
  queryCache: { get: vi.fn(async () => undefined), set: vi.fn() }, CACHE_TTL: { SUBSCRIPTION: 60000 },
}));
vi.mock("drizzle-orm", () => ({
  eq: (column: string, value: any) => ({ kind: "eq", column, value }),
  and: (...clauses: Condition[]) => ({ kind: "and", clauses }),
  gte: (column: string, value: any) => ({ kind: "gte", column, value }),
  lte: (column: string, value: any) => ({ kind: "lte", column, value }),
  ne: vi.fn(), desc: vi.fn(), sql: Object.assign(vi.fn(), { join: vi.fn() }), like: vi.fn(), or: vi.fn(), inArray: vi.fn(),
}));
vi.mock("./cashRegisterRouter", () => ({ addCashTransaction: state.cash, requireCashTransaction: state.cash, addJournalEntry: state.journal }));
vi.mock("./accountingPeriodGuard", () => ({ assertAccountingPeriodOpen: vi.fn() }));
vi.mock("./middleware/auditTrail", () => ({ auditPurchaseCreate: ({ next }: any) => next() }));
vi.mock("@/lib/trpc", () => ({ trpc: {
  suppliers: { list: { useQuery: () => ({ data: state.rows.suppliers, isLoading: false, isFetching: false, isError: false }) } },
  supplierPayments: { accountStatement: { useQuery: () => ({ data: state.data, isLoading: state.loading, isFetching: false, isError: state.error }) } },
} }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ text: (ar: string, en: string) => state.language === "ar" ? ar : en, isRtl: state.language === "ar" }) }));
vi.mock("@/lib/displayCopy", () => ({ useDisplayCopy: () => (copy: string) => copy }));
vi.mock("@/components/SupplierCombobox", () => ({ SupplierCombobox: ({ onValueChange }: any) => createElement("button", { onClick: () => onValueChange("supplier-a") }, "Select synthetic supplier") }));
vi.mock("wouter", () => ({ Link: ({ href, children }: any) => createElement("a", { href }, children) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));

const { supplierPaymentsRouter } = await import("./supplierRouter");
const { default: SupplierAccountStatement } = await import("@/pages/SupplierAccountStatement");
const context = { req: {} as any, res: {} as any, user: { userId: "owner-a", storeId: "store-a", role: "store_admin" as const, name: "مالك" } };
const period = { supplierId: "supplier-a", dateFrom: "2026-12-10", dateTo: "2026-12-12" };
const caller = () => supplierPaymentsRouter.createCaller(context);
const purchase = (id: string, date: string, currency: string, amount: string, quantity = 1) => ({
  id, storeId: "store-a", supplierId: "supplier-a", purchaseDate: date, purchaseCurrency: currency,
  priceOriginal: amount, quantity, priceIQD: 90000, name: 'Cable, "A"\nsecond line',
});
const payment = (id: string, date: string, currency: string, amount: string) => ({
  id, storeId: "store-a", supplierId: "supplier-a", paymentDate: date, paymentCurrency: currency, amountOriginal: amount,
});
const reverse = (id: string, date: string, paid: any) => ({
  reversal: { id, storeId: "store-a", sourceType: "supplier_payment", sourceId: paid.id, reversalDate: date }, payment: paid,
});
function fixture() {
  const usdBefore = payment("usd-before", "2026-12-05", "USD", "20");
  const iqdOld = payment("iqd-old", "2026-12-03", "IQD", "2000");
  const iqdBefore = payment("iqd-before", "2026-12-05", "IQD", "1000");
  const usdPeriod = payment("usd-period", "2026-12-11", "USD", "10.10");
  const iqdPeriod = payment("iqd-period", "2026-12-11", "IQD", "500");
  state.rows = {
    suppliers: [{ id: "supplier-a", storeId: "store-a", name: "Supplier", balanceUSD: "216.00", balanceIQD: 17500 }],
    supplierPurchases: [
      purchase("usd-opening", "2026-12-01", "USD", "100"), purchase("iqd-opening", "2026-12-01", "IQD", "10000"),
      purchase("usd-period", "2026-12-10", "USD", "30.25", 2), purchase("iqd-period", "2026-12-10", "IQD", "3000", 2),
      purchase("usd-future", "2026-12-13", "USD", "7.75"), purchase("iqd-future", "2026-12-13", "IQD", "700"),
      { ...purchase("foreign", "2026-12-10", "USD", "99999"), storeId: "store-b" },
      { ...purchase("other-supplier", "2026-12-10", "USD", "99999"), supplierId: "supplier-b" },
    ],
    supplierPayments: [usdBefore, iqdOld, iqdBefore, usdPeriod, iqdPeriod,
      payment("usd-future", "2026-12-13", "USD", "2.25"), payment("iqd-future", "2026-12-13", "IQD", "200")],
    financialReversals: [
      reverse("iqd-before", "2026-12-04", iqdOld),
      reverse("usd-period", "2026-12-12", usdBefore), reverse("iqd-period", "2026-12-12", iqdBefore),
      reverse("usd-future", "2026-12-14", usdPeriod), reverse("iqd-future", "2026-12-14", iqdPeriod),
      { ...reverse("foreign", "2026-12-10", usdBefore), reversal: { id: "foreign", storeId: "store-b", sourceType: "supplier_payment", reversalDate: "2026-12-10" } },
      reverse("other-supplier", "2026-12-10", { ...usdBefore, supplierId: "supplier-b" }),
    ],
    userPermissions: [],
  };
}
let root: Root | undefined;
let container: HTMLDivElement | undefined;
beforeEach(() => {
  vi.clearAllMocks(); state.calls.length = 0; state.select.mockImplementation(selectChain);
  state.data = null; state.language = "en"; state.loading = false; state.error = false; fixture();
  vi.stubGlobal("React", React); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  container?.remove(); root = undefined; container = undefined; vi.unstubAllGlobals();
});
describe("review18 #5 supplier period statement", () => {
  it("anchors opening to the established balance, excludes future movements and totals only the period in each currency", async () => {
    const before = structuredClone(state.rows);
    const result = await caller().accountStatement(period);
    expect(result.summary).toMatchObject({
      openingBalanceUSD: 130, openingBalanceIQD: 10000, closingBalanceUSD: 200.4, closingBalanceIQD: 16500,
      remainingBalanceUSD: 200.4, remainingBalanceIQD: 16500, currentBalanceUSD: 216, currentBalanceIQD: 17500,
      totalPurchasesUSD: 60.5, totalPurchasesIQD: 6000, totalPaidUSD: 10.1, totalPaidIQD: 500,
      totalReversedUSD: 20, totalReversedIQD: 1000, netPaidUSD: -9.9, netPaidIQD: -500, purchaseCount: 2, paymentCount: 2,
    });
    expect(result.timeline.map(row => [row.date, row.type, row.runningBalanceUSD, row.runningBalanceIQD])).toEqual([
      ["2026-12-10", "purchase", 130, 16000], ["2026-12-10", "purchase", 190.5, 16000],
      ["2026-12-11", "payment", 190.5, 15500], ["2026-12-11", "payment", 180.4, 15500],
      ["2026-12-12", "payment_reversal", 180.4, 16500], ["2026-12-12", "payment_reversal", 200.4, 16500],
    ]);
    expect(result.timeline.filter(row => row.type === "purchase" && row.currency === "USD")[0]).toMatchObject({ amountUSD: 60.5, amountIQD: 0, valuationIQD: 180000 });
    expect(state.rows).toEqual(before);
    expect(state.write).not.toHaveBeenCalled(); expect(state.cash).not.toHaveBeenCalled(); expect(state.journal).not.toHaveBeenCalled();
    expect(state.calls.map(call => call.table)).toEqual(["suppliers", "supplierPurchases", "supplierPayments", "financialReversals"]);
  });
  it("retains an empty period opening/closing, supports one-sided dates and preserves the full-history opening without inventing entries", async () => {
    const empty = await caller().accountStatement({ ...period, dateFrom: "2026-12-06", dateTo: "2026-12-09" });
    expect(empty.timeline).toEqual([]);
    expect(empty.summary).toMatchObject({ openingBalanceUSD: 130, closingBalanceUSD: 130, openingBalanceIQD: 10000, closingBalanceIQD: 10000, totalPurchasesUSD: 0, totalPaidIQD: 0, totalReversedIQD: 0, purchaseCount: 0, paymentCount: 0 });
    const toOnly = await caller().accountStatement({ supplierId: period.supplierId, dateTo: "2026-12-12" });
    expect(toOnly.summary).toMatchObject({ openingBalanceUSD: 50, openingBalanceIQD: 1000, closingBalanceUSD: 200.4, closingBalanceIQD: 16500 });
    const fromOnly = await caller().accountStatement({ supplierId: period.supplierId, dateFrom: "2026-12-10" });
    expect(fromOnly.summary).toMatchObject({ openingBalanceUSD: 130, openingBalanceIQD: 10000, closingBalanceUSD: 216, closingBalanceIQD: 17500 });
    const all = await caller().accountStatement({ supplierId: period.supplierId });
    expect(all.summary).toMatchObject({ openingBalanceUSD: 50, openingBalanceIQD: 1000, closingBalanceUSD: 216, closingBalanceIQD: 17500 });
    expect(all.timeline.every(row => ["purchase", "payment", "payment_reversal"].includes(row.type))).toBe(true);
    state.rows.supplierPurchases = []; state.rows.supplierPayments = []; state.rows.financialReversals = [];
    state.rows.suppliers[0].balanceUSD = "-12.30"; state.rows.suppliers[0].balanceIQD = -500;
    const balanceOnly = await caller().accountStatement(period);
    expect(balanceOnly.timeline).toEqual([]);
    expect(balanceOnly.summary).toMatchObject({ openingBalanceUSD: -12.3, closingBalanceUSD: -12.3, openingBalanceIQD: -500, closingBalanceIQD: -500 });
  });
  it("rejects invalid/inverted dates, missing cross-store supplier and users without purchasesView", async () => {
    for (const input of [{ ...period, dateFrom: "2026-02-30" }, { ...period, dateFrom: "2026-12-13" }, { ...period, dateTo: "12/12/2026" }]) {
      await expect(caller().accountStatement(input)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
    expect(state.select).not.toHaveBeenCalled();
    await expect(caller().accountStatement({ ...period, supplierId: "foreign" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const employee = supplierPaymentsRouter.createCaller({ ...context, user: { ...context.user, userId: "employee-denied-5", role: "user" } });
    await expect(employee.accountStatement(period)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(state.write).not.toHaveBeenCalled();
  });
  it.each(["en", "ar"])("renders and exports matching opening/closing and period totals in %s, with quoted text cells", async language => {
    state.language = language; state.data = await caller().accountStatement(period);
    container = document.createElement("div"); document.body.append(container); root = createRoot(container);
    await act(async () => root!.render(createElement(SupplierAccountStatement)));
    await act(async () => [...container!.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Select synthetic supplier")!.click());
    const setDates = async (from: string, to: string) => {
      for (const [id, value] of [["pearl05-statement-from", from], ["pearl05-statement-to", to]]) {
        await act(async () => {
          const input = container!.querySelector<HTMLInputElement>(`#${id}`)!;
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
          input.dispatchEvent(new Event("input", { bubbles: true }));
        });
      }
    };
    await setDates(period.dateFrom, period.dateTo);
    const opening = language === "ar" ? "الرصيد الافتتاحي للفترة" : "Period opening balance";
    const closing = language === "ar" ? "الرصيد الختامي للفترة" : "Period closing balance";
    expect(container.textContent).toContain(opening); expect(container.textContent).toContain(closing);
    expect(container.textContent).toContain("130 USD"); expect(container.textContent).toContain("200.4");
    let csv = "";
    vi.stubGlobal("Blob", class { constructor(parts: any[]) { csv = parts.join(""); } });
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn(() => "blob:synthetic") });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    const exportButton = [...container.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.includes(language === "ar" ? "تصدير CSV" : "Export CSV"))!;
    await act(async () => exportButton.click());
    expect(csv).toContain(`"${opening}"`); expect(csv).toContain(`"${closing}"`);
    expect(csv).toContain(",130,10000\r\n"); expect(csv).toContain(",200.4,16500\r\n");
    expect(csv).toContain('Cable, ""A""\nsecond line');
    expect(csv).toContain(",60.5,6000,"); expect(csv).toContain(",20,1000,"); expect(csv).toContain(",-9.9,-500,");
    expect(csv).not.toContain("2026-12-13"); expect(csv).not.toContain("usd-future");
    expect(csv).toContain(`"2026-12-10","${opening}"`); expect(csv).toContain(`"2026-12-12","${closing}"`);
    expect(click).toHaveBeenCalledOnce();
    state.data = await caller().accountStatement({ ...period, dateFrom: "2026-12-06", dateTo: "2026-12-09" });
    await setDates("2026-12-06", "2026-12-09");
    await act(async () => root!.render(createElement(SupplierAccountStatement)));
    expect(container.textContent).toContain(opening); expect(container.textContent).toContain(closing);
    await act(async () => [...container!.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.includes(language === "ar" ? "تصدير CSV" : "Export CSV"))!.click());
    expect(csv).toContain(`"${opening}"`); expect(csv).toContain(`"${closing}"`);
    expect(csv).not.toContain("2026-12-10");
    expect(click).toHaveBeenCalledTimes(2); click.mockRestore();
  });
});
