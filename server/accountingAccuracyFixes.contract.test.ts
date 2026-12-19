import { buildReceivablesReport } from "./receivablePolicy";
import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { discountFactorFor } from "./discountFactor";
import { loadHistoricalProducts, loadHistoricalProductTotals } from "./historicalProductReport";

const state = vi.hoisted(() => ({ execute: vi.fn() }));
// Keep the real report builders and accounting fragments; only the I/O boundary
// is replaced, so importing the moved helpers cannot start SQL/Redis services.
vi.mock("./db", () => ({ db: { execute: state.execute } }));

beforeEach(() => { state.execute.mockReset().mockResolvedValue([[], []]); });

const root = path.resolve(__dirname, "..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
const count = (source: string, needle: string) => source.split(needle).length - 1;

const accounting = read("server/accountingRouter.ts");
const salesRouter = read("server/salesRouter.ts");
const returnsRouter = read("server/returnsRouter.ts");
const cashRegister = read("server/cashRegisterRouter.ts");
const fragments = read("server/accountingFragments.ts");

async function historicalQueries() {
  const input = { storeId: "synthetic-store", dateFrom: "2026-09-01", dateTo: "2026-09-30", productType: "phone", limit: 20 };
  await loadHistoricalProducts(input, "quantity");
  await loadHistoricalProducts(input, "profit");
  await loadHistoricalProductTotals(input);
  expect(state.execute).toHaveBeenCalledTimes(3);
  return state.execute.mock.calls.map(([query]) => new MySqlDialect().sqlToQuery(query));
}

// Evaluate only the scalar arithmetic emitted by the real query builder, not
// a hand-written twin of its discount formula. No database is loaded or used.
function generatedLineRevenue(query: string, sale: { subtotalDinar: number | null; totalPriceDinar: number; discountAmount: number }, item: { price_dinar: number; quantity: number }) {
  const match = query.match(/(si\.price_dinar \* [\s\S]*? \* si\.quantity) AS revenueDinar/);
  expect(match, "report must allocate invoice discounts to line revenue").not.toBeNull();
  const expression = match![1]
    .replace(/\bCASE WHEN\b/g, "")
    .replace(/\bAND\b/g, "&&")
    .replace(/\bTHEN\b/g, "?")
    .replace(/\bELSE\b/g, ":")
    .replace(/\bEND\b/g, "");
  const coalesce = (...values: Array<number | null | undefined>) => values.find(value => value != null) ?? null;
  const nullif = (value: number | null, other: number) => value === other ? null : value;
  return new Function("s", "si", "COALESCE", "NULLIF", `"use strict"; return ${expression};`)(sale, item, coalesce, nullif) as number;
}

/**
 * Contracts for the nine accounting-accuracy fixes. Retain router wiring
 * checks, and exercise moved report builders and generated discount arithmetic
 * without a database. These complement the financial caller tests.
 */
describe("accounting accuracy fixes 1-9 (source contracts)", () => {
  it("1. exchanged-out items leave cost of goods sold in every profit report", async () => {
    expect(fragments).toContain("export function saleItemNotExchangedOut()");
    expect(fragments).toContain("export function rawSaleItemNotExchangedOut()");
    expect(fragments).toMatch(/exchanges\.status\} = 'completed'/);
    // Four aggregate reports share the item loader; saleProfit remains a direct query.
    const itemQuery = read("server/accountingItemCategoryQuery.ts");
    expect(itemQuery).toMatch(/\.from\(sales\)\.leftJoin\(saleItems, and\([\s\S]*?eq\(saleItems\.saleId, sales\.id\), eq\(saleItems\.storeId, sales\.storeId\), saleItemNotExchangedOut\(\),[\s\S]*?\)\)\.where\(conditions\.invoices\)/);
    for (const [start, end] of [
      ["daily: protectedProcedure", "period: protectedProcedure"],
      ["period: protectedProcedure", "topItems:"],
      ["overview: protectedProcedure", "profitAndLoss:"],
      ["profitAndLoss:", "cashFlow:"],
    ]) {
      const section = accounting.slice(accounting.indexOf(start), accounting.indexOf(end, accounting.indexOf(start) + 1));
      expect(section, start).toContain("await loadAccountingItemBreakdown({");
      expect(section, start).toContain("itemBreakdown.totals.netCost");
    }
    const saleProfit = accounting.slice(accounting.indexOf("saleProfit:"), accounting.indexOf("overview: protectedProcedure"));
    expect(saleProfit).toContain("saleItemNotExchangedOut()");
    const profitStats = salesRouter.slice(salesRouter.indexOf("profitStats:"), salesRouter.indexOf("bulkDelete:", salesRouter.indexOf("profitStats:")));
    expect(profitStats).toContain("rawSaleItemNotExchangedOut()");
    // Product turnover's second exclusion moved into the historical loader.
    // Check every actual query, rather than counting calls in the old file.
    const turnover = salesRouter.slice(salesRouter.indexOf("productTurnover:"));
    expect(salesRouter).toMatch(/import \{ loadHistoricalProducts, loadHistoricalProductTotals \} from "\.\/historicalProductReport"/);
    expect(turnover).toContain('loadHistoricalProducts(reportInput, "quantity")');
    expect(turnover).toContain('loadHistoricalProducts(reportInput, "profit")');
    expect(turnover).toContain("loadHistoricalProductTotals(reportInput)");
    for (const query of await historicalQueries()) {
      expect(query.sql).toContain("s.id = si.sale_id AND s.store_id = si.store_id");
      expect(query.sql).toContain("s.status = 'posted' AND NOT EXISTS (SELECT 1 FROM exchanges ex WHERE ex.originalItemId = si.id AND ex.store_id = si.store_id AND ex.status = 'completed')");
      expect(query.params).toEqual(["synthetic-store", "phone", "2026-09-01", "2026-09-30", "synthetic-store", "phone", "2026-09-01", "2026-09-30", ...(query.sql.includes(" LIMIT ") ? [20] : [])]);
      // Completed dated return facts reverse costs once, on their own date.
      expect(query.sql).toContain("UNION ALL");
      expect(query.sql).toContain("-si.purchase_cost_dinar * r.quantity AS costDinar");
      expect(query.sql).toContain("si.id = r.saleItemId AND si.sale_id = r.saleId AND si.store_id = r.store_id");
      expect(query.sql).toContain("r.status = 'completed' AND s.status = 'posted'");
      expect(query.sql).toContain("r.returnDate >= ? AND r.returnDate <= ?");
      expect(query.sql).not.toContain("returned_quantity");
    }
    // The exchanged original line is marked fully returned so voiding the
    // invoice cannot restore it to stock a second time.
    expect(returnsRouter).toContain('status: "returned", returnedQuantity: original.quantity || 1');
    // Voiding skips exchanged-out lines and refunds the cash taken for
    // exchange price differences on the same invoice.
    expect(salesRouter).toContain("if (exchangedOutItemIds.has(item.id)) continue;");
    expect(salesRouter).toContain('eq(schema.cashRegisterTransactions.referenceType, "exchange")');
    expect(salesRouter).toContain("[...saleCashTransactions, ...exchangeCashTransactions]");
  });

  it("2. cash postings are refused when the register is closed", () => {
    expect(cashRegister).toContain("export async function requireCashTransaction(");
    for (const [file, source] of [
      ["accountingRouter", accounting],
      ["salesRouter", salesRouter],
      ["returnsRouter", returnsRouter],
      ["supplierRouter", read("server/supplierRouter.ts")],
      ["deliveryRouter", read("server/deliveryRouter.ts")],
      ["maintenanceRouter", read("server/maintenanceRouter.ts")],
    ] as const) {
      expect(source, file).toContain("requireCashTransaction(");
    }
    expect(salesRouter).toContain("القاصة مغلقة: افتح جلسة القاصة قبل تسجيل بيع نقدي");
  });

  it("3. only cash expenses leave the till and journal lines carry the expense date", () => {
    expect(accounting).toContain('paymentMethod === "cash" ? await requireCashTransaction({');
    expect(accounting).toContain("entryDate: input.expenseDate,");
  });

  it("4. installment down payments reach the register and the journal", () => {
    expect(read("server/installmentsInlineRouter.ts")).toContain("export async function postInstallmentReceipt(");
    expect(salesRouter).toContain('import { postInstallmentReceipt } from "./installmentsInlineRouter";');
    expect(salesRouter).toMatch(/await postInstallmentReceipt\(\{[\s\S]{0,400}paymentId: downPaymentId/);
  });

  it("5. USD receivables are reported separately and never added to IQD", () => {
    expect(accounting).toContain("buildReceivablesReport(openDebts, openInstallments, deliveryPending");
    const debt = { id: "debt", customerName: "Test", totalAmount: "10.25", remainingAmount: "10.25", dueDate: null };
    const plan = { id: "plan", customerName: "Test", totalPrice: "20.75", remainingAmount: "20.75", nextPaymentDate: null, paidMonths: 0, numberOfMonths: 2 };
    const report = buildReceivablesReport(
      [{ ...debt, currency: "USD" }, { ...debt, id: "iqd", currency: "IQD", totalAmount: "15000", remainingAmount: "15000" }],
      [{ ...plan, currency: "USD" }, { ...plan, id: "plan-iqd", currency: "IQD", totalPrice: "3000", remainingAmount: "3000" }],
      [{ id: "carrier", name: "Test", pendingBalanceDinar: 2000 }],
    );
    expect(report).toMatchObject({ grandTotal: 20000, grandTotalUSD: 31, agingUSD: { undated: 31 }, aging: { undated: 18000 } });
    expect(salesRouter).toContain("grandTotalUSD: roundUsd(debtsPendingUSD + installmentsPendingUSD),");
  });

  it("6. the invoice discount is allocated to item revenue and profit", async () => {
    expect(fragments).toContain("export function saleDiscountFactor()");
    expect(count(accounting, "saleDiscountFactor()") + count(accounting, "discountFactorFor(")).toBeGreaterThanOrEqual(1);
    const cases = [
      { subtotalDinar: 100000, totalPriceDinar: 90000, discountAmount: 10000, revenue: 90000, profit: 20000 },
      { subtotalDinar: 0, totalPriceDinar: 90000, discountAmount: 10000, revenue: 90000, profit: 20000 },
      { subtotalDinar: null, totalPriceDinar: 90000, discountAmount: 10000, revenue: 90000, profit: 20000 },
      { subtotalDinar: 100000, totalPriceDinar: 100000, discountAmount: 0, revenue: 100000, profit: 30000 },
      { subtotalDinar: 100000, totalPriceDinar: 0, discountAmount: 100000, revenue: 0, profit: -70000 },
    ];
    const items = [
      { price_dinar: 60000, quantity: 1, cost: 40000 },
      { price_dinar: 20000, quantity: 2, cost: 15000 },
    ];
    for (const query of await historicalQueries()) {
      expect(query.sql).toContain("ROUND(SUM(e.revenueDinar - e.costDinar))");
      expect(query.sql).toContain("si.purchase_cost_dinar * si.quantity AS costDinar");
      expect(query.sql).toContain("-r.refundAmountDinar AS revenueDinar");
      expect(query.sql).toContain("-r.refundAmountUSD AS revenueUSD");
      for (const sale of cases) {
        const revenues = items.map(item => generatedLineRevenue(query.sql, sale, item));
        // The emitted SQL and accounting's pure JS helper must agree per line,
        // and both must reconcile to the known net invoice revenue/profit.
        for (const [index, item] of items.entries()) {
          expect(revenues[index]).toBeCloseTo(item.price_dinar * item.quantity * discountFactorFor(sale), 8);
        }
        expect(revenues.reduce((total, amount) => total + amount, 0)).toBe(sale.revenue);
        expect(revenues.reduce((total, amount, index) => total + amount - items[index].cost * items[index].quantity, 0)).toBe(sale.profit);
      }
    }
  });

  it("7. business dates and day bounds follow Asia/Baghdad, not the UTC clock", () => {
    const serverFiles = [
      "server/accountingRouter.ts", "server/cashRegisterRouter.ts", "server/salesRouter.ts", "server/hrRouter.ts",
      "server/debtRouter.ts", "server/returnsRouter.ts", "server/supplierRouter.ts", "server/warrantyRouter.ts",
      "server/scheduledWarrantyCheck.ts", "server/scheduledNotificationCheck.ts", "server/settingsRouter.ts",
    ];
    const utcToday = /new Date\(\)\.toISOString\(\)\.(split\("T"\)\[0\]|slice\(0, ?10\))/;
    for (const file of serverFiles) expect(read(file), file).not.toMatch(utcToday);
    expect(accounting).toContain("const periodStart = businessDayStartUtc(dateFrom);");
    expect(accounting).toContain("const periodEndExclusive = businessDayEndUtcExclusive(dateTo);");
  });

  it("8. HR payroll and warranty refunds/replacements reduce net profit in all four reports", () => {
    expect(count(accounting, "await operatingCostsOutsideExpenses(")).toBe(4);
    expect(fragments).toContain('eq(hrPayroll.status, "paid")');
    expect(fragments).toContain('inArray(warrantyClaims.resolution, ["refunded", "replaced"])');
    // Closing a claim keeps the resolution date the cost was recognised on.
    expect(read("server/warrantyRouter.ts")).toContain('if (input.status === "closed" && !existing.resolvedDate) updates.resolvedDate = businessDate();');
  });

  it("9. journal numbers come from a row-locked per-store counter with a unique guard", () => {
    const schemaSource = read("drizzle/schema.ts");
    expect(schemaSource).toContain('uniqueIndex("journal_store_seq_unique").on(table.storeId, table.sequenceNumber)');
    expect(schemaSource).toContain('export const journalSequences = mysqlTable("journal_sequences", {');
    expect(cashRegister).toContain("ON DUPLICATE KEY UPDATE last_sequence = last_sequence + 1");
    expect(cashRegister).not.toMatch(/MAX\(\$\{schema\.journalEntries\.sequenceNumber\}\), 0\)` \}\)[\s\S]{0,80}sequenceNumber: /);

    const migration = read("drizzle/migrations/0061_fantastic_wind_dancer.sql");
    const create = migration.indexOf("CREATE TABLE IF NOT EXISTS `journal_sequences`");
    const seed = migration.indexOf("INSERT INTO `journal_sequences`");
    const unique = migration.indexOf("ADD CONSTRAINT `journal_store_seq_unique` UNIQUE(`store_id`,`sequence_number`)");
    const dropOld = migration.indexOf("DROP INDEX `journal_seq_idx`");
    expect(create).toBeGreaterThanOrEqual(0);
    // Counter seeded from the current maximum before the guard is added, and
    // the old index is dropped only after the unique constraint succeeded.
    expect(seed).toBeGreaterThan(create);
    expect(unique).toBeGreaterThan(seed);
    expect(dropOld).toBeGreaterThan(unique);
    expect(migration).toContain("COALESCE(MAX(`sequence_number`), 0)");

    const journal = JSON.parse(read("drizzle/migrations/meta/_journal.json"));
    // 0061 must stay in the chain; later migrations may follow it.
    const tags = journal.entries.map((entry: { tag: string }) => entry.tag);
    expect(tags).toContain("0061_fantastic_wind_dancer");
    expect(tags.indexOf("0061_fantastic_wind_dancer")).toBe(61);
    // Backups and restores carry the counter so numbering continues after restore.
    expect(read("server/scheduledBackup.ts")).toMatch(/journalSequences|journal_sequences/);
  });
});
