import { TRPCError } from "@trpc/server";
import { and, eq, gte, lte } from "drizzle-orm";
import { schema } from "./db";
import { parseCanonicalBusinessDate } from "./accountingPeriodGuard";
import { lockStoreFinance } from "./storeFinanceLock";

/**
 * Legacy invoice projections are mutable (void status, exchange totals and line
 * identities, and cumulative returned quantities). Until those projections have
 * immutable posting snapshots, a correction can affect reports anywhere between
 * its source date and its effective date, not just the day it is entered.
 * Never silently restate a closed interval: the owner must explicitly reopen it.
 * The caller must use the same transaction for this check and every business write.
 */
export async function assertSaleHistoryWritable(params: {
  storeId: string;
  saleDate: string;
  effectiveDate: string;
  executor: any;
}): Promise<void> {
  const sourceDate = parseCanonicalBusinessDate(params.saleDate);
  const effectiveDate = parseCanonicalBusinessDate(params.effectiveDate);
  const firstDate = sourceDate < effectiveDate ? sourceDate : effectiveDate;
  const lastDate = sourceDate > effectiveDate ? sourceDate : effectiveDate;
  await lockStoreFinance(params.storeId, params.executor);
  const [closedPeriod] = await params.executor.select({
    id: schema.accountingPeriods.id,
    periodStart: schema.accountingPeriods.periodStart,
    periodEnd: schema.accountingPeriods.periodEnd,
  }).from(schema.accountingPeriods).where(and(
    eq(schema.accountingPeriods.storeId, params.storeId),
    eq(schema.accountingPeriods.status, "closed"),
    lte(schema.accountingPeriods.periodStart, lastDate),
    gte(schema.accountingPeriods.periodEnd, firstDate),
  )).limit(1);
  if (closedPeriod) {
    throw new TRPCError({
      code: "CONFLICT",
      message: `التصحيح يؤثر في تاريخ مالي مقفل من ${closedPeriod.periodStart} إلى ${closedPeriod.periodEnd}. يلزم إعادة فتح الفترة باعتماد المالك وسبب موثق قبل المتابعة.`,
    });
  }
}
