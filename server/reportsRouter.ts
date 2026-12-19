import { z } from "zod";
import { sql, type SQL } from "drizzle-orm";
import { db } from "./db";
import { router, protectedProcedure } from "./trpc";
import { requirePermission } from "./permissionMiddleware";
import { businessDate, isCanonicalBusinessDate } from "../shared/businessDate";
import { parseStockCountNote } from "./stockCountNote";
import { derivePaymentStatus, roundMoney, type PurchaseCurrency } from "../shared/purchasePayment";
import { rawReturnOnPostedSale } from "./accountingFragments";
import { SALES_EXPORT_PAGE_SIZE_1218, salesExportPageInput1218, salesSourceFingerprintSql1218, salesExportSnapshot1218, requireSalesExportSnapshot1218 } from "./reportsSalesExport1218";

export { formatStockCountNote, parseStockCountNote } from "./stockCountNote";

/**
 * Reports hub (/reports) — read-only aggregates for the four report
 * destinations: sales, purchases, returns and stock/counts.
 *
 * Every procedure:
 *  - needs reportsView AND the domain view permission (same as the source page),
 *  - is scoped to ctx.user.storeId,
 *  - aggregates in SQL over the whole selected period (no client pagination
 *    truncation), keeps IQD and USD apart and never converts currencies,
 *  - performs no writes.
 */

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isCanonicalBusinessDate, "التاريخ غير صالح");
const rangeShape = { startDate: isoDate.optional(), endDate: isoDate.optional() };
const rangeOrder = (value: { startDate?: string; endDate?: string }) => !value.startDate || !value.endDate || value.startDate <= value.endDate;
const rangeOrderMessage = { message: "تاريخ البداية يجب أن يسبق تاريخ النهاية" };
export const reportRangeInput = z.object(rangeShape).strict().refine(rangeOrder, rangeOrderMessage);
type ReportRange = z.infer<typeof reportRangeInput>;
export const salesReportInput1218 = z.object({ ...rangeShape, exportPage: salesExportPageInput1218.optional() }).strict().refine(rangeOrder, rangeOrderMessage);
/** Stock report = the shared period (count history only) + an optional product-type filter. */
export const STOCK_TYPE_FILTERS = ["all", "phone", "accessory", "spare_part", "other"] as const;
export type StockTypeFilter = (typeof STOCK_TYPE_FILTERS)[number];
export const STOCK_SOURCE_FILTERS = ["all", "manual", "regular"] as const;
export type StockSourceFilter = (typeof STOCK_SOURCE_FILTERS)[number];
export const stockReportInput = z.object({ ...rangeShape, productType: z.enum(STOCK_TYPE_FILTERS).optional(), source: z.enum(STOCK_SOURCE_FILTERS).optional() }).strict().refine(rangeOrder, rangeOrderMessage);
/** `other` is everything that is not a phone, accessory or spare part (legacy types included). */
function typeClause(alias: string, type: StockTypeFilter | undefined): SQL {
  if (!type || type === "all") return sql``;
  const column = sql.raw(`${alias}.product_type`);
  if (type === "other") return sql` AND COALESCE(${column}, 'other') NOT IN ('phone', 'accessory', 'spare_part')`;
  return sql` AND ${column} = ${type}`;
}

/** Source filter: "manual" = stock entered through "add existing stock" (active entries only); "regular" = everything else. */
function sourceClause(alias: string, source: StockSourceFilter | undefined): SQL {
  if (!source || source === "all") return sql``;
  const exists = sql.raw(`EXISTS (SELECT 1 FROM inventory_manual_entries me WHERE me.store_id = ${alias}.store_id AND me.purchase_id = ${alias}.purchase_id AND me.status = 'active')`);
  return source === "manual" ? sql` AND ${exists}` : sql` AND NOT ${exists}`;
}

/** Maximum detail rows returned for the normal screen (sales exports use bounded pages). */
export const REPORT_ROW_LIMIT = 1000;
/** An in-stock item with no sale for this many days is considered slow. */
export const SLOW_STOCK_DAYS = 60;
/** Inlined (not a bound parameter) so prepared statements accept LIMIT. */
const ROW_FETCH_LIMIT = sql.raw(String(REPORT_ROW_LIMIT + 1));
/** The stock list is the physical count sheet: it must hold every available item, so its cap is far above any store. */
export const STOCK_ITEMS_LIMIT = 10000;
const ITEMS_FETCH_LIMIT = sql.raw(String(STOCK_ITEMS_LIMIT + 1));

type Row = Record<string, unknown>;
function rowsOf(result: unknown): Row[] {
  const first = Array.isArray(result) ? result[0] : undefined;
  return Array.isArray(first) ? (first as Row[]) : [];
}
function firstRow(result: unknown): Row {
  return rowsOf(result)[0] || {};
}
function num(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}
function str(value: unknown): string {
  return value === null || value === undefined ? "" : String(value);
}
function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
/** Initial terms only: general supplier settlements cannot be allocated to a purchase. */
export function purchaseReportPayment(row: Row) {
  const source = str(row.sourceType);
  const hasTerms = Boolean(str(row.payMethod));
  const settlement = str(row.settlement);
  const currency: PurchaseCurrency = str(hasTerms ? row.paymentCurrency : source === "customer" ? row.customerCurrency : row.purchaseCurrency) === "USD" ? "USD" : "IQD";
  // Legacy customer records still prove cash/payable settlement and its original amount.
  // A missing partial snapshot (or customer record) proves neither paid nor remaining.
  const known = hasTerms || source !== "customer" || settlement === "cash" || settlement === "payable";
  const total = known ? roundMoney(num(hasTerms ? row.paymentTotal : source === "customer" ? row.customerAmount : row.total), currency) : null;
  const paidNow = total === null ? null : roundMoney(hasTerms ? num(row.paidNow) : source === "customer" && settlement === "cash" ? total : 0, currency);
  return {
    paymentBasis: hasTerms ? "initial" as const : known ? "legacy_initial" as const : "unknown" as const,
    paymentCurrency: known ? currency : null,
    paymentTotal: total,
    paymentStatus: total !== null && total > 0 && paidNow !== null ? derivePaymentStatus(total, paidNow, currency) : null,
    paidNow,
    remaining: total === null || paidNow === null ? null : roundMoney(Math.max(0, total - paidNow), currency),
    dueDate: hasTerms ? str(row.dueDate) || null : null,
    // Keep the original paid-now snapshot; reversal is a separate fact, not a new credit purchase.
    paymentReversed: hasTerms && num(row.paymentReversed) > 0,
  };
}
function range(column: SQL, input: ReportRange | undefined): SQL {
  const parts: SQL[] = [];
  if (input?.startDate) parts.push(sql` AND ${column} >= ${input.startDate}`);
  if (input?.endDate) parts.push(sql` AND ${column} <= ${input.endDate}`);
  return parts.length ? sql.join(parts, sql``) : sql``;
}

/** Same rule as accountingFragments.saleDiscountFactor for the raw `s` alias. */
const rawDiscountFactor = sql.raw(
  "(CASE WHEN COALESCE(s.discountAmount, 0) > 0 AND COALESCE(NULLIF(s.subtotalDinar, 0), COALESCE(s.totalPriceDinar, 0) + COALESCE(s.discountAmount, 0)) > 0 " +
  "THEN 1 - (COALESCE(s.discountAmount, 0) / COALESCE(NULLIF(s.subtotalDinar, 0), COALESCE(s.totalPriceDinar, 0) + COALESCE(s.discountAmount, 0))) ELSE 1 END)",
);
/** Same rule as accountingFragments.rawSaleItemNotExchangedOut. */
const rawNotExchangedOut = sql.raw(
  "NOT EXISTS (SELECT 1 FROM exchanges ex WHERE ex.originalItemId = si.id AND ex.store_id = si.store_id AND ex.status = 'completed')",
);

