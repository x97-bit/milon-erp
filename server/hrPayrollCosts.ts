import { and, eq, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { hrPayroll } from "../drizzle/schema";
import { hrPayrollCostEvents } from "../drizzle/rem24hr";
import { businessDate, businessDayEndUtcExclusive, businessDayStartUtc } from "../shared/businessDate";
import { payrollPaymentReversalSourceId } from "./hrPayrollPaymentIdentity";
import { assertPayrollRecoveryInvariant, payrollEntitlement } from "./hrRecoveryLedger";
import { TRPCError } from "@trpc/server";

/** Paid-event basis is preserved; advance setoff is compensation, not a cash discount.
 * No retrospective accrual-policy activation, no bulk backfill. Existing linked
 * payment evidence is snapshotted atomically only when that payment is reversed.
 */
export async function recordPayrollCost(tx: any, storeId: string, payroll: any, journalEntryId: string, day: string) {
  assertPayrollRecoveryInvariant(payroll);
  const eventId = payrollPaymentReversalSourceId({ ...payroll, journalEntryId });
  await tx.insert(hrPayrollCostEvents).values({ id: nanoid(), storeId, payrollId: payroll.id, paymentEventId: eventId, kind: "payment", effectiveDate: day, currency: payroll.currency, amount: payrollEntitlement(payroll), advancesDeducted: payroll.advancesDeducted, journalEntryId });
}

export async function reversePayrollCost(tx: any, storeId: string, payroll: any, journalEntryId: string, day: string) {
  const eventId = payrollPaymentReversalSourceId(payroll);
  let [event] = await tx.select().from(hrPayrollCostEvents).where(and(eq(hrPayrollCostEvents.storeId, storeId), eq(hrPayrollCostEvents.paymentEventId, eventId), eq(hrPayrollCostEvents.kind, "payment"))).limit(1).for("update");
  if (!event) {
    // Never infer a date or a source for unlinked historical payroll.
    if (!payroll.paidAt || !payroll.journalEntryId || !Number.isFinite(new Date(payroll.paidAt).getTime())) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "صرف قديم بلا تاريخ أو قيد موثق؛ يلزم تدقيق قبل عكسه دون فقد التاريخ." });
    await recordPayrollCost(tx, storeId, payroll, payroll.journalEntryId, businessDate(new Date(payroll.paidAt)));
    event = { currency: payroll.currency, amount: payrollEntitlement(payroll), advancesDeducted: payroll.advancesDeducted };
  }
  await tx.insert(hrPayrollCostEvents).values({ id: nanoid(), storeId, payrollId: payroll.id, paymentEventId: eventId, kind: "reversal", effectiveDate: day, currency: event.currency, amount: -event.amount, advancesDeducted: event.advancesDeducted, journalEntryId });
}

/** Legacy fallback is read-only; once events exist the mutable row is excluded. */
export function payrollCostSource(storeId: string, from: string, to: string) {
  return sql`(
    SELECT ${hrPayrollCostEvents.currency} AS currency, ${hrPayrollCostEvents.amount} AS amount,
      CASE WHEN ${hrPayrollCostEvents.kind} = 'payment' THEN 1 ELSE -1 END AS event_count
    FROM ${hrPayrollCostEvents}
    WHERE ${hrPayrollCostEvents.storeId} = ${storeId}
      AND ${hrPayrollCostEvents.effectiveDate} >= ${from} AND ${hrPayrollCostEvents.effectiveDate} <= ${to}
    UNION ALL
    SELECT ${hrPayroll.currency} AS currency,
      (COALESCE(${hrPayroll.netSalary}, 0) + COALESCE(${hrPayroll.advancesDeducted}, 0)) AS amount, 1 AS event_count
    FROM ${hrPayroll}
    WHERE ${hrPayroll.storeId} = ${storeId} AND ${hrPayroll.status} = 'paid'
      AND ${hrPayroll.paidAt} >= ${businessDayStartUtc(from)} AND ${hrPayroll.paidAt} < ${businessDayEndUtcExclusive(to)}
      AND NOT EXISTS (SELECT 1 FROM ${hrPayrollCostEvents} WHERE ${hrPayrollCostEvents.storeId} = ${hrPayroll.storeId}
        AND ${hrPayrollCostEvents.payrollId} = ${hrPayroll.id} AND ${hrPayrollCostEvents.kind} = 'payment')
  ) payroll_costs`;
}
