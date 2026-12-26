import type { RefundAllocations } from '../shared/refundAllocation';
import { v2Enabled } from './v2Gate';
import { loadV6CNetBankSource } from './v6CAccount';
import { and, eq, inArray } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { nanoid } from "nanoid";
import { schema } from "./db";
import { assertCustomerProfileWritable, assertSaleDebtProfileLink } from "./customerSaleIdentity";
import { loadPartialSaleState, type PartialSaleState } from "./partialSaleSettlement";
import { releasePaidExcess, postReleasedNonCashRefunds } from "./paidExcessRefund";
import { requireWholeDinar, type RefundHistory } from "../shared/returnEligibility";

type Executor = any;
const METHODS = new Set(["cash", "card", "transfer", "electronic", "zain_cash", "bank_transfer", "fastpay", "asia_hawala", "other"]);
function conflict(): never { throw new TRPCError({ code: "CONFLICT", message: "السجل المالي المرتبط غير مكتمل أو غير متسق؛ تعذرت التسوية بأمان" }); }
function iqd(value: unknown): number {
  if (typeof value !== "number" && (typeof value !== "string" || !/^\d+(?:\.0{1,2})?$/.test(value))) conflict();
  try { return requireWholeDinar(Number(value)); } catch { return conflict(); }
}
function signedIqd(value: unknown): number {
  if (typeof value !== "number" && (typeof value !== "string" || !/^-?\d+(?:\.0{1,2})?$/.test(value))) conflict();
  const amount = Number(value); if (!Number.isSafeInteger(amount)) conflict(); return amount;
}
export async function loadReturnHistory(executor: Executor, sale: any, storeId: string): Promise<RefundHistory> {
  const items = await executor.select().from(schema.saleItems).where(and(eq(schema.saleItems.saleId, sale.id), eq(schema.saleItems.storeId, storeId))).for("update");
  const exchanges = await executor.select().from(schema.exchanges).where(and(eq(schema.exchanges.saleId, sale.id), eq(schema.exchanges.storeId, storeId), eq(schema.exchanges.status, "completed"))).for("update");
  const returns = await executor.select().from(schema.returns).where(and(eq(schema.returns.saleId, sale.id), eq(schema.returns.storeId, storeId), eq(schema.returns.status, "completed"))).for("update");
  return { ...sale, items, exchanges, returns };
}
/** Must run inside the transaction, before inventory/financial writes. Receipt
 * shortfalls are never silently invented as cash. Account rows serialize with
 * collection endpoints; shared debt accounts require this invoice's own charge.
 */
