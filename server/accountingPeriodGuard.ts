import { TRPCError } from "@trpc/server";
import { and, eq, gte, lte } from "drizzle-orm";
import { lockStoreFinance } from "./storeFinanceLock";
import type { TransactionExecutor } from "./financePostingExecutor";

const CANONICAL_BUSINESS_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Returns true only for real UTC calendar dates in YYYY-MM-DD form. */
export function isCanonicalBusinessDate(value: string): boolean {
  if (!CANONICAL_BUSINESS_DATE.test(value)) return false;

  const [year, month, day] = value.split("-").map(Number);
  if (year < 1000) return false;
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(0, 0, 0, 0);
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/** Reject non-canonical or impossible business dates before they reach financial writes. */
export function parseCanonicalBusinessDate(value: string): string {
  if (!isCanonicalBusinessDate(value)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "التاريخ يجب أن يكون تاريخاً تقويمياً صالحاً بصيغة YYYY-MM-DD",
    });
  }
  return value;
}

/**
 * Blocks a financial source event when its effective date is inside a closed period.
 *
 * With a transaction executor the store finance lock is taken first and held to
 * commit, so the check and the posting that follows it form one unit with respect
 * to `periods.close` / `periods.reopen` (which take the same lock): a close waits
 * for postings already past this check, and a posting that starts after a close
 * has begun waits and is then refused. The lock is per store only. Callers that
 * lock business or till rows BEFORE this guard must call `lockStoreFinance`
 * first to keep the documented lock order (see storeFinanceLock.ts).
 * Without an executor the check is a plain read and protects nothing beyond itself.
 */
export async function assertAccountingPeriodOpen(params: {
  storeId: string;
  effectiveDate: string;
  executor?: TransactionExecutor;
}) {
  const effectiveDate = parseCanonicalBusinessDate(params.effectiveDate);
  // Date validation and importing this adapter must not initialize pool/cache.
  const { db, schema } = await import("./db");
  const executor = params.executor || db;
  if (params.executor) await lockStoreFinance(params.storeId, params.executor);
  const [closedPeriod] = await executor.select({
    id: schema.accountingPeriods.id,
    periodStart: schema.accountingPeriods.periodStart,
    periodEnd: schema.accountingPeriods.periodEnd,
  }).from(schema.accountingPeriods).where(and(
    eq(schema.accountingPeriods.storeId, params.storeId),
    eq(schema.accountingPeriods.status, "closed"),
    lte(schema.accountingPeriods.periodStart, effectiveDate),
    gte(schema.accountingPeriods.periodEnd, effectiveDate),
  )).limit(1);
  if (closedPeriod) {
    throw new TRPCError({
      code: "CONFLICT",
      message: `الفترة المحاسبية من ${closedPeriod.periodStart} إلى ${closedPeriod.periodEnd} مقفلة. أعد فتحها بسبب موثق قبل تسجيل حركة جديدة.`,
    });
  }
}
