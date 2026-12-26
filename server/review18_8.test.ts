/* @vitest-environment jsdom */
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ sales: [] as any[], single: undefined as any, exchanges: [] as any[] | undefined, selectQueue: [] as any[][], where: [] as any[] }));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ canView: () => false }) }));
vi.mock("@/lib/trpc", () => {
  const mutation = { useMutation: () => ({ mutate: vi.fn(), mutateAsync: vi.fn() }) };
  return { trpc: {
    useUtils: () => ({ sales: { list: { invalidate: vi.fn() } }, inventory: { list: { invalidate: vi.fn() } } }),
    settings: { getAll: { useQuery: () => ({ data: undefined }) } },
    exchanges: { listBySale: { useQuery: () => ({ data: state.exchanges, isError: false, isLoading: state.exchanges === undefined }) } },
    sales: {
      list: { useQuery: () => ({ data: { items: state.sales }, isError: false }) },
      getById: { useQuery: () => ({ data: state.single, isError: false }) },
      create: mutation, update: mutation, updateItem: mutation, delete: mutation, deleteItem: mutation, bulkDelete: mutation,
    },
  } };
});
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ text: (ar: string) => ar, isRtl: true }) }));
vi.mock("@/components/ui/dialog", () => {
  const part = ({ children }: any) => React.createElement("div", null, children);
  return { Dialog: part, DialogContent: part, DialogHeader: part, DialogTitle: part, DialogDescription: part };
});
vi.mock("@/components/InvoiceQRCode", () => ({ InvoiceQRCode: () => null }));
// In-memory query chains only; no driver, environment secrets or database access.
vi.mock("./db", () => ({
  db: { select: () => {
    const chain: any = {};
    for (const method of ["from", "orderBy", "limit", "offset"]) chain[method] = () => chain;
    chain.where = (condition: any) => { state.where.push(condition); return chain; };
    chain.then = (resolve: any, reject: any) => Promise.resolve(state.selectQueue.shift() || []).then(resolve, reject);
    return chain;
  } },
  schema: {
    sales: { id: "sales.id", storeId: "sales.storeId", createdAt: "sales.createdAt", status: "sales.status" },
    saleItems: { saleId: "saleItems.saleId", storeId: "saleItems.storeId" },
    returns: { saleId: "returns.saleId", storeId: "returns.storeId", status: "returns.status" },
    exchanges: { saleId: "exchanges.saleId", storeId: "exchanges.storeId", status: "exchanges.status", originalItemId: "exchanges.originalItemId" },
  },
}));
vi.mock("drizzle-orm", async (original) => ({
  ...await original<any>(),
  eq: (...args: any[]) => ({ type: "eq", args }),
  and: (...args: any[]) => ({ type: "and", args }),
  inArray: (...args: any[]) => ({ type: "inArray", args }),
  desc: (value: any) => ({ type: "desc", value }),
}));
vi.mock("./financePostingService", () => ({ addCashTransaction: vi.fn(), addJournalEntry: vi.fn(), assertSalesTillOpen: vi.fn(), requireCashTransaction: vi.fn() }));

import { useSalesStore } from "@/hooks/useSalesStore";
import { Invoice } from "@/components/Invoice";
import { generatePDFHTML, InvoiceModal } from "@/components/InvoiceModal";
import { salesRouter } from "./salesRouter";

let store: ReturnType<typeof useSalesStore>;
let root: Root | undefined;
let host: HTMLDivElement;
function Harness({ targetId }: { targetId?: string }) { store = useSalesStore({ targetId }); return null; }
async function render(element: React.ReactElement) {
  if (!root) { host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host); }
  await act(async () => root!.render(element));
}
const line = (id: string, patch = {}) => ({ id, saleId: "sale-8", inventoryId: `stock-${id}`, name: id, imei: `imei-${id}`, quantity: 1, priceDinar: 100000, priceUSD: "10.50", status: "sold", ...patch });
const sale = (items: any[], patch = {}) => ({ id: "sale-8", status: "posted", storeId: "store-8", invoiceNumber: "SE0008", sellerName: "seller", customerName: "customer", saleDate: "2026-12-17", createdAt: new Date("2026-12-17"), totalPriceDinar: 230000, totalPriceUSD: 31.5, subtotalDinar: 250000, discountAmount: 20000, items, ...patch });
const entry = (items: any[], patch = {}) => ({ ...sale(items), item: "", color: "", imei: "", priceDinar: 230000, priceUSD: 31.5, ...patch }) as any;
const settings = {} as any;
const row = (html: string, name: string) => Array.from(html.matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/g), match => match[0]).find(text => text.includes(name))!;
beforeEach(() => {
  Object.assign(globalThis, { React, IS_REACT_ACT_ENVIRONMENT: true });
  state.sales = []; state.single = undefined; state.exchanges = []; state.selectQueue = []; state.where = [];
});
afterEach(async () => { if (root) { await act(async () => root!.unmount()); root = undefined; host.remove(); } });

