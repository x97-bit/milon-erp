import { and, eq, inArray, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { TRPCError } from "@trpc/server";
import { schema } from "./db";
import { DEBT_AMOUNT_MAX_MINOR, decimalStringToMinor, minorToDecimal, minorToNumber } from "./debtAccountLedger";
import { assertSaleDebtProfileLink, assertCustomerProfileWritable } from "./customerSaleIdentity";
import type { DatabaseExecutor, ReadExecutor, TransactionExecutor } from "./financePostingExecutor";

/**
 * The sale-linked ledger is the NET FINANCED CHARGE, not an allocation of
 * account-level payments. Payments belong to the customer account; without a
 * persisted allocation we must never claim they paid a particular invoice.
 * For invoice value V and financed charge D, V-D is the retained upfront part.
 * A decrease cuts D first, then refunds that upfront part. Reducing the account
 * total may independently release excess account payments (paid > new total).
 */
type Executor = TransactionExecutor;
type EventInfo = { eventId: string; eventDate: string; description: string; notes: string };

/** MySQL aborts a deadlock victim's ENTIRE transaction. Retry only that unit,
 * never an individual posting or already committed/non-critical side effect. */
export async function runPartialSaleTransaction<T>(dbLike: Pick<DatabaseExecutor, "transaction">, callback: (tx: TransactionExecutor) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await dbLike.transaction(callback); }
    catch (error) {
      let deadlock = false;
      for (let cause: any = error, depth = 0; cause && depth < 5; cause = cause.cause, depth++) {
        if (cause.errno === 1213 || cause.code === "ER_LOCK_DEADLOCK") deadlock = true;
      }
      if (!deadlock || attempt >= 2) throw error;
      await new Promise(resolve => setTimeout(resolve, 15 * (attempt + 1)));
    }
  }
}

export type PartialSaleState = {
  debt: any;
  invoiceValue: number;
  /** Net financed invoice charge; NOT remaining after account payments. */
  owed: number;
  /** Retained upfront component; NOT allocated later account payments. */
  paid: number;
};

function conflict(message = "أرقام الفاتورة الجزئية غير متسقة مع حساب الدين؛ تعذر التسوية بأمان"): never {
  throw new TRPCError({ code: "CONFLICT", message });
}
function minorToIqd(value: bigint, field: string): number {
  const amount = minorToNumber(value);
  if (!Number.isSafeInteger(amount)) conflict(`${field} غير صحيح ولا يمكن تسوية الفاتورة الجزئية بأمان`);
  return amount;
}
function requireIqd(amount: number) {
  if (!Number.isSafeInteger(amount) || amount < 0) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "مبلغ التسوية يجب أن يكون عدداً صحيحاً غير سالب بالدينار" });
  }
}

