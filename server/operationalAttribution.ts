import { and, eq } from "drizzle-orm";
import type { ReadExecutor } from "./financePostingExecutor";

export type OperationalAttribution = {
  userId: string;
  employeeId: string | null;
};

/**
 * Resolves the immutable HR identity for the current login inside the same
 * store. Unlinked owner/system accounts are allowed and receive a null
 * employee reference; a stale cross-store link is never propagated.
 */
export async function resolveOperationalAttribution(params: {
  storeId: string;
  userId: string;
  executor?: ReadExecutor;
}): Promise<OperationalAttribution> {
  // Importing the attribution contract alone needs no database/cache bootstrap.
  const { db, schema } = await import("./db");
  const executor = params.executor || db;
  // Some isolated router tests supply a deliberately partial schema mock.
  // Production always has both tables; in a partial test executor the safe
  // fallback matches an unlinked owner account and performs no attribution.
  if (!schema.users || !schema.hrEmployees) return { userId: params.userId, employeeId: null };
  const [account] = await executor.select({ employeeId: schema.users.employeeId })
    .from(schema.users)
    .where(and(eq(schema.users.storeId, params.storeId), eq(schema.users.openId, params.userId)))
    .limit(1);

  if (!account?.employeeId) return { userId: params.userId, employeeId: null };

  const [employee] = await executor.select({ id: schema.hrEmployees.id })
    .from(schema.hrEmployees)
    .where(and(eq(schema.hrEmployees.id, account.employeeId), eq(schema.hrEmployees.storeId, params.storeId)))
    .limit(1);

  return { userId: params.userId, employeeId: employee?.id || null };
}
