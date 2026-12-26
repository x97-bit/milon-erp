/* @vitest-environment jsdom */
import React, { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildCarrierStatement, buildDeliveryStatement, CARRIER_STATEMENT_PAGE_SIZE, validCarrierStatement, type CarrierStatement } from "../client/src/components/statements/deliveryStatement";
import { buildReportCsv, buildReportHtml, buildReportWorkbook } from "../client/src/components/statements/reportExports";
import { reportLabels, selectReport } from "../client/src/components/statements/reportModel";

const state = vi.hoisted(() => ({ calls: [] as any[], query: {} as any, reply: undefined as undefined | ((input: any) => CarrierStatement), legacy: vi.fn() }));
vi.mock("@/lib/trpc", () => ({ trpc: { delivery: {
  statement: { useQuery: (input: any, options: any) => {
    state.calls.push({ input, options });
    return { ...state.query, data: state.reply ? state.reply(input) : state.query.data };
  } },
  listTransactions: { useQuery: state.legacy },
} } }));
import { StatementBody } from "../client/src/components/statements/StatementBody";

const card = { kind: "delivery" as const, id: "company-a", name: "Stale directory name", code: "C-A", iqd: 999999, usd: 999, metric: "pending" as const };
const item = (key: string, type: string, amount: number | null, date = "2026-12-24", extra: Partial<CarrierStatement["items"][number]> = {}): CarrierStatement["items"][number] => ({
  eventKey: `delivery:tx:${key}:IQD`, sourceId: key, reference: `REF-${key}`, date, type, currency: "IQD", amount, paid: null, method: null, reversalOf: null, incomplete: false, balance: 0, ...extra,
});
function snapshot(items = [item("sale", "sale", 150000, "2026-12-23", { balance: 150000 }),
  item("cash", "settlement", -145000, "2026-12-24", { paid: 145000, method: "cash", balance: 5000 }),
  item("fee", "adjustment", -5000, "2026-12-24", { balance: 0 }),
  item("fee-reverse", "adjustment", 5000, "2026-12-25", { balance: 5000 }),
  item("reverse", "delivery_settlement_reversal", 145000, "2026-12-26", { eventKey: "delivery:reversal:reverse:IQD", reversalOf: "delivery:tx:cash:IQD", paid: -145000, balance: 150000 })]): CarrierStatement {
  return { companyId: card.id, companyName: "Actual carrier", total: items.length, page: 1, limit: CARRIER_STATEMENT_PAGE_SIZE, hasMore: false, complete: true, referenceFeePolicy: "legacy_reference_only", items,
    totals: [
      { currency: "IQD", opening: 0, movement: 150000, closing: 150000, current: 150000, total: items.filter(r => r.currency === "IQD").length, complete: true, reconciliationDifference: 0 },
      { currency: "USD", opening: 0, movement: 0, closing: 0, current: 0, total: items.filter(r => r.currency === "USD").length, complete: true, reconciliationDifference: 0 },
    ] };
}
const project = (a = snapshot(), lang: "en" | "ar" | "ckb" = "en", multipleReads = false) => buildCarrierStatement({ card, statement: a, lang, period: "All dates", multipleReads });
let root: Root | undefined, host: HTMLDivElement | undefined;
beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  sessionStorage.clear(); localStorage.clear(); state.calls = []; state.reply = undefined; state.legacy.mockClear();
  state.query = { data: snapshot(), isError: false, isFetching: false, refetch: vi.fn() };
});
afterEach(async () => { await act(async () => root?.unmount()); host?.remove(); host = undefined; root = undefined; vi.unstubAllGlobals(); });
async function mount(compact = false) {
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
  await act(async () => root!.render(createElement(StatementBody, { card, lang: "en", compact })));
}
async function rerender() { await act(async () => root!.render(createElement(StatementBody, { card, lang: "en", compact: false }))); }
async function click(label: string) {
  const button = [...host!.querySelectorAll("button")].find(node => node.textContent === label);
  expect(button, label).toBeDefined(); await act(async () => button!.click());
}
function paged(total = 205): (input: any) => CarrierStatement {
  const all = Array.from({ length: total }, (_, n) => item(String(n).padStart(5, "0"), "adjustment", 1, "2026-12-24", { balance: n + 1 }));
  return input => {
    const a = snapshot(all.slice((input.page - 1) * input.limit, input.page * input.limit));
    a.total = total; a.page = input.page; a.hasMore = input.page * input.limit < total;
    a.totals[0] = { ...a.totals[0], total, movement: total, closing: total, current: total };
    return a;
  };
}

