import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { buildPurchasesDocument, type DocumentContext } from "../client/src/utils/reportsHubDocuments";
import { buildReportPdfHtml, buildReportSheets } from "../client/src/utils/reportsHubExports";

const state = vi.hoisted(() => ({ results: [] as unknown[], queries: [] as unknown[] }));
vi.mock("./db", () => ({
  db: { execute: vi.fn(async (query) => { state.queries.push(query); return [state.results.shift() || [], []]; }) },
  queryCache: { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined) },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
  schema: { subscriptions: { storeId: "storeId" } },
}));
vi.mock("./permissionMiddleware", () => ({ requirePermission: () => async ({ next }: any) => next() }));
const { reportsRouter, purchaseReportPayment } = await import("./reportsRouter");
const ctx = { req: {} as any, res: {} as any, user: { userId: "rpt-review-owner", storeId: "rpt-review-synthetic", role: "store_admin" as const, name: "Synthetic" } };
const english: DocumentContext = { text: (_ar, en) => en, storeName: "Synthetic", periodLabel: "November 2026", generatedAt: "2026-11-25" };
const initial = { sourceType: "supplier", payMethod: "partial", purchaseCurrency: "USD", paymentCurrency: "USD", paymentTotal: "100.10", paidNow: "40.05", total: "100.10", dueDate: "2026-12-01" };

beforeEach(() => { state.results.length = 0; state.queries.length = 0; });

describe("purchase report payment facts are initial snapshots, not allocated current debt", () => {
  it.each([
    ["cash", "IQD", 1000, 1000, "paid", 0],
    ["credit", "IQD", 1000, 0, "credit", 1000],
    ["partial", "IQD", 1000, 350, "partial", 650],
    ["cash", "USD", 100.10, 100.10, "paid", 0],
    ["credit", "USD", 100.10, 0, "credit", 100.10],
    ["partial", "USD", 100.10, 40.05, "partial", 60.05],
  ])("%s %s snapshot keeps purchase currency", (method, currency, total, paidNow, status, remaining) => {
    for (const sourceType of ["supplier", "customer"]) {
      expect(purchaseReportPayment({ ...initial, sourceType, payMethod: method, paymentCurrency: currency, paymentTotal: total, paidNow })).toMatchObject({
        paymentBasis: "initial", paymentStatus: status, paymentCurrency: currency, paymentTotal: total, paidNow, remaining,
      });
    }
  });

  it("retains original paid-now/status and flags a reversal instead of inventing a new credit purchase", () => {
    expect(purchaseReportPayment({ ...initial, paymentReversed: 1 })).toMatchObject({
      paymentStatus: "partial", paidNow: 40.05, remaining: 60.05, paymentReversed: true,
    });
  });

  it("does not mix a terms snapshot with a later edited purchase currency or total", () => {
    expect(purchaseReportPayment({ ...initial, purchaseCurrency: "IQD", total: 200000 })).toMatchObject({
      paymentCurrency: "USD", paymentTotal: 100.10, paidNow: 40.05, remaining: 60.05,
    });
  });

  it("legacy supplier credit is explicitly initial and legacy customer settlement is recovered", () => {
    expect(purchaseReportPayment({ sourceType: "supplier", purchaseCurrency: "USD", total: "20.25" })).toMatchObject({
      paymentBasis: "legacy_initial", paymentStatus: "credit", paymentCurrency: "USD", paidNow: 0, remaining: 20.25,
    });
    expect(purchaseReportPayment({ sourceType: "customer", settlement: "cash", customerCurrency: "USD", customerAmount: "20.25", total: 99 })).toMatchObject({
      paymentBasis: "legacy_initial", paymentStatus: "paid", paidNow: 20.25, remaining: 0,
    });
    expect(purchaseReportPayment({ sourceType: "customer", settlement: "payable", customerCurrency: "IQD", customerAmount: "1000" })).toMatchObject({
      paymentBasis: "legacy_initial", paymentStatus: "credit", paidNow: 0, remaining: 1000,
    });
  });

  it.each(["", "partial"])("missing customer snapshot (%s) is unknown, never zero owed", (settlement) => {
    expect(purchaseReportPayment({ sourceType: "customer", settlement, total: 1000 })).toEqual({
      paymentBasis: "unknown", paymentStatus: null, paymentCurrency: null, paymentTotal: null,
      paidNow: null, remaining: null, dueDate: null, paymentReversed: false,
    });
  });

  it("query is store/range scoped, excludes voided purchases, and counts dated reversals once in both payment aggregates", async () => {
    state.results.push([], [], [], [], [{ ...initial, id: "snapshot-a", purchaseDate: "2026-11-10", purchaseCurrency: "USD", name: "Synthetic item", quantity: 1, unitPrice: "100.10", status: "in_stock" }]);
    const report = await reportsRouter.createCaller(ctx).purchases({ startDate: "2026-11-01", endDate: "2026-11-30" });
    expect(report.rows[0]).toMatchObject({ paymentStatus: "partial", paidNow: 40.05, remaining: 60.05, dueDate: "2026-12-01", paymentBasis: "initial" });
    const queries = state.queries.map((q) => new MySqlDialect().sqlToQuery(q as any));
    expect(queries).toHaveLength(7);
    for (const q of queries) expect(q.params).toContain(ctx.user.storeId);
    for (const i of [5, 6]) {
      expect(queries[i].sql).toContain("a.resource_id AND p.store_id = a.store_id");
      expect(queries[i].sql).toContain("JSON_EXTRACT(a.details, '$.version') = 2");
      expect(queries[i].sql).toContain("ce.effectiveDate >=");
      expect(queries[i].sql).toContain("ce.effectiveDate <=");
      expect(queries[i].params).toContain("2026-11-01");
      expect(queries[i].params).toContain("2026-11-30");
    }
    expect(report.summary).toMatchObject({ correctionCount: 0, correctionIQD: 0, correctionUSD: 0 });
    for (const i of [2, 3]) {
      // R2: erasing reversed source payments rewrote their original (possibly
      // closed) month. Preserve them and subtract only on fr.reversal_date.
      expect(queries[i].sql).toContain("UNION ALL");
      expect(queries[i].sql).toContain("pay.id = fr.source_id AND pay.store_id = fr.store_id");
      expect(queries[i].sql).toContain("fr.source_type = 'supplier_payment'");
      expect(queries[i].sql).toContain("pay.payment_date >=");
      expect(queries[i].sql).toContain("pay.payment_date <=");
      expect(queries[i].sql).toContain("fr.reversal_date >=");
      expect(queries[i].sql).toContain("fr.reversal_date <=");
      expect(queries[i].sql).toContain("-CASE WHEN pay.payment_currency = 'USD' THEN fr.amount_usd ELSE fr.amount_iqd END");
      expect(queries[i].sql).not.toContain("NOT EXISTS");
      expect(queries[i].params.filter(value => value === "2026-11-01").length).toBeGreaterThanOrEqual(2);
      expect(queries[i].params.filter(value => value === "2026-11-30").length).toBeGreaterThanOrEqual(2);
    }
    for (const i of [0, 1, 3, 4]) expect(queries[i].sql).toContain("sp.status <> 'voided'");
    expect(queries[4].sql).toContain("ppt.total_amount AS paymentTotal");
    expect(queries[4].sql).toContain("ppt.source_type = CASE");
    expect(queries[4].sql).not.toContain("seller_phone");
    expect(queries[4].sql).not.toContain("id_photo_key");
  });
});

