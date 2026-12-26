import { z } from 'zod';

export const BANK_PAYMENT_METHODS = ['transfer', 'bank_transfer', 'card', 'electronic', 'zain_cash', 'fastpay', 'asia_hawala'] as const;
export function isBankPaymentMethod(method: unknown): boolean {
  return typeof method === 'string' && (BANK_PAYMENT_METHODS as readonly string[]).includes(method);
}
/** Extend the ORIGINAL document schema with { bank: bankDocumentSelection.optional() }. */
export const bankDocumentSelection = z.object({
  accountId: z.string().trim().min(1).max(64),
  currency: z.enum(['IQD', 'USD']),
  reference: z.string().trim().min(3).max(100),
  confirmed: z.literal(true),
}).strict();
export type BankDocumentSelection = z.infer<typeof bankDocumentSelection>;
/** Pure form check; the server must independently verify the actual account/store. */
export function bankSelectionProblem(method: unknown, currency: 'IQD'|'USD', bank: unknown, required = false): string | null {
  if (!isBankPaymentMethod(method)) return bank == null ? null : 'لا تُرسل حساباً بنكياً لقناة نقدية أو مقاصة';
  if (bank == null) return required ? 'اختر الحساب المالي وأكد مرجع الدفع غير النقدي' : null;
  const parsed = bankDocumentSelection.safeParse(bank);
  if (!parsed.success) return 'اختر الحساب المالي وأكد مرجع الدفع غير النقدي';
  return parsed.data.currency === currency ? null : 'عملة الحساب المختار لا تطابق عملة المستند';
}