describe("XM-09-03 authoritative carrier projection", () => {
  it("keeps original settlement, approved fee adjustment and dated reversals exactly once without sign inversion", () => {
    const a = snapshot(), before = JSON.stringify(a), data = project(a);
    expect(validCarrierStatement(a, card.id, 1)).toBe(true);
    expect(data.rows.map(r => r.amount)).toEqual([150000, -145000, -5000, 5000, 145000]);
    expect(data.rows.map(r => r.balance)).toEqual([150000, 5000, 0, 5000, 150000]);
    expect(data.rows[4].description).toContain("Reversal of: delivery:tx:cash:IQD");
    expect(data.rows[4].reference).toContain("delivery:reversal:reverse:IQD");
    expect(data.status).toBe("matched"); expect(data.identity).toBe("Actual carrier · C-A · company-a");
    expect(data.identity).not.toContain(card.name); expect(JSON.stringify(data)).not.toContain("999999");
    expect(JSON.stringify(a)).toBe(before);
  });
  it("uses full supplied period totals, not loaded rows or stale directory values; current differs from closing", () => {
    const a = snapshot([item("old-settlement-reversal", "delivery_settlement_reversal", 145000)]);
    a.total = 205; a.hasMore = true; a.totals[0] = { ...a.totals[0], total: 205, opening: 100, movement: 300, closing: 400, current: -700 };
    const data = project(a);
    expect(data.summary).toEqual(expect.arrayContaining([
      { label: "Opening · IQD", value: "100 IQD" }, { label: "Period movement · IQD", value: "300 IQD" },
      { label: "Period closing · IQD", value: "400 IQD" }, { label: "Current balance · IQD", value: "-700 IQD" },
    ]));
    expect(data.status).toBe("incomplete"); expect(data.warnings.join(" ")).toContain("1/205");
    expect(data.notes!.join(" ")).toContain("Historical deliveryFee is reference only");
    expect(data.notes!.join(" ")).toContain("Approved fee deductions and their reversals are already included once");
  });
  it("preserves unknown amounts and incomplete history rather than inventing opening or closing", () => {
    const a = snapshot([item("unknown", "unsupported_legacy_type", null, "2026-12-24", { incomplete: true, balance: null })]);
    a.complete = false; a.totals[0] = { ...a.totals[0], complete: false, opening: null, closing: null, current: 50, reconciliationDifference: 50 };
    const data = project(a);
    expect(data.status).toBe("incomplete"); expect(data.rows[0].amount).toBeNaN(); expect(data.rows[0].balance).toBeNull();
    expect(data.rows[0].type).toBe("unsupported_legacy_type");
    expect(data.summary.find(s => s.label === "Opening · IQD")!.value).toBe("Unknown");
    expect(data.summary.find(s => s.label === "Period closing · IQD")!.value).toBe("Unknown");
    expect(data.summary.find(s => s.label === "Reconciliation difference · IQD")!.value).toBe("50 IQD");
    expect(data.warnings.join(" ")).toContain("no balancing amount is invented");
    expect(buildReportCsv(data, "en")).toContain('"Unknown"');
  });
  it("retains distinct events sharing a reference and separates currencies without conversion", () => {
    const a = snapshot([item("a", "sale", 12, "2026-12-24", { reference: "SAME" }), item("b", "return", -2, "2026-12-24", { reference: "SAME" }),
      item("usd", "settlement", -0.3, "2026-12-24", { currency: "USD", eventKey: "delivery:tx:usd:USD", balance: 0.1 })]);
    a.totals[1] = { ...a.totals[1], movement: -0.3, closing: 0.1, current: 0.1 };
    const data = project(a);
    expect(data.rows.map(r => r.amount)).toEqual([12, -2, -0.3]);
    expect(selectReport(data, { currency: "USD" }).rows).toHaveLength(1);
    expect(data.summary.find(s => s.label === "Period movement · USD")!.value).toBe("-0.30 USD");
  });
  it.each(["en", "ar", "ckb"] as const)("carries source rows, warnings and safety notes into display, HTML, CSV and XLSX in %s", async lang => {
    const a = snapshot(); a.complete = false; a.totals[0] = { ...a.totals[0], complete: false, opening: null, closing: null, reconciliationDifference: 1 };
    state.query.data = a;
    const data = project(a, lang), html = renderToStaticMarkup(createElement(StatementBody, { card, lang, compact: false }));
    for (const output of [html, buildReportHtml(data, lang), buildReportCsv(data, lang)]) {
      expect(output).toContain(reportLabels(lang).incomplete); expect(output).toContain(data.warnings[0]);
      expect(output).toContain(data.notes![2]); expect(output).toContain(data.rows[4].type);
      expect(output).toContain("Actual carrier"); expect(output).toContain("delivery:reversal:reverse:IQD");
    }
    const book = await buildReportWorkbook(data, lang);
    expect(book.worksheets[1].getCell("F3").value).toBe(-145000);
    expect(book.worksheets[1].getCell("F4").value).toBe(-5000);
    expect(book.worksheets[1].getCell("F6").value).toBe(145000);
    expect(book.worksheets[1].getCell("G6").value).toBe(reportLabels(lang).unknown);
    expect(book.worksheets[0].getColumn(2).values).toContain(data.warnings[0]);
    expect(state.calls[0].input).toEqual({ companyId: card.id, from: undefined, to: undefined, page: 1, limit: 200 });
    expect(state.calls[0].options.retry).toBe(false); expect(state.legacy).not.toHaveBeenCalled();
  });
  it("retains the legitimate legacy adapter and its explicit missing-reversal disclaimer", () => {
    const data = buildDeliveryStatement({ card, lang: "en", period: "All dates", transactions: [
      { id: "old", deliveryCompanyId: card.id, transactionType: "sale", transactionDate: "2020-01-01", amountDinar: 15, amountUSD: 0 },
    ] });
    expect(data.rows[0].amount).toBe(15); expect(data.rows[0].date).toBe("2020-01-01");
    expect(data.status).toBe("incomplete"); expect(data.warnings[0]).toContain("Settlement reversals are stored separately");
  });
});