export async function loadPartialSaleState(executor: Executor, params: { sale: any; storeId: string }): Promise<PartialSaleState> {
  const { sale, storeId } = params;
  if (!sale.linkedDebtId || sale.storeId !== storeId || sale.saleType !== "partial" || sale.status === "voided") conflict();
  const [debt] = await executor.select().from(schema.debts)
    .where(and(eq(schema.debts.id, sale.linkedDebtId), eq(schema.debts.storeId, storeId))).limit(1).for("update");
  if (!debt || debt.direction !== "receivable" || debt.currency !== "IQD" || !["active", "paid", "overdue"].includes(debt.status)) conflict();
  assertSaleDebtProfileLink(sale, debt);
  const total = decimalStringToMinor(debt.totalAmount);
  const paid = decimalStringToMinor(debt.paidAmount);
  const remaining = decimalStringToMinor(debt.remainingAmount);
  if (total < 0n || paid < 0n || paid > total || remaining !== total - paid) conflict();

  // Locking/current reads are essential: a period guard may have established
  // an older Repeatable Read snapshot before this transaction waited on sale.
  const movements = await executor.select({ amount: schema.debtTransactions.amount }).from(schema.debtTransactions)
    .where(and(eq(schema.debtTransactions.debtId, debt.id), eq(schema.debtTransactions.saleId, sale.id))).for("update");
  const financedMinor = movements.reduce((sum: bigint, row: any) => sum + decimalStringToMinor(row.amount), 0n);
  const owed = minorToIqd(financedMinor, "رصيد التمويل");
  const returns = await executor.select({ amount: schema.returns.refundAmountDinar }).from(schema.returns)
    .where(and(eq(schema.returns.saleId, sale.id), eq(schema.returns.storeId, storeId), eq(schema.returns.status, "completed"))).for("update");
  const returned = returns.reduce((sum: number, row: any) => sum + Number(row.amount || 0), 0);
  const invoiceValue = Number(sale.totalPriceDinar) - returned;
  const upfront = invoiceValue - owed;
  if (!Number.isSafeInteger(invoiceValue) || invoiceValue < 0 || owed < 0 || upfront < 0 || financedMinor > total) conflict();
  const upfrontEntries = await executor.select({ amount: schema.journalEntries.debitAmountIQD }).from(schema.journalEntries)
    .where(and(eq(schema.journalEntries.storeId, storeId), eq(schema.journalEntries.entryType, "sale_down_payment"), eq(schema.journalEntries.referenceType, "sale"), eq(schema.journalEntries.referenceId, sale.id))).for("update");
  const originalUpfront = upfrontEntries.reduce((sum: number, row: any) => sum + Number(row.amount || 0), 0);
  // Missing/corrupt source debt must not be mistaken for extra money received.
  if (upfrontEntries.length !== 1 || !Number.isSafeInteger(originalUpfront) || originalUpfront <= 0 || upfront > originalUpfront) conflict();
  return { debt, invoiceValue, owed, paid: upfront };
}

export type PartialDecreaseResult = { debtCut: number; upfrontRefund: number; overpaidRefund: number; cashOut: number; /** Upfront refund owed on a transfer/card/electronic channel: never a till movement. */ nonCashRefund: number };

async function writeDebtChange(executor: Executor, params: { debt: any; storeId: string; sale: any; deltaMinor: bigint; event: EventInfo }) {
  const { debt, storeId, sale, deltaMinor, event } = params;
  assertCustomerProfileWritable(sale);
  assertCustomerProfileWritable(debt);
  const oldTotal = decimalStringToMinor(debt.totalAmount);
  const oldPaid = decimalStringToMinor(debt.paidAmount);
  const newTotal = oldTotal + deltaMinor;
  if (newTotal < 0n || newTotal > DEBT_AMOUNT_MAX_MINOR) conflict();
  const newPaid = oldPaid < newTotal ? oldPaid : newTotal;
  const overpaidMinor = oldPaid - newPaid;
  const newRemaining = newTotal - newPaid;
  await executor.update(schema.debts).set({
    totalAmount: minorToDecimal(newTotal), paidAmount: minorToDecimal(newPaid), remainingAmount: minorToDecimal(newRemaining),
    status: newRemaining === 0n ? "paid" : "active", updatedAt: new Date(),
  }).where(and(eq(schema.debts.id, debt.id), eq(schema.debts.storeId, storeId)));
  if (deltaMinor !== 0n) {
    await executor.insert(schema.debtTransactions).values({
      id: `dtx-${nanoid(10)}`, debtId: debt.id, type: "adjustment", amount: minorToDecimal(deltaMinor),
      description: event.description, transactionDate: event.eventDate, saleId: sale.id, notes: event.notes,
    });
  }
  if (overpaidMinor > 0n) {
    // Do not rewrite historical receipts. Signed payment reversal is actual
    // refund evidence, preserving SUM(payments) == current paidAmount.
    await executor.insert(schema.debtPayments).values({
      id: `dpay-refund-${nanoid(10)}`, debtId: debt.id, amount: minorToDecimal(-overpaidMinor),
      paymentDate: event.eventDate, paymentMethod: "cash",
      notes: `رد فائض مسدد: ${event.description} — ${event.notes} — ${event.eventId}`,
    });
  }
  return { overpaidMinor };
}

