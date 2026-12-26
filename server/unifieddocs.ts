import { sql, type SQL } from "drizzle-orm";
import type { UnifiedScope } from "../shared/unified";

/** Stored sale/intake dates are already Baghdad business dates, not UTC instants. */
function documentDate(value: SQL): SQL {
  // Validate the month before calling LAST_DAY; reject impossible calendar days too.
  return sql`CASE WHEN ${value} REGEXP '^[1-9][0-9]{3}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'
    THEN CASE WHEN CAST(RIGHT(${value}, 2) AS UNSIGNED) <= DAY(LAST_DAY(CONCAT(LEFT(${value}, 7), '-01')))
      THEN ${value} ELSE NULL END
    ELSE NULL END`;
}

/** Reference documents only: never add a second claim alongside a debt/contract. */
export function docs(scope: UnifiedScope): SQL[] {
  const queries: SQL[] = [];
  if (!scope.storeId || !scope.customer) return queries;

  if (scope.can.sale) {
    const date = documentDate(sql`s.saleDate`);
    // IQD is the settlement amount in the existing sale workflow. USD is a
    // separate recorded document value, not evidence of a USD collection.
    for (const currency of ["IQD", "USD"] as const) {
      const amount = currency === "IQD" ? sql`s.totalPriceDinar` : sql`s.totalPriceUSD`;
      const paid = currency === "IQD"
        ? sql`CASE WHEN s.status = 'posted' AND s.sale_type = 'cash'
            AND s.linked_debt_id IS NULL AND s.linked_installment_id IS NULL AND s.linked_delivery_id IS NULL
            AND s.totalPriceDinar >= 0 THEN CAST(s.totalPriceDinar AS DECIMAL(20, 2)) ELSE NULL END`
        : sql`NULL`;
      queries.push(sql`SELECT
        CONCAT('sale:', s.id, ':', ${currency}) AS eventKey,
        'sale' AS section,
        s.id AS sourceId,
        COALESCE(NULLIF(s.invoiceNumber, ''), s.id) AS ref,
        ${date} AS eventDate,
        CONCAT('فاتورة بيع — ', s.status,
          CASE WHEN NULLIF(TRIM(s.customerName), '') IS NOT NULL THEN CONCAT(' — ', s.customerName) ELSE '' END) AS label,
        ${currency} AS currency,
        CAST(${amount} AS DECIMAL(20, 2)) AS amount,
        NULL AS remaining,
        NULL AS side,
        NULL AS due,
        ${paid} AS paid,
        s.payment_method AS method,
        NULL AS reversalOf,
        CASE WHEN ${date} IS NULL OR ${amount} IS NULL OR ${amount} < 0 OR ${paid} IS NULL THEN 1 ELSE 0 END AS incomplete
      FROM sales s
      WHERE s.store_id = ${scope.storeId} AND s.customer_profile_id = ${scope.customer}
        AND ${currency === "IQD"
          ? sql`(s.totalPriceDinar IS NULL OR s.totalPriceDinar <> 0 OR COALESCE(s.totalPriceUSD, 0) = 0)`
          : sql`(s.totalPriceUSD IS NOT NULL AND s.totalPriceUSD <> 0)`}`);
    }
  }

  if (scope.can.maintenance) {
    const date = documentDate(sql`m.received_date`);
    queries.push(sql`SELECT
      CONCAT('maintenance:', m.id) AS eventKey,
      'maintenance' AS section,
      m.id AS sourceId,
      m.id AS ref,
      ${date} AS eventDate,
      CONCAT('أمر صيانة — ', m.status,
        CASE WHEN NULLIF(TRIM(m.customer_name), '') IS NOT NULL THEN CONCAT(' — ', m.customer_name) ELSE '' END) AS label,
      'IQD' AS currency,
      CAST(m.charge_amount AS DECIMAL(20, 2)) AS amount,
      NULL AS remaining,
      NULL AS side,
      NULL AS due,
      NULL AS paid,
      m.payment_method AS method,
      NULL AS reversalOf,
      1 AS incomplete
    FROM external_maintenance m
    WHERE m.store_id = ${scope.storeId} AND m.customer_profile_id = ${scope.customer}`);
    // The repair has no paid-amount field. Delivery/method/charge alone cannot
    // establish collections (deposits and grouped receipts exist). Keep NULL;
    // do not read cash, journal, debts, or private maintenance details here.
  }
  return queries;
}