export type RefundMethod = "cash" | "electronic" | "debt" | "installment" | "delivery" | "other";
/**
 * Mirrors returnsRouter.applyReturnFinancialEffects: only cash sales paid in
 * cash leave the till; credit/installment sales reduce the customer balance;
 * delivery sales reduce the company's pending balance first.
 */
export function refundMethodFor(saleType: unknown, paymentMethod: unknown): RefundMethod {
  const type = str(saleType) || "cash";
  const method = str(paymentMethod) || "cash";
  if (type === "cash") return method === "cash" ? "cash" : "electronic";
  if (type === "credit" || type === "partial") return "debt";
  if (type === "installment") return "installment";
  if (type === "delivery") return "delivery";
  return "other";
}

/**
 * RET-07. Real refund channels come from what the return actually persisted:
 * till rows (reference_type='return', transaction_type='return_refund', out) for cash, and
 * "sale_refund" journal rows (whose description carries the return id) for transfer/card money.
 * A return with no persisted "sale_return" journal row (legacy data) is flagged as not recorded
 * and falls back to the sale-type classification, so it is never silently counted as zero cash.
 */
const returnCashOutSql = sql.raw(
  "(SELECT COALESCE(SUM(c.amount_iqd), 0) FROM cash_register_transactions c WHERE c.store_id = r.store_id AND c.reference_type = 'return' " +
  "AND c.reference_id = r.id AND c.transaction_type = 'return_refund' AND c.direction = 'out')",
);
const returnElectronicOutSql = sql.raw(
  "(SELECT COALESCE(SUM(j.credit_amount_iqd), 0) FROM journal_entries j WHERE j.store_id = r.store_id AND j.entry_type = 'sale_refund' " +
  "AND LOCATE(r.id, j.description) > 0)",
);
const returnEffectsRecordedSql = sql.raw(
  "EXISTS (SELECT 1 FROM journal_entries jr WHERE jr.store_id = r.store_id AND jr.entry_type = 'sale_return' AND jr.reference_type = 'return' AND jr.reference_id = r.id)",
);
/** Splits one return's IQD refund into cash / electronic / account (debt, installment, delivery balance) parts. */
export function splitReturnRefund(params: { refundDinar: number; cashOut: number; electronicOut: number; recorded: boolean; saleType: unknown; paymentMethod: unknown }) {
  const refund = Math.max(0, params.refundDinar);
  if (!params.recorded) {
    const method = refundMethodFor(params.saleType, params.paymentMethod);
    return { cashRefundDinar: method === "cash" ? refund : 0, electronicRefundDinar: method === "electronic" ? refund : 0, accountRefundDinar: method === "cash" || method === "electronic" ? 0 : refund, recorded: false };
  }
  const cash = Math.min(refund, Math.max(0, params.cashOut));
  const electronic = Math.min(refund - cash, Math.max(0, params.electronicOut));
  return { cashRefundDinar: cash, electronicRefundDinar: electronic, accountRefundDinar: refund - cash - electronic, recorded: true };
}

