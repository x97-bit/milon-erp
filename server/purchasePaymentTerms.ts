import { and, eq, inArray, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { TRPCError } from "@trpc/server";
import { db, schema } from "./db";
import { addJournalEntry, requireCashTransaction } from "./financePostingService";
import {
  computePaymentSplit,
  dueDateProblem,
  DUE_DATE_ERRORS_AR,
  PAYMENT_SPLIT_ERRORS_AR,
  derivePaymentStatus,
  type PurchaseCurrency,
  type PurchasePaymentChannel,
  type PurchasePaymentMethod,
  type PurchasePaymentSummary,
} from "../shared/purchasePayment";

type Executor = any;

export type PurchasePaymentInput = {
  method: PurchasePaymentMethod;
  paidAmount?: number | null;
  channel?: PurchasePaymentChannel;
  reference?: string | null;
  dueDate?: string | null;
};

export type ResolvedPurchasePayment = {
  method: PurchasePaymentMethod;
  currency: PurchaseCurrency;
  total: number;
  paid: number;
  remaining: number;
  channel: PurchasePaymentChannel | null;
  reference: string | null;
  dueDate: string | null;
};

/** Authoritative validation shared by supplier and customer purchases. */
export function resolvePurchasePayment(args: {
  input: PurchasePaymentInput;
  total: number;
  currency: PurchaseCurrency;
  purchaseDate: string;
  allowBankTransfer: boolean;
}): ResolvedPurchasePayment {
  const { input, total, currency, purchaseDate } = args;
  const split = computePaymentSplit({ total, currency, method: input.method, paidAmount: input.paidAmount });
  if (!split.ok) throw new TRPCError({ code: "BAD_REQUEST", message: PAYMENT_SPLIT_ERRORS_AR[split.error] });
  const problem = dueDateProblem(input.dueDate || null, purchaseDate, split.remaining);
  if (problem === "not_needed" || problem === "invalid" || problem === "before_purchase") {
    throw new TRPCError({ code: "BAD_REQUEST", message: DUE_DATE_ERRORS_AR[problem] });
  }
  let channel: PurchasePaymentChannel | null = null;
  let reference: string | null = null;
  if (split.paid > 0) {
    channel = input.channel === "bank_transfer" ? "bank_transfer" : "cash";
    if (channel === "bank_transfer") {
      if (!args.allowBankTransfer) throw new TRPCError({ code: "BAD_REQUEST", message: "الدفع عند الشراء من الزبون نقداً من القاصة فقط" });
      reference = (input.reference || "").trim();
      if (reference.length < 3) throw new TRPCError({ code: "BAD_REQUEST", message: "أدخل مرجع التحويل البنكي لتوثيق الدفعة" });
    }
  }
  return {
    method: input.method,
    currency,
    total: split.paid + split.remaining,
    paid: split.paid,
    remaining: split.remaining,
    channel,
    reference,
    dueDate: split.remaining > 0 ? input.dueDate || null : null,
  };
}

/**
 * Pays the «paid now» part of a supplier purchase: till (or bank) movement,
 * journal entry, supplier balance decrement and a normal supplier_payments row,
 * so the payment shows up in the supplier statement exactly like a later payment.
 * Must run inside the purchase transaction, after the debt was posted.
 */
export async function postSupplierPurchasePayment(tx: Executor, args: {
  storeId: string;
  userId: string;
  supplierId: string;
  supplierName: string;
  purchaseId: string;
  purchaseDate: string;
  currency: PurchaseCurrency;
  amount: number;
  channel: PurchasePaymentChannel;
  reference: string | null;
}) {
  const id = nanoid();
  const amountIQD = args.currency === "IQD" ? args.amount : 0;
  const amountUSD = args.currency === "USD" ? args.amount : 0;
  const cashTransaction = args.channel === "cash" ? await requireCashTransaction({
    closedMessage: "القاصة مغلقة: افتح جلسة القاصة للدفع نقداً عند الشراء، أو اختر «آجل» أو تحويلاً بنكياً",
    storeId: args.storeId,
    userId: args.userId,
    transactionType: "supplier_payment",
    direction: "out",
    amountIQD,
    amountUSD,
    currency: args.currency,
    description: `دفعة عند الشراء للمورد ${args.supplierName}`,
    referenceType: "supplier_payment",
    referenceId: id,
    executor: tx,
  }) : null;
  const journal = await addJournalEntry({
    storeId: args.storeId,
    userId: args.userId,
    entryType: "supplier_payment",
    description: `دفعة عند الشراء للمورد ${args.supplierName} — ${args.amount.toLocaleString()} ${args.currency}${args.reference ? ` — ${args.reference}` : ""}`,
    creditAmountIQD: amountIQD,
    creditAmountUSD: amountUSD,
    referenceType: "supplier_payment",
    referenceId: id,
    relatedParty: args.supplierName,
    entryDate: args.purchaseDate,
    executor: tx,
  });
  // The debt was posted just before; settle the paid part against it (guarded like supplierPayments.create).
  const balanceColumn = args.currency === "USD" ? "balance_usd" : "balance_iqd";
  const update: any = await tx.execute(sql`UPDATE suppliers SET ${sql.raw(balanceColumn)} = ${sql.raw(balanceColumn)} - ${args.amount} WHERE id = ${args.supplierId} AND store_id = ${args.storeId} AND ${sql.raw(balanceColumn)} >= ${args.amount}`);
  const affected = Number(update?.[0]?.affectedRows ?? update?.affectedRows ?? 0);
  if (affected === 0) throw new TRPCError({ code: "CONFLICT", message: "تغير رصيد المورد أثناء تسجيل الدفعة؛ أعد المحاولة" });
  await tx.insert(schema.supplierPayments).values({
    id,
    storeId: args.storeId,
    supplierId: args.supplierId,
    paymentDate: args.purchaseDate,
    paymentCurrency: args.currency,
    amountOriginal: String(args.amount),
    amountUSD: args.currency === "USD" ? String(args.amount) : "0",
    paymentMethod: args.channel,
    reference: args.reference,
    cashTransactionId: cashTransaction?.id || null,
    journalEntryId: journal.id,
    notes: `دفعة عند الشراء #${args.purchaseId}`,
  });
  return { paymentId: id, cashTransactionId: cashTransaction?.id || null, journalEntryId: journal.id };
}

export async function insertPurchasePaymentTerms(tx: Executor, row: {
  storeId: string;
  purchaseId: string;
  sourceType: "supplier" | "customer";
  userId: string;
  resolved: ResolvedPurchasePayment;
  supplierPaymentId?: string | null;
  cashTransactionId?: string | null;
  journalEntryId?: string | null;
}) {
  await tx.insert(schema.purchasePaymentTerms).values({
    id: nanoid(),
    storeId: row.storeId,
    purchaseId: row.purchaseId,
    sourceType: row.sourceType,
    method: row.resolved.method,
    currency: row.resolved.currency,
    totalAmount: String(row.resolved.total),
    paidNow: String(row.resolved.paid),
    dueDate: row.resolved.dueDate,
    paymentChannel: row.resolved.channel,
    paymentReference: row.resolved.reference,
    supplierPaymentId: row.supplierPaymentId || null,
    cashTransactionId: row.cashTransactionId || null,
    journalEntryId: row.journalEntryId || null,
    createdByUserId: row.userId,
  });
}

/** Terms of one purchase plus whether the payment made at purchase time is still standing. */
export async function loadPurchaseTermsState(executor: Executor, storeId: string, purchaseId: string) {
  const [terms] = await executor.select().from(schema.purchasePaymentTerms).where(and(
    eq(schema.purchasePaymentTerms.storeId, storeId),
    eq(schema.purchasePaymentTerms.purchaseId, purchaseId),
  )).limit(1);
  if (!terms) return null;
  let paymentReversed = false;
  if (terms.supplierPaymentId) {
    const [reversal] = await executor.select({ id: schema.financialReversals.id }).from(schema.financialReversals).where(and(
      eq(schema.financialReversals.storeId, storeId),
      eq(schema.financialReversals.sourceType, "supplier_payment"),
      eq(schema.financialReversals.sourceId, terms.supplierPaymentId),
    )).limit(1);
    paymentReversed = Boolean(reversal);
  }
  return { terms, paymentReversed, activePaid: paymentReversed ? 0 : Number(terms.paidNow || 0) };
}

/** Batch summaries for list views, supplier and customer purchases alike (one query for terms, one for reversals). */
export async function loadSupplierPurchasePaymentSummaries(storeId: string, purchaseIds: readonly string[]): Promise<Map<string, PurchasePaymentSummary>> {
  const result = new Map<string, PurchasePaymentSummary>();
  const ids = Array.from(new Set(purchaseIds));
  if (ids.length === 0) return result;
  const rows = await db.select().from(schema.purchasePaymentTerms).where(and(
    eq(schema.purchasePaymentTerms.storeId, storeId),
    inArray(schema.purchasePaymentTerms.purchaseId, ids),
  ));
  if (rows.length === 0) return result;
  const paymentIds = rows.map(r => r.supplierPaymentId).filter((v): v is string => Boolean(v));
  const reversed = new Set<string>();
  if (paymentIds.length > 0) {
    const reversals = await db.select({ sourceId: schema.financialReversals.sourceId }).from(schema.financialReversals).where(and(
      eq(schema.financialReversals.storeId, storeId),
      eq(schema.financialReversals.sourceType, "supplier_payment"),
      inArray(schema.financialReversals.sourceId, paymentIds),
    ));
    for (const r of reversals) reversed.add(r.sourceId);
  }
  for (const row of rows) {
    const currency: PurchaseCurrency = row.currency === "IQD" ? "IQD" : "USD";
    const total = Number(row.totalAmount || 0);
    const paymentReversed = Boolean(row.supplierPaymentId && reversed.has(row.supplierPaymentId));
    const paid = paymentReversed ? 0 : Number(row.paidNow || 0);
    result.set(row.purchaseId, {
      method: (row.method as PurchasePaymentMethod),
      status: derivePaymentStatus(total, paid, currency),
      currency,
      total,
      paid,
      remaining: Math.max(0, Math.round((total - paid) * 100) / 100),
      dueDate: row.dueDate || null,
      channel: (row.paymentChannel as PurchasePaymentChannel | null) || null,
      paymentReversed,
    });
  }
  return result;
}