describe("XM-09-03 safe carrier paging and period integration", () => {
  it("loads beyond 2,000 events without silent cutoff and declares independently read export scope", async () => {
    state.reply = paged(2005); await mount();
    expect(host!.textContent).toContain("200/2005");
    for (let page = 2; page <= 11; page++) await click("Load next movement page");
    expect(host!.querySelectorAll(".xm-report__transactions tbody tr")).toHaveLength(2005);
    expect(host!.textContent).toContain("single snapshot is unverified");
    expect(host!.textContent).toContain("Audit status: Unchecked");
    expect(host!.textContent).not.toContain("Rows and exports are incomplete");
    expect(host!.textContent).not.toContain("Load next movement page");
    expect(state.calls.at(-1).input.page).toBe(11);
    expect(state.legacy).not.toHaveBeenCalled();
  }, 15000);
  it("does not repeat a page on a rapid double click", async () => {
    state.reply = paged(405); await mount();
    const button = [...host!.querySelectorAll("button")].find(node => node.textContent === "Load next movement page")!;
    await act(async () => { button.click(); button.click(); });
    expect(state.calls.at(-1).input.page).toBe(2);
    expect(host!.querySelectorAll(".xm-report__transactions tbody tr")).toHaveLength(400);
  });
  it.each(["company", "page", "limit", "missing-row", "hasMore", "duplicate", "changed-totals", "order"])("blocks exports on invalid or drifting %s evidence and restarts from page one", async reason => {
    const read = paged();
    state.reply = input => {
      const a = read(input); if (input.page === 1) return a;
      if (reason === "company") a.companyId = "foreign";
      if (reason === "page") a.page = 1;
      if (reason === "limit") a.limit = 50;
      if (reason === "missing-row") a.items.pop();
      if (reason === "hasMore") a.hasMore = true;
      if (reason === "duplicate") a.items[0] = item("00000", "adjustment", 1);
      if (reason === "changed-totals") a.totals[0].current = Number(a.totals[0].current) + 1;
      if (reason === "order") a.items.reverse();
      return a;
    };
    await mount(); await click("Load next movement page");
    expect(host!.textContent).toContain("Statement unavailable. Export disabled.");
    expect(host!.querySelector(".xm-report__exports")).toBeNull(); expect(host!.querySelector(".xm-report")).toBeNull();
    await click("Retry"); expect(state.calls.at(-1).input.page).toBe(1);
    expect(host!.querySelectorAll(".xm-report__transactions tbody tr")).toHaveLength(200);
  });
  it("forwards inclusive business-date filters to the source and resets accumulated pages", async () => {
    state.reply = paged(); await mount(); await click("Load next movement page");
    const dates = host!.querySelectorAll<HTMLInputElement>('input[type="date"]');
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(dates[0], "2026-12-24"); dates[0].dispatchEvent(new Event("input", { bubbles: true }));
      setter.call(dates[1], "2026-12-24"); dates[1].dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 250)); });
    expect(state.calls.at(-1).input).toEqual({ companyId: card.id, from: "2026-12-24", to: "2026-12-24", page: 1, limit: 200 });
    expect(host!.querySelectorAll(".xm-report__transactions tbody tr")).toHaveLength(200);
    expect(host!.textContent).toContain("200/205");
  });
  it.each(["fetching", "error", "store-change"])("hides all report/export content while %s", async mode => {
    sessionStorage.setItem("currentStoreId", "store-a"); await mount();
    if (mode === "fetching") state.query.isFetching = true;
    if (mode === "error") state.query.isError = true;
    if (mode === "store-change") sessionStorage.setItem("currentStoreId", "store-b");
    await rerender(); expect(host!.querySelector(".xm-report")).toBeNull();
    expect(host!.querySelector(".xm-report__exports")).toBeNull();
    expect(host!.textContent).toContain(mode === "fetching" ? "Loading statement" : "Export disabled");
  });
  it("keeps compact mode control-free and explicitly incomplete when more source pages exist", () => {
    state.query.data = paged()({ page: 1, limit: 200 });
    const html = renderToStaticMarkup(createElement(StatementBody, { card, lang: "en", compact: true }));
    expect(html).toContain("200/205"); expect(html).toContain("Incomplete"); expect(html).toContain("Preview only");
    expect(html).not.toContain("xm-report__exports"); expect(html).not.toContain("Load next movement page");
  });
  it("rejects foreign identity, unsupported currency, invalid dates and invented reference-fee effects", () => {
    for (const mutate of [
      (a: CarrierStatement) => { a.companyId = "other"; },
      (a: CarrierStatement) => { a.items[0].currency = "EUR"; },
      (a: CarrierStatement) => { a.items[0].date = "2026-02-30"; },
      (a: CarrierStatement) => { a.items[0].eventKey = "delivery:fee:old:IQD"; },
      (a: CarrierStatement) => { a.items[0].amount = NaN; },
      (a: CarrierStatement) => { a.items[0].amount = null; },
      (a: CarrierStatement) => { a.totals[0].closing = null; },
      (a: CarrierStatement) => { a.total++; },
    ]) { const a = snapshot(); mutate(a); expect(validCarrierStatement(a, card.id, 1)).toBe(false); }
    expect(validCarrierStatement(snapshot(), card.id, 1, "2026-12-24", "2026-12-24")).toBe(false);
    expect(() => project({ ...snapshot(), companyId: "other" })).toThrow("identity mismatch");
  });
});
