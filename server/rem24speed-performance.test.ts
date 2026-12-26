import { describe, expect, it } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { buildPosInventorySearchSql, findPosInventoryExact, normalizePosSearch, posInventorySearchInput,
  searchPosInventory, type PosInventorySearchInput } from "./posInventorySearch";
import { findByExactCode, searchStock, searchStockWindow } from "@/components/sales/pos/posLogic";
import { readVersionedSalesExport, SalesExportAggregateCache } from "./salesExportPerformance";
import { collectSalesExport1218, verifySalesExport1218 } from "@/utils/reportsSalesExport1218";
import { buildSupplierStatementPageQueries, readSupplierStatementPage, supplierStatementPageInput } from "./supplierStatementPerformance";
import { buildSupplierStatement } from "./supplierStatement";
import { buildReportPdfHtml, paginateReport, renderReportPdfPages, type ReportDocument } from "@/utils/reportsHubExports";

const dialect = new MySqlDialect();
const compile = (query: Parameters<typeof dialect.sqlToQuery>[0]) => dialect.sqlToQuery(query);
const stock = (id: string, overrides = {}) => ({ id, name: `هاتف Phone ${id}`, model: `Model ${id}`, productType: "phone",
  quantity: 1, reservedQuantity: 0, salePriceDinar: 1000, purchasePriceDinar: 800, totalCostDinar: 800,
  imei: `35${id}`, barcode: `BAR-${id}`, sku: `SKU-${id}`, imageUrl: null, ...overrides });

describe("XM-15-01 bounded POS search", () => {
  it.each([1000, 10_000, 100_000])("keeps 50 results and locates the last code in %i independent products", count => {
    const rows = Array.from({ length: count }, (_, i) => stock(String(i)));
    const start = performance.now();
    const first = searchStockWindow(rows, "هاتف", {}, 0, 50);
    const last = searchStockWindow(rows, "Phone", {}, count - 50, 50);
    expect(first.total).toBe(count); expect(first.rows).toHaveLength(50);
    expect(last.rows).toHaveLength(50); expect(last.rows.at(-1)?.id).toBe(String(count - 1));
    expect(findByExactCode(rows, `BAR-${count - 1}`)?.id).toBe(String(count - 1));
    expect(searchStock(rows, `35${count - 1}`, 8)[0]?.id).toBe(String(count - 1));
    expect(searchStock(rows, `SKU-${count - 1}`, 8)[0]?.id).toBe(String(count - 1));
    console.info(JSON.stringify({ products: count, boundedSearchMs: Number((performance.now() - start).toFixed(3)), rows: first.rows.length, note: "Node synthetic; not browser or SQL timing" }));
  });
  it("preserves rank/stable ties, AR/EN/CKB type aliases, non-ASCII digits and type windows", () => {
    const rows = [stock("1", { name: "Phone" }), stock("2", { name: "Phone cover", productType: "accessory" }),
      stock("3", { name: "دقة", barcode: "Phone" }), stock("4", { name: "آخر", model: "Phone", imei: "٣٥١٢٣" })];
    expect(searchStock(rows, "Phone", 4).map(row => row.id)).toEqual(["3", "1", "2", "4"]);
    expect(findByExactCode(rows, "۳۵۱۲۳")?.id).toBe("4");
    expect(searchStockWindow(rows, "مۆبایل", { phone: "مۆبایل" }, 0, 2).rows).toHaveLength(2);
    expect(searchStockWindow(rows, "", {}, 0, 50, "accessory").rows.map(row => row.id)).toEqual(["2"]);
    expect(searchStock(rows, "unmatched", 8)).toEqual([]);
    expect(() => searchStockWindow(rows, "", {}, -1, 50)).toThrow();
  });
  it("bounds SQL before transfer, scopes all maintenance and supports ranked keyset, exact lookup and literal substrings", async () => {
    const input: PosInventorySearchInput = { query: "هاتف", productType: "phone", cursor: { rank: 2, id: "last" } };
    const query = compile(buildPosInventorySearchSql("store-a", input));
    expect(query.sql).toContain("LIMIT 51"); expect(query.sql).toContain("page.id > ?");
    expect(query.sql).toContain("i.store_id = ?"); expect(query.params).toContain("store-a");
    expect(query.sql).toContain("m.store_id = i.store_id"); expect(query.sql).toContain("m.inventory_id = i.id");
    expect(query.sql).toContain("m.purchase_id = i.purchase_id"); expect(query.sql).toContain("m.status NOT IN ('completed', 'cancelled')");
    expect(query.sql).toContain("reserved_quantity"); expect(query.sql).toContain("i.product_type = 'phone' OR");
    expect(query.sql).toContain("LOCATE("); expect(query.sql).not.toContain("هاتف");
    expect(normalizePosSearch(" ۳۵١٢ ")).toBe("3512");
    const response = await searchPosInventory({ execute: async () => [Array.from({ length: 51 }, (_, i) => ({ ...stock(String(i)), searchRank: 2 })), []] }, "store-a", input);
    expect(response.rows).toHaveLength(50); expect(response.nextCursor).toEqual({ rank: 2, id: "49" });
    let exactSql = "";
    const exact = await findPosInventoryExact({ execute: async query => { exactSql = compile(query).sql; return [[stock("99999")], []]; } }, "store-a", { code: "BAR-99999" });
    expect(exact?.id).toBe("99999"); expect(exactSql).toContain("LIMIT 2"); expect(exactSql).toContain("i.sku");
    await expect(findPosInventoryExact({ execute: async () => [[stock("1"), stock("2")], []] }, "store-a", { code: "same" })).rejects.toThrow("أكثر من صنف");
    expect(posInventorySearchInput.safeParse({ query: "", limit: 100_000 }).success).toBe(false);
    expect(() => buildPosInventorySearchSql("default", { query: "" })).toThrow();
  });
});