describe("payment document is shared, readable, truthful and cent-safe", () => {
  it("renders dated corrections independently from original purchase totals in the shared PDF and spreadsheet", async () => {
    state.results.push([], [], [], [], [], [{ currency: "USD", total: "-0.03", count: 1 }],
      [{ id: "correction-a", purchaseId: "original-a", supplierId: "supplier-a", supplierName: "Synthetic", effectiveDate: "2026-11-20", currency: "USD", delta: "-0.03", reason: "supplier correction" }]);
    const report = await reportsRouter.createCaller(ctx).purchases({ startDate: "2026-11-01", endDate: "2026-11-30" });
    expect(report.summary).toMatchObject({ totalUSD: 0, correctionUSD: -0.03, correctionCount: 1, netPurchasesUSD: -0.03 });
    const doc = buildPurchasesDocument(report, english);
    const correction = doc.tables.find(table => table.title === "Dated purchase corrections")!;
    expect(correction.rows[0]).toEqual(["20/11/2026", "original-a", "Synthetic", "USD", "$-0.03", "supplier correction"]);
    expect(correction.note).toContain("not a new cash payment");
    const html = buildReportPdfHtml(doc); expect(html).toContain("supplier correction"); expect(html).toContain("original-a"); expect(html).toContain("$-0.03");
    const sheets = buildReportSheets(doc); expect(sheets.find(sheet => sheet.name === "Dated purchase corrections")!.rows[1]).toContain("$-0.03");
  });

  async function document() {
    state.results.push([], [], [], [], [
      { ...initial, id: "snapshot-a", purchaseDate: "2026-11-10", name: "Synthetic item", quantity: 1, unitPrice: "100.10", status: "in_stock", paymentReversed: 1 },
      { sourceType: "customer", settlement: "partial", total: 1000, purchaseCurrency: "IQD", id: "unknown-b", purchaseDate: "2026-11-11", name: "Synthetic unknown", quantity: 1, unitPrice: 1000, status: "in_stock" },
    ]);
    const report = await reportsRouter.createCaller(ctx).purchases({});
    return buildPurchasesDocument(report, english);
  }

  it("splits payment details into an 8-column section, including paid now and unique purchase reference", async () => {
    const doc = await document();
    expect(doc.tables.every((t) => t.columns.length <= 9)).toBe(true);
    const terms = doc.tables.find((t) => t.title.startsWith("Initial purchase"))!;
    expect(terms.columns).toHaveLength(8);
    expect(terms.columns.map((c) => c.label)).toContain("Paid at purchase");
    expect(terms.rows[0]).toEqual(["10/11/2026", "Synthetic item · #snapshot-a", "USD", "$100.1", "Partial · at purchase · initial payment reversed", "$40.05", "$60.05", "01/12/2026"]);
    expect(terms.rows[1].slice(2)).toEqual(["—", "—", "Unknown", "—", "—", "—"]);
    expect(terms.note).toContain("not current or overdue debt");
    expect(terms.note).toContain("may have been settled later");
    expect(doc.tables[0].note).toContain("current, not period-end");
    expect(doc.metrics[1].helper).toContain("supplier payments");
  });

  it("PDF and spreadsheet preserve USD cents and the original/current-debt caveat", async () => {
    const doc = await document();
    const html = buildReportPdfHtml(doc);
    for (const text of ["$40.05", "$60.05", "$100.1", "not current or overdue debt", "initial payment reversed"]) expect(html).toContain(text);
    const sheets = buildReportSheets(doc);
    const payments = sheets.find((s) => s.name.startsWith("Initial purchase"))!;
    expect(payments.rows[1][5]).toBe("$40.05");
    expect(payments.rows[1][6]).toBe("$60.05");
    // The Excel export currently omits ReportTable.note, so the truthfulness caveat
    // must also be in the section title and the per-row status/amount headers.
    expect(payments.rows[0]).toContain("Remaining at purchase");
    expect(payments.rows[1][4]).toContain("at purchase");
  });
});
