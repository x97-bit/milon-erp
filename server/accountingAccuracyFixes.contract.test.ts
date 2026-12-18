import { buildReceivablesReport } from "./receivablePolicy";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
const count = (source: string, needle: string) => source.split(needle).length - 1;

const accounting = read("server/accountingRouter.ts");
const salesRouter = read("server/salesRouter.ts");
const returnsRouter = read("server/returnsRouter.ts");
const cashRegister = read("server/cashRegisterRouter.ts");
const fragments = read("server/accountingFragments.ts");

/**
 * Source contracts for the nine accounting-accuracy fixes. Behaviour is
 * covered by caller tests and by the isolated lab probe
 * (milon-design-lab/accounting_probe_v2.py, 41 checks); these contracts stop a
 * later edit from silently reintroducing a fixed defect.
 */
describe("accounting accuracy fixes 1-9 (source contracts)", () => {
  it("1. exchanged-out items leave cost of goods sold in every profit report", () => {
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
    expect(count(salesRouter, "aleItemNotExchangedOut()")).toBeGreaterThanOrEqual(2);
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

  it("6. the invoice discount is allocated to item revenue and profit", () => {
    expect(fragments).toContain("export function saleDiscountFactor()");
    expect(count(accounting, "saleDiscountFactor()") + count(accounting, "discountFactorFor(")).toBeGreaterThanOrEqual(1);
    expect(count(salesRouter, "saleDiscountFactor()") + count(salesRouter, "discountFactorFor(")).toBeGreaterThanOrEqual(1);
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