function report(count: number): any {
  return { range: { startDate: null, endDate: null },
    summary: { salesCount: count, totalDinar: count * 1000, totalUSD: 0, discountDinar: 0, itemsSold: count,
      costDinar: 0, profitDinar: count * 1000, marginPercent: 100, returnsCount: 0, refundDinar: 0, refundUSD: 0 },
    bySeller: [], topItems: [] };
}
function exportHarness(count: number) {
  const aggregate = report(count), rows = Array.from({ length: count }, (_, i) => ({ id: `invoice-${i}` }));
  const calls = { snapshot: 0, aggregates: 0, details: 0 };
  let version = "a".repeat(64), currentCount = count;
  const cache = new SalesExportAggregateCache();
  const fetch = async (input: any) => {
    const result = await readVersionedSalesExport({ storeId: "store-a", principalId: "employee-a", range: input,
      page: input.exportPage, cache,
      readSnapshot: async () => { calls.snapshot++; return { snapshot: version, rowCount: currentCount }; },
      readAggregates: async () => { calls.aggregates++; return aggregate; },
      readDetails: async (offset, limit) => { calls.details++; expect(limit).toBe(501); return rows.slice(offset, offset + limit); },
    });
    return { ...result.aggregates, rows: result.rows, truncated: result.truncated, exportPage: result.exportPage } as any;
  };
  return { fetch, calls, rows, change: () => { version = "b".repeat(64); }, resize: (value: number) => { currentCount = value; } };
}
describe("XM-15-03 separate versioned export aggregates and bounded detail pages", () => {
  it.each([0, 500, 501, 10_000])("collects %i rows with one aggregation and mandatory final rechecks", async count => {
    const h = exportHarness(count);
    const complete = await collectSalesExport1218({}, h.fetch);
    expect(complete.rows).toHaveLength(count);
    await verifySalesExport1218(complete, {}, h.fetch);
    const detailPages = Math.max(1, Math.ceil(count / 500));
    expect(h.calls).toEqual({ snapshot: detailPages + 2, aggregates: 1, details: detailPages });
    if (count === 10_000) console.info(JSON.stringify({ exportRows: count, callbacks: h.calls,
      projectedExecuteWhenWired: (detailPages + 2) * 4 + 7 + detailPages,
      auditBeforeExecuteSourceEstimate: 264, actualSqlExecuted: false }));
  });
  it("rejects over-limit, source change, duplicate, changed range and short page without returning a partial file", async () => {
    const large = exportHarness(10_001); await expect(collectSalesExport1218({}, large.fetch)).rejects.toThrow("TOO_LARGE");
    const changed = exportHarness(501);
    await expect(collectSalesExport1218({}, async input => {
      const data = await changed.fetch(input); if (!input.exportPage.offset) changed.change(); return data;
    })).rejects.toThrow("CHANGED");
    const duplicate = exportHarness(501); duplicate.rows[500].id = duplicate.rows[0].id;
    await expect(collectSalesExport1218({}, duplicate.fetch)).rejects.toThrow("DUPLICATE_ROW");
    const range = exportHarness(1);
    await expect(collectSalesExport1218({}, async input => ({ ...await range.fetch(input), range: { startDate: "2026-01-01", endDate: null } }))).rejects.toThrow("RANGE_CHANGED");
    const short = exportHarness(501); short.rows.pop();
    await expect(collectSalesExport1218({}, short.fetch)).rejects.toThrow("INCOMPLETE");
    const final = exportHarness(500), complete = await collectSalesExport1218({}, final.fetch);
    final.change(); await expect(verifySalesExport1218(complete, {}, final.fetch)).rejects.toThrow("CHANGED");
  });
  it("separates tenant, principal, range and version, expires and bounds cache, never shares mutable data", async () => {
    let now = 0, loads = 0;
    const cache = new SalesExportAggregateCache(() => now, 100, 2, 1000);
    const load = async () => ({ count: ++loads });
    const first = await cache.get("s1", "u1", {}, "v1", load); first.count = 999;
    expect(await cache.get("s1", "u1", {}, "v1", load)).toEqual({ count: 1 });
    await cache.get("s2", "u1", {}, "v1", load);
    await cache.get("s1", "u2", {}, "v1", load);
    expect((await cache.get("s1", "u1", {}, "v1", load)).count).toBe(4);
    now = 101; expect((await cache.get("s1", "u1", {}, "v1", load)).count).toBe(5);
    await cache.get("s1", "u1", { startDate: "2026-01-01" }, "v1", load);
    await cache.get("s1", "u1", {}, "v2", load); expect(loads).toBe(7);
    const tiny = new SalesExportAggregateCache(() => 0, 100, 2, 1);
    await tiny.get("s1", "u1", {}, "v1", load); await tiny.get("s1", "u1", {}, "v1", load); expect(loads).toBe(9);
  });
});

