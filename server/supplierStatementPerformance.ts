import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { isCanonicalBusinessDate } from "../shared/businessDate";
import { moneyToMinor, minorToMajor } from "../shared/financialStatementCalculations";
import type { SupplierCurrency } from "./supplierStatement";
import { collectStatementPeriod } from "./v4statementPeriod";

/** Opt-in paged read adapter; authorize accountingView / purchasesView and
 * supplier ownership before invocation. Both queries require one read snapshot.
 * Never feed a period-filtered history into buildSupplierStatement instead.
 */
export const SUPPLIER_STATEMENT_PAGE_SIZE = 200;
const day = z.string().refine(isCanonicalBusinessDate, "تاريخ غير صالح");
export const supplierStatementPageInput = z.object({
  supplierId: z.string().trim().min(1).max(64), dateFrom: day.optional(), dateTo: day.optional(),
  page: z.number().int().min(0).max(4999).default(0),
}).strict().refine(value => !value.dateFrom || !value.dateTo || value.dateFrom <= value.dateTo, { message: "فترة غير صالحة" });
export type SupplierStatementPageInput = z.infer<typeof supplierStatementPageInput>;
type Executor = { execute: (query: SQL) => PromiseLike<unknown> };
function rowsOf(result: unknown): Record<string, unknown>[] {
  if (!Array.isArray(result)) throw new Error("STATEMENT_RESULT_INVALID");
  return (Array.isArray(result[0]) ? result[0] : result) as Record<string, unknown>[];
}
/** Same principal fallback, original currencies and reversal dating as the
 * existing reference helper. No joins to cash/journal that multiply events.
 */
