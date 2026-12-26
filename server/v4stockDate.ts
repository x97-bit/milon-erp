import { TRPCError } from '@trpc/server';
import { isCanonicalBusinessDate } from '../shared/businessDate';

/** Same Gregorian/date/error contract as accountingPeriodGuard, without importing its executor or mocks. */
export function parseStockBusinessDate(value: string): string {
  if (!isCanonicalBusinessDate(value)) {
    throw new TRPCError({code:'BAD_REQUEST',message:'التاريخ يجب أن يكون تاريخاً تقويمياً صالحاً بصيغة YYYY-MM-DD'});
  }
  return value;
}
