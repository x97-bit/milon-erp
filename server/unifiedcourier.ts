import type { UnifiedScope } from "../shared/unified";
import { sql, type SQL } from "drizzle-orm";

/** Delivery business dates are already Baghdad dates, not UTC timestamps. */
function businessDay(value: SQL): SQL {
  return sql`CASE WHEN ${value} REGEXP '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'
    AND LEFT(${value}, 4) BETWEEN '1000' AND '9999'
    AND CAST(SUBSTRING(${value}, 9, 2) AS UNSIGNED)
      <= DAY(LAST_DAY(CONCAT(LEFT(${value}, 7), '-01')))
    THEN ${value} ELSE NULL END`;
}

/** Read-only UNION branches. No date filter/cap: the statement API owns both. */
export function courier(scope: UnifiedScope): SQL[] {
  if (!scope.can.delivery || !scope.delivery || !scope.storeId) return [];
  const { storeId, delivery } = scope;
  const branches: SQL[] = [];
  const txDate = businessDay(sql`d.transaction_date`);
  const reversalDate = businessDay(sql`r.reversal_date`);

  // Suppress only explicitly linked mirrors, never events merely sharing a sale,
  // date or amount. The financial reversal is the authoritative reversal event.
  const notMirror = sql`NOT EXISTS (
    SELECT 1 FROM financial_reversals mr
    INNER JOIN delivery_transactions ms ON ms.id = mr.source_id
      AND ms.store_id = ${storeId} AND ms.delivery_company_id = ${delivery}
      AND ms.transaction_type = 'settlement'
    WHERE mr.store_id = ${storeId} AND mr.source_type = 'delivery_settlement'
      AND d.id <> ms.id
      AND (mr.id = d.id
        OR (mr.reversal_cash_transaction_id IS NOT NULL
          AND mr.reversal_cash_transaction_id = d.cash_transaction_id)
        OR (mr.reversal_journal_entry_id IS NOT NULL
          AND mr.reversal_journal_entry_id = d.journal_entry_id))
  )`;
  const txWhere = sql`d.store_id = ${storeId} AND d.delivery_company_id = ${delivery}
    AND ${notMirror}`;
  const reversalFrom = sql`FROM financial_reversals r
    INNER JOIN delivery_transactions s ON s.id = r.source_id
      AND s.store_id = ${storeId} AND s.delivery_company_id = ${delivery}
      AND s.transaction_type = 'settlement'
    WHERE r.store_id = ${storeId} AND r.source_type = 'delivery_settlement'`;

  for (const currency of ["IQD", "USD"] as const) {
    const raw = currency === "IQD" ? sql`d.amount_dinar` : sql`d.amount_usd`;
    const original = currency === "IQD" ? sql`s.amount_dinar` : sql`s.amount_usd`;
    const reversed = currency === "IQD" ? sql`r.amount_iqd` : sql`r.amount_usd`;
    const balance = currency === "IQD" ? sql`c.pending_balance_dinar` : sql`c.pending_balance_usd`;
    const effect = sql`CASE
      WHEN d.transaction_type = 'settlement' THEN -CAST(${raw} AS DECIMAL(30,2))
      WHEN d.transaction_type IN ('sale', 'return', 'void', 'adjustment')
        THEN CAST(${raw} AS DECIMAL(30,2))
      ELSE NULL END`;
    const txIncomplete = sql`CASE WHEN ${raw} IS NULL OR ${effect} IS NULL
      OR ${txDate} IS NULL
      OR (d.transaction_type IN ('sale', 'return', 'void') AND NULLIF(d.sale_id, '') IS NULL)
      THEN 1 ELSE 0 END`;
    const reversalIncomplete = sql`CASE WHEN ${reversed} IS NULL OR ${original} IS NULL
      OR CAST(${reversed} AS DECIMAL(30,2)) <> CAST(${original} AS DECIMAL(30,2))
      OR ${reversalDate} IS NULL THEN 1 ELSE 0 END`;
    // A zero IQD-only record remains visible; unknown currency evidence is never
    // silently replaced by zero. USD is a separate major-unit amount, not cents.
    const visible = currency === "IQD"
      ? sql`(${raw} IS NULL OR ${raw} <> 0 OR COALESCE(d.amount_usd, 0) = 0)`
      : sql`(${raw} IS NULL OR ${raw} <> 0)`;
    const reversalVisible = currency === "IQD"
      ? sql`(${reversed} IS NULL OR ${reversed} <> 0 OR COALESCE(r.amount_usd, 0) = 0)`
      : sql`(${reversed} IS NULL OR ${reversed} <> 0)`;

    branches.push(sql`SELECT
      CONCAT('delivery:tx:', d.id, ':', ${currency}) AS eventKey,
      'delivery' AS section, d.id AS sourceId,
      COALESCE(NULLIF(d.reference, ''), NULLIF(d.sale_id, ''), d.id) AS ref,
      ${txDate} AS eventDate, d.transaction_type AS label,
      ${currency} AS currency, ${effect} AS amount,
      NULL AS remaining, NULL AS side, NULL AS due,
      CASE WHEN d.transaction_type = 'settlement'
        THEN CAST(${raw} AS DECIMAL(30,2)) ELSE NULL END AS paid,
      CASE WHEN d.transaction_type = 'settlement' AND d.cash_transaction_id IS NOT NULL
        THEN 'cash' ELSE NULL END AS method,
      NULL AS reversalOf, ${txIncomplete} AS incomplete
      FROM delivery_transactions d WHERE ${txWhere} AND ${visible}`);

    branches.push(sql`SELECT
      CONCAT('delivery:reversal:', r.id, ':', ${currency}) AS eventKey,
      'delivery' AS section, r.id AS sourceId,
      COALESCE(NULLIF(s.reference, ''), s.id) AS ref,
      ${reversalDate} AS eventDate, 'delivery_settlement_reversal' AS label,
      ${currency} AS currency, CAST(${reversed} AS DECIMAL(30,2)) AS amount,
      NULL AS remaining, NULL AS side, NULL AS due,
      -CAST(${reversed} AS DECIMAL(30,2)) AS paid,
      CASE WHEN r.reversal_cash_transaction_id IS NOT NULL THEN 'cash' ELSE NULL END AS method,
      CONCAT('delivery:tx:', s.id, ':', ${currency}) AS reversalOf,
      ${reversalIncomplete} AS incomplete
      ${reversalFrom} AND ${reversalVisible}`);

    // Reconcile against ALL evidence, including undated and zero-valued rows.
    // NULL/unsupported effects make the result incomplete rather than fabricating
    // an opening entry or allocating aggregate settlements to individual sales.
    const evidence = sql`SELECT ${effect} AS effectValue, ${txIncomplete} AS evidenceIncomplete
      FROM delivery_transactions d WHERE ${txWhere}
      UNION ALL
      SELECT CAST(${reversed} AS DECIMAL(30,2)) AS effectValue,
        ${reversalIncomplete} AS evidenceIncomplete ${reversalFrom}`;
    branches.push(sql`SELECT
      CONCAT('delivery:balance:', c.id, ':', ${currency}) AS eventKey,
      'delivery' AS section, c.id AS sourceId, c.id AS ref,
      NULL AS eventDate,
      CASE WHEN ${balance} IS NULL OR e.unknownCount > 0
        THEN 'رصيد تشغيلي حالي؛ أدلة المطابقة غير مكتملة'
        WHEN CAST(${balance} AS DECIMAL(30,2)) <> COALESCE(e.evidenceTotal, 0)
        THEN CONCAT('رصيد تشغيلي حالي؛ فرق المطابقة: ',
          CAST(CAST(${balance} AS DECIMAL(30,2)) - COALESCE(e.evidenceTotal, 0) AS CHAR))
        WHEN e.incompleteCount > 0 THEN 'رصيد تشغيلي حالي؛ أدلة المطابقة غير مكتملة'
        ELSE 'رصيد تشغيلي حالي مطابق لكامل الحركات' END AS label,
      ${currency} AS currency, NULL AS amount,
      ABS(CAST(${balance} AS DECIMAL(30,2))) AS remaining,
      CASE WHEN ${balance} > 0 THEN 'receivable'
        WHEN ${balance} < 0 THEN 'payable' ELSE NULL END AS side,
      NULL AS due, NULL AS paid, NULL AS method, NULL AS reversalOf,
      CASE WHEN ${balance} IS NULL OR e.unknownCount > 0 OR e.incompleteCount > 0
        OR CAST(${balance} AS DECIMAL(30,2)) <> COALESCE(e.evidenceTotal, 0)
        THEN 1 ELSE 0 END AS incomplete
      FROM delivery_companies c
      CROSS JOIN (SELECT SUM(ev.effectValue) AS evidenceTotal,
        COALESCE(SUM(CASE WHEN ev.effectValue IS NULL THEN 1 ELSE 0 END), 0) AS unknownCount,
        COALESCE(SUM(ev.evidenceIncomplete), 0) AS incompleteCount
        FROM (${evidence}) ev) e
      WHERE c.store_id = ${storeId} AND c.id = ${delivery}`);
  }

  // Fees have no agreed balance policy. Display recorded IQD fees as reference
  // evidence only; do not include them in the reconciliation or balance totals.
  branches.push(sql`SELECT
    CONCAT('delivery:fee:', d.id, ':IQD') AS eventKey,
    'delivery' AS section, d.id AS sourceId,
    COALESCE(NULLIF(d.sale_id, ''), d.id) AS ref,
    ${txDate} AS eventDate, 'أجور توصيل مرجعية؛ غير محتسبة في الرصيد' AS label,
    'IQD' AS currency, CAST(d.delivery_fee AS DECIMAL(30,2)) AS amount,
    NULL AS remaining, NULL AS side, NULL AS due, NULL AS paid,
    NULL AS method, NULL AS reversalOf,
    CASE WHEN ${txDate} IS NULL OR NULLIF(d.sale_id, '') IS NULL THEN 1 ELSE 0 END AS incomplete
    FROM delivery_transactions d WHERE ${txWhere}
      AND d.delivery_fee IS NOT NULL AND d.delivery_fee <> 0`);
  return branches;
}
