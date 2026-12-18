import { getTableColumns } from "drizzle-orm";
import { customerDirectoryEnabled } from "./customerProfileGate";

/**
 * drizzle-orm 0.45.2 includes every column in default SELECT AND INSERT (even
 * omitted nullable values). OFF must work before deployment of profile columns.
 * Apply once when db loads, not in canonical schema or migration tooling. All
 * direct references share these table objects. ExtraConfigColumns stay canonical.
 * Restart after changing the rollout flag. Never disable after profiled postings.
 */
export function applyCustomerFinancialLegacyProjection(schema: { sales: any; debts: any; loyaltyCustomers?: any; pointsTransactions?: any }, enabled = customerDirectoryEnabled()) {
  if (enabled) return;
  const columnsSymbol = Symbol.for("drizzle:Columns");
  for (const table of [schema.sales, schema.debts, schema.loyaltyCustomers, schema.pointsTransactions].filter(Boolean)) {
    const { customerProfileId: _profile, ...legacyColumns } = table[columnsSymbol];
    table[columnsSymbol] = legacyColumns;
  }
}

/** Only call after physical metadata verifies this table's profile column.
 * The direct property survives OFF runtime projection. Never silently omit an
 * installed profile link from a backup because default SELECT is legacy.
 */
export function customerProfileBackupColumns(table: any): Record<string, any> {
  if (!table.customerProfileId) throw new Error("Customer profile backup projection is unavailable");
  return { ...getTableColumns(table), customerProfileId: table.customerProfileId };
}