describe("review18 #8 completed exchange invoice lines", () => {
  it("direct lookup marks exchanged originals in the same store without relying on a client fetch", async () => {
    const lines = [line("old"), line("replacement")];
    state.selectQueue = [[sale(lines)], lines, [{ originalItemId: "old" }]];
    const result = await salesRouter.createCaller({ req: {} as any, res: {} as any, user: { userId: "owner-8", storeId: "store-8", role: "admin", name: "owner" } }).getById("sale-8");
    expect(result?.items.map(i => [i.id, i.exchangedOut])).toEqual([["old", true], ["replacement", false]]);
    expect(state.where).toContainEqual({ type: "and", args: [
      { type: "eq", args: ["exchanges.saleId", "sale-8"] },
      { type: "eq", args: ["exchanges.storeId", "store-8"] },
      { type: "eq", args: ["exchanges.status", "completed"] },
    ] });
    state.single = result; state.exchanges = undefined;
    await render(React.createElement(Harness, { targetId: "sale-8" }));
    expect(store.entries[0].items![0].exchangedOut).toBe(true);
  });

  it("real sales.list marks only evidenced originals, keeps history and canonical money", async () => {
    const lines = [line("old", { status: "returned", returnedQuantity: 1, purchaseCostDinar: 60000 }), line("replacement", { purchaseCostDinar: 50000 }), line("ordinary-return", { status: "returned", returnedQuantity: 1 })];
    state.selectQueue = [[{ count: 1 }], [sale(lines)], lines, [], [{ originalItemId: "old" }]];
    const result = await salesRouter.createCaller({ req: {} as any, res: {} as any, user: { userId: "owner-8", storeId: "store-8", role: "admin", name: "owner" } }).list({ page: 1 });
    expect(result.items[0].items.map(i => [i.id, i.exchangedOut])).toEqual([["old", true], ["replacement", false], ["ordinary-return", false]]);
    expect(result.items[0]).toMatchObject({ invoiceNumber: "SE0008", totalPriceDinar: 230000, totalPriceUSD: 31.5, totalCost: 50000, profit: 180000 });
    expect(result.items[0].items[0]).toMatchObject({ status: "returned", priceDinar: 100000, priceUSD: "10.50", quantity: 1 });
    expect(state.where).toContainEqual({ type: "and", args: [
      { type: "inArray", args: ["exchanges.saleId", ["sale-8"]] },
      { type: "eq", args: ["exchanges.storeId", "store-8"] },
      { type: "eq", args: ["exchanges.status", "completed"] },
    ] });
    state.sales = result.items;
    await render(React.createElement(Harness));
    expect(store.entries[0].items![0]).toMatchObject({ exchangedOut: true, status: "returned", priceDinar: 100000, priceUSD: 10.5 });
    expect(store.entries[0].items![2].exchangedOut).toBe(false);
    expect(store.totalRevenueDinar).toBe(230000);
  });

  it("target invoice matches sale and completed original id, not return status or pending/cancelled evidence", async () => {
    state.single = sale([line("old", { status: "returned" }), line("ordinary", { status: "returned" }), line("pending"), line("cancelled"), line("foreign")]);
    state.exchanges = [
      { saleId: "sale-8", status: "completed", originalItemId: "old" },
      { saleId: "sale-8", status: "pending", originalItemId: "pending" },
      { saleId: "sale-8", status: "cancelled", originalItemId: "cancelled" },
      { saleId: "other-sale", status: "completed", originalItemId: "foreign" },
    ];
    await render(React.createElement(Harness, { targetId: "sale-8" }));
    expect(store.entries[0].items!.map(i => i.exchangedOut)).toEqual([true, false, false, false, false]);
    expect(store.entries[0].items![0].status).toBe("returned");
  });

  it("does not expose a target invoice as a positive old sale before exchange evidence loads", async () => {
    state.single = sale([line("old", { status: "returned" })]); state.exchanges = undefined;
    await render(React.createElement(Harness, { targetId: "sale-8" }));
    expect(store.entries).toEqual([]);
    expect(store.isLoading).toBe(true);
    state.exchanges = [{ saleId: "sale-8", status: "completed", originalItemId: "old" }];
    await render(React.createElement(Harness, { targetId: "sale-8" }));
    expect(store.entries[0].items![0].exchangedOut).toBe(true);
  });

  it.each(["preview", "print"])("%s keeps old identity, suppresses positive amounts only on exchanged originals and preserves ordinary returns", (mode) => {
    const input = entry([
      line("old<unsafe>", { priceUSD: 10.5, status: "returned", exchangedOut: true }),
      line("replacement", { priceDinar: 150000, priceUSD: 21 }),
      line("ordinary-return", { priceUSD: 10.5, status: "returned" }),
    ]);
    const before = JSON.stringify(input);
    const output = mode === "print" ? generatePDFHTML(input, settings, "") : renderToStaticMarkup(React.createElement(Invoice, { entry: input, businessSettings: settings }));
    const old = row(output, "old&lt;unsafe&gt;");
    expect(old).toContain('data-exchanged-out="true"');
    expect(old).toContain("مستبدل — للتوثيق فقط (ليس بيعاً جديداً)");
    expect(old).toContain("imei-old&lt;unsafe&gt;");
    expect(old).not.toContain("100,000 IQD"); expect(old).not.toContain("$10.50");
    expect(row(output, "replacement")).toContain("150,000 IQD");
    expect(row(output, "ordinary-return")).toContain("100,000 IQD");
    expect(row(output, "ordinary-return")).not.toContain("data-exchanged-out");
    expect(output).toContain("230,000 IQD"); expect(output).toContain("20,000 IQD");
    if (mode === "print") expect(output).toContain("$31.50");
    expect(JSON.stringify(input)).toBe(before);
  });

  it("legacy subtotal/USD/quantity display fallbacks exclude chained historical exchange originals", () => {
    const input = entry([
      line("first-old", { exchangedOut: true, status: "returned", priceUSD: 8 }),
      line("second-old", { exchangedOut: true, status: "returned", priceUSD: 9 }),
      line("current", { priceDinar: 80000, priceUSD: 12.5 }),
    ], { subtotalDinar: undefined, discountAmount: undefined, priceDinar: 80000, priceUSD: 0 });
    const output = generatePDFHTML(input, settings, "");
    expect(output).toContain("$12.50"); expect(output).not.toContain("$29.50");
    expect(output).not.toContain("خصم");
    const document = new DOMParser().parseFromString(output, "text/html");
    const quantityLabel = Array.from(document.querySelectorAll("span")).find(s => s.textContent === "إجمالي الكمية")!;
    expect(quantityLabel.nextElementSibling!.textContent).toBe("1");
    expect(input.items).toHaveLength(3);
  });

  it("return/exchange buttons retain original indexes and returned disabling; replacement stays actionable", async () => {
    const items = [line("old", { status: "returned", exchangedOut: true }), line("replacement"), line("ordinary-return", { status: "returned" })];
    const input = entry(items); const callback = vi.fn();
    await render(React.createElement(InvoiceModal, { entry: input, isOpen: true, onClose: vi.fn(), showReturnExchange: true, onReturnExchange: callback }));
    const buttons = Array.from(host.querySelectorAll<HTMLButtonElement>(".pearl-sales-return-options button"));
    expect(buttons).toHaveLength(3);
    expect(buttons.map(b => b.disabled)).toEqual([true, false, true]);
    await act(async () => buttons[1].click());
    expect(callback).toHaveBeenCalledWith(input, 1, items[1]);
  });
});