export const reportsRouter = router({
  sales: protectedProcedure.use(requirePermission("reportsView", "salesView")).input(salesReportInput1218).query(async ({ ctx, input }) => {
    // One repeatable-read snapshot per export page; no connection held between requests.
    // All four content fingerprints bind continuation to tenant + selected dates.
    const readReport = async (executor: Pick<typeof db, "execute">) => {
    const storeId = ctx.user.storeId;
    const saleDate = sql.raw("s.saleDate");
    const returnDate = sql.raw("r.returnDate");
    // RET-06: same event semantics as accounting.reports.daily. A sale is recognised on its
    // sale date (net of discount); a completed return is recognised on its RETURN date at the
    // refund actually paid and the cost of the units returned, never at the lifetime
    // returned_quantity of the sale. IQD and USD are never mixed.
    const returnedJoin = sql`FROM \`returns\` r
        JOIN sale_items si ON si.id = r.saleItemId AND si.store_id = r.store_id
        JOIN sales s ON s.id = r.saleId AND s.store_id = r.store_id
        WHERE r.store_id = ${storeId} AND r.status = 'completed' AND ${rawReturnOnPostedSale('r')}${range(returnDate, input)}`;
    const exportPage = input.exportPage;
    let exportState: { snapshot: string; rowCount: number } | undefined;
    if (exportPage) {
      const postedSales = sql`FROM sales s WHERE s.store_id = ${storeId} AND s.status = 'posted'${range(saleDate, input)}`;
      const postedItems = sql`FROM sale_items si JOIN sales s ON s.id = si.sale_id AND s.store_id = si.store_id
        WHERE s.store_id = ${storeId} AND s.status = 'posted'${range(saleDate, input)}`;
      const postedExchanges = sql`FROM exchanges ex JOIN sale_items si ON si.id = ex.originalItemId AND si.store_id = ex.store_id
        JOIN sales s ON s.id = si.sale_id AND s.store_id = si.store_id
        WHERE ex.store_id = ${storeId} AND ex.status = 'completed' AND s.status = 'posted'${range(saleDate, input)}`;
      const fingerprintQueries = [
        salesSourceFingerprintSql1218("sales", [sql.raw("s.id, s.saleDate, s.createdAt, s.updatedAt, s.invoiceNumber, s.customerName, s.sellerName, s.sale_type, s.payment_method, s.totalPriceDinar, s.totalPriceUSD, s.subtotalDinar, s.discountAmount")], postedSales),
        salesSourceFingerprintSql1218("items", [sql.raw("si.id, si.sale_id, si.product_type, si.name, si.model, si.quantity, si.price_dinar, si.price_usd, si.purchase_cost_dinar")], postedItems),
        salesSourceFingerprintSql1218("returns", [sql.raw("r.id, r.saleId, r.saleItemId, r.returnDate, r.quantity, r.refundAmountDinar, r.refundAmountUSD, r.updatedAt, s.id, s.sellerName, si.id, si.model, si.name, si.price_usd, si.purchase_cost_dinar")], returnedJoin),
        salesSourceFingerprintSql1218("exchanges", [sql.raw("ex.id, ex.originalItemId, ex.updatedAt")], postedExchanges),
      ];
      const fingerprints = (await Promise.all(fingerprintQueries.map((query) => executor.execute(query)))).flatMap(rowsOf);
      exportState = salesExportSnapshot1218(storeId, input, fingerprints);
      requireSalesExportSnapshot1218(exportPage.snapshot, exportState.snapshot);
    }
    const detailLimit = exportPage ? SALES_EXPORT_PAGE_SIZE_1218 : REPORT_ROW_LIMIT;
    const fetchLimit = exportPage ? sql.raw(String(exportPage.verifyOnly ? 0 : detailLimit + 1)) : ROW_FETCH_LIMIT;
    const offsetClause = exportPage ? sql` OFFSET ${sql.raw(String(exportPage.offset))}` : sql``;
    const [totalsResult, soldResult, returnsResult, soldSellersResult, returnedSellersResult, soldTopResult, returnedTopResult, rowsResult] = await Promise.all([
      executor.execute(sql`SELECT COUNT(*) AS salesCount,
          COALESCE(SUM(s.totalPriceDinar), 0) AS totalDinar,
          COALESCE(SUM(s.totalPriceUSD), 0) AS totalUSD,
          COALESCE(SUM(s.discountAmount), 0) AS discountDinar
        FROM sales s WHERE s.store_id = ${storeId} AND s.status = 'posted'${range(saleDate, input)}`),
      executor.execute(sql`SELECT
          COALESCE(SUM(si.quantity), 0) AS itemsSold,
          COALESCE(ROUND(SUM(si.price_dinar * ${rawDiscountFactor} * si.quantity)), 0) AS soldRevenueDinar,
          COALESCE(SUM(si.purchase_cost_dinar * si.quantity), 0) AS soldCostDinar
        FROM sale_items si JOIN sales s ON s.id = si.sale_id AND s.store_id = si.store_id
        WHERE s.store_id = ${storeId} AND s.status = 'posted' AND ${rawNotExchangedOut}${range(saleDate, input)}`),
      executor.execute(sql`SELECT COUNT(*) AS returnsCount,
          COALESCE(SUM(r.refundAmountDinar), 0) AS refundDinar,
          COALESCE(SUM(r.refundAmountUSD), 0) AS refundUSD,
          COALESCE(SUM(r.quantity), 0) AS returnedQuantity,
          COALESCE(SUM(si.purchase_cost_dinar * r.quantity), 0) AS returnedCostDinar
        ${returnedJoin}`),
      executor.execute(sql`SELECT COALESCE(NULLIF(TRIM(s.sellerName), ''), '-') AS sellerName,
          COUNT(*) AS salesCount,
          COALESCE(SUM(s.totalPriceDinar), 0) AS totalDinar,
          COALESCE(SUM(s.totalPriceUSD), 0) AS totalUSD,
          COALESCE(SUM(p.profitDinar), 0) AS soldProfitDinar
        FROM sales s
        LEFT JOIN (
          SELECT si.sale_id AS saleId,
            ROUND(SUM((si.price_dinar * ${rawDiscountFactor} - si.purchase_cost_dinar) * si.quantity)) AS profitDinar
          FROM sale_items si JOIN sales s ON s.id = si.sale_id AND s.store_id = si.store_id
          WHERE s.store_id = ${storeId} AND s.status = 'posted' AND ${rawNotExchangedOut}${range(saleDate, input)}
          GROUP BY si.sale_id
        ) p ON p.saleId = s.id
        WHERE s.store_id = ${storeId} AND s.status = 'posted'${range(saleDate, input)}
        GROUP BY COALESCE(NULLIF(TRIM(s.sellerName), ''), '-')`),
      executor.execute(sql`SELECT COALESCE(NULLIF(TRIM(s.sellerName), ''), '-') AS sellerName,
          COALESCE(SUM(r.refundAmountDinar - si.purchase_cost_dinar * r.quantity), 0) AS returnedProfitDinar
        ${returnedJoin}
        GROUP BY COALESCE(NULLIF(TRIM(s.sellerName), ''), '-')`),
      executor.execute(sql`SELECT COALESCE(NULLIF(TRIM(si.model), ''), si.name) AS label,
          MAX(si.product_type) AS productType,
          COALESCE(SUM(si.quantity), 0) AS quantity,
          COALESCE(ROUND(SUM(si.price_dinar * ${rawDiscountFactor} * si.quantity)), 0) AS revenueDinar,
          COALESCE(SUM(si.price_usd * si.quantity), 0) AS revenueUSD,
          COALESCE(ROUND(SUM((si.price_dinar * ${rawDiscountFactor} - si.purchase_cost_dinar) * si.quantity)), 0) AS soldProfitDinar
        FROM sale_items si JOIN sales s ON s.id = si.sale_id AND s.store_id = si.store_id
        WHERE s.store_id = ${storeId} AND s.status = 'posted' AND ${rawNotExchangedOut}${range(saleDate, input)}
        GROUP BY COALESCE(NULLIF(TRIM(si.model), ''), si.name)`),
      executor.execute(sql`SELECT COALESCE(NULLIF(TRIM(si.model), ''), si.name) AS label,
          COALESCE(SUM(r.quantity), 0) AS quantity,
          COALESCE(SUM(r.refundAmountDinar), 0) AS revenueDinar,
          COALESCE(SUM(si.price_usd * r.quantity), 0) AS revenueUSD,
          COALESCE(SUM(r.refundAmountDinar - si.purchase_cost_dinar * r.quantity), 0) AS returnedProfitDinar
        ${returnedJoin}
        GROUP BY COALESCE(NULLIF(TRIM(si.model), ''), si.name)`),
      executor.execute(sql`SELECT s.id, s.saleDate, s.invoiceNumber, s.customerName, s.sellerName,
          s.sale_type AS saleType, s.payment_method AS paymentMethod,
          COALESCE(s.totalPriceDinar, 0) AS totalDinar, COALESCE(s.totalPriceUSD, 0) AS totalUSD,
          COALESCE(p.itemsCount, 0) - COALESCE(rt.itemsReturned, 0) AS itemsCount,
          COALESCE(p.profitDinar, 0) - COALESCE(rt.returnedProfitDinar, 0) AS profitDinar
        FROM sales s
        LEFT JOIN (
          SELECT si.sale_id AS saleId, SUM(si.quantity) AS itemsCount,
            ROUND(SUM((si.price_dinar * ${rawDiscountFactor} - si.purchase_cost_dinar) * si.quantity)) AS profitDinar
          FROM sale_items si JOIN sales s ON s.id = si.sale_id AND s.store_id = si.store_id
          WHERE s.store_id = ${storeId} AND s.status = 'posted' AND ${rawNotExchangedOut}${range(saleDate, input)}
          GROUP BY si.sale_id
        ) p ON p.saleId = s.id
        LEFT JOIN (
          SELECT r.saleId AS saleId, SUM(r.quantity) AS itemsReturned,
            SUM(r.refundAmountDinar - si.purchase_cost_dinar * r.quantity) AS returnedProfitDinar
          ${returnedJoin}
          GROUP BY r.saleId
        ) rt ON rt.saleId = s.id
        WHERE s.store_id = ${storeId} AND s.status = 'posted'${range(saleDate, input)}
        ORDER BY s.saleDate DESC, s.createdAt DESC, s.id DESC
        LIMIT ${fetchLimit}${offsetClause}`),
    ]);
    const totals = firstRow(totalsResult);
    const sold = firstRow(soldResult);
    const refunds = firstRow(returnsResult);
    const detail = rowsOf(rowsResult);
    const netRevenueDinar = num(sold.soldRevenueDinar) - num(refunds.refundDinar);
    const costDinar = num(sold.soldCostDinar) - num(refunds.returnedCostDinar);
    const profitDinar = netRevenueDinar - costDinar;
    const sellers = new Map<string, { sellerName: string; salesCount: number; totalDinar: number; totalUSD: number; profitDinar: number }>();
    for (const row of rowsOf(soldSellersResult)) {
      const name = str(row.sellerName) || "-";
      sellers.set(name, { sellerName: name, salesCount: num(row.salesCount), totalDinar: num(row.totalDinar), totalUSD: num(row.totalUSD), profitDinar: num(row.soldProfitDinar) });
    }
    for (const row of rowsOf(returnedSellersResult)) {
      const name = str(row.sellerName) || "-";
      const entry = sellers.get(name) || { sellerName: name, salesCount: 0, totalDinar: 0, totalUSD: 0, profitDinar: 0 };
      entry.profitDinar += num(row.returnedProfitDinar) * -1;
      sellers.set(name, entry);
    }
    const items = new Map<string, { label: string; productType: string; quantity: number; revenueDinar: number; revenueUSD: number; profitDinar: number }>();
    for (const row of rowsOf(soldTopResult)) {
      const label = str(row.label) || "-";
      items.set(label, { label, productType: str(row.productType) || "other", quantity: num(row.quantity), revenueDinar: num(row.revenueDinar), revenueUSD: num(row.revenueUSD), profitDinar: num(row.soldProfitDinar) });
    }
    for (const row of rowsOf(returnedTopResult)) {
      const label = str(row.label) || "-";
      const entry = items.get(label) || { label, productType: "other", quantity: 0, revenueDinar: 0, revenueUSD: 0, profitDinar: 0 };
      entry.quantity -= num(row.quantity);
      entry.revenueDinar -= num(row.revenueDinar);
      entry.revenueUSD -= num(row.revenueUSD);
      entry.profitDinar -= num(row.returnedProfitDinar);
      items.set(label, entry);
    }
    return {
      range: { startDate: input?.startDate || null, endDate: input?.endDate || null },
      summary: {
        salesCount: num(totals.salesCount),
        totalDinar: num(totals.totalDinar),
        totalUSD: num(totals.totalUSD),
        discountDinar: num(totals.discountDinar),
        itemsSold: num(sold.itemsSold) - num(refunds.returnedQuantity),
        costDinar,
        profitDinar,
        marginPercent: netRevenueDinar > 0 ? round2((profitDinar / netRevenueDinar) * 100) : 0,
        returnsCount: num(refunds.returnsCount),
        refundDinar: num(refunds.refundDinar),
        refundUSD: num(refunds.refundUSD),
      },
      bySeller: [...sellers.values()].filter((row) => row.salesCount > 0 || row.profitDinar !== 0).sort((a, b) => b.totalDinar - a.totalDinar || a.sellerName.localeCompare(b.sellerName)),
      topItems: [...items.values()].filter((row) => row.quantity !== 0 || row.revenueDinar !== 0 || row.revenueUSD !== 0 || row.profitDinar !== 0).sort((a, b) => b.quantity - a.quantity || b.revenueDinar - a.revenueDinar || a.label.localeCompare(b.label)).slice(0, 10),
      rows: detail.slice(0, detailLimit).map((row) => ({
        id: str(row.id),
        saleDate: str(row.saleDate),
        invoiceNumber: str(row.invoiceNumber),
        customerName: str(row.customerName),
        sellerName: str(row.sellerName),
        saleType: str(row.saleType) || "cash",
        paymentMethod: str(row.paymentMethod) || "cash",
        itemsCount: num(row.itemsCount),
        totalDinar: num(row.totalDinar),
        totalUSD: num(row.totalUSD),
        profitDinar: num(row.profitDinar),
      })),
      truncated: detail.length > detailLimit,
      exportPage: exportState && exportPage ? {
        ...exportState,
        offset: exportPage.offset,
        pageSize: SALES_EXPORT_PAGE_SIZE_1218,
        nextOffset: !exportPage.verifyOnly && detail.length > detailLimit ? exportPage.offset + detailLimit : null,
        verified: Boolean(exportPage.verifyOnly),
      } : undefined,
    };
    };
    return input.exportPage
      // InnoDB REPEATABLE READ takes its snapshot on the first SELECT. Drizzle joins
      // multiple START modifiers without the comma MySQL requires; use READ ONLY alone.
      ? db.transaction((tx) => readReport(tx), { isolationLevel: "repeatable read", accessMode: "read only" })
      : readReport(db);
  }),
  purchases: protectedProcedure.use(requirePermission("reportsView", "purchasesView")).input(reportRangeInput).query(async ({ ctx, input }) => {
    const storeId = ctx.user.storeId;
    const purchaseDate = sql.raw("sp.purchase_date");
    const paymentDate = sql.raw("pay.payment_date");
    const sentToMaintenance = sql.raw("EXISTS (SELECT 1 FROM maintenance m WHERE m.purchase_id = sp.id AND m.store_id = sp.store_id)");
    // Preserve the original payment period; a later reversal is a separate,
    // negative event. The store/type/source unique key prevents duplicate reversals.
    const paymentEvents = sql`SELECT pay.id, pay.supplier_id AS supplierId, pay.payment_currency AS currency,
        pay.amount_original AS amount, 1 AS paymentCount
      FROM supplier_payments pay WHERE pay.store_id = ${storeId}${range(paymentDate, input)}
      UNION ALL
      SELECT fr.id, pay.supplier_id AS supplierId, pay.payment_currency AS currency,
        -CASE WHEN pay.payment_currency = 'USD' THEN fr.amount_usd ELSE fr.amount_iqd END AS amount,
        CASE WHEN 1=1${range(paymentDate, input)} THEN -1 ELSE 0 END AS paymentCount
      FROM financial_reversals fr JOIN supplier_payments pay ON pay.id = fr.source_id AND pay.store_id = fr.store_id
      WHERE fr.store_id = ${storeId} AND fr.source_type = 'supplier_payment'${range(sql.raw("fr.reversal_date"), input)}`;
    const [currencyResult, destinationResult, paymentsResult, supplierResult, rowsResult] = await Promise.all([
      db.execute(sql`SELECT CASE WHEN sp.purchase_currency = 'USD' THEN 'USD' ELSE 'IQD' END AS currency,
          COUNT(*) AS purchasesCount,
          COALESCE(SUM(sp.quantity), 0) AS quantity,
          COALESCE(SUM(sp.price_original * sp.quantity), 0) AS total
        FROM supplier_purchases sp WHERE sp.store_id = ${storeId} AND sp.status <> 'voided' AND sp.supplier_id <> '__existing_stock__'${range(purchaseDate, input)}
        GROUP BY CASE WHEN sp.purchase_currency = 'USD' THEN 'USD' ELSE 'IQD' END`),
      db.execute(sql`SELECT
          COALESCE(SUM(CASE WHEN ${sentToMaintenance} THEN 0 ELSE 1 END), 0) AS warehouseCount,
          COALESCE(SUM(CASE WHEN ${sentToMaintenance} THEN 1 ELSE 0 END), 0) AS maintenanceCount,
          COALESCE(SUM(CASE WHEN sp.status = 'in_maintenance' THEN 1 ELSE 0 END), 0) AS inMaintenanceNow,
          COALESCE(SUM(CASE WHEN sp.supplier_id = '__customer__' THEN 1 ELSE 0 END), 0) AS customerCount,
          COALESCE(SUM(CASE WHEN sp.supplier_id = '__customer__' AND sp.purchase_currency <> 'USD' THEN sp.price_original * sp.quantity ELSE 0 END), 0) AS customerIQD,
          COALESCE(SUM(CASE WHEN sp.supplier_id = '__customer__' AND sp.purchase_currency = 'USD' THEN sp.price_original * sp.quantity ELSE 0 END), 0) AS customerUSD
        FROM supplier_purchases sp WHERE sp.store_id = ${storeId} AND sp.status <> 'voided' AND sp.supplier_id <> '__existing_stock__'${range(purchaseDate, input)}`),
      db.execute(sql`SELECT CASE WHEN pe.currency = 'USD' THEN 'USD' ELSE 'IQD' END AS currency,
          COALESCE(SUM(pe.paymentCount), 0) AS paymentsCount,
          COALESCE(SUM(pe.amount), 0) AS total
        FROM (${paymentEvents}) pe
        GROUP BY CASE WHEN pe.currency = 'USD' THEN 'USD' ELSE 'IQD' END`),
      db.execute(sql`SELECT sup.id, sup.name,
          COALESCE(sup.balance_iqd, 0) AS balanceIQD, COALESCE(sup.balance_usd, 0) AS balanceUSD,
          COALESCE(pur.purchasesCount, 0) AS purchasesCount,
          COALESCE(pur.purchasedIQD, 0) AS purchasedIQD, COALESCE(pur.purchasedUSD, 0) AS purchasedUSD,
          COALESCE(paid.paidIQD, 0) AS paidIQD, COALESCE(paid.paidUSD, 0) AS paidUSD
        FROM suppliers sup
        LEFT JOIN (
          SELECT sp.supplier_id AS supplierId, COUNT(*) AS purchasesCount,
            SUM(CASE WHEN sp.purchase_currency = 'USD' THEN 0 ELSE sp.price_original * sp.quantity END) AS purchasedIQD,
            SUM(CASE WHEN sp.purchase_currency = 'USD' THEN sp.price_original * sp.quantity ELSE 0 END) AS purchasedUSD
          FROM supplier_purchases sp WHERE sp.store_id = ${storeId} AND sp.status <> 'voided' AND sp.supplier_id <> '__existing_stock__'${range(purchaseDate, input)}
          GROUP BY sp.supplier_id
        ) pur ON pur.supplierId = sup.id
        LEFT JOIN (
          SELECT pe.supplierId,
            SUM(CASE WHEN pe.currency = 'USD' THEN 0 ELSE pe.amount END) AS paidIQD,
            SUM(CASE WHEN pe.currency = 'USD' THEN pe.amount ELSE 0 END) AS paidUSD
          FROM (${paymentEvents}) pe
          GROUP BY pe.supplierId
        ) paid ON paid.supplierId = sup.id
        WHERE sup.store_id = ${storeId}
          AND (pur.supplierId IS NOT NULL OR paid.supplierId IS NOT NULL OR COALESCE(sup.balance_iqd, 0) <> 0 OR COALESCE(sup.balance_usd, 0) <> 0)
        ORDER BY purchasedIQD DESC, purchasedUSD DESC, sup.name ASC`),
      db.execute(sql`SELECT sp.id, sp.purchase_date AS purchaseDate, sp.product_type AS productType, sp.name, sp.model,
          sp.quantity, sp.purchase_currency AS purchaseCurrency, sp.price_original AS unitPrice,
          (sp.price_original * sp.quantity) AS total, sp.status,
          COALESCE(sup.name, '') AS supplierName,
          CASE WHEN sp.supplier_id = '__customer__' THEN 'customer' ELSE 'supplier' END AS sourceType,
          COALESCE(cp.seller_name, '') AS sellerName, COALESCE(cp.settlement, '') AS settlement,
          cp.currency AS customerCurrency, cp.amount AS customerAmount,
          ppt.method AS payMethod, ppt.due_date AS dueDate,
          ppt.currency AS paymentCurrency, ppt.total_amount AS paymentTotal, ppt.paid_now AS paidNow,
          EXISTS (SELECT 1 FROM financial_reversals fr WHERE fr.store_id = ppt.store_id
            AND fr.source_type = 'supplier_payment' AND fr.source_id = ppt.supplier_payment_id${input?.endDate ? sql` AND fr.reversal_date <= ${input.endDate}` : sql``}) AS paymentReversed,
          CASE WHEN ${sentToMaintenance} THEN 'maintenance' ELSE 'warehouse' END AS destination
        FROM supplier_purchases sp
        LEFT JOIN suppliers sup ON sup.id = sp.supplier_id AND sup.store_id = sp.store_id
        LEFT JOIN customer_purchases cp ON cp.purchase_id = sp.id AND cp.store_id = sp.store_id
        LEFT JOIN purchase_payment_terms ppt ON ppt.purchase_id = sp.id AND ppt.store_id = sp.store_id
          AND ppt.source_type = CASE WHEN sp.supplier_id = '__customer__' THEN 'customer' ELSE 'supplier' END
        WHERE sp.store_id = ${storeId} AND sp.status <> 'voided' AND sp.supplier_id <> '__existing_stock__'${range(purchaseDate, input)}
        ORDER BY sp.purchase_date DESC, sp.created_at DESC
        LIMIT ${ROW_FETCH_LIMIT}`),
    ]);
    const byCurrency = { IQD: { purchasesCount: 0, quantity: 0, total: 0 }, USD: { purchasesCount: 0, quantity: 0, total: 0 } };
    for (const row of rowsOf(currencyResult)) {
      const key = str(row.currency) === "USD" ? "USD" : "IQD";
      byCurrency[key] = { purchasesCount: num(row.purchasesCount), quantity: num(row.quantity), total: num(row.total) };
    }
    const paid = { IQD: 0, USD: 0 };
    let paymentsCount = 0;
    for (const row of rowsOf(paymentsResult)) {
      const key = str(row.currency) === "USD" ? "USD" : "IQD";
      paid[key] = num(row.total);
      paymentsCount += num(row.paymentsCount);
    }
    const suppliers = rowsOf(supplierResult).map((row) => ({
      id: str(row.id),
      name: str(row.name) || "-",
      purchasesCount: num(row.purchasesCount),
      purchasedIQD: num(row.purchasedIQD),
      purchasedUSD: round2(num(row.purchasedUSD)),
      paidIQD: num(row.paidIQD),
      paidUSD: round2(num(row.paidUSD)),
      balanceIQD: num(row.balanceIQD),
      balanceUSD: round2(num(row.balanceUSD)),
    }));
    const destination = firstRow(destinationResult);
    const detail = rowsOf(rowsResult);
    return {
      range: { startDate: input?.startDate || null, endDate: input?.endDate || null },
      summary: {
        purchasesCount: byCurrency.IQD.purchasesCount + byCurrency.USD.purchasesCount,
        quantity: byCurrency.IQD.quantity + byCurrency.USD.quantity,
        totalIQD: byCurrency.IQD.total,
        totalUSD: round2(byCurrency.USD.total),
        paidIQD: paid.IQD,
        paidUSD: round2(paid.USD),
        paymentsCount,
        // Current remaining owed to suppliers (balances are running totals, not period-bound).
        remainingIQD: suppliers.reduce((sum, row) => sum + row.balanceIQD, 0),
        remainingUSD: round2(suppliers.reduce((sum, row) => sum + row.balanceUSD, 0)),
        warehouseCount: num(destination.warehouseCount),
        maintenanceCount: num(destination.maintenanceCount),
        inMaintenanceNow: num(destination.inMaintenanceNow),
        // «من زبون»: used devices bought from walk-in customers (already inside totals above).
        customerCount: num(destination.customerCount),
        customerIQD: num(destination.customerIQD),
        customerUSD: round2(num(destination.customerUSD)),
      },
      suppliers,
      rows: detail.slice(0, REPORT_ROW_LIMIT).map((row) => ({
        id: str(row.id),
        purchaseDate: str(row.purchaseDate),
        supplierName: str(row.sourceType) === "customer" ? (str(row.sellerName) || "-") : (str(row.supplierName) || "-"),
        sourceType: str(row.sourceType) === "customer" ? "customer" as const : "supplier" as const,
        sellerName: str(row.sellerName),
        settlement: str(row.settlement) === "payable" ? "payable" as const : str(row.settlement) === "partial" ? "partial" as const : str(row.settlement) === "cash" ? "cash" as const : null,
        ...purchaseReportPayment(row),
        productType: str(row.productType) || "other",
        name: str(row.name),
        model: str(row.model),
        quantity: num(row.quantity),
        currency: str(row.purchaseCurrency) === "USD" ? "USD" as const : "IQD" as const,
        unitPrice: round2(num(row.unitPrice)),
        total: round2(num(row.total)),
        status: str(row.status),
        destination: str(row.destination) === "maintenance" ? "maintenance" as const : "warehouse" as const,
      })),
      truncated: detail.length > REPORT_ROW_LIMIT,
    };
  }),

  returns: protectedProcedure.use(requirePermission("reportsView", "returnsView")).input(reportRangeInput).query(async ({ ctx, input }) => {
    const storeId = ctx.user.storeId;
    const returnDate = sql.raw("r.returnDate");
    const exchangeDate = sql.raw("e.exchangeDate");
    const [returnsResult, exchangesResult, returnsAggResult, exchangesAggResult] = await Promise.all([
      db.execute(sql`SELECT r.id, r.returnDate, r.reason, r.quantity, r.status,
          COALESCE(r.refundAmountDinar, 0) AS refundDinar, COALESCE(r.refundAmountUSD, 0) AS refundUSD,
          s.invoiceNumber, s.customerName, s.saleDate, s.sale_type AS saleType, s.payment_method AS paymentMethod,
          si.name AS itemName, si.model AS itemModel, si.product_type AS productType,
          ${returnCashOutSql} AS cashOut, ${returnElectronicOutSql} AS electronicOut,
          CASE WHEN ${returnEffectsRecordedSql} THEN 1 ELSE 0 END AS effectsRecorded
        FROM \`returns\` r
        LEFT JOIN sales s ON s.id = r.saleId AND s.store_id = r.store_id
        LEFT JOIN sale_items si ON si.id = r.saleItemId AND si.store_id = r.store_id
        WHERE r.store_id = ${storeId} AND r.status = 'completed' AND ${rawReturnOnPostedSale('r')}${range(returnDate, input)}
        ORDER BY r.returnDate DESC, r.createdAt DESC
        LIMIT ${ROW_FETCH_LIMIT}`),
      db.execute(sql`SELECT e.id, e.exchangeDate, e.reason,
          COALESCE(e.priceDifferenceDinar, 0) AS differenceDinar, COALESCE(e.priceDifferenceUSD, 0) AS differenceUSD,
          s.invoiceNumber, s.customerName,
          oi.name AS originalName, oi.model AS originalModel,
          ni.name AS newName, ni.model AS newModel
        FROM exchanges e
        LEFT JOIN sales s ON s.id = e.saleId AND s.store_id = e.store_id
        LEFT JOIN sale_items oi ON oi.id = e.originalItemId AND oi.store_id = e.store_id
        LEFT JOIN sale_items ni ON ni.id = e.newItemId AND ni.store_id = e.store_id
        WHERE e.store_id = ${storeId} AND e.status = 'completed'
          AND EXISTS (SELECT 1 FROM sales eps WHERE eps.id = e.saleId AND eps.store_id = e.store_id AND eps.status = 'posted')${range(exchangeDate, input)}
        ORDER BY e.exchangeDate DESC, e.createdAt DESC
        LIMIT ${ROW_FETCH_LIMIT}`),
      // RET-09: the summary and the by-method split cover the WHOLE period; only the detail lists above are capped.
      db.execute(sql`SELECT t.saleType, t.paymentMethod, COUNT(*) AS returnsCount, COALESCE(SUM(t.quantity), 0) AS quantity,
          COALESCE(SUM(t.refundDinar), 0) AS refundDinar, COALESCE(SUM(t.refundUSD), 0) AS refundUSD,
          COALESCE(SUM(t.cashPart), 0) AS cashPart, COALESCE(SUM(t.electronicPart), 0) AS electronicPart,
          COALESCE(SUM(t.refundDinar - t.cashPart - t.electronicPart), 0) AS accountPart,
          COALESCE(SUM(CASE WHEN t.recorded = 1 THEN 0 ELSE 1 END), 0) AS unrecordedCount
        FROM (
          SELECT s.sale_type AS saleType, s.payment_method AS paymentMethod, COALESCE(r.quantity, 1) AS quantity,
            COALESCE(r.refundAmountDinar, 0) AS refundDinar, COALESCE(r.refundAmountUSD, 0) AS refundUSD,
            CASE WHEN ${returnEffectsRecordedSql} THEN 1 ELSE 0 END AS recorded,
            CASE WHEN ${returnEffectsRecordedSql} THEN LEAST(COALESCE(r.refundAmountDinar, 0), ${returnCashOutSql})
                 WHEN COALESCE(NULLIF(s.sale_type, ''), 'cash') = 'cash' AND COALESCE(NULLIF(s.payment_method, ''), 'cash') = 'cash' THEN COALESCE(r.refundAmountDinar, 0)
                 ELSE 0 END AS cashPart,
            CASE WHEN ${returnEffectsRecordedSql} THEN LEAST(COALESCE(r.refundAmountDinar, 0) - LEAST(COALESCE(r.refundAmountDinar, 0), ${returnCashOutSql}), ${returnElectronicOutSql})
                 WHEN COALESCE(NULLIF(s.sale_type, ''), 'cash') = 'cash' AND COALESCE(NULLIF(s.payment_method, ''), 'cash') <> 'cash' THEN COALESCE(r.refundAmountDinar, 0)
                 ELSE 0 END AS electronicPart
          FROM \`returns\` r
          LEFT JOIN sales s ON s.id = r.saleId AND s.store_id = r.store_id
          WHERE r.store_id = ${storeId} AND r.status = 'completed' AND ${rawReturnOnPostedSale('r')}${range(returnDate, input)}
        ) t GROUP BY t.saleType, t.paymentMethod`),
      db.execute(sql`SELECT COUNT(*) AS exchangesCount, COALESCE(SUM(e.priceDifferenceDinar), 0) AS differenceDinar, COALESCE(SUM(e.priceDifferenceUSD), 0) AS differenceUSD
        FROM exchanges e
        WHERE e.store_id = ${storeId} AND e.status = 'completed'
          AND EXISTS (SELECT 1 FROM sales eps WHERE eps.id = e.saleId AND eps.store_id = e.store_id AND eps.status = 'posted')${range(exchangeDate, input)}`),
    ]);
    const returnRows = rowsOf(returnsResult);
    const exchangeRows = rowsOf(exchangesResult);
    const returns = returnRows.slice(0, REPORT_ROW_LIMIT).map((row) => ({
      ...splitReturnRefund({ refundDinar: num(row.refundDinar), cashOut: num(row.cashOut), electronicOut: num(row.electronicOut), recorded: num(row.effectsRecorded) > 0, saleType: row.saleType, paymentMethod: row.paymentMethod }),
      id: str(row.id),
      returnDate: str(row.returnDate),
      invoiceNumber: str(row.invoiceNumber),
      customerName: str(row.customerName),
      saleDate: str(row.saleDate),
      itemName: str(row.itemModel) || str(row.itemName) || "-",
      productType: str(row.productType) || "other",
      quantity: num(row.quantity) || 1,
      refundDinar: num(row.refundDinar),
      refundUSD: num(row.refundUSD),
      refundMethod: refundMethodFor(row.saleType, row.paymentMethod),
      reason: str(row.reason),
    }));
    const exchanges = exchangeRows.slice(0, REPORT_ROW_LIMIT).map((row) => ({
      id: str(row.id),
      exchangeDate: str(row.exchangeDate),
      invoiceNumber: str(row.invoiceNumber),
      customerName: str(row.customerName),
      originalItem: str(row.originalModel) || str(row.originalName) || "-",
      newItem: str(row.newModel) || str(row.newName) || "-",
      differenceDinar: num(row.differenceDinar),
      differenceUSD: num(row.differenceUSD),
      reason: str(row.reason),
    }));
    const byMethod: Record<RefundMethod, { count: number; refundDinar: number }> = {
      cash: { count: 0, refundDinar: 0 }, electronic: { count: 0, refundDinar: 0 }, debt: { count: 0, refundDinar: 0 },
      installment: { count: 0, refundDinar: 0 }, delivery: { count: 0, refundDinar: 0 }, other: { count: 0, refundDinar: 0 },
    };
    const totals = { returnsCount: 0, quantity: 0, refundDinar: 0, refundUSD: 0, cash: 0, electronic: 0, account: 0, unrecorded: 0 };
    for (const group of rowsOf(returnsAggResult)) {
      const method = refundMethodFor(group.saleType, group.paymentMethod);
      byMethod[method].count += num(group.returnsCount);
      byMethod[method].refundDinar += num(group.refundDinar);
      totals.returnsCount += num(group.returnsCount); totals.quantity += num(group.quantity);
      totals.refundDinar += num(group.refundDinar); totals.refundUSD += num(group.refundUSD);
      totals.cash += num(group.cashPart); totals.electronic += num(group.electronicPart); totals.account += num(group.accountPart);
      totals.unrecorded += num(group.unrecordedCount);
    }
    const exchangeTotals = firstRow(exchangesAggResult);
    return {
      range: { startDate: input?.startDate || null, endDate: input?.endDate || null },
      summary: {
        returnsCount: totals.returnsCount,
        returnedQuantity: totals.quantity,
        refundDinar: totals.refundDinar,
        refundUSD: totals.refundUSD,
        cashRefundDinar: totals.cash,
        electronicRefundDinar: totals.electronic,
        accountRefundDinar: totals.account,
        unrecordedRefundsCount: totals.unrecorded,
        exchangesCount: num(exchangeTotals.exchangesCount),
        exchangeDifferenceDinar: num(exchangeTotals.differenceDinar),
        exchangeDifferenceUSD: num(exchangeTotals.differenceUSD),
      },
      byMethod,
      returns,
      exchanges,
      truncated: returnRows.length > REPORT_ROW_LIMIT || exchangeRows.length > REPORT_ROW_LIMIT,
    };
  }),

  stock: protectedProcedure.use(requirePermission("reportsView", "inventoryView")).input(stockReportInput).query(async ({ ctx, input }) => {
    const storeId = ctx.user.storeId;
    const typeFilter: StockTypeFilter = input?.productType ?? "all";
    const sourceFilter: StockSourceFilter = input?.source ?? "all";
    const typeI = sql`${typeClause("i", typeFilter)}${sourceClause("i", sourceFilter)}`;
    const typeIm = sql`${typeClause("im", typeFilter)}${sourceClause("im", sourceFilter)}`;
    const typeMv = typeClause("mv", typeFilter);
    const typeSp = typeClause("sp", typeFilter);
    const directMaintenance = sql`sp.store_id = ${storeId}
      AND EXISTS (SELECT 1 FROM maintenance m WHERE m.purchase_id = sp.id AND m.store_id = sp.store_id AND m.status IN ('pending', 'in_progress'))
      AND NOT EXISTS (SELECT 1 FROM inventory pi WHERE pi.purchase_id = sp.id AND pi.store_id = sp.store_id)`;
    const today = businessDate();
    const movementDate = sql.raw("mv.movement_date");
    const available = sql.raw("i.status IN ('in_stock', 'available') AND i.quantity > 0");
    const lastActivity = sql.raw(
      "COALESCE((SELECT MAX(s.saleDate) FROM sale_items si JOIN sales s ON s.id = si.sale_id AND s.store_id = si.store_id " +
      "WHERE si.inventory_id = i.id AND si.store_id = i.store_id AND s.status = 'posted'), i.purchase_date, DATE_FORMAT(DATE_ADD(i.created_at, INTERVAL 3 HOUR), '%Y-%m-%d'))",
    );
    const itemColumns = sql.raw(`i.id, i.name, i.model, i.product_type AS productType, i.color, i.storage, i.imei, i.barcode, i.quantity,
          COALESCE(i.reserved_quantity, 0) AS reservedQuantity, COALESCE(i.min_quantity, 0) AS minQuantity, i.purchase_currency AS purchaseCurrency,
          CASE WHEN i.purchase_currency = 'USD' THEN 0 ELSE COALESCE(i.purchase_price_dinar, 0) * i.quantity END AS valueIQD,
          CASE WHEN i.purchase_currency = 'USD' THEN COALESCE(i.purchase_price_usd, 0) * i.quantity ELSE 0 END AS valueUSD,
          COALESCE(i.sale_price_dinar, 0) AS salePriceDinar, i.item_status AS itemStatus, i.purchase_date AS purchaseDate,
          (SELECT me.source FROM inventory_manual_entries me WHERE me.store_id = i.store_id AND me.purchase_id = i.purchase_id AND me.status = 'active' LIMIT 1) AS manualSource`);
    const itemOrder = sql.raw("ORDER BY COALESCE(i.product_type, 'other'), COALESCE(NULLIF(i.model, ''), i.name), i.id");
    const [valueResult, typeResult, slowResult, countResult, itemsResult, maintenanceResult, slowTotalResult, countTotalsResult, directMaintenanceResult, directMaintenanceTotalResult] = await Promise.all([
      db.execute(sql`SELECT COUNT(*) AS itemsCount,
          COALESCE(SUM(i.quantity), 0) AS quantity,
          COALESCE(SUM(CASE WHEN i.purchase_currency = 'USD' THEN 0 ELSE i.purchase_price_dinar * i.quantity END), 0) AS valueIQD,
          COALESCE(SUM(CASE WHEN i.purchase_currency = 'USD' THEN i.purchase_price_usd * i.quantity ELSE 0 END), 0) AS valueUSD,
          COALESCE(SUM(COALESCE(i.sale_price_dinar, 0) * i.quantity), 0) AS saleValueIQD,
          COALESCE(SUM(CASE WHEN COALESCE(i.min_quantity, 0) > 0 AND i.quantity <= i.min_quantity THEN 1 ELSE 0 END), 0) AS lowStockCount,
          (SELECT COUNT(*) FROM inventory im WHERE im.store_id = ${storeId} AND im.status = 'in_maintenance'${typeIm}) AS inMaintenanceCount
        FROM inventory i WHERE i.store_id = ${storeId} AND ${available}${typeI}`),
      db.execute(sql`SELECT COALESCE(i.product_type, 'other') AS productType, COUNT(*) AS itemsCount, COALESCE(SUM(i.quantity), 0) AS quantity,
          COALESCE(SUM(CASE WHEN i.purchase_currency = 'USD' THEN 0 ELSE i.purchase_price_dinar * i.quantity END), 0) AS valueIQD,
          COALESCE(SUM(CASE WHEN i.purchase_currency = 'USD' THEN i.purchase_price_usd * i.quantity ELSE 0 END), 0) AS valueUSD
        FROM inventory i WHERE i.store_id = ${storeId} AND ${available}${typeI}
        GROUP BY COALESCE(i.product_type, 'other') ORDER BY quantity DESC`),
      db.execute(sql`SELECT * FROM (
          SELECT i.id, i.name, i.model, i.product_type AS productType, i.quantity,
            i.purchase_currency AS purchaseCurrency,
            CASE WHEN i.purchase_currency = 'USD' THEN i.purchase_price_usd * i.quantity ELSE i.purchase_price_dinar * i.quantity END AS value,
            ${lastActivity} AS lastActivity,
            DATEDIFF(${today}, ${lastActivity}) AS idleDays
          FROM inventory i WHERE i.store_id = ${storeId} AND ${available}${typeI}
        ) slow WHERE slow.idleDays >= ${SLOW_STOCK_DAYS}
        ORDER BY slow.idleDays DESC
        LIMIT 200`),
      db.execute(sql`SELECT mv.id, mv.movement_date AS countDate, mv.product_name AS productName, mv.product_type AS productType,
          mv.quantity AS difference, mv.performed_by AS performedBy, mv.notes
        FROM inventory_movements mv
        WHERE mv.store_id = ${storeId} AND mv.movement_type = 'stock_count'${typeMv}${range(movementDate, input)}
        ORDER BY mv.movement_date DESC, mv.created_at DESC
        LIMIT ${ROW_FETCH_LIMIT}`),
      db.execute(sql`SELECT ${itemColumns} FROM inventory i
        WHERE i.store_id = ${storeId} AND ${available}${typeI} ${itemOrder} LIMIT ${ITEMS_FETCH_LIMIT}`),
      db.execute(sql`SELECT ${itemColumns} FROM inventory i
        WHERE i.store_id = ${storeId} AND i.status = 'in_maintenance'${typeI} ${itemOrder} LIMIT ${ROW_FETCH_LIMIT}`),
      // RET-09: real totals for the KPIs; the lists above stay capped.
      db.execute(sql`SELECT COUNT(*) AS total FROM (
          SELECT DATEDIFF(${today}, ${lastActivity}) AS idleDays
          FROM inventory i WHERE i.store_id = ${storeId} AND ${available}${typeI}
        ) slow WHERE slow.idleDays >= ${SLOW_STOCK_DAYS}`),
      db.execute(sql`SELECT COUNT(*) AS countsCount,
          COALESCE(SUM(CASE WHEN mv.quantity < 0 THEN mv.quantity ELSE 0 END), 0) AS shortage,
          COALESCE(SUM(CASE WHEN mv.quantity > 0 THEN mv.quantity ELSE 0 END), 0) AS surplus
        FROM inventory_movements mv
        WHERE mv.store_id = ${storeId} AND mv.movement_type = 'stock_count'${typeMv}${range(movementDate, input)}`),
      // RET-10: a purchase sent straight to maintenance has no inventory row until the job completes.
      db.execute(sql`SELECT sp.id, sp.name, sp.model, sp.product_type AS productType, sp.color, sp.storage, sp.imei, sp.barcode, sp.quantity,
          0 AS reservedQuantity, 0 AS minQuantity, sp.purchase_currency AS purchaseCurrency,
          CASE WHEN sp.purchase_currency = 'USD' THEN 0 ELSE COALESCE(sp.price_iqd, 0) * sp.quantity END AS valueIQD,
          CASE WHEN sp.purchase_currency = 'USD' THEN COALESCE(sp.price_usd, 0) * sp.quantity ELSE 0 END AS valueUSD,
          0 AS salePriceDinar, 'in_maintenance' AS itemStatus, sp.purchase_date AS purchaseDate
        FROM supplier_purchases sp WHERE ${directMaintenance}${typeSp} ORDER BY sp.id LIMIT ${ROW_FETCH_LIMIT}`),
      db.execute(sql`SELECT COUNT(*) AS total FROM supplier_purchases sp WHERE ${directMaintenance}${typeSp}`),
    ]);
    const mapItem = (row: Row) => {
      const quantity = num(row.quantity);
      const minQuantity = num(row.minQuantity);
      return {
        id: str(row.id),
        name: str(row.model) || str(row.name) || "-",
        productType: str(row.productType) || "other",
        color: str(row.color),
        storage: str(row.storage),
        imei: str(row.imei),
        barcode: str(row.barcode),
        quantity,
        reservedQuantity: num(row.reservedQuantity),
        lowStock: minQuantity > 0 && quantity <= minQuantity,
        currency: str(row.purchaseCurrency) === "USD" ? "USD" as const : "IQD" as const,
        valueIQD: num(row.valueIQD),
        valueUSD: round2(num(row.valueUSD)),
        salePriceDinar: num(row.salePriceDinar),
        itemStatus: str(row.itemStatus),
        purchaseDate: str(row.purchaseDate),
        manualSource: str(row.manualSource) || null,
      };
    };
    const itemRows = rowsOf(itemsResult);
    const maintenanceRows = [...rowsOf(maintenanceResult), ...rowsOf(directMaintenanceResult)].sort((a, b) =>
      (str(a.productType) || "other").localeCompare(str(b.productType) || "other") ||
      (str(a.model) || str(a.name)).localeCompare(str(b.model) || str(b.name)) || str(a.id).localeCompare(str(b.id)));
    const value = firstRow(valueResult);
    const slowItems = rowsOf(slowResult).map((row) => ({
      id: str(row.id),
      name: str(row.model) || str(row.name) || "-",
      productType: str(row.productType) || "other",
      quantity: num(row.quantity),
      currency: str(row.purchaseCurrency) === "USD" ? "USD" as const : "IQD" as const,
      value: round2(num(row.value)),
      lastActivity: str(row.lastActivity),
      idleDays: num(row.idleDays),
    }));
    const countRows = rowsOf(countResult);
    const countTotals = firstRow(countTotalsResult);
    const counts = countRows.slice(0, REPORT_ROW_LIMIT).map((row) => {
      const difference = num(row.difference);
      const parsed = parseStockCountNote(row.notes, difference);
      return {
        id: str(row.id),
        countDate: str(row.countDate),
        productName: str(row.productName) || "-",
        productType: str(row.productType) || "other",
        recordedQuantity: parsed.recordedQuantity,
        physicalQuantity: parsed.physicalQuantity,
        difference,
        performedBy: str(row.performedBy) || "-",
        note: parsed.note,
      };
    });
    return {
      range: { startDate: input?.startDate || null, endDate: input?.endDate || null },
      productType: typeFilter,
      source: sourceFilter,
      asOf: today,
      slowDays: SLOW_STOCK_DAYS,
      summary: {
        itemsCount: num(value.itemsCount),
        quantity: num(value.quantity),
        valueIQD: num(value.valueIQD),
        valueUSD: round2(num(value.valueUSD)),
        saleValueIQD: num(value.saleValueIQD),
        lowStockCount: num(value.lowStockCount),
        inMaintenanceCount: num(value.inMaintenanceCount) + num(firstRow(directMaintenanceTotalResult).total),
        slowCount: num(firstRow(slowTotalResult).total),
        countsCount: num(countTotals.countsCount),
        countShortage: num(countTotals.shortage),
        countSurplus: num(countTotals.surplus),
      },
      byType: rowsOf(typeResult).map((row) => ({
        productType: str(row.productType) || "other",
        itemsCount: num(row.itemsCount),
        quantity: num(row.quantity),
        valueIQD: num(row.valueIQD),
        valueUSD: round2(num(row.valueUSD)),
      })),
      slowItems,
      items: itemRows.slice(0, STOCK_ITEMS_LIMIT).map(mapItem),
      itemsTruncated: itemRows.length > STOCK_ITEMS_LIMIT,
      maintenanceItems: maintenanceRows.slice(0, REPORT_ROW_LIMIT).map(mapItem),
      maintenanceTruncated: maintenanceRows.length > REPORT_ROW_LIMIT,
      counts,
      truncated: countRows.length > REPORT_ROW_LIMIT,
    };
  }),
});
