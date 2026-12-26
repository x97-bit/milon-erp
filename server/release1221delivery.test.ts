/* @vitest-environment jsdom */
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildCarrierStatement, buildDeliveryStatement, DELIVERY_STATEMENT_LIMIT, type DeliveryStatementTransaction } from "../client/src/components/statements/deliveryStatement";
import { buildReportCsv, buildReportHtml, buildReportWorkbook } from "../client/src/components/statements/reportExports";
import { formatReportMoney, reportLabels, selectReport } from "../client/src/components/statements/reportModel";

const state = vi.hoisted(() => ({ query: {} as any, calls: [] as any[] }));
vi.mock("@/lib/trpc", () => ({ trpc: { delivery: { listTransactions: { useQuery: () => { throw Error("Legacy list cannot supply reversals") } }, statement: { useQuery: (input: any, options: any) => {
  state.calls.push({ input, options }); return state.query;
} } } } }));
import { StatementBody } from "../client/src/components/statements/StatementBody";

const card = { kind: "delivery" as const, id: "company-a", name: "Carrier A", code: "C-A", iqd: 700_000, usd: 0, metric: "pending" as const };
const row = (id: string, transactionType: string, amountDinar: number | string | null, date = "2026-12-21", extra: Partial<DeliveryStatementTransaction> = {}): DeliveryStatementTransaction => ({
  id, deliveryCompanyId: card.id, transactionType, transactionDate: date, amountDinar, amountUSD: 0, deliveryFee: 0, ...extra,
});
const build = (transactions: DeliveryStatementTransaction[], extra: Partial<Parameters<typeof buildDeliveryStatement>[0]> = {}) => buildDeliveryStatement({
  card, transactions, lang: "en", period: "All dates", ...extra,
});
const sample = () => [
  row("collection-1", "settlement", 1_000_000, "2026-12-21", { reference: "RCPT-1" }),
  row("return-1", "return", -300_000, "2026-12-20", { saleId: "invoice-1", notes: "Return evidence" }),
  row("sale-1", "sale", 2_000_000, "2026-12-19", { saleId: "invoice-1", deliveryFee: 100_000 }),
];
// Same signed test case, with an unresolved opening supplied by the server.
const statement = () => ({ companyId:card.id,companyName:card.name,referenceFeePolicy:'legacy_reference_only',total:3,page:1,limit:200,hasMore:false,complete:false,
  totals:[{currency:'IQD',opening:null,movement:700000,closing:null,current:700000,total:3,complete:false,reconciliationDifference:null},
          {currency:'USD',opening:0,movement:0,closing:0,current:0,total:0,complete:true,reconciliationDifference:0}],
  items:sample().reverse().map(r=>({eventKey:`delivery:tx:${r.id}:IQD`,sourceId:r.id,reference:r.reference||r.id,date:r.transactionDate,type:r.transactionType,currency:'IQD',
    amount:r.transactionType==='settlement'?-1000000:Number(r.amountDinar),paid:r.transactionType==='settlement'?1000000:null,method:null,reversalOf:null,incomplete:false,balance:null})) });
const net = (data: ReturnType<typeof build>, currency = "IQD") => data.summary.find(item => item.label.startsWith("Net available movements") && item.label.endsWith(currency))?.value;
beforeEach(() => {
  vi.stubGlobal("React", React);
  state.calls.length = 0;
  state.query = { data: statement(), isFetching: false, isError: false, refetch: vi.fn() };
});
afterEach(() => vi.unstubAllGlobals());

