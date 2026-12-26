import { TRPCError } from '@trpc/server';
import { refundAllocations, type RefundAllocations } from '../shared/refundAllocation';
import type { BankDocumentSelection } from '../shared/v4bankSelection';
import { and, eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { schema } from "./db";
import { decimalStringToMinor, minorToDecimal, minorToNumber } from "./debtAccountLedger";
import { addJournalEntry } from "./financePostingService";

type Executor = any;

/**
 * One slice of a refund, attributed to the payment channel the money originally
 * arrived through. `receiptId` is the append-only negative receipt that records it.
 */
export type RefundPart = { method: string; minor: bigint; receiptId: string; bank?: BankDocumentSelection };
export type PaidExcessRelease = {
  totalMinor: bigint; totalNumber: number; parts: RefundPart[];
  /** Part refunded through the till (cash). */
  cashNumber: number;
  /** Parts that were originally paid by transfer/card/electronic: no till movement. */
  nonCash: RefundPart[];
};

const isCashMethod = (method: string | null | undefined) => !method || method === "cash";
export { isCashMethod };

/** paidAmount is capped at the reduced total. The cap's overflow is what the customer is owed back. */
export function releasedPaidMinor(oldPaid: unknown, newPaid: number): bigint {
  const before = decimalStringToMinor(oldPaid as any);
  const after = BigInt(Math.round(newPaid * 100));
  return before > after ? before - after : 0n;
}

/**
 * SAL-04 / RET-04. When a void, return or exchange lowers a credit account or an
 * installment contract below what the customer already paid, the released paid
 * excess is recorded as signed NEGATIVE receipts (never by rewriting or deleting
 * history), so SUM(receipts) keeps equalling paidAmount. The released amount is
 * attributed to the channels of the customer's net receipts, newest first.
 * Any amount not covered by receipts (legacy data) is attributed to cash,
 * which is what the callers did before this helper existed.
 *
 * The caller must already hold the account row lock (FOR UPDATE).
 */
export async function releasePaidExcess(executor: Executor, params: {
  kind: "debt" | "installment";
  allocations?: RefundAllocations; strictFunding?: boolean;
  accountId: string;
  oldPaid: unknown;
  newPaid: number;
  eventId: string;
  eventDate: string;
  description: string;
}): Promise<PaidExcessRelease> {
  const releasedMinor = releasedPaidMinor(params.oldPaid, params.newPaid);
  const invalid = (): never => { throw new TRPCError({code:'CONFLICT', message:'حدّد توزيع فائض التحصيل الفعلي بدقة ضمن رصيد كل قناة وحساب'}); };
  if (params.allocations && (!params.strictFunding || releasedMinor <= 0n)) invalid();
  if (releasedMinor <= 0n) return { totalMinor: 0n, totalNumber: 0, parts: [], cashNumber: 0, nonCash: [] };
  const rows: Array<{ id: string; amount: string; method: string | null; createdAt: Date }> = params.kind === "debt"
    ? await executor.select({ id: schema.debtPayments.id, amount: schema.debtPayments.amount, method: schema.debtPayments.paymentMethod, createdAt: schema.debtPayments.createdAt })
      .from(schema.debtPayments).where(eq(schema.debtPayments.debtId, params.accountId))
    : await executor.select({ id: schema.installmentPayments.id, amount: schema.installmentPayments.amount, method: schema.installmentPayments.paymentMethod, createdAt: schema.installmentPayments.createdAt })
      .from(schema.installmentPayments).where(eq(schema.installmentPayments.installmentId, params.accountId));
  const netByMethod = new Map<string, bigint>();
  for (const row of rows) {
    const method = row.method || "cash";
    netByMethod.set(method, (netByMethod.get(method) ?? 0n) + decimalStringToMinor(row.amount));
  }
  const slices: Omit<RefundPart, 'receiptId'>[] = [];
  if (params.strictFunding) {
    const balances = [...netByMethod.values()];
    const received = balances.reduce((a,b)=>a+b,0n);
    if (balances.some(n=>n<0n || n%100n!==0n) || received!==decimalStringToMinor(params.oldPaid as any) || releasedMinor>received || releasedMinor%100n!==0n) invalid();
    if (params.allocations) {
      let total=0n;
      for (const row of refundAllocations.parse(params.allocations)) {
        const minor = BigInt(row.amountIQD)*100n;
        const balance = netByMethod.get(row.method) ?? 0n;
        if (minor>balance) invalid();
        netByMethod.set(row.method,balance-minor);
        slices.push({method:row.method,minor,bank:row.bank});
        total+=minor;
      }
      if (total!==releasedMinor) invalid();
    } else {
      // Multiple positive channels permit exactly one distribution only for a full release.
      if (balances.filter(n=>n>0n).length>1 && releasedMinor!==received) invalid();
      for (const [method,balance] of netByMethod) if (balance>0n) slices.push({method,minor:balance<releasedMinor?balance:releasedMinor});
    }
  } else {
    const positives = rows
      .filter((row) => decimalStringToMinor(row.amount) > 0n)
      .sort((a, b) => (b.createdAt?.getTime?.() ?? 0) - (a.createdAt?.getTime?.() ?? 0) || b.id.localeCompare(a.id));
    const byMethod = new Map<string, bigint>();
    let remaining = releasedMinor;
    for (const row of positives) {
      if (remaining <= 0n) break;
      const method = row.method || "cash";
      const available = netByMethod.get(method) ?? 0n;
      const take = [remaining, available, decimalStringToMinor(row.amount)].reduce((a, b) => (b < a ? b : a));
      if (take <= 0n) continue;
      netByMethod.set(method, available - take);
      byMethod.set(method, (byMethod.get(method) ?? 0n) + take);
      remaining -= take;
    }
    if (remaining > 0n) byMethod.set("cash", (byMethod.get("cash") ?? 0n) + remaining);
    for (const [method,minor] of byMethod) slices.push({method,minor});
  }
  const parts: RefundPart[] = [];
  for (const {method,minor,bank} of slices) {
    const receiptId = `${params.kind === "debt" ? "dpay" : "ipay"}-refund-${nanoid(10)}`;
    const notes = `رد فائض مسدد: ${params.description} — ${params.eventId.startsWith("void-") ? "مرجع الإلغاء: " : ""}${params.eventId}`;
    if (params.kind === "debt") {
      await executor.insert(schema.debtPayments).values({ id: receiptId, debtId: params.accountId, amount: minorToDecimal(-minor), paymentDate: params.eventDate, paymentMethod: method, notes });
    } else {
      await executor.insert(schema.installmentPayments).values({ id: receiptId, installmentId: params.accountId, amount: minorToDecimal(-minor), paymentDate: params.eventDate, monthNumber: null, paymentMethod: method, notes });
    }
    parts.push({ method, minor, receiptId, ...(bank ? {bank} : {}) });
  }
  const cashMinor = parts.filter((part) => isCashMethod(part.method)).reduce((sum, part) => sum + part.minor, 0n);
  return { totalMinor: releasedMinor, totalNumber: minorToNumber(releasedMinor), parts, cashNumber: minorToNumber(cashMinor), nonCash: parts.filter((part) => !isCashMethod(part.method)) };
}

/**
 * SAL-05 / SAL-10 / RET-03. A refund of money that originally arrived by
 * transfer/card/electronic never touches the physical till. It is recorded as a
 * non-cash outflow journal event ("sale_refund") that points at the record
 * carrying the channel (the negative receipt, or the sale itself), so the daily
 * money report reads the real method from that record instead of guessing.
 */
export async function postNonCashRefund(executor: Executor, params: {
  storeId: string; userId: string; amountIQD: number; description: string;
  referenceType: "sale" | "debt_payment" | "installment_payment"; referenceId: string; relatedParty?: string; entryDate: string;
}) {
  if (!(params.amountIQD > 0)) return null;
  return addJournalEntry({
    storeId: params.storeId, userId: params.userId, entryType: "sale_refund",
    description: `رد غير نقدي — ${params.description}`, creditAmountIQD: params.amountIQD,
    referenceType: params.referenceType, referenceId: params.referenceId, relatedParty: params.relatedParty, entryDate: params.entryDate, executor,
  });
}
export async function postReleasedNonCashRefunds(executor: Executor, params: {
  storeId: string; userId: string; kind: "debt" | "installment"; released: PaidExcessRelease; description: string; relatedParty?: string; entryDate: string;
}) {
  for (const part of params.released.nonCash) {
    await postNonCashRefund(executor, {
      storeId: params.storeId, userId: params.userId, amountIQD: minorToNumber(part.minor), description: params.description,
      referenceType: params.kind === "debt" ? "debt_payment" : "installment_payment", referenceId: part.receiptId,
      relatedParty: params.relatedParty, entryDate: params.entryDate,
    });
  }
}