describe("XM-15-02 supplier statement bounded transport adapter", () => {
  it("binds store/party for each event, keeps undated opening/current separate, dates reversals independently and windows detail", () => {
    const queries = buildSupplierStatementPageQueries("store-a", { supplierId: "supplier-a", dateFrom: "2026-12-01", dateTo: "2026-12-31", page: 3 });
    const totals = compile(queries.totals), detail = compile(queries.details);
    expect(totals.sql).toContain("AS opening"); expect(totals.sql).toContain("AS closing"); expect(totals.sql).toContain("AS current");
    expect(totals.sql).toContain("r.reversal_date"); expect(totals.sql).toContain("pay.store_id = r.store_id");
    expect(totals.params.slice(0, -2).filter(value => value === "store-a")).toHaveLength(4);
    expect(totals.params.slice(0, -2).filter(value => value === "supplier-a")).toHaveLength(3);
    expect(totals.params.slice(-2)).toEqual(["store-a", "supplier-a"]);
    // The fourth event branch is the independently dated purchase correction.
    expect(totals.params.filter(value => value === "store-a").length).toBe(5);
    expect(totals.params.filter(value => value === "supplier-a").length).toBe(4);
    expect(totals.sql).toContain("p.store_id = a.store_id");
    expect(totals.sql).toContain("a.store_id = ? AND p.supplier_id = ?");
    expect(totals.sql).toContain("'supplier_purchase_financial_correction'");
    expect(totals.sql).toContain("JSON_EXTRACT(a.details, '$.effectiveDate')");
    expect(detail.sql).toContain("PARTITION BY e.currency"); expect(detail.sql).toContain("ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW");
    expect(detail.sql).toContain("LIMIT 201"); expect(detail.sql).toContain("OFFSET 600");
    expect(detail.sql).toContain("(e.occurredAt IS NULL) ASC");
    expect(supplierStatementPageInput.safeParse({ supplierId: "x", dateFrom: "2026-02-30" }).success).toBe(false);
  });
  it("matches reference opening/closing/current and page balances on 100000 source purchases plus old advance/later reversal in two bounded result sets", async () => {
    const purchases = Array.from({ length: 100_000 }, (_, index) => ({ id: String(index), name: "هاتف",
      quantity: 1, purchaseCurrency: index % 2 ? "USD" : "IQD", priceOriginal: index % 2 ? "1.25" : "1000",
      priceIQD: 1000, purchaseDate: index < 99_000 ? `202${index % 6}-01-01` : "2026-12-15" }));
    const payments = [{ id: "advance", paymentDate: "2019-12-31", paymentCurrency: "IQD", amountOriginal: "5000" },
      { id: "usd", paymentDate: "2026-12-20", paymentCurrency: "USD", amountOriginal: "25" }];
    const reversals = [{ payment: payments[0], reversal: { id: "void", reversalDate: "2027-01-01" } }];
    const selected = { supplierId: "supplier-a", dateFrom: "2026-12-01", dateTo: "2026-12-31", page: 0 };
    const start = performance.now();
    const reference = buildSupplierStatement({ purchases, payments, reversals, ...selected });
    const before = performance.now() - start;
    // Executor returns the aggregate/window DTO shape. This is NOT SQL execution:
    // monetary parity tests the adapter boundary; parent must run real MySQL parity.
    const summary = (["IQD", "USD"] as const).map(currency => ({ currency, ...reference.totalsByCurrency[currency],
      valuationIQD: currency === "USD" ? reference.valuation.usdPurchasesRecordedIQD : 0 }));
    let returned = 0, calls = 0;
    const executor = { execute: async (query: any) => {
      calls++; const statement = compile(query).sql;
      if (statement.includes("AS opening")) { returned += summary.length; return [summary, []]; }
      const rows = reference.entries.slice(0, 201).map(row => ({ ...row,
        periodRunning: row.runningBalance - reference.totalsByCurrency[row.currency].opening }));
      returned += rows.length; return [rows, []];
    } };
    const afterStart = performance.now(), page = await readSupplierStatementPage(executor, "store-a", selected);
    expect(page.totalsByCurrency).toEqual(reference.totalsByCurrency);
    expect(page.entries).toEqual(reference.entries.slice(0, 200));
    expect(page.paging.nextPage).toBe(1); expect(calls).toBe(2); expect(returned).toBe(203);
    expect(page.currentBalance - page.closingBalance).toBe(5000);
    console.info(JSON.stringify({ supplierSourcePurchases: 100_000, referenceMs: Number(before.toFixed(3)), adapterMs: Number((performance.now() - afterStart).toFixed(3)), returnedRows: returned, actualSqlExecuted: false }));
  });
});

