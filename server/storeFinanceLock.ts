import { eq } from "drizzle-orm";
import type { schema as Schema } from "./db";
import type { TransactionExecutor } from "./financePostingExecutor";

/**
 * Per-store finance lock.
 *
 * Takes a row lock (SELECT ... FOR UPDATE) on the store's own `stores` row and
 * keeps it until the caller's transaction ends. The row always exists, needs no
 * schema change, and behaves the same on MySQL and TiDB (which ignores shared
 * locks, so only the exclusive form is portable).
 *
 * It serializes the few operations that must never interleave for one store:
 *   - opening a till (two requests must not both see "no till open"), and
 *   - closing/reopening an accounting period against financial postings that
 *     were already past the closed-period check.
 *
 * LOCK ORDER (every transaction that needs several of these locks takes them in
 * this order, which keeps lock waits acyclic):
 *   1. store finance lock (this helper)
 *   2. the till session row (getActiveSession with lock)
 *   3. the journal counter row (reserveJournalSequence)
 *   4. business rows (sales, inventory, debts, ...)
 * Only call it with a transaction executor: outside a transaction the lock
 * would be released immediately and protect nothing.
 */
export function createStoreFinanceLock(schema: Pick<typeof Schema, "stores">) {
  return async (storeId: string, executor: TransactionExecutor): Promise<void> => {
    await executor.select({ id: schema.stores.id }).from(schema.stores)
      .where(eq(schema.stores.id, storeId))
      .limit(1)
      .for("update");
  };
}

/** Importing the lock contract/factory alone never initializes a pool or cache. */
export async function lockStoreFinance(storeId: string, executor: TransactionExecutor): Promise<void> {
  const { schema } = await import("./db");
  await createStoreFinanceLock(schema)(storeId, executor);
}