export async function decreasePartialSaleCharge(executor: Executor, params: {
  sale: any; storeId: string; amount: number; event: EventInfo; state?: PartialSaleState;
}): Promise<PartialDecreaseResult> {
  const { sale, storeId, event, amount } = params;
  assertCustomerProfileWritable(sale);
  requireIqd(amount);
  const state = params.state ?? await loadPartialSaleState(executor, { sale, storeId });
  assertCustomerProfileWritable(state.debt);
  // Caller must persist this exact amount, never silently clamp only the debt.
  if (amount > state.invoiceValue) conflict("مبلغ التخفيض يتجاوز قيمة الفاتورة المتبقية");
  const debtCut = Math.min(state.owed, amount);
  const upfrontRefund = amount - debtCut;
  let overpaidRefund = 0;
  if (debtCut > 0) {
    const { overpaidMinor } = await writeDebtChange(executor, { debt: state.debt, storeId, sale, deltaMinor: -BigInt(debtCut) * 100n, event });
    overpaidRefund = minorToIqd(overpaidMinor, "فائض المسدد");
  }
  const upfrontIsCash = sale.paymentMethod === "cash";
  return { debtCut, upfrontRefund, overpaidRefund, cashOut: (upfrontIsCash ? upfrontRefund : 0) + overpaidRefund, nonCashRefund: upfrontIsCash ? 0 : upfrontRefund };
}

export async function increasePartialSaleCharge(executor: Executor, params: { sale: any; storeId: string; amount: number; event: EventInfo }) {
  const { sale, storeId, amount, event } = params;
  assertCustomerProfileWritable(sale);
  requireIqd(amount);
  const state = await loadPartialSaleState(executor, { sale, storeId });
  assertCustomerProfileWritable(state.debt);
  if (amount > 0) await writeDebtChange(executor, { debt: state.debt, storeId, sale, deltaMinor: BigInt(amount) * 100n, event });
  return { added: amount };
}

/** Two batch queries, partial ids only. Original upfront + net financed charge. */
export async function loadPartialSaleSummaries(dbLike: ReadExecutor, params: { storeId: string; saleIds: string[] }) {
  const out = new Map<string, { paidNowDinar: number; remainingDinar: number; remainingBalanceBasis: "financed_charge" }>();
  const ids = [...new Set(params.saleIds)];
  if (ids.length === 0) return out;
  const [paidRows, financedRows] = await Promise.all([
    dbLike.select({ saleId: schema.journalEntries.referenceId, total: sql<string>`COALESCE(SUM(${schema.journalEntries.debitAmountIQD}), 0)` })
      .from(schema.journalEntries)
      .where(and(eq(schema.journalEntries.storeId, params.storeId), eq(schema.journalEntries.entryType, "sale_down_payment"), eq(schema.journalEntries.referenceType, "sale"), inArray(schema.journalEntries.referenceId, ids)))
      .groupBy(schema.journalEntries.referenceId),
    dbLike.select({ saleId: schema.debtTransactions.saleId, total: sql<string>`COALESCE(SUM(${schema.debtTransactions.amount}), 0)` })
      .from(schema.debtTransactions)
      .innerJoin(schema.debts, eq(schema.debts.id, schema.debtTransactions.debtId))
      .innerJoin(schema.sales, and(eq(schema.sales.id, schema.debtTransactions.saleId), eq(schema.sales.linkedDebtId, schema.debts.id)))
      .where(and(eq(schema.debts.storeId, params.storeId), eq(schema.sales.storeId, params.storeId), eq(schema.sales.saleType, "partial"), inArray(schema.debtTransactions.saleId, ids)))
      .groupBy(schema.debtTransactions.saleId),
  ]);
  for (const id of ids) out.set(id, { paidNowDinar: 0, remainingDinar: 0, remainingBalanceBasis: "financed_charge" });
  for (const row of paidRows) if (row.saleId && out.has(row.saleId)) out.get(row.saleId)!.paidNowDinar = Number(row.total) || 0;
  for (const row of financedRows) if (row.saleId && out.has(row.saleId)) out.get(row.saleId)!.remainingDinar = Math.max(0, minorToNumber(decimalStringToMinor(row.total ?? "0")));
  return out;
}
