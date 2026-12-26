import { sql, type SQL } from "drizzle-orm";
import type { UnifiedScope } from "../shared/unified";
import { customerWorkflowEnabled } from "./customerWorkflow";
import { partyFinanceEnabled } from "./partyObligation";

// Dates stored as business days must never be inferred from receipt timestamps.
function businessDate(value: SQL): SQL {
  return sql`CASE WHEN ${value} REGEXP '^[1-9][0-9]{3}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'
    AND CAST(RIGHT(${value}, 2) AS UNSIGNED) <= DAY(LAST_DAY(CONCAT(LEFT(${value}, 7), '-01')))
    THEN ${value} ELSE NULL END`;
}
const money = (value: SQL): SQL => sql`CAST(${value} AS DECIMAL(20, 2))`;
const currency = (value: SQL): SQL => sql`CASE WHEN ${value} IN ('IQD', 'USD') THEN ${value} ELSE NULL END`;
// UNIX_TIMESTAMP interprets a TIMESTAMP in the session zone. Adding its epoch to
// a fixed Baghdad baseline avoids both session-zone drift and timezone tables.
const baghdadCreated = sql`DATE_FORMAT(TIMESTAMPADD(SECOND, UNIX_TIMESTAMP(d.created_at),
  '1970-01-01 03:00:00'), '%Y-%m-%d')`;

/** Read-only fragments: one balance row per account/contract, never per movement.
 * No matching by historical names/phones. Child ledgers have no store_id, so every
 * child read is authorized through its same-store, exact-owner parent.
 */
