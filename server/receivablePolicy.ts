import { businessDate, businessDayStartUtc } from "../shared/businessDate";

// Both ledgers already use these statuses; completed/paid/cancelled are closed.
export const OPEN_RECEIVABLE_STATUSES = ["active", "overdue"];

export function classifyReceivableDueDate(dueDate?: string | null, today = businessDate()) {
  if (!dueDate || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
    return { daysOverdue: 0, agingBucket: "undated" as const };
  }
  const due = businessDayStartUtc(dueDate);
  // Reject impossible dates rather than silently rolling them into another month.
  if (businessDate(due) !== dueDate) return { daysOverdue: 0, agingBucket: "undated" as const };
  const daysOverdue = Math.max(0, Math.round((businessDayStartUtc(today).getTime() - due.getTime()) / 86_400_000));
  if (daysOverdue === 0) return { daysOverdue, agingBucket: "current" as const };
  if (daysOverdue <= 30) return { daysOverdue, agingBucket: "overdue_1_30" as const };
  if (daysOverdue <= 60) return { daysOverdue, agingBucket: "overdue_31_60" as const };
  if (daysOverdue <= 90) return { daysOverdue, agingBucket: "overdue_61_90" as const };
  return { daysOverdue, agingBucket: "overdue_90_plus" as const };
}

const isUsd = (currency?: string | null) => (currency || "IQD").toUpperCase() === "USD";
// Schema amounts have scale 2; sum minor units, not floating point balances.
const minor = (value: unknown) => {
  const amount = Number(value);
  return Number.isFinite(amount) ? Math.round(amount * 100) : 0;
};
const amount = (value: unknown) => minor(value) / 100;

type BalanceRow = { id: string; customerName: string; currency: string | null; remainingAmount: string | number };
type DebtRow = BalanceRow & { totalAmount: string | number; dueDate: string | null };
type InstallmentRow = BalanceRow & { totalPrice: string | number; nextPaymentDate: string | null; paidMonths: number; numberOfMonths: number };
type DeliveryRow = { id: string; name: string; pendingBalanceDinar: number | null };
type PriorityItem = { id: string; type: string; currency?: string | null; daysOverdue: number; remaining: number };

export function collectionPriority<T extends PriorityItem>(items: T[], limit = 20): T[] {
  const compare = (a: T, b: T) => b.daysOverdue - a.daysOverdue || b.remaining - a.remaining
    || a.type.localeCompare(b.type) || a.id.localeCompare(b.id);
  const queues = [items.filter(item => !isUsd(item.currency)).sort(compare), items.filter(item => isUsd(item.currency)).sort(compare)];
  // Oldest currency goes first (IQD on a tie), then alternate. Compare amounts
  // only INSIDE a currency. This keeps the legacy flat, capped array while
  // ensuring a crowded IQD queue cannot hide every USD balance (or vice versa).
  if ((queues[1][0]?.daysOverdue ?? -1) > (queues[0][0]?.daysOverdue ?? -1)) queues.reverse();
  const result: T[] = [];
  const offsets = [0, 0];
  while (result.length < limit && queues.some((queue, i) => offsets[i] < queue.length)) {
    for (let i = 0; i < queues.length && result.length < limit; i++) {
      if (offsets[i] < queues[i].length) result.push(queues[i][offsets[i]++]);
    }
  }
  return result;
}

export function buildReceivablesReport(debts: DebtRow[], installments: InstallmentRow[], delivery: DeliveryRow[], today = businessDate()) {
  const debtItems = debts.map(row => ({
    id: row.id, customer: row.customerName, total: amount(row.totalAmount), remaining: amount(row.remainingAmount),
    dueDate: row.dueDate, currency: row.currency, type: "debt" as const, ...classifyReceivableDueDate(row.dueDate, today),
  }));
  const installmentItems = installments.map(row => ({
    id: row.id, customer: row.customerName, total: amount(row.totalPrice), remaining: amount(row.remainingAmount),
    nextPayment: row.nextPaymentDate, paidMonths: row.paidMonths, totalMonths: row.numberOfMonths,
    currency: row.currency, type: "installment" as const, ...classifyReceivableDueDate(row.nextPaymentDate, today),
  }));
  const sumCurrency = (rows: BalanceRow[], usd: boolean) => rows.reduce((total, row) => total + (isUsd(row.currency) === usd ? minor(row.remainingAmount) : 0), 0);
  const debtIQD = sumCurrency(debts, false), debtUSD = sumCurrency(debts, true);
  const installmentIQD = sumCurrency(installments, false), installmentUSD = sumCurrency(installments, true);
  const deliveryIQD = delivery.reduce((total, row) => total + minor(row.pendingBalanceDinar), 0);
  const emptyAging = () => ({ current: 0, overdue_1_30: 0, overdue_31_60: 0, overdue_61_90: 0, overdue_90_plus: 0, undated: 0 });
  const aging = emptyAging(), agingUSD = emptyAging();
  const items = [...debtItems, ...installmentItems];
  for (const item of items) {
    const bucket = isUsd(item.currency) ? agingUSD : aging;
    bucket[item.agingBucket] += minor(item.remaining);
  }
  for (const key of Object.keys(aging) as Array<keyof typeof aging>) {
    aging[key] /= 100;
    agingUSD[key] /= 100;
  }
  return {
    debts: { items: debtItems, total: debtIQD / 100, totalUSD: debtUSD / 100 },
    installments: { items: installmentItems, total: installmentIQD / 100, totalUSD: installmentUSD / 100 },
    delivery: { items: delivery.map(row => ({ id: row.id, name: row.name, pending: amount(row.pendingBalanceDinar) })), total: deliveryIQD / 100 },
    aging, agingUSD, collectionPriority: collectionPriority(items),
    grandTotal: (debtIQD + installmentIQD + deliveryIQD) / 100,
    grandTotalUSD: (debtUSD + installmentUSD) / 100,
  };
}
