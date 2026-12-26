import { sql, type SQL } from "drizzle-orm";
import type { UnifiedScope } from "../shared/unified";
import { supplierSettlementSQL } from "./supplierSettlementSQL";

// These sources store Baghdad business dates, not UTC timestamps. Do not use
// created_at as a substitute for missing document dates (especially balances).
function businessDate(value: SQL): SQL {
  return sql`CASE WHEN ${value} REGEXP '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'
    AND LEFT(${value}, 4) BETWEEN '1000' AND '9999'
    AND RIGHT(${value}, 2) <= DAY(LAST_DAY(CONCAT(LEFT(${value}, 7), '-01')))
    THEN ${value} ELSE NULL END`;
}

/** Read-only supplier documents plus ONE authoritative balance per currency.
 * Only rows with a side contribute to liabilities. Documents, payments and
 * reversals are evidence, never additional balances. A reconciliation residual
 * is not proof of an opening balance, refund or settlement.
 */
export function sup(scope: UnifiedScope): SQL[] {
  if (!scope.can.supplier || !scope.supplier || !scope.storeId) return [];
  // This documented sentinel represents opening INVENTORY, not a supplier debt.
  if (scope.supplier === "__existing_stock__") return [];
  const store = scope.storeId;
  const supplier = scope.supplier;

  const supplemental = supplierSettlementSQL(scope, businessDate);
  // Match the documented purchasePrincipal legacy fallback without treating IQD
  // valuation of a USD purchase as a second payable. Unknown currencies stay NULL.
  const purchaseCurrency = sql`CASE WHEN p.purchase_currency = 'USD' THEN 'USD'
    WHEN p.purchase_currency = 'IQD' OR p.purchase_currency IS NULL THEN 'IQD' ELSE NULL END`;
  const purchaseUnit = sql`CASE WHEN ${purchaseCurrency} = 'USD'
    THEN COALESCE(NULLIF(p.price_original, 0), p.price_usd, p.price_original)
    WHEN ${purchaseCurrency} = 'IQD'
    THEN COALESCE(NULLIF(p.price_original, 0), p.price_iqd, p.price_original)
    ELSE NULL END`;
  const purchaseAmount = sql`CAST(${purchaseUnit} * COALESCE(NULLIF(p.quantity, 0), 1) AS DECIMAL(24, 2))`;
  const purchaseDate = businessDate(sql`p.purchase_date`);
  const purchaseBad = sql`CASE WHEN ${purchaseCurrency} IS NULL OR ${purchaseAmount} IS NULL
    OR ${purchaseUnit} < 0 OR p.quantity < 0 OR ${purchaseDate} IS NULL
    OR p.status IS NULL OR p.status NOT IN ('in_stock', 'sold', 'used', 'in_maintenance', 'pending_maintenance', 'voided')
    THEN 1 ELSE 0 END`;
  const purchaseWhere = sql`p.store_id = ${store} AND p.supplier_id = ${supplier}`;

  const paymentCurrency = sql`CASE WHEN pay.payment_currency IN ('IQD', 'USD')
    THEN pay.payment_currency ELSE NULL END`;
  const paymentAmount = sql`CAST(pay.amount_original AS DECIMAL(24, 2))`;
  const paymentDate = businessDate(sql`pay.payment_date`);
  const paymentBad = sql`CASE WHEN ${paymentCurrency} IS NULL OR ${paymentAmount} IS NULL
    OR ${paymentAmount} < 0 OR ${paymentDate} IS NULL THEN 1 ELSE 0 END`;
  const paymentWhere = sql`pay.store_id = ${store} AND pay.supplier_id = ${supplier}`;

  // Reversal amounts are the immutable recorded effects, not a fresh valuation
  // of the (potentially legacy) payment. Keep the original payment visible.
  const currencies = sql`(SELECT 'IQD' AS code UNION ALL SELECT 'USD' AS code) cur`;
  const reversalAmount = sql`CAST(CASE WHEN cur.code = 'USD' THEN r.amount_usd
    ELSE r.amount_iqd END AS DECIMAL(24, 2))`;
  const reversalDate = businessDate(sql`r.reversal_date`);
  const reversalFrom = sql`financial_reversals r
    INNER JOIN supplier_payments pay ON pay.id = r.source_id
      AND pay.store_id = ${store} AND pay.supplier_id = ${supplier}
    CROSS JOIN ${currencies}`;
  const reversalWhere = sql`r.store_id = ${store} AND r.source_type = 'supplier_payment'
    AND (${reversalAmount} <> 0 OR cur.code = ${paymentCurrency})`;
  const reversalBad = sql`CASE WHEN ${reversalDate} IS NULL OR ${paymentCurrency} IS NULL
    OR ${paymentAmount} IS NULL OR r.amount_usd IS NULL OR r.amount_iqd IS NULL
    OR r.amount_usd < 0 OR r.amount_iqd < 0
    OR (pay.payment_currency = 'USD' AND (r.amount_usd <> ${paymentAmount} OR r.amount_iqd <> 0))
    OR (pay.payment_currency = 'IQD' AND (r.amount_iqd <> ${paymentAmount} OR r.amount_usd <> 0))
    THEN 1 ELSE 0 END`;

  // One scoped, set-based reconstruction for comparison only. Voided purchases
  // remain visible as documents, but are not active purchases. Other statuses
  // never manufacture an undocumented supplier-return/refund event.
  const history = sql`SELECT
    CAST(COALESCE(SUM(CASE WHEN h.currency = 'IQD' THEN h.delta ELSE 0 END), 0) AS DECIMAL(24, 2)) AS iqd,
    CAST(COALESCE(SUM(CASE WHEN h.currency = 'USD' THEN h.delta ELSE 0 END), 0) AS DECIMAL(24, 2)) AS usd,
    COALESCE(MAX(h.bad), 0) AS bad
    FROM (
      SELECT ${purchaseCurrency} AS currency,
        CASE WHEN p.status = 'voided' THEN CAST(0 AS DECIMAL(24, 2)) ELSE ${purchaseAmount} END AS delta,
        ${purchaseBad} AS bad
      FROM supplier_purchases p WHERE ${purchaseWhere}
      UNION ALL
      SELECT ${paymentCurrency} AS currency, -${paymentAmount} AS delta, ${paymentBad} AS bad
      FROM supplier_payments pay WHERE ${paymentWhere}
      UNION ALL
      SELECT cur.code AS currency, ${reversalAmount} AS delta, ${reversalBad} AS bad
      FROM ${reversalFrom} WHERE ${reversalWhere}
      ${supplemental.history.length ? sql`UNION ALL ${sql.join(supplemental.history, sql` UNION ALL `)}` : sql``}
    ) h`;
  const storedBalance = sql`CAST(CASE WHEN cur.code = 'USD' THEN s.balance_usd
    ELSE s.balance_iqd END AS DECIMAL(24, 2))`;
  const reconstructed = sql`CASE WHEN cur.code = 'USD' THEN hist.usd ELSE hist.iqd END`;
  const discrepancy = sql`CAST(${storedBalance} - ${reconstructed} AS DECIMAL(24, 2))`;

  return [
    sql`SELECT CONCAT('supplier-purchase:', p.id) AS eventKey, 'purchase' AS section,
      p.id AS sourceId, p.id AS ref, ${purchaseDate} AS eventDate,
      p.status AS label, ${purchaseCurrency} AS currency, ${purchaseAmount} AS amount,
      NULL AS remaining, NULL AS side, NULL AS due, NULL AS paid, NULL AS method,
      NULL AS reversalOf, ${purchaseBad} AS incomplete
      FROM supplier_purchases p WHERE ${purchaseWhere}`,
    sql`SELECT CONCAT('supplier-payment:', pay.id) AS eventKey, 'supplier' AS section,
      pay.id AS sourceId, pay.id AS ref, ${paymentDate} AS eventDate,
      'دفعة مورد' AS label, ${paymentCurrency} AS currency, ${paymentAmount} AS amount,
      NULL AS remaining, NULL AS side, NULL AS due, ${paymentAmount} AS paid,
      pay.payment_method AS method, NULL AS reversalOf, ${paymentBad} AS incomplete
      FROM supplier_payments pay WHERE ${paymentWhere}`,
    sql`SELECT CONCAT('supplier-payment-reversal:', r.id, ':', cur.code) AS eventKey,
      'supplier' AS section, r.id AS sourceId, r.id AS ref, ${reversalDate} AS eventDate,
      'عكس دفعة مورد' AS label, cur.code AS currency, -${reversalAmount} AS amount,
      NULL AS remaining, NULL AS side, NULL AS due, -${reversalAmount} AS paid,
      pay.payment_method AS method, CONCAT('supplier-payment:', pay.id) AS reversalOf,
      ${reversalBad} AS incomplete FROM ${reversalFrom} WHERE ${reversalWhere}`,
    ...supplemental.events,
    sql`SELECT CONCAT('supplier-balance:', s.id, ':', cur.code) AS eventKey,
      'supplier' AS section, s.id AS sourceId, s.id AS ref, NULL AS eventDate,
      CASE WHEN ${storedBalance} IS NULL THEN 'رصيد المورد غير موثق'
        WHEN ${discrepancy} <> 0 THEN CONCAT('رصيد المورد الحالي — فرق مطابقة: ', ${discrepancy},
          '؛ لا يثبت رصيداً افتتاحياً أو تسوية')
        WHEN hist.bad = 1 THEN 'رصيد المورد الحالي — سجل مستندات غير مكتمل'
        ELSE 'رصيد المورد الحالي' END AS label,
      cur.code AS currency, NULL AS amount, ABS(${storedBalance}) AS remaining,
      CASE WHEN ${storedBalance} IS NULL THEN NULL
        WHEN ${storedBalance} < 0 THEN 'receivable' ELSE 'payable' END AS side,
      NULL AS due, NULL AS paid, NULL AS method, NULL AS reversalOf,
      CASE WHEN ${storedBalance} IS NULL OR hist.bad = 1 OR ${discrepancy} <> 0 THEN 1 ELSE 0 END AS incomplete
      FROM suppliers s CROSS JOIN ${currencies} CROSS JOIN (${history}) hist
      WHERE s.store_id = ${store} AND s.id = ${supplier}`,
  ];
}