export function claims(scope: UnifiedScope, explicitV2Ownership = false): SQL[] {
  const financialOwnership = partyFinanceEnabled() || explicitV2Ownership;
  if (!scope.storeId || (!scope.customer && !(financialOwnership && scope.partyId))) return [];
  const result: SQL[] = [];
  const owner = (alias: "d" | "hd" | "pd") => {
    const column = sql.raw(alias);
    const legacy = scope.customer ? sql`${column}.customer_profile_id = ${scope.customer}` : sql`FALSE`;
    if (!financialOwnership) return legacy;
    // Explicit ownership must agree with the customer link, if both exist.
    return sql`((${legacy}) OR EXISTS(SELECT 1 FROM xm_party_obligations po WHERE po.store_id=${scope.storeId}
      AND po.debt_id=${column}.id AND po.party_id=${scope.partyId}
      AND (NULLIF(${column}.customer_profile_id,'') IS NULL OR EXISTS(SELECT 1 FROM xm_party_links pl
        WHERE pl.store_id=${scope.storeId} AND pl.party_id=${scope.partyId}
        AND BINARY pl.source_key=BINARY CONCAT('customer:',${column}.customer_profile_id)))))
      AND NOT EXISTS(SELECT 1 FROM xm_party_obligations foreign_owner WHERE foreign_owner.store_id=${scope.storeId}
        AND foreign_owner.debt_id=${column}.id AND foreign_owner.party_id<>${scope.partyId})`;
  };
  const debtWhere = sql`d.store_id = ${scope.storeId} AND ${owner("d")}`;
  const contractWhere = sql`i.store_id = ${scope.storeId} AND own.claims > 0`;

  if (scope.can.debt) {
    // Evidence joins are grouped BEFORE monetary rows. Compare actual references,
    // never date/amount equality; preserve every legitimate movement.
    const overlap = sql`(EXISTS (SELECT 1 FROM sales ds WHERE ds.store_id = ${scope.storeId}
        AND ds.linked_debt_id = d.id AND NULLIF(ds.linked_installment_id, '') IS NOT NULL)
      OR EXISTS (SELECT 1 FROM debt_transactions dst
        INNER JOIN sales dss ON dss.id = dst.sale_id AND dss.store_id = ${scope.storeId}
        WHERE dst.debt_id = d.id AND (NULLIF(dss.linked_installment_id, '') IS NOT NULL
          OR (NULLIF(dss.linked_debt_id, '') IS NOT NULL AND dss.linked_debt_id <> d.id)))
      OR EXISTS (SELECT 1 FROM debt_transactions dt1
        INNER JOIN debt_transactions dt2 ON dt2.debt_id <> dt1.debt_id
          AND ((NULLIF(dt1.sale_id, '') IS NOT NULL AND dt2.sale_id = dt1.sale_id)
            OR (NULLIF(dt1.external_maintenance_id, '') IS NOT NULL
              AND dt2.external_maintenance_id = dt1.external_maintenance_id))
        INNER JOIN debts od ON od.id = dt2.debt_id AND od.store_id = ${scope.storeId}
        WHERE dt1.debt_id = d.id))`;
    const history = sql`LEFT JOIN (SELECT ht.debt_id, COUNT(*) AS entries,
        SUM(ht.amount) AS total, SUM(CASE WHEN ${businessDate(sql`ht.transaction_date`)} IS NULL THEN 1 ELSE 0 END) AS bad_dates
      FROM debt_transactions ht INNER JOIN debts hd ON hd.id = ht.debt_id
        AND hd.store_id = ${scope.storeId} AND ${owner("hd")}
      GROUP BY ht.debt_id) h ON h.debt_id = d.id`;
    const payments = sql`LEFT JOIN (SELECT hp.debt_id, SUM(hp.amount) AS total
      FROM debt_payments hp INNER JOIN debts pd ON pd.id = hp.debt_id
        AND pd.store_id = ${scope.storeId} AND ${owner("pd")}
      GROUP BY hp.debt_id) p ON p.debt_id = d.id`;
    const balanceOK = sql`NOT ${overlap} AND d.currency IN ('IQD', 'USD')
      AND d.direction IN ('receivable', 'payable') AND d.remaining_amount >= 0
      AND d.status IN ('active', 'paid', 'overdue')
      AND NOT (d.status = 'paid' AND d.remaining_amount <> 0)`;
    const due = businessDate(sql`d.due_date`);
    result.push(sql`SELECT CONCAT('debt:', d.id) AS eventKey, 'debt' AS section,
      d.id AS sourceId, d.id AS ref, ${baghdadCreated} AS eventDate, d.status AS label,
      ${currency(sql`d.currency`)} AS currency, ${money(sql`d.total_amount`)} AS amount,
      CASE WHEN ${balanceOK} THEN ${money(sql`d.remaining_amount`)} ELSE NULL END AS remaining,
      CASE WHEN ${balanceOK} THEN d.direction ELSE NULL END AS side,
      ${due} AS due, ${money(sql`d.paid_amount`)} AS paid, NULL AS method, NULL AS reversalOf,
      CASE WHEN NOT (${balanceOK}) OR ${baghdadCreated} IS NULL OR (NULLIF(TRIM(d.due_date),'') IS NOT NULL AND ${due} IS NULL)
        OR d.total_amount < 0 OR d.paid_amount < 0
        OR d.remaining_amount <> GREATEST(d.total_amount - d.paid_amount, 0)
        OR h.entries IS NULL OR h.bad_dates > 0 OR d.legacy_opening_total_amount IS NOT NULL
        OR d.total_amount <> COALESCE(h.total, 0) + COALESCE(d.legacy_opening_total_amount, 0)
        OR d.paid_amount <> COALESCE(p.total, 0) THEN 1 ELSE 0 END AS incomplete
      FROM debts d ${history} ${payments} WHERE ${debtWhere}`);

    const txDate = businessDate(sql`t.transaction_date`);
    result.push(sql`SELECT CONCAT('debt-transaction:', t.id) AS eventKey, 'debt' AS section,
      t.id AS sourceId, COALESCE(NULLIF(t.sale_id, ''), NULLIF(t.external_maintenance_id, ''), d.id) AS ref,
      ${txDate} AS eventDate, t.type AS label, ${currency(sql`d.currency`)} AS currency,
      ${money(sql`t.amount`)} AS amount, NULL AS remaining, NULL AS side, NULL AS due,
      NULL AS paid, NULL AS method, NULL AS reversalOf,
      CASE WHEN ${txDate} IS NULL OR d.currency NOT IN ('IQD', 'USD') OR ${overlap}
        OR NULLIF(t.type, '') IS NULL THEN 1 ELSE 0 END AS incomplete
      FROM debt_transactions t INNER JOIN debts d ON d.id = t.debt_id
      WHERE ${debtWhere}`);

    // Parse only the known audit fields, never expose notes, actors or reasons.
    // JSON_EXTRACT always receives valid JSON, including for old free-text notes.
    const audit = sql`CASE WHEN JSON_VALID(dp.notes) THEN dp.notes ELSE '{}' END`;
    const isReversal = sql`JSON_UNQUOTE(JSON_EXTRACT(${audit}, '$.kind')) IN ('debt_payment_reversal','party_allocation_reversal')`;
    const originalId = sql`JSON_UNQUOTE(JSON_EXTRACT(${audit}, '$.originalPaymentId'))`;
    const payDate = businessDate(sql`dp.payment_date`);
    result.push(sql`SELECT CONCAT('debt-payment:', dp.id) AS eventKey, 'debt' AS section,
      dp.id AS sourceId, d.id AS ref, ${payDate} AS eventDate,
      CASE WHEN dp.amount < 0 THEN 'رد أو عكس دفعة دين' ELSE 'سداد دين' END AS label,
      ${currency(sql`d.currency`)} AS currency, ${money(sql`dp.amount`)} AS amount,
      NULL AS remaining, NULL AS side, NULL AS due, ${money(sql`dp.amount`)} AS paid,
      NULLIF(dp.payment_method, '') AS method,
      CASE WHEN original.id IS NOT NULL THEN CONCAT('debt-payment:', original.id) ELSE NULL END AS reversalOf,
      CASE WHEN ${payDate} IS NULL OR d.currency NOT IN ('IQD', 'USD')
        OR NULLIF(dp.payment_method, '') IS NULL OR (${isReversal} AND original.id IS NULL)
        OR (dp.id LIKE 'dpay-reversal-%' AND original.id IS NULL) THEN 1 ELSE 0 END AS incomplete
      FROM debt_payments dp INNER JOIN debts d ON d.id = dp.debt_id
      LEFT JOIN debt_payments original ON original.debt_id = d.id AND ${isReversal}
        AND original.id = ${originalId} AND original.amount > 0 AND dp.amount = -original.amount
      WHERE ${debtWhere}`);
  }

  if (scope.can.installment && scope.customer) {
    // The optional ownership table is never referenced while its existing gate
    // is disabled. A second persisted claim is ambiguous even for the same ID.
    const direct = customerWorkflowEnabled() ? sql`UNION ALL
      SELECT cl.installment_id, cl.customer_profile_id FROM customer_contract_links cl
      WHERE cl.store_id = ${scope.storeId}` : sql``;
    const ownership = sql`INNER JOIN (SELECT e.installment_id, COUNT(*) AS evidence_count,
        SUM(CASE WHEN e.profile_id = ${scope.customer} THEN 1 ELSE 0 END) AS claims
      FROM (SELECT os.linked_installment_id AS installment_id, os.customer_profile_id AS profile_id
        FROM sales os WHERE os.store_id = ${scope.storeId} AND os.linked_installment_id IS NOT NULL
        ${direct}) e GROUP BY e.installment_id) own ON own.installment_id = i.id`;
    const unambiguous = sql`own.evidence_count = 1 AND own.claims = 1`;
    const overlap = sql`EXISTS (SELECT 1 FROM sales ins WHERE ins.store_id = ${scope.storeId}
        AND ins.linked_installment_id = i.id AND NULLIF(ins.linked_debt_id, '') IS NOT NULL)
      OR EXISTS (SELECT 1 FROM sales ins INNER JOIN debt_transactions it ON it.sale_id = ins.id
        INNER JOIN debts idb ON idb.id = it.debt_id AND idb.store_id = ${scope.storeId}
        WHERE ins.store_id = ${scope.storeId} AND ins.linked_installment_id = i.id)`;
    const balanceOK = sql`(${unambiguous}) AND NOT (${overlap}) AND i.currency IN ('IQD', 'USD')
      AND i.remaining_amount >= 0 AND i.status IN ('active', 'overdue', 'completed', 'cancelled')
      AND NOT (i.status IN ('completed', 'cancelled') AND i.remaining_amount <> 0)`;
    const start = businessDate(sql`i.start_date`);
    const due = businessDate(sql`i.next_payment_date`);
    result.push(sql`SELECT CONCAT('installment:', i.id) AS eventKey, 'installment' AS section,
      i.id AS sourceId, i.id AS ref,
      CASE WHEN ${unambiguous} THEN ${start} ELSE NULL END AS eventDate, i.status AS label,
      CASE WHEN ${unambiguous} THEN ${currency(sql`i.currency`)} ELSE NULL END AS currency,
      CASE WHEN ${unambiguous} THEN ${money(sql`i.total_price`)} ELSE NULL END AS amount,
      CASE WHEN ${balanceOK} THEN ${money(sql`i.remaining_amount`)} ELSE NULL END AS remaining,
      CASE WHEN ${balanceOK} THEN 'receivable' ELSE NULL END AS side,
      CASE WHEN ${unambiguous} THEN ${due} ELSE NULL END AS due,
      CASE WHEN ${unambiguous} THEN ${money(sql`i.paid_amount`)} ELSE NULL END AS paid,
      NULL AS method, NULL AS reversalOf,
      CASE WHEN NOT (${balanceOK}) OR ${start} IS NULL OR ${due} IS NULL
        OR i.total_price < 0 OR i.paid_amount < 0
        OR i.remaining_amount <> GREATEST(i.total_price - i.paid_amount, 0)
        OR i.paid_amount <> (SELECT COALESCE(SUM(ip.amount), 0) FROM installment_payments ip
          WHERE ip.installment_id = i.id) THEN 1 ELSE 0 END AS incomplete
      FROM installments i ${ownership} WHERE ${contractWhere}`);

    const txDate = businessDate(sql`it.transaction_date`);
    result.push(sql`SELECT CONCAT('installment-transaction:', it.id) AS eventKey, 'installment' AS section,
      it.id AS sourceId, COALESCE(NULLIF(it.return_id, ''), NULLIF(it.exchange_id, ''), NULLIF(it.sale_id, ''), i.id) AS ref,
      ${txDate} AS eventDate, it.type AS label, ${currency(sql`i.currency`)} AS currency,
      ${money(sql`it.amount`)} AS amount, NULL AS remaining, NULL AS side, NULL AS due,
      NULL AS paid, NULL AS method, NULL AS reversalOf,
      CASE WHEN ${txDate} IS NULL OR i.currency NOT IN ('IQD', 'USD') OR (${overlap})
        OR NULLIF(it.type, '') IS NULL THEN 1 ELSE 0 END AS incomplete
      FROM installment_transactions it INNER JOIN installments i ON i.id = it.installment_id
      ${ownership} WHERE ${contractWhere} AND ${unambiguous}`);

    const payDate = businessDate(sql`ip.payment_date`);
    result.push(sql`SELECT CONCAT('installment-payment:', ip.id) AS eventKey, 'installment' AS section,
      ip.id AS sourceId, i.id AS ref, ${payDate} AS eventDate,
      CASE WHEN ip.amount < 0 THEN 'رد دفعة قسط' ELSE 'سداد قسط' END AS label,
      ${currency(sql`i.currency`)} AS currency, ${money(sql`ip.amount`)} AS amount,
      NULL AS remaining, NULL AS side, NULL AS due, ${money(sql`ip.amount`)} AS paid,
      NULLIF(ip.payment_method, '') AS method, NULL AS reversalOf,
      CASE WHEN ${payDate} IS NULL OR i.currency NOT IN ('IQD', 'USD')
        OR NULLIF(ip.payment_method, '') IS NULL THEN 1 ELSE 0 END AS incomplete
      FROM installment_payments ip INNER JOIN installments i ON i.id = ip.installment_id
      ${ownership} WHERE ${contractWhere} AND ${unambiguous}`);
  }
  return result;
}
