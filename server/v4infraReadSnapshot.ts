import type { SelectExecutor, TransactionExecutor } from "./financePostingExecutor";

/**
 * TiDB-compatible application read capability. The owner starts a repeatable-read
 * transaction; the projection receives only SELECT, not a transaction cast that
 * could accidentally write/execute raw SQL. This is not a SQL-user permission or
 * a claim that TiDB supports START TRANSACTION READ ONLY.
 */
export function selectOnlySnapshot(transaction: TransactionExecutor): SelectExecutor {
  return Object.freeze({ select: transaction.select.bind(transaction) });
}