describe("release 1221 delivery: signed read-only transaction projection", () => {
  it("shows 2m sale minus 300k return minus 1m collection = 700k available effect, before any fee", () => {
    const data = build(sample());
    expect(data.rows.map(r => r.amount)).toEqual([2_000_000, -300_000, -1_000_000]);
    expect(net(data)).toBe("700,000 IQD");
    expect(data.rows[0].description).toContain("Reference fee only: 100,000 IQD");
    expect(data.notes!.join(" ")).toContain("no fee is added to or deducted");
    expect(data.rows.every(r => r.balance === null)).toBe(true);
    expect(data.rows[1].reference).toContain("return-1");
    expect(data.rows[1].reference).toContain("invoice-1");
    expect(data.rows[2].reference).toContain("RCPT-1");
  });

  it("uses exact return and void effects for the same invoice without reversing its full sale twice", () => {
    const data = build([
      row("void-1", "void", -1_700_000, "2026-12-21", { saleId: "invoice-1" }),
      row("return-1", "return", -300_000, "2026-12-20", { saleId: "invoice-1" }),
      row("sale-1", "sale", 2_000_000, "2026-12-19", { saleId: "invoice-1" }),
    ]);
    expect(data.rows).toHaveLength(3);
    expect(data.rows.map(r => r.amount)).toEqual([2_000_000, -300_000, -1_700_000]);
    expect(data.rows[2].type).toBe("Delivery sale void");
    expect(net(data)).toBe("0 IQD");
  });

  it("preserves positive and negative adjustments and does not cap a company credit at zero", () => {
    const data = build([row("up", "adjustment", 20_000), row("down", "adjustment", -50_000), row("r", "return", -300_000)], { card: { ...card, iqd: -330_000 } });
    expect(data.rows.map(r => r.amount).sort((a, b) => a - b)).toEqual([-300_000, -50_000, 20_000]);
    expect(net(data)).toBe("-330,000 IQD");
    expect(data.summary[0].value).toBe("-330,000 IQD");
    expect(data.notes!.join(" ")).toContain("negative to the company");
  });

  it("retains stored signs even when a type name suggests a decrease", () => {
    const data = build([row("r", "return", 25), row("v", "void", 15), row("s", "sale", -10)]);
    expect(data.rows.map(r => r.amount)).toEqual([-10, 15, 25]);
    expect(net(data)).toBe("30 IQD");
  });

  it("inverts signed settlements: incoming collection reduces, company payout increases", () => {
    const data = build([row("out", "settlement", -100_000), row("in", "settlement", 200_000)]);
    expect(data.rows.map(r => [r.type, r.amount])).toEqual([
      ["Collection from delivery company", -200_000], ["Payment to delivery company", 100_000],
    ]);
    expect(net(data)).toBe("-100,000 IQD");
  });

  it("keeps IQD and USD separate and sums USD cents without a phantom conversion", () => {
    const data = build([
      row("usd-sale", "sale", 0, "2026-12-19", { amountUSD: "100.10" }),
      row("usd-return", "return", 0, "2026-12-20", { amountUSD: "-30.20" }),
      row("usd-receipt", "settlement", 0, "2026-12-21", { amountUSD: "0.30" }),
      row("iqd-sale", "sale", 42),
    ]);
    expect(net(data, "USD")).toBe("69.60 USD");
    expect(net(data)).toBe("42 IQD");
    expect(data.rows.filter(r => r.currency === "USD").map(r => r.amount)).toEqual([100.1, -30.2, -0.3]);
    expect(data.rows.filter(r => r.currency === "IQD")).toHaveLength(1);
  });

  it("filters inclusive business dates, not response order, and never presents directory balance as period closing", () => {
    const transactions = [...sample(), row("later", "sale", 9_000_000, "2026-12-22")];
    const before = JSON.stringify(transactions);
    const data = build(transactions, { dateFrom: "2026-12-20", dateTo: "2026-12-21", card: { ...card, iqd: 9_700_000 } });
    expect(data.rows.map(r => r.amount)).toEqual([-300_000, -1_000_000]);
    expect(net(data)).toBe("-1,300,000 IQD");
    expect(data.summary[0]).toEqual({ label: "Supplied directory balance · all time · IQD", value: "9,700,000 IQD" });
    expect(data.notes!.join(" ")).toContain("independently read all-time");
    expect(JSON.stringify(transactions)).toBe(before);
  });

  it.each([null, "", " ", "invalid", Infinity])("keeps unavailable amount %j unknown in rows and totals rather than zero", amount => {
    const data = build([row("good", "sale", 10), row("missing", "return", amount)]);
    const missing = data.rows.find(r => r.reference.includes("missing"))!;
    expect(Number.isNaN(missing.amount)).toBe(true);
    expect(net(data)).toBe("Unknown");
    expect(data.summary.find(item => item.label.startsWith("Delivery return"))?.value).toBe("Unknown");
    expect(data.warnings.join(" ")).toContain("not replaced with zero");
    expect(buildReportCsv(data, "en")).toContain('"Unknown"');
  });

  it("distinguishes zero from unavailable currency and directory data", () => {
    const zero = build([row("zero", "adjustment", 0)], { card: { ...card, iqd: null } });
    expect(zero.rows).toHaveLength(1); expect(zero.rows[0].amount).toBe(0); expect(net(zero)).toBe("0 IQD");
    expect(zero.summary[0].value).toBe("Unknown");
    const missingUSD = build([row("s", "sale", 10, "2026-12-21", { amountUSD: null })]);
    expect(missingUSD.rows.find(r => r.currency === "USD")!.amount).toBeNaN();
    expect(net(missingUSD, "USD")).toBe("Unknown");
    expect(net(missingUSD)).toBe("10 IQD");
  });

  it("flags missing reversal source, does not synthesize a balancing reversal from current balance", () => {
    const data = build([row("settlement", "settlement", 500)], { card: { ...card, iqd: 0 } });
    expect(data.status).toBe("incomplete");
    expect(data.warnings[0]).toContain("Settlement reversals are stored separately");
    expect(data.rows).toHaveLength(1); expect(data.rows[0].amount).toBe(-500);
    expect(net(data)).toBe("-500 IQD");
  });

  it("shows an unsupported reversal record without assigning it a fabricated effect", () => {
    const data = build([row("unsupported", "settlement_reversal", 100)]);
    expect(data.rows).toHaveLength(1);
    expect(data.rows[0].type).toContain("Unsupported type: settlement_reversal");
    expect(data.rows[0].amount).toBeNaN(); expect(net(data)).toBe("Unknown");
    expect(data.summary.some(item => item.label.startsWith("Delivery adjustment"))).toBe(false);
  });

  it("flags undated and invalid-dated transactions instead of guessing which period they belong to", () => {
    const data = build([row("empty-date", "sale", 50, ""), row("bad-date", "return", -10, "2026-02-30"), row("valid", "sale", 20)], { dateFrom: "2026-12-21", dateTo: "2026-12-21" });
    expect(data.rows).toHaveLength(1); expect(net(data)).toBe("20 IQD");
    expect(data.warnings.filter(w => w.includes("without a valid date"))).toHaveLength(2);
    expect(data.status).toBe("incomplete");
  });

  it("applies the response cap before period filtering and explicitly says narrowing cannot recover older records", () => {
    const transactions = Array.from({ length: DELIVERY_STATEMENT_LIMIT }, (_, n) => row(`sale-${n}`, "sale", 1, "2026-12-21"));
    transactions.push(row("truncated-old", "return", -500, "2026-12-19"));
    const data = build(transactions, { dateFrom: "2026-12-19", dateTo: "2026-12-19" });
    expect(data.rows).toHaveLength(0);
    expect(data.warnings.join(" ")).toContain("latest 2,000 transactions by creation time");
    expect(data.warnings.join(" ")).toContain("does not retrieve truncated records");
    expect(data.status).toBe("incomplete");
  });

  it("does not count a repeated transaction ID twice and does not deduplicate distinct events sharing an invoice", () => {
    const data = build([row("same", "return", -10), row("same", "return", -10), row("other", "return", -10)]);
    expect(data.rows).toHaveLength(2); expect(net(data)).toBe("-20 IQD");
    expect(data.warnings.join(" ")).toContain("Duplicate transaction ID");
  });

  it("signals a missing invoice source link without discarding or inventing its stored effect", () => {
    const data = build([row("unlinked", "return", -40)]);
    expect(data.warnings.join(" ")).toContain("Source invoice link unavailable");
    expect(data.rows[0].reference).toBe("unlinked");
    expect(net(data)).toBe("-40 IQD");
    expect(data.rows).toHaveLength(1);
  });

  it("fails closed on foreign company data", () => {
    const transactions = [row("foreign", "sale", 10, "2026-12-21", { deliveryCompanyId: "company-b" })];
    expect(() => build(transactions)).toThrow("identity mismatch");
    state.query.data = { ...statement(), companyId: transactions[0].deliveryCompanyId };
    const html = renderToStaticMarkup(createElement(StatementBody, { card, lang: "en", compact: false }));
    expect(html).toContain("Statement unavailable. Export disabled.");
    expect(html).not.toContain("xm-report__exports");
  });
});

