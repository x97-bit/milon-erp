import { sql } from "drizzle-orm";
import type { PoolConnection } from "mysql2/promise";
import type { DatabaseExecutor, TransactionExecutor } from "./financePostingExecutor";
import { openPostingTransaction, closePostingTransaction, postingTransactionFailure, failPostingTransaction } from "./v6GFinanceOwnership";

function trackTransaction(tx: TransactionExecutor): void {
  openPostingTransaction(tx);
  const savepoint = tx.transaction.bind(tx);
  tx.transaction = async run => {
    let callbackFailure: { error: unknown } | undefined;
    try {
      return await savepoint(async nested => {
        trackTransaction(nested);
        try {
          const result = await run(nested);
          const failure = postingTransactionFailure(nested);
          if (failure) throw failure.error;
          return result;
        } catch (error) { callbackFailure = { error }; throw error; }
        finally { closePostingTransaction(nested); }
      });
    } catch (error) {
      // A savepoint that could not start/release/rollback is not safe to recover
      // by committing the parent. Successful savepoint rollback stays local.
      if (!callbackFailure || !Object.is(error, callbackFailure.error)) {
        failPostingTransaction(tx, callbackFailure ? callbackFailure.error : error);
      }
      throw callbackFailure ? callbackFailure.error : error;
    }
  };
}

/** Own the checkout from setup through cleanup, including BEGIN failures.
 * No retry: a failed COMMIT may already have committed. Recovery uses the receipt.
 * Caller-owned nested transactions remain Drizzle savepoints on the same connection.
 */
export function createTransactionOwner(dependencies: {
  getConnection: () => Promise<PoolConnection>;
  createTransaction: (connection: PoolConnection) => TransactionExecutor;
}): DatabaseExecutor["transaction"] {
  return async (run, config) => {
    // The transport accepts SQL keywords only from the existing typed options.
    if (config && (
      (config.isolationLevel !== undefined && !["read uncommitted", "read committed", "repeatable read", "serializable"].includes(config.isolationLevel)) ||
      (config.accessMode !== undefined && !["read only", "read write"].includes(config.accessMode)) ||
      (config.withConsistentSnapshot !== undefined && typeof config.withConsistentSnapshot !== "boolean")
    )) throw new Error("INVALID_TRANSACTION_CONFIGURATION");

    const connection = await dependencies.getConnection();
    let tx: TransactionExecutor | undefined;
    let reusable = false;
    let begun = false;
    let committing = false;
    try {
      tx = dependencies.createTransaction(connection);
      trackTransaction(tx);
      if (config?.isolationLevel) {
        await tx.execute(sql`set transaction isolation level ${sql.raw(config.isolationLevel)}`);
      }
      const start = [config?.withConsistentSnapshot ? "with consistent snapshot" : "", config?.accessMode ?? ""].filter(Boolean);
      await tx.execute(start.length ? sql`start transaction ${sql.raw(start.join(" "))}` : sql`begin`);
      begun = true;
      const result = await run(tx);
      const failure = postingTransactionFailure(tx);
      if (failure) throw failure.error;
      committing = true;
      await tx.execute(sql`commit`);
      reusable = true;
      return result;
    } catch (error) {
      if (tx) {
        try {
          await tx.execute(sql`rollback`);
          // BEGIN/setup failures can leave next-transaction options on a session.
          // Only a successfully begun and rolled-back transaction is reusable.
          reusable = begun && !committing;
        } catch { /* Preserve the operation/commit error; discard uncertain sessions. */ }
      }
      throw error;
    } finally {
      if (tx) closePostingTransaction(tx);
      try {
        if (reusable) connection.release();
        else connection.destroy();
      } catch {
        // A committed result must not become an apparent failed operation because
        // release threw: discard instead, and never invite an unsafe financial retry.
        try { connection.destroy(); } catch { /* Best-effort disposal, never replay. */ }
      }
    }
  };
}
