import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { isCanonicalFinancialDate, moneyToMinor, minorToMajor } from "../shared/financialStatementCalculations";
import { debtReceiptDisplay } from "../shared/debtReceiptDisplay";
import { buildCustomerStatement, type StatementCurrency } from "./customerStatement";
import { collectStatementPeriod } from "./v4statementPeriod";

export const CUSTOMER_STATEMENT_PAGE_SIZE = 200;
export const customerStatementPage = z.number().int().min(0).max(4999);
type Executor = { execute(query: SQL): PromiseLike<unknown> };
type Sources = { debts: any[]; installments: any[] };
type Period = { dateFrom?: string; dateTo?: string; page?: number };
const ids = (values: any[]) => values.length ? sql.join(values.map(row => sql`${row.id}`), sql`, `) : sql`NULL`;
function amount(value: unknown): number {
  const minor = moneyToMinor(value as string | number);
  if (minor === null || minor > BigInt(Number.MAX_SAFE_INTEGER) || minor < -BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("STATEMENT_AMOUNT_INVALID");
  return minorToMajor(minor);
}
function rowsOf(value: unknown): any[] {
  if (!Array.isArray(value)) throw new Error("STATEMENT_RESULT_INVALID");
  return Array.isArray(value[0]) ? value[0] : value;
}
/** Calendar validation independent of permissive SQL date modes. */
function validDate(value: SQL) {
  return sql`(${value} REGEXP '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    AND SUBSTRING(${value}, 1, 4) >= '0001'
    AND SUBSTRING(${value}, 6, 2) BETWEEN '01' AND '12'
    AND SUBSTRING(${value}, 9, 2) BETWEEN '01' AND LPAD(DAY(LAST_DAY(CONCAT(SUBSTRING(${value}, 1, 7), '-01'))), 2, '0'))`;
}
/** Parents have already passed the existing tenant/identity/contract-link guards.
 * Recheck tenant membership in every SQL branch; child tables have no store_id.
 * Only account aggregates, never their historical rows, cross the DB boundary.
 */
export function buildCustomerStatementPageQueries(storeId: string, sources: Sources, period: Period) {
  if (!storeId.trim() || storeId !== storeId.trim() || storeId === "default") throw new Error("STATEMENT_STORE_REQUIRED");
  if ((period.dateFrom !== undefined && !isCanonicalFinancialDate(period.dateFrom)) ||
      (period.dateTo !== undefined && !isCanonicalFinancialDate(period.dateTo)) ||
      (period.dateFrom && period.dateTo && period.dateFrom > period.dateTo)) throw new Error("STATEMENT_PERIOD_INVALID");
  const page = customerStatementPage.parse(period.page ?? 0);
  const debtScope = sql`d.store_id = ${storeId} AND d.direction = 'receivable' AND d.id IN (${ids(sources.debts)})`;
  const installmentScope = sql`i.store_id = ${storeId} AND i.id IN (${ids(sources.installments)})`;
  const parents = sql`SELECT d.id, 'debt' AS kind, d.currency, d.total_amount AS total,
      d.paid_amount AS paid, d.remaining_amount AS remaining, d.legacy_opening_total_amount AS marker,
      NULL AS startDate, d.created_at AS occurredAt, NULL AS description
    FROM debts d WHERE ${debtScope}
    UNION ALL SELECT i.id, 'installment', i.currency, i.total_price, i.paid_amount, i.remaining_amount,
      NULL, i.start_date, i.created_at, i.item_description FROM installments i WHERE ${installmentScope}`;
  const bounds = (date: SQL, limited: boolean) => limited
    ? sql`${period.dateFrom ? sql` AND ${date} >= ${period.dateFrom}` : sql``}${period.dateTo ? sql` AND ${date} <= ${period.dateTo}` : sql``}` : sql``;
  const raw = (limited = false) => sql`SELECT h.id, h.debt_id AS parentId, 'debt' AS kind, h.transaction_date AS date,
      h.amount AS delta, h.type, COALESCE(NULLIF(h.description, ''), 'حركة دين') AS description,
      h.created_at AS occurredAt, 'history' AS sourceKind, NULL AS notes
    FROM debt_transactions h JOIN debts d ON d.id = h.debt_id WHERE ${debtScope}
      ${bounds(sql`h.transaction_date`, limited)}
    UNION ALL SELECT p.id, p.debt_id, 'debt', p.payment_date, -p.amount, 'payment', NULL, p.created_at, 'payment', p.notes
    FROM debt_payments p JOIN debts d ON d.id = p.debt_id WHERE ${debtScope}
      ${bounds(sql`p.payment_date`, limited)}
    UNION ALL SELECT h.id, h.installment_id, 'installment', h.transaction_date, h.amount, h.type,
      COALESCE(NULLIF(h.notes, ''), 'تعديل عقد أقساط'), h.created_at, 'history', NULL
    FROM installment_transactions h JOIN installments i ON i.id = h.installment_id WHERE ${installmentScope}
      ${bounds(sql`h.transaction_date`, limited)}
    UNION ALL SELECT p.id, p.installment_id, 'installment', p.payment_date, -p.amount, 'payment', NULL, p.created_at, 'payment', p.notes
    FROM installment_payments p JOIN installments i ON i.id = p.installment_id WHERE ${installmentScope}
      ${bounds(sql`p.payment_date`, limited)}`;
  const aggregates = sql`SELECT p.*, COALESCE(a.rawHistory, 0) AS rawHistory,
      COALESCE(a.historyCount, 0) AS historyCount, COALESCE(a.invalidHistory, 0) AS invalidHistory,
      COALESCE(a.historySum, 0) AS historySum, COALESCE(a.paymentCount, 0) AS paymentCount,
      COALESCE(a.invalidPayments, 0) AS invalidPayments, COALESCE(a.paymentSum, 0) AS paymentSum
    FROM statement_parents p LEFT JOIN (
      SELECT r.parentId, r.kind,
        SUM(r.sourceKind = 'history') AS rawHistory,
        SUM(r.sourceKind = 'history' AND ${validDate(sql`r.date`)}) AS historyCount,
        SUM(r.sourceKind = 'history' AND NOT COALESCE(${validDate(sql`r.date`)}, FALSE)) AS invalidHistory,
        SUM(CASE WHEN r.sourceKind = 'history' AND ${validDate(sql`r.date`)} THEN r.delta ELSE 0 END) AS historySum,
        SUM(r.sourceKind = 'payment' AND ${validDate(sql`r.date`)}) AS paymentCount,
        SUM(r.sourceKind = 'payment' AND NOT COALESCE(${validDate(sql`r.date`)}, FALSE)) AS invalidPayments,
        SUM(CASE WHEN r.sourceKind = 'payment' AND ${validDate(sql`r.date`)} THEN -r.delta ELSE 0 END) AS paymentSum
      FROM statement_raw r GROUP BY r.parentId, r.kind
    ) a ON a.parentId = p.id AND a.kind = p.kind`;
  // Legacy is a source-presence decision, not an aggregate/date decision.
  // Check the physical history independently of the shared LEFT JOIN aggregate:
  // a missing aggregate must never add the registered total on top of history.
  const noDebtHistory = sql`NOT EXISTS (SELECT 1 FROM debt_transactions h
    JOIN debts d ON d.id = h.debt_id WHERE ${debtScope} AND h.debt_id = a.id)`;
  const events = (source: SQL) => sql`SELECT CONCAT(r.kind, IF(r.sourceKind = 'payment', '-payment-', '-'), r.id) AS id,
      r.id AS sourceId, r.parentId AS referenceId, r.kind, r.sourceKind, r.date, p.currency,
      r.delta, r.type, r.description, r.notes, r.occurredAt,
      CASE WHEN r.sourceKind = 'payment' THEN IF(r.delta > 0, 3, 2) WHEN r.type = 'purchase' THEN 0 ELSE 1 END AS sourceOrder
    FROM ${source} r JOIN statement_parents p ON p.id = r.parentId AND p.kind = r.kind
    WHERE ${validDate(sql`r.date`)} AND p.currency IN ('IQD', 'USD')
    UNION ALL SELECT CONCAT('installment-', a.id), a.id, a.id, a.kind, 'registration', a.startDate, a.currency,
      a.total - a.historySum, 'installment_opened', a.description, NULL, a.occurredAt, 0
    FROM statement_aggregates a WHERE a.kind = 'installment' AND a.currency IN ('IQD', 'USD')
      AND a.total - a.historySum >= 0 AND ${validDate(sql`a.startDate`)}
    UNION ALL SELECT CONCAT('seed-', a.id), a.id, a.id, a.kind, 'seed', NULL, a.currency,
      COALESCE(a.marker, a.total), 'seed', NULL, NULL, NULL, 0
    FROM statement_aggregates a WHERE a.kind = 'debt' AND a.currency IN ('IQD', 'USD')
      AND (a.marker IS NOT NULL OR ${noDebtHistory})`;
  const from = period.dateFrom ? sql`e.date >= ${period.dateFrom}` : sql`TRUE`;
  const through = period.dateTo ? sql`e.date <= ${period.dateTo}` : sql`TRUE`;
  const before = period.dateFrom ? sql`e.date < ${period.dateFrom}` : sql`FALSE`;
  // Source IDs are ASCII. The binary tie-break puts lowercase before uppercase,
  // matching the reference localeCompare case order while remaining total.
  const order = sql.raw("e.date ASC, (e.occurredAt IS NULL) ASC, e.occurredAt ASC, e.sourceOrder ASC, e.id COLLATE utf8mb4_unicode_ci ASC, e.id COLLATE utf8mb4_bin DESC");
  const base = sql`WITH statement_parents AS (${parents}), statement_raw AS (${raw()}), statement_aggregates AS (${aggregates})`;
  const withEvents = sql`${base}, statement_events AS (${events(sql`statement_raw`)})`;
  // Full history remains necessary for registration/audit aggregates, not for
  // detail materialization or its window. Never derive registration from only
  // period adjustments or discard undated legacy seeds from totals.
  const withDetails = sql`${base}, statement_detail_raw AS (${raw(true)}), statement_events AS (${events(sql`statement_detail_raw`)})`;
  return {
    audit: sql`${base} SELECT * FROM statement_aggregates`,
    totals: sql`${withEvents} SELECT e.currency,
      COALESCE(SUM(CASE WHEN e.date IS NULL OR ${before} THEN e.delta ELSE 0 END), 0) AS opening,
      COALESCE(SUM(CASE WHEN e.date IS NULL OR ${through} THEN e.delta ELSE 0 END), 0) AS closing,
      COALESCE(SUM(e.delta), 0) AS current,
      COALESCE(SUM(CASE WHEN e.date IS NOT NULL AND ${from} AND ${through} THEN GREATEST(e.delta, 0) ELSE 0 END), 0) AS increases,
      COALESCE(SUM(CASE WHEN e.date IS NOT NULL AND ${from} AND ${through} THEN GREATEST(-e.delta, 0) ELSE 0 END), 0) AS decreases,
      SUM(e.date IS NOT NULL AND ${from} AND ${through}) AS entryCount
      FROM statement_events e GROUP BY e.currency`,
    details: sql`${withDetails} SELECT e.*, GREATEST(e.delta, 0) AS debit, GREATEST(-e.delta, 0) AS credit,
      SUM(e.delta) OVER (PARTITION BY e.currency ORDER BY ${order} ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS periodRunning
      FROM statement_events e WHERE e.date IS NOT NULL AND ${from} AND ${through} ORDER BY ${order}
      LIMIT ${sql.raw(String(CUSTOMER_STATEMENT_PAGE_SIZE + 1))} OFFSET ${sql.raw(String(page * CUSTOMER_STATEMENT_PAGE_SIZE))}`,
  };
}
/** Audit uses the existing reference reconciler on private aggregate projections.
 * Those projections are NOT ledger entries and never leave this function. This
 * preserves warning wording, gaps, legacy seeds and registration validation
 * without loading historical evidence. Source IDs are unique by database PK.
 */
export function customerStatementAggregateAudit(sources: Sources, aggregates: any[]) {
  const debtHistory: any[] = [], installmentHistory: any[] = [], debtCollections: any[] = [], installmentCollections: any[] = [];
  const seen = new Set<string>();
  const compressed: Array<{ id: string; currency: StatementCurrency; count: number }> = [];
  const parentIds = { debt: new Set(sources.debts.map(row => row.id)), installment: new Set(sources.installments.map(row => row.id)) };
  for (const row of aggregates) {
    const key = `${row.kind}:${row.id}`;
    const parents = row.kind === "debt" ? parentIds.debt : row.kind === "installment" ? parentIds.installment : null;
    if (!parents?.has(row.id) || seen.has(key)) throw new Error("STATEMENT_RESULT_INVALID");
    seen.add(key);
    const history = row.kind === "debt" ? debtHistory : installmentHistory;
    const collections = row.kind === "debt" ? debtCollections : installmentCollections;
    const parentField = row.kind === "debt" ? "debtId" : "installmentId";
    for (const field of ["historyCount", "invalidHistory", "paymentCount", "invalidPayments", "rawHistory"]) {
      if (!Number.isSafeInteger(Number(row[field])) || Number(row[field]) < 0) throw new Error("STATEMENT_RESULT_INVALID");
    }
    if (Number(row.historyCount)) history.push({ id: `aggregate-history-${row.id}`, [parentField]: row.id, transactionDate: "2000-01-01", amount: amount(row.historySum), type: "adjustment" });
    if (Number(row.invalidHistory)) history.push({ id: `invalid-history-${row.id}`, [parentField]: row.id, transactionDate: "invalid", amount: "0" });
    if (Number(row.paymentCount)) collections.push({ payment: { id: `aggregate-payment-${row.id}`, [parentField]: row.id, paymentDate: "2000-01-01", amount: amount(row.paymentSum) } });
    if (Number(row.invalidPayments)) collections.push({ payment: { id: `invalid-payment-${row.id}`, [parentField]: row.id, paymentDate: "invalid", amount: "0" } });
    const count = Number(row.invalidHistory) + Number(row.invalidPayments);
    if (count > 1) compressed.push({ id: row.id, currency: row.currency === "USD" ? "USD" : "IQD", count });
  }
  if (seen.size !== sources.debts.length + sources.installments.length) throw new Error("STATEMENT_RESULT_INVALID");
  const { warnings, auditStatus } = buildCustomerStatement({ ...sources, debtHistory, installmentHistory, debtCollections, installmentCollections });
  for (const row of compressed) warnings.push({ code: "incomplete_evidence", referenceId: row.id, currency: row.currency, amount: 0,
    message: `استُبعد ${row.count} دليل بتاريخ غير صالح؛ جُمعت التحذيرات المتكررة دون تحميل التاريخ أو إنشاء حركة مالية.` });
  return { warnings, auditStatus };
}
export async function readCustomerStatementPage(executor: Executor, storeId: string, sources: Sources, period: Period) {
  return readCustomerPage(executor, storeId, sources, period);
}
async function readCustomerPage(executor: Executor, storeId: string, sources: Sources, period: Period, snapshot?: { auditRows: any[]; totals: any[] }) {
  const queries = buildCustomerStatementPageQueries(storeId, sources, period);
  const [auditRows, totals, details] = await Promise.all([snapshot ? snapshot.auditRows : executor.execute(queries.audit).then(rowsOf), snapshot ? snapshot.totals : executor.execute(queries.totals).then(rowsOf), executor.execute(queries.details).then(rowsOf)]);
  if (details.length > CUSTOMER_STATEMENT_PAGE_SIZE + 1 || totals.length > 2) throw new Error("STATEMENT_RESULT_INVALID");
  const totalsByCurrency = { IQD: { opening: 0, closing: 0, current: 0 }, USD: { opening: 0, closing: 0, current: 0 } };
  const periodTotalsByCurrency = { IQD: { increases: 0, decreases: 0, entryCount: 0 }, USD: { increases: 0, decreases: 0, entryCount: 0 } };
  const seen = new Set<string>();
  for (const row of totals) {
    if ((row.currency !== "IQD" && row.currency !== "USD") || seen.has(row.currency)) throw new Error("STATEMENT_RESULT_INVALID");
    seen.add(row.currency);
    const currency: StatementCurrency = row.currency;
    totalsByCurrency[currency] = { opening: amount(row.opening), closing: amount(row.closing), current: amount(row.current) };
    if (!Number.isSafeInteger(Number(row.entryCount)) || Number(row.entryCount) < 0) throw new Error("STATEMENT_RESULT_INVALID");
    periodTotalsByCurrency[currency] = { increases: amount(row.increases), decreases: amount(row.decreases), entryCount: Number(row.entryCount) };
  }
  const entries = details.slice(0, CUSTOMER_STATEMENT_PAGE_SIZE).map(row => {
    if (row.currency !== "IQD" && row.currency !== "USD") throw new Error("STATEMENT_RESULT_INVALID");
    const currency: StatementCurrency = row.currency;
    let type = String(row.type), description = String(row.description ?? "");
    if (row.sourceKind === "payment") {
      const negative = amount(row.delta) > 0;
      const reversing = negative && row.kind === "debt" && /^dpay-reversal-[a-f0-9]{40}$/.test(row.sourceId);
      type = reversing ? "debt_payment_reversal" : `${row.kind}_${negative ? "refund" : "payment"}`;
      const display = row.kind === "debt" ? debtReceiptDisplay({ id: row.sourceId, notes: row.notes }) : null;
      description = display?.label ? [display.label, display.note].filter(Boolean).join(" · ") : row.notes || (negative ? row.kind === "debt" ? "رد دفعة زائدة" : "رد دفعة قسط زائدة" : row.kind === "debt" ? "سداد دين" : "سداد قسط");
    }
    const running = moneyToMinor(row.periodRunning), opening = moneyToMinor(totalsByCurrency[currency].opening);
    if (running === null || opening === null) throw new Error("STATEMENT_AMOUNT_INVALID");
    return { id: String(row.id), date: String(row.date), currency, type, description, referenceId: String(row.referenceId), debit: amount(row.debit), credit: amount(row.credit), runningBalance: amount(minorToMajor(opening + running)) };
  });
  const page = period.page ?? 0, hasMore = details.length > CUSTOMER_STATEMENT_PAGE_SIZE;
  return { entries, totalsByCurrency, periodTotalsByCurrency, ...customerStatementAggregateAudit(sources, auditRows),
    openingBalance: totalsByCurrency.IQD.opening, closingBalance: totalsByCurrency.IQD.closing, currentBalance: totalsByCurrency.IQD.current,
    paging: { page, pageSize: CUSTOMER_STATEMENT_PAGE_SIZE, nextPage: hasMore && page < 4999 ? page + 1 : null, incomplete: hasMore && page === 4999 } };
}

/** Compatibility materialization of the requested period only. All reads must
 * belong to one caller-owned snapshot; aggregates are not cached across calls. */
export async function readCustomerStatementPeriod(executor: Executor, storeId: string, sources: Sources, period: Omit<Period, "page">) {
  const queries = buildCustomerStatementPageQueries(storeId, sources, { ...period, page: 0 });
  const [auditRows, totals] = await Promise.all([executor.execute(queries.audit).then(rowsOf), executor.execute(queries.totals).then(rowsOf)]);
  const snapshot = { auditRows, totals };
  const first = await readCustomerPage(executor, storeId, sources, { ...period, page: 0 }, snapshot);
  return collectStatementPeriod(first, page => readCustomerPage(executor, storeId, sources, { ...period, page }, snapshot));
}
