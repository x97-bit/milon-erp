import type { DebtDirection } from './debtDirection';

type Amount = string | number | null | undefined;
type DebtSnapshot = {
  direction?: string | null;
  currency?: string | null;
  totalAmount?: Amount;
  paidAmount?: Amount;
  remainingAmount?: Amount;
};

// Only project from a self-consistent DECIMAL(14,2) source snapshot. Never use a
// formatted label, a period closing or a party net as the available balance.
function minor(raw: Amount, currency: 'IQD' | 'USD'): number | null {
  if (raw == null) return null;
  const parts = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(String(raw));
  if (!parts) return null;
  const fraction = Number((parts[2] ?? '').padEnd(2, '0'));
  if (currency === 'IQD' && fraction !== 0) return null;
  return Number(parts[1]) * 100 + fraction;
}

/** A conditional display only. recordPayment remains the sole posting authority. */
export function debtPaymentPreview(debt: DebtSnapshot, amount: string, method: string) {
  const { currency, direction } = debt;
  if ((currency !== 'IQD' && currency !== 'USD') ||
      (direction !== 'receivable' && direction !== 'payable') ||
      !['cash', 'transfer', 'card'].includes(method)) return null;
  const total = minor(debt.totalAmount, currency);
  const paid = minor(debt.paidAmount, currency);
  const remaining = minor(debt.remainingAmount, currency);
  const payment = minor(amount, currency);
  if (total === null || paid === null || remaining === null || total - paid !== remaining ||
      payment === null || payment <= 0 || payment > remaining) return null;
  const side: DebtDirection = direction;
  return {
    currency, direction: side,
    after: (remaining - payment) / 100,
    cashChange: method !== 'cash' ? 0 : (side === 'payable' ? -payment : payment) / 100,
  };
}
