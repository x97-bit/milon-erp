import { z } from 'zod';
import { BANK_PAYMENT_METHODS, bankDocumentSelection, bankSelectionProblem } from './v4bankSelection';

/** Only excess released from collected debt/installment receipts. The separate
 * upfront sale payment remains bound to the sale, never to this pool. */
export const refundAllocations = z.array(z.object({
  method: z.enum(['cash', ...BANK_PAYMENT_METHODS]),
  amountIQD: z.number().int().positive().max(2_000_000_000),
  bank: bankDocumentSelection.optional(),
}).strict()).min(1).max(16).superRefine((rows, ctx) => {
  const seen = new Set<string>();
  for (const [i, row] of rows.entries()) {
    const key = JSON.stringify([row.method, row.bank?.accountId]);
    const issue = bankSelectionProblem(row.method, 'IQD', row.bank, true);
    if (issue || seen.has(key)) ctx.addIssue({code: 'custom', path: [i], message: issue || 'اجمع المبلغ لنفس القناة والحساب في جزء واحد'});
    seen.add(key);
  }
});
export type RefundAllocations = z.infer<typeof refundAllocations>;