export function supplierStatementEventSql(storeId: string, supplierId: string, period?: Pick<SupplierStatementPageInput, "dateFrom" | "dateTo">): SQL {
  if (!storeId.trim() || storeId !== storeId.trim() || storeId === "default") throw new Error("STATEMENT_STORE_REQUIRED");
  if (period) supplierStatementPageInput.parse({ supplierId, ...period, page: 0 });
  const bounds = (date: SQL) => sql`${period?.dateFrom ? sql` AND ${date} >= ${period.dateFrom}` : sql``}${period?.dateTo ? sql` AND ${date} <= ${period.dateTo}` : sql``}`;
  const quantity = sql`COALESCE(NULLIF(p.quantity, 0), 1)`;
  const principal = sql`CASE WHEN p.purchase_currency = 'USD'
    THEN ROUND(COALESCE(NULLIF(p.price_original, 0), p.price_usd, 0) * ${quantity}, 2)
    ELSE COALESCE(NULLIF(p.price_original, 0), p.price_iqd, 0) * ${quantity} END`;
  return sql`SELECT CONCAT('purchase-', p.id) AS id, p.purchase_date AS date,
      CASE WHEN p.purchase_currency = 'USD' THEN 'USD' ELSE 'IQD' END AS currency,
      'purchase' AS type, CONCAT(p.name, IF(COALESCE(p.imei, '') = '', '', CONCAT(' — ', p.imei))) AS description,
      ${principal} AS debit, 0 AS credit, ${quantity} AS quantity, p.id AS referenceId,
      CASE WHEN p.purchase_currency = 'USD' THEN COALESCE(p.price_iqd, 0) * ${quantity} ELSE 0 END AS valuationIQD,
      p.created_at AS occurredAt, 0 AS sourceOrder
    FROM supplier_purchases p WHERE p.store_id = ${storeId} AND p.supplier_id = ${supplierId}
      ${bounds(sql`p.purchase_date`)}
    UNION ALL SELECT CONCAT('payment-', pay.id), pay.payment_date,
      CASE WHEN pay.payment_currency = 'USD' THEN 'USD' ELSE 'IQD' END, 'payment',
      CONCAT('دفعة', IF(COALESCE(pay.reference, '') = '', '', CONCAT(' — ', pay.reference))),
      0, COALESCE(pay.amount_original, 0), 0, pay.id, 0, pay.created_at, 1
    FROM supplier_payments pay WHERE pay.store_id = ${storeId} AND pay.supplier_id = ${supplierId}
      ${bounds(sql`pay.payment_date`)}
    UNION ALL SELECT CONCAT('reversal-', r.id), r.reversal_date,
      CASE WHEN pay.payment_currency = 'USD' THEN 'USD' ELSE 'IQD' END, 'payment_reversal',
      CONCAT('عكس دفعة', IF(COALESCE(r.reason, '') = '', '', CONCAT(' — ', r.reason))),
      COALESCE(pay.amount_original, 0), 0, 0, pay.id, 0, r.created_at, 2
    FROM financial_reversals r JOIN supplier_payments pay ON pay.id = r.source_id AND pay.store_id = r.store_id
    WHERE r.store_id = ${storeId} AND r.source_type = 'supplier_payment'
      AND pay.store_id = ${storeId} AND pay.supplier_id = ${supplierId}
      ${bounds(sql`r.reversal_date`)}
    UNION ALL SELECT CONCAT('correction-', a.id), JSON_UNQUOTE(JSON_EXTRACT(a.details, '$.effectiveDate')),
      JSON_UNQUOTE(JSON_EXTRACT(a.details, '$.currency')), 'purchase_correction',
      CONCAT('تصحيح شراء — ', JSON_UNQUOTE(JSON_EXTRACT(a.details, '$.reason'))),
      GREATEST(CAST(JSON_UNQUOTE(JSON_EXTRACT(a.details, '$.delta')) AS DECIMAL(18,2)), 0),
      GREATEST(-CAST(JSON_UNQUOTE(JSON_EXTRACT(a.details, '$.delta')) AS DECIMAL(18,2)), 0),
      0, p.id, 0, a.created_at, 3
    FROM audit_log a JOIN supplier_purchases p ON p.id = a.resource_id AND p.store_id = a.store_id
    WHERE a.store_id = ${storeId} AND p.supplier_id = ${supplierId}
      AND a.resource = 'supplier_purchases' AND a.action = 'supplier_purchase_financial_correction'
      AND JSON_VALID(a.details) AND JSON_EXTRACT(a.details, '$.version') = 2
      ${bounds(sql`JSON_UNQUOTE(JSON_EXTRACT(a.details, '$.effectiveDate'))`)}`;
}
export function buildSupplierStatementPageQueries(storeId: string, input: SupplierStatementPageInput) {
  const parsed = supplierStatementPageInput.parse(input);
  // Totals must include prior corrections and future reversals for current
  // balance. Only the detail/window source is restricted to the selected range.
  const events = supplierStatementEventSql(storeId, parsed.supplierId);
  const detailEvents = supplierStatementEventSql(storeId, parsed.supplierId, parsed);
  const from = parsed.dateFrom ? sql`e.date >= ${parsed.dateFrom}` : sql`TRUE`;
  const through = parsed.dateTo ? sql`e.date <= ${parsed.dateTo}` : sql`TRUE`;
  const before = parsed.dateFrom ? sql`e.date < ${parsed.dateFrom}` : sql`FALSE`;
  const order = sql.raw("e.date ASC, (e.occurredAt IS NULL) ASC, e.occurredAt ASC, e.sourceOrder ASC, e.id COLLATE utf8mb4_unicode_ci ASC, e.id COLLATE utf8mb4_bin DESC");
  return {
    totals: sql`SELECT e.currency,
      COALESCE(SUM(CASE WHEN ${before} THEN e.debit - e.credit ELSE 0 END), 0) AS opening,
      COALESCE(SUM(CASE WHEN ${through} THEN e.debit - e.credit ELSE 0 END), 0) AS closing,
      COALESCE(SUM(e.debit - e.credit), 0) AS current,
      COALESCE(SUM(e.valuationIQD), 0) AS valuationIQD,
      COALESCE(SUM(CASE WHEN ${from} AND ${through} THEN e.debit ELSE 0 END), 0) AS increases,
      COALESCE(SUM(CASE WHEN ${from} AND ${through} THEN e.credit ELSE 0 END), 0) AS decreases,
      COALESCE(SUM(CASE WHEN ${from} AND ${through} AND e.type = 'purchase' THEN e.quantity ELSE 0 END), 0) AS purchaseQuantity,
      COALESCE(SUM(CASE WHEN ${from} AND ${through} AND e.type = 'purchase' THEN e.debit ELSE 0 END), 0) AS purchases,
      COALESCE(SUM(CASE WHEN ${from} AND ${through} AND e.type = 'payment' THEN e.credit ELSE 0 END), 0) AS payments,
      COALESCE(SUM(CASE WHEN ${from} AND ${through} AND e.type = 'payment_reversal' THEN e.debit ELSE 0 END), 0) AS reversals,
      COALESCE(SUM(CASE WHEN ${from} AND ${through} AND e.type = 'purchase_correction' THEN e.debit - e.credit ELSE 0 END), 0) AS netCorrections,
      SUM(${from} AND ${through} AND e.type = 'purchase') AS purchaseCount,
      SUM(${from} AND ${through} AND e.type = 'payment') AS paymentCount,
      SUM(${from} AND ${through}) AS entryCount
      FROM (${events}) e GROUP BY e.currency`,
    details: sql`SELECT e.id, e.date, e.currency, e.type, e.description, e.debit, e.credit,
      e.quantity, e.referenceId, e.valuationIQD,
      SUM(e.debit - e.credit) OVER (PARTITION BY e.currency ORDER BY ${order}
        ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS periodRunning
      FROM (${detailEvents}) e WHERE ${from} AND ${through} ORDER BY ${order}
      LIMIT ${sql.raw(String(SUPPLIER_STATEMENT_PAGE_SIZE + 1))}
      OFFSET ${sql.raw(String(parsed.page * SUPPLIER_STATEMENT_PAGE_SIZE))}`,
  };
}
function amount(value: unknown): number {
  const minor = moneyToMinor(value as string | number);
  if (minor === null || minor > BigInt(Number.MAX_SAFE_INTEGER) || minor < -BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("STATEMENT_AMOUNT_INVALID");
  return minorToMajor(minor);
}
export async function readSupplierStatementPage(executor: Executor, storeId: string, input: SupplierStatementPageInput, opening?: {IQD:number;USD:number;proofId:string}) {
  return readSupplierPage(executor, storeId, input, opening);
}
async function readSupplierPage(executor: Executor, storeId: string, input: SupplierStatementPageInput, opening?: {IQD:number;USD:number;proofId:string}, snapshot?: Record<string, unknown>[]) {
  const parsed = supplierStatementPageInput.parse(input);
  const queries = buildSupplierStatementPageQueries(storeId, parsed);
  const [summary, details] = await Promise.all([snapshot ?? executor.execute(queries.totals).then(rowsOf), executor.execute(queries.details).then(rowsOf)]);
  if (summary.length > 2 || details.length > SUPPLIER_STATEMENT_PAGE_SIZE + 1) throw new Error("STATEMENT_RESULT_INVALID");
  const totalsByCurrency = { IQD: { opening: 0, closing: 0, current: 0 }, USD: { opening: 0, closing: 0, current: 0 } };
  const emptyPeriod = { increases: 0, decreases: 0, entryCount: 0, purchaseQuantity: 0, purchases: 0, payments: 0, reversals: 0, netCorrections: 0, purchaseCount: 0, paymentCount: 0 };
  const periodTotalsByCurrency = { IQD: { ...emptyPeriod }, USD: { ...emptyPeriod } };
  let usdPurchasesRecordedIQD = 0;
  const seen = new Set<string>();
  for (const row of summary) {
    if ((row.currency !== "USD" && row.currency !== "IQD") || seen.has(row.currency)) throw new Error("STATEMENT_RESULT_INVALID");
    seen.add(row.currency);
    totalsByCurrency[row.currency] = { opening: amount(row.opening), closing: amount(row.closing), current: amount(row.current) };
    const entryCount = Number(row.entryCount ?? 0), purchaseQuantity = Number(row.purchaseQuantity ?? 0);
    if (!Number.isSafeInteger(entryCount) || entryCount < 0 || !Number.isFinite(purchaseQuantity)) throw new Error("STATEMENT_RESULT_INVALID");
    periodTotalsByCurrency[row.currency] = { increases: amount(row.increases ?? 0), decreases: amount(row.decreases ?? 0), entryCount, purchaseQuantity,
      purchases: amount(row.purchases ?? 0), payments: amount(row.payments ?? 0), reversals: amount(row.reversals ?? 0),
      netCorrections: amount(row.netCorrections ?? 0), purchaseCount: Number(row.purchaseCount ?? 0), paymentCount: Number(row.paymentCount ?? 0) };
    for (const count of [periodTotalsByCurrency[row.currency].purchaseCount, periodTotalsByCurrency[row.currency].paymentCount]) {
      if (!Number.isSafeInteger(count) || count < 0 || count > entryCount) throw new Error("STATEMENT_RESULT_INVALID");
    }
    if (row.currency === "USD") usdPurchasesRecordedIQD = amount(row.valuationIQD);
  }
  if (opening) for (const currency of ['IQD','USD'] as const) {
    for (const field of ['opening','closing','current'] as const) {
      const subtotal = moneyToMinor(totalsByCurrency[currency][field]);
      const carry = moneyToMinor(opening[currency]);
      if (subtotal == null || carry == null) throw new Error('STATEMENT_AMOUNT_INVALID');
      totalsByCurrency[currency][field] = minorToMajor(subtotal + carry);
    }
  }
  const entries = details.slice(0, SUPPLIER_STATEMENT_PAGE_SIZE).map(row => {
    if (row.currency !== "IQD" && row.currency !== "USD") throw new Error("STATEMENT_RESULT_INVALID");
    const currency: SupplierCurrency = row.currency;
    const seed = moneyToMinor(totalsByCurrency[currency].opening)!;
    const running = moneyToMinor(row.periodRunning as string | number);
    if (running === null) throw new Error("STATEMENT_AMOUNT_INVALID");
    return { id: String(row.id), date: String(row.date), currency,
      type: String(row.type), description: String(row.description), debit: amount(row.debit), credit: amount(row.credit),
      quantity: Number(row.quantity), referenceId: String(row.referenceId),
      ...(row.currency === "USD" && row.type === "purchase" ? { valuationIQD: amount(row.valuationIQD) } : {}),
      runningBalance: minorToMajor(seed + running) };
  });
  const hasMore = details.length > SUPPLIER_STATEMENT_PAGE_SIZE;
  return { entries, totalsByCurrency, periodTotalsByCurrency, openingProofId: opening?.proofId ?? null, valuation: { usdPurchasesRecordedIQD },
    openingBalance: totalsByCurrency.IQD.opening, closingBalance: totalsByCurrency.IQD.closing, currentBalance: totalsByCurrency.IQD.current,
    paging: { page: parsed.page, pageSize: SUPPLIER_STATEMENT_PAGE_SIZE,
      nextPage: hasMore && parsed.page < 4999 ? parsed.page + 1 : null, incomplete: hasMore && parsed.page === 4999 } };
}

/** Compatibility for old consumers: materialize only the requested period,
 * never pre-period history. All calls must share the caller's read snapshot.
 * A terminal cap is an error, never a silently truncated financial export.
 */
export async function readSupplierStatementPeriod(executor: Executor, storeId: string, input: Omit<SupplierStatementPageInput, "page">, opening?: { IQD: number; USD: number; proofId: string }) {
  const queries = buildSupplierStatementPageQueries(storeId, { ...input, page: 0 });
  const summary = rowsOf(await executor.execute(queries.totals));
  const first = await readSupplierPage(executor, storeId, { ...input, page: 0 }, opening, summary);
  return collectStatementPeriod(first, page => readSupplierPage(executor, storeId, { ...input, page }, opening, summary));
}