describe("release 1221 delivery: display and export parity", () => {
  it("keeps incompleteness visible in compact preview without enabling export controls", () => {
    const html = renderToStaticMarkup(createElement(StatementBody, { card, lang: "en", compact: true }));
    expect(build(sample()).warnings[0]).toContain("Settlement reversals are stored separately");
    expect(html).toContain("Statement evidence is incomplete");
    expect(html).not.toContain("Settlement reversals are stored separately");
    expect(html).toContain("Incomplete");
    expect(html).toContain("Preview only");
    expect(html).not.toContain("xm-report__exports");
    expect(html).not.toContain("Print / Save PDF");
  });

  it.each(["en", "ar", "ckb"] as const)("renders localized signed rows and incompleteness in StatementBody and all exports for %s", async lang => {
    const data = buildCarrierStatement({card, statement:state.query.data,lang,period:"All dates"});
    expect(data.rows.map(r=>r.amount)).toEqual(build(sample(),{lang}).rows.map(r=>r.amount));
    const html = renderToStaticMarkup(createElement(StatementBody, { card, lang, compact: false }));
    const print = buildReportHtml(data, lang), csv = buildReportCsv(data, lang);
    expect(state.calls[0].input).toEqual({ companyId: card.id, from: undefined, to: undefined, page: 1, limit: 200 });
    expect(state.calls[0].options.retry).toBe(false);
    expect(html).toContain(`dir="${lang === "en" ? "ltr" : "rtl"}"`);
    for (const text of [data.warnings[0], data.rows[1].type, data.notes![2], reportLabels(lang).incomplete]) {
      expect(html).toContain(text); expect(print).toContain(text); expect(csv).toContain(text);
    }
    expect(html).toContain(formatReportMoney(-300_000, "IQD", lang, true));
    expect(print).toContain(formatReportMoney(-300_000, "IQD", lang, true));
    expect(csv).toContain('"-300000"');
    const workbook = await buildReportWorkbook(data, lang);
    const sheet = workbook.worksheets[1];
    expect(sheet.getCell("F2").value).toBe(2_000_000);
    expect(sheet.getCell("F3").value).toBe(-300_000);
    expect(sheet.getCell("F4").value).toBe(-1_000_000);
    expect(sheet.getCell("G3").value).toBe(reportLabels(lang).unknown);
    expect(workbook.worksheets[0].getColumn(2).values).toContain(data.warnings[0]);
  });

  it("keeps warnings and the supplied period summary when filtering table/export to returns only", () => {
    const data = build(sample()), options = { type: "Delivery return" };
    expect(selectReport(data, options).rows.map(r => r.amount)).toEqual([-300_000]);
    for (const output of [buildReportHtml(data, "en", options), buildReportCsv(data, "en", options)]) {
      expect(output).toContain(data.warnings[0]); expect(output).toContain("700,000 IQD");
      expect(output).toContain("return-1"); expect(output).not.toContain("collection-1");
    }
  });

  it("does not enable display or export on a failed or still-fetching query", () => {
    state.query.isError = true;
    let html = renderToStaticMarkup(createElement(StatementBody, { card, lang: "en", compact: false }));
    expect(html).toContain("Export disabled"); expect(html).not.toContain("xm-report__exports");
    state.query.isError = false; state.query.isFetching = true;
    html = renderToStaticMarkup(createElement(StatementBody, { card, lang: "en", compact: false }));
    expect(html).toContain("Loading statement"); expect(html).not.toContain("xm-report__exports");
  });
});