function documentWithRows(count: number): ReportDocument {
  return { key: "sales", title: "تقرير عربي طويل", storeName: "متجر تجريبي", periodLabel: "2026-12", generatedAt: "2026-12-24",
    metrics: [{ label: "عدد", value: String(count) }], salesExport1218: { snapshot: "a".repeat(64), rowCount: count },
    tables: [{ title: "بائع", columns: [], rows: [] }, { title: "أصناف", columns: [], rows: [] },
      { title: "فواتير", columns: [{ label: "معرف" }, { label: "وصف" }, { label: "IQD", kind: "iqd" }],
        rows: Array.from({ length: count }, (_, i) => [`ROW-${i}`, "نص عربي طويل <محفوظ> ".repeat(6), i]) }] };
}
describe("XM-15-04 incremental report preparation", () => {
  it.each([1000, 10_000])("renders the same %i rows and pages with a yield per single page and bounded formatted HTML", async count => {
    const doc = documentWithRows(count);
    const syncStart = performance.now(), html = buildReportPdfHtml(doc), syncMs = performance.now() - syncStart;
    const expectedPages = paginateReport(doc).length;
    let yields = 0, rows = 0, maxRows = 0, maxPageMs = 0, inFlight = 0, peak = 0;
    const parts: string[] = [], progress: number[] = [];
    const start = performance.now(); let yieldedAt = start;
    await renderReportPdfPages(doc, async (page, index, total) => {
      inFlight++; peak = Math.max(peak, inFlight);
      maxPageMs = Math.max(maxPageMs, performance.now() - yieldedAt);
      expect(total).toBe(expectedPages); expect(index).toBe(parts.length);
      const pageRows = (page.match(/ROW-\d+/g) || []).length;
      rows += pageRows; maxRows = Math.max(maxRows, pageRows); parts.push(page); inFlight--;
    }, { yieldToUi: async () => { yields++; yieldedAt = performance.now(); }, onProgress: value => progress.push(value.completed) });
    expect(rows).toBe(count); expect(maxRows).toBeLessThanOrEqual(27); expect(peak).toBe(1);
    expect(yields).toBe(expectedPages); expect(progress.at(-1)).toBe(expectedPages);
    expect(html.slice(html.indexOf("<body>") + 6, html.indexOf("</body>"))).toBe(parts.join(""));
    expect(html).toContain('dir="rtl"'); expect(html).toContain("&lt;محفوظ&gt;");
    console.info(JSON.stringify({ pdfRows: count, pages: expectedPages, syncHtmlMs: Number(syncMs.toFixed(3)), incrementalMs: Number((performance.now() - start).toFixed(3)), maxSynchronousPageMs: Number(maxPageMs.toFixed(3)), peakFormattedRows: maxRows, browserMeasured: false }));
  });
  it("yields a real event-loop turn by default, stops on cancel/render failure and validates complete proof", async () => {
    let ticked = false, renders = 0;
    setTimeout(() => { ticked = true; }, 0);
    await renderReportPdfPages(documentWithRows(40), async () => { expect(ticked).toBe(true); renders++; });
    expect(renders).toBeGreaterThan(1);
    const abort = new AbortController(); renders = 0;
    await expect(renderReportPdfPages(documentWithRows(100), async () => { renders++; abort.abort(); }, { signal: abort.signal, yieldToUi: async () => {} })).rejects.toThrow("CANCELLED");
    expect(renders).toBe(1);
    renders = 0;
    await expect(renderReportPdfPages(documentWithRows(100), async () => { renders++; throw new Error("page failed"); }, { yieldToUi: async () => {} })).rejects.toThrow("page failed");
    expect(renders).toBe(1);
    const invalid = documentWithRows(1); invalid.truncated = true;
    await expect(renderReportPdfPages(invalid, async () => {})).rejects.toThrow("INCOMPLETE");
  });
});
