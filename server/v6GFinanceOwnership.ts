import { TRPCError } from "@trpc/server";
import type { DatabaseExecutor, TransactionExecutor } from "./financePostingExecutor";

type TransactionState = { active: boolean; failure?: { error: unknown } };
const ownedTransactions = new WeakMap<TransactionExecutor, TransactionState>();

/** Track only transactions this infrastructure owns; never assume ownership of
 * arbitrary caller transactions or keep a global/ambient executor. */
export function openPostingTransaction(tx: TransactionExecutor): void {
  ownedTransactions.set(tx, { active: true });
}
export function closePostingTransaction(tx: TransactionExecutor): void {
  const state = ownedTransactions.get(tx);
  if (state) state.active = false;
}
export function postingTransactionFailure(tx: TransactionExecutor) {
  return ownedTransactions.get(tx)?.failure;
}
export function failPostingTransaction(tx: TransactionExecutor, error: unknown): void {
  const state = ownedTransactions.get(tx);
  if (state?.active && !state.failure) state.failure = { error };
}
export async function runPostingTransaction<T>(tx: TransactionExecutor, run: () => Promise<T>): Promise<T> {
  try { return await run(); }
  catch (error) { failPostingTransaction(tx, error); throw error; }
}

/** Runtime protection for JS/legacy callers: a pool cannot retain FOR UPDATE locks.
 * Ownership stays with the caller; this boundary never starts a nested transaction.
 * Drizzle exposes rollback on transactions only. Do not call it for validation.
 */
export function assertPostingTransaction(
  executor: unknown,
  database?: DatabaseExecutor,
): asserts executor is TransactionExecutor {
  if (!executor || Object.is(executor, database) || typeof (executor as TransactionExecutor).rollback !== "function") {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "العملية المالية المقفلة تتطلب معاملة قاعدة بيانات يملكها المستدعي" });
  }
  const state = ownedTransactions.get(executor as TransactionExecutor);
  if (state && !state.active) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "انتهت معاملة العملية المالية؛ لا يمكن إعادة استخدام اتصالها" });
  }
  if (state?.failure) throw state.failure.error;
}
