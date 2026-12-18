import { createHash } from "node:crypto";

/**
 * A payroll can be paid, reversed and paid again, so "payroll id" alone does not
 * identify one payment. The immutable payment event is the journal entry (or, for
 * old rows without one, the cash transaction) written when it was paid. Reversals
 * are keyed by payroll id plus that event, so each payment can be reversed exactly
 * once while the unique (store, sourceType, sourceId) guard keeps working.
 * Rows with no recorded event keep the legacy key (the payroll id alone).
 */
export function payrollPaymentReversalSourceId(payroll: {
  id: string;
  journalEntryId?: string | null;
  cashTransactionId?: string | null;
}): string {
  const event = payroll.journalEntryId || payroll.cashTransactionId || null;
  if (!event) return payroll.id;
  const key = `${payroll.id}:${event}`;
  if (key.length <= 64) return key;
  return `${payroll.id.slice(0, 21)}:${createHash("sha256").update(key).digest("hex").slice(0, 40)}`;
}
