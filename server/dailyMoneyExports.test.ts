import { describe, expect, it } from "vitest";
import { buildDailyMoneyReport, sourceKey, type DailyMoneyInput, type TillRowInput } from "../shared/dailyMoney";
import { buildDailyMoneyPdfHtml, buildDailyMoneySheets, dailyMoneyFilename, formatBusinessDay, reportHasUSD } from "../client/src/utils/dailyMoneyExports";

const DAY = "2026-10-18";

function till(i: number, partial: Partial<TillRowInput> = {}): TillRowInput {
  return {
    id: `ct-${i}`,
    sessionId: "s-1",
    transactionType: "sale",
    direction: "in",
    userId: "owner",
    employeeId: null,
    amountIQD: 1000 * (i + 1),
    amountUSD: 0,
    currency: "IQD",
    referenceType: "sale",
    referenceId: `sale-${i}`,
    description: `بيع ${i}`,
    notes: null,
    createdAt: new Date(Date.UTC(2026, 9, 18, 5, i)).toISOString(),
    ...partial,
  };
}

function report(rows: TillRowInput[], extra: Partial<DailyMoneyInput> = {}) {
  return buildDailyMoneyReport({
    date: DAY,
    today: DAY,
    generatedAt: "2026-10-18T12:00:00.000Z",
    storeName: "متجر <script>alert(1)</script>",
    tillDay: rows,
    journalDay: [],
    journalForTill: [],
    tillForJournal: [],
    sources: Object.fromEntries(rows.map((r) => [sourceKey("sale", r.referenceId || ""), { method: "cash", saleType: "cash", party: "زبون" }])),
    sessions: [],
    sessionTotals: [],
    names: { "u:owner": "صاحب المتجر" },
    deferred: [],
    truncated: { till: false, journal: false },
    ...extra,
  });
}

describe("daily money exports", () => {
  it("escapes store text and splits a long ledger over several A4 pages", () => {
    const rows = Array.from({ length: 50 }, (_, i) => till(i, i === 3 ? { description: '<img src=x onerror="alert(1)">' } : {}));
    const html = buildDailyMoneyPdfHtml(report(rows));
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).not.toContain('<img src=x');
    expect(html).toContain("&lt;script&gt;");
    const pages = html.match(/class="page/g) || [];
    expect(pages.length).toBeGreaterThanOrEqual(4); // summary + 3 ledger pages + closing page
    expect(html).toContain(formatBusinessDay(DAY));
  });

  it("builds the six spreadsheet sheets with one ledger row per movement", () => {
    const r = report([till(0), till(1, { transactionType: "withdrawal", direction: "out", referenceType: null, referenceId: null, amountIQD: 5000 })]);
    const sheets = buildDailyMoneySheets(r);
    expect(sheets.map((s) => s.name)).toEqual(["الملخص", "الحركات", "القاصة", "الالتزامات", "التسويات", "التنبيهات"]);
    const ledger = sheets.find((s) => s.name === "الحركات")!;
    expect(ledger.rows.length).toBe(1 + r.movements.length);
    for (const sheet of sheets) for (const row of sheet.rows) expect(row.length).toBeLessThanOrEqual(sheet.widths.length);
  });

  it("names files by store-agnostic date and shows USD columns only when used", () => {
    const iqdOnly = report([till(0)]);
    expect(reportHasUSD(iqdOnly)).toBe(false);
    expect(dailyMoneyFilename(iqdOnly, "pdf")).toContain(DAY);
    const withUsd = report([till(0, { amountUSD: 20, currency: "USD", amountIQD: 0 })]);
    expect(reportHasUSD(withUsd)).toBe(true);
  });
});