export async function validateReturnSettlement(executor: Executor, sale: any, storeId: string, invoiceRemaining: number, history: RefundHistory): Promise<PartialSaleState | undefined> {
  if (sale.storeId !== storeId || !METHODS.has(sale.paymentMethod || "cash")) conflict();
  if (sale.saleType === "cash") {
    let collected = 0;
    if (!sale.paymentMethod || sale.paymentMethod === "cash") {
      const refs = [{ type: "sale", ids: [sale.id] }, { type: "exchange", ids: history.exchanges.map(event => (event as any).id) }, { type: "return", ids: history.returns.map(event => (event as any).id) }];
      for (const ref of refs) {
        if (!ref.ids.length) continue;
        const entries = await executor.select().from(schema.cashRegisterTransactions).where(and(eq(schema.cashRegisterTransactions.storeId, storeId), eq(schema.cashRegisterTransactions.referenceType, ref.type), inArray(schema.cashRegisterTransactions.referenceId, ref.ids))).for("update");
        for (const entry of entries) {
          if (!["in", "out"].includes(entry.direction) || Number(entry.amountUSD || 0) !== 0) conflict();
          collected += (entry.direction === "in" ? 1 : -1) * iqd(entry.amountIQD);
        }
      }
    } else {
      const entries = await executor.select().from(schema.journalEntries).where(and(eq(schema.journalEntries.storeId, storeId), eq(schema.journalEntries.referenceType, "sale"), eq(schema.journalEntries.referenceId, sale.id), inArray(schema.journalEntries.entryType, ["sale", "sale_down_payment", "sale_refund"]))).for("update");
      for (const entry of entries) {
        if (Number(entry.debitAmountUSD || 0) !== 0 || Number(entry.creditAmountUSD || 0) !== 0) conflict();
        const signed = iqd(entry.debitAmountIQD ?? 0) - iqd(entry.creditAmountIQD ?? 0);
        // A bank recovery references financial_reversal rather than the sale.
        collected += signed && v2Enabled(storeId,'bank')
          ? Number((await loadV6CNetBankSource(executor,{storeId},entry.id,'IQD',BigInt(signed))).netSigned) : signed;
      }
    }
    // A missing receipt cannot fund a payout. Legacy returns sometimes have no
    // till trace; excess evidenced collections do not enlarge the history cap.
    if (!Number.isSafeInteger(collected) || collected < invoiceRemaining) conflict();
    return;
  }
  if (sale.saleType === "delivery") {
    if (!sale.deliveryCompanyId) conflict();
    const [company] = await executor.select().from(schema.deliveryCompanies).where(and(eq(schema.deliveryCompanies.id, sale.deliveryCompanyId), eq(schema.deliveryCompanies.storeId, storeId))).limit(1).for("update");
    if (!company || !Number.isSafeInteger(company.pendingBalanceDinar)) conflict();
    const events = await executor.select().from(schema.deliveryTransactions).where(and(eq(schema.deliveryTransactions.saleId, sale.id), eq(schema.deliveryTransactions.storeId, storeId), eq(schema.deliveryTransactions.deliveryCompanyId, company.id))).for("update");
    const charge = events.reduce((sum: number, row: any) => sum + signedIqd(row.amountDinar), 0);
    if (charge !== invoiceRemaining || events.some((row: any) => Number(row.amountUSD || 0) !== 0)) conflict();
    return;
  }
  if (!["credit", "partial", "installment"].includes(sale.saleType)) conflict();
  const isInstallment = sale.saleType === "installment";
  const table = isInstallment ? schema.installments : schema.debts;
  const id = isInstallment ? sale.linkedInstallmentId : sale.linkedDebtId;
  if (!id) conflict();
  const [account] = await executor.select().from(table).where(and(eq(table.id, id), eq(table.storeId, storeId))).limit(1).for("update");
  if (!account || account.currency !== "IQD") conflict();
  assertCustomerProfileWritable(account);
  if (!isInstallment) {
    assertSaleDebtProfileLink(sale, account);
    if (account.direction !== "receivable" || !["active", "paid", "overdue"].includes(account.status)) conflict();
  } else if (!["active", "completed", "overdue"].includes(account.status)) conflict();
  const total = iqd(isInstallment ? account.totalPrice : account.totalAmount);
  const paid = iqd(account.paidAmount);
  if (paid > total || iqd(account.remainingAmount) !== total - paid) conflict();
  const paymentTable = isInstallment ? schema.installmentPayments : schema.debtPayments;
  const payments = await executor.select().from(paymentTable).where(eq(isInstallment ? schema.installmentPayments.installmentId : schema.debtPayments.debtId, id)).for("update");
  let receipts = 0;
  const byChannel = new Map<string, number>();
  for (const payment of payments) {
    const method = payment.paymentMethod || "cash";
    if (!METHODS.has(method)) conflict();
    const value = signedIqd(payment.amount);
    receipts += value; byChannel.set(method, (byChannel.get(method) ?? 0) + value);
  }
  if (!Number.isSafeInteger(receipts) || receipts !== paid || [...byChannel.values()].some(value => value < 0)) conflict();
  if (isInstallment) { if (total !== invoiceRemaining) conflict(); return; }
  if (sale.saleType === "partial") return loadPartialSaleState(executor, { sale, storeId });
  const transactions = await executor.select().from(schema.debtTransactions).where(and(eq(schema.debtTransactions.debtId, id), eq(schema.debtTransactions.saleId, sale.id))).for("update");
  const invoiceCharge = transactions.reduce((sum: number, row: any) => sum + signedIqd(row.amount), 0);
  if (invoiceCharge !== invoiceRemaining || invoiceCharge > total) conflict();
}

/** Same debt-first policy as the partial-sale ledger, but never manufactures
 * cash for previously electronic collections; every released receipt keeps
 * its original channel. All writes use the already locked scoped account.
 */
export async function decreaseReturnPartialCharge(executor: Executor, params: {
  sale: any; storeId: string; userId: string; amount: number; state?: PartialSaleState;
  allocations?: RefundAllocations; strictFunding?: boolean;
  postRelease?: (kind:'debt', id:string, released:Awaited<ReturnType<typeof releasePaidExcess>>) => Promise<void>;
  event: { eventId: string; eventDate: string; description: string; notes: string };
}) {
  const state = params.state ?? await loadPartialSaleState(executor, params);
  const { sale, storeId, userId, amount, event } = params;
  if (!Number.isSafeInteger(amount) || amount < 0 || amount > state.invoiceValue) conflict();
  const debtCut = Math.min(state.owed, amount);
  const upfrontRefund = amount - debtCut;
  const total = iqd(state.debt.totalAmount) - debtCut;
  const paid = Math.min(iqd(state.debt.paidAmount), total);
  const released = await releasePaidExcess(executor, { allocations: params.allocations, strictFunding: params.strictFunding, kind: "debt", accountId: state.debt.id, oldPaid: state.debt.paidAmount, newPaid: paid, eventId: event.eventId, eventDate: event.eventDate, description: event.description });
  if (params.postRelease) await params.postRelease("debt",state.debt.id,released);
  else await postReleasedNonCashRefunds(executor, { storeId, userId, kind: "debt", released, description: event.description, relatedParty: sale.customerName, entryDate: event.eventDate });
  if (debtCut) {
    await executor.update(schema.debts).set({ totalAmount: String(total), paidAmount: String(paid), remainingAmount: String(total - paid), status: total === paid ? "paid" : "active", updatedAt: new Date() }).where(and(eq(schema.debts.id, state.debt.id), eq(schema.debts.storeId, storeId)));
    await executor.insert(schema.debtTransactions).values({ id: `dtx-${nanoid(10)}`, debtId: state.debt.id, type: "adjustment", amount: String(-debtCut), description: event.description, transactionDate: event.eventDate, saleId: sale.id, notes: event.notes });
  }
  const cash = !sale.paymentMethod || sale.paymentMethod === "cash";
  return { cashOut: released.cashNumber + (cash ? upfrontRefund : 0), nonCashRefund: cash ? 0 : upfrontRefund };
}
