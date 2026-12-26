import { refundAllocations } from "../shared/refundAllocation";
import { postStockWriterMovement } from "./v4stockWriter";
import { db, schema } from "./db";
import { eq, desc, and, inArray } from "drizzle-orm";
import { nanoid } from "nanoid";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { isCanonicalBusinessDate } from "../shared/businessDate";
import { router, protectedProcedure } from "./trpc";
import { requireAnyPermission, requirePermission } from "./permissionMiddleware";
import { addJournalEntry, requireCashTransaction, assertSalesTillOpen } from "./financePostingService";
import { assertAccountingPeriodOpen } from "./accountingPeriodGuard";
import { assertSaleHistoryWritable } from "./accountingHistoryGuard";
import { lockStoreFinance } from "./storeFinanceLock";
import { assertImeisAvailable, normalizeImei } from "./imeiGuard";
import { calculateSaleInventoryDecision } from "./saleInventory";
import { replacementInventoryConditions } from "./replacementInventory";
import { increasePartialSaleCharge, type PartialSaleState } from "./partialSaleSettlement";
import { postNonCashRefund, postReleasedNonCashRefunds, releasePaidExcess } from "./paidExcessRefund";
import { assertSaleDebtProfileLink, assertCustomerProfileWritable } from "./customerSaleIdentity";
import { hasRemainingDeliveryQuantity } from "./deliveryCount";

import { reverseSaleLoyalty } from "./customerLoyalty";

import { calculateReturnEligibility, type RefundHistory } from "../shared/returnEligibility";
import { loadReturnHistory, validateReturnSettlement, decreaseReturnPartialCharge } from "./returnFinancialState";
import { applyWarrantyRefundCap, loadWarrantyRefundHistory } from "./warrantyRefund";
import { installmentDueDate } from "../shared/installmentDueDate";
import { operationRequestId, withOperation } from "./operationReceipt";
import { captureReturnPosting, saveReturnPosting, reversePostedReturn } from "./rem24returnReversal";
import { returnPostings } from "../drizzle/rem24return";
import { bankDocumentSelection } from "../shared/v4bankSelection";
import { withV5BankOperation, prepareV5BankDocument } from "./v5bankDocument";
import { postV6CReturnRefund, reverseV6CReturnBank, type V6CReturnSelection } from "./v6CReturnBank";
import { v2Enabled } from "./v2Gate";

type Executor = any;

function refundEligibility(history: RefundHistory, itemId: string, quantity: number) {
  try { return calculateReturnEligibility(history, itemId, quantity); }
  catch (error) { throw new TRPCError({ code: "CONFLICT", message: error instanceof Error ? error.message : "تعذرت تسوية المرتجع بأمان" }); }
}

/**
 * RET-02: the till, journal, debt and installment ledgers reverse IQD only (USD
 * sales are disabled and no USD settlement exists), so a non-zero USD refund or
 * USD exchange difference would be stored without ever being paid or reversed.
 * It is refused explicitly before any write instead.
 */
const USD_REFUND_UNSUPPORTED = "رد المبالغ بالدولار غير مدعوم حالياً؛ أدخل مبلغ المرتجع بالدينار العراقي فقط (الدولار يجب أن يكون صفراً)";
function assertNoUsdAmount(amount: number | null | undefined, message = USD_REFUND_UNSUPPORTED) {
  if (Number(amount || 0) !== 0) throw new TRPCError({ code: "BAD_REQUEST", message });
}

async function getSaleItemContext(executor: Executor, storeId: string, saleId: string, saleItemId: string) {
  const [sale] = await executor.select().from(schema.sales)
    .where(and(eq(schema.sales.id, saleId), eq(schema.sales.storeId, storeId))).limit(1).for("update");
  if (!sale) throw new TRPCError({ code: "NOT_FOUND", message: "الفاتورة غير موجودة في متجرك" });
  assertCustomerProfileWritable(sale);
  if (sale.status === "voided") throw new TRPCError({ code: "BAD_REQUEST", message: "الفاتورة ملغاة؛ لا يمكن إرجاع أو استبدال أصنافها" });
  const [saleItem] = await executor.select().from(schema.saleItems)
    .where(and(eq(schema.saleItems.id, saleItemId), eq(schema.saleItems.saleId, saleId), eq(schema.saleItems.storeId, storeId))).limit(1).for("update");
  if (!saleItem || saleItem.status === "returned") {
    throw new TRPCError({ code: "BAD_REQUEST", message: "العنصر غير قابل للإرجاع" });
  }
  return { sale, saleItem };
}

export async function restoreInventoryForSaleItem(executor: Executor, params: { saleItem: any; storeId: string; userId: string; quantity: number; referenceId: string; referenceType: "return" | "exchange"; movementDate: string; notes: string; }) {
  const { saleItem, storeId, userId, quantity, referenceId, referenceType, movementDate, notes } = params;
  const [inventoryItem] = await executor.select().from(schema.inventory)
    .where(and(eq(schema.inventory.id, saleItem.inventoryId), eq(schema.inventory.storeId, storeId))).limit(1).for("update");
  if (!inventoryItem) throw new TRPCError({ code: "NOT_FOUND", message: "عنصر المخزون المرتبط غير موجود في متجرك" });

  // The stock record, not the sale line snapshot, decides serialized vs quantity restoration.
  if (((inventoryItem.productType || saleItem.productType) === "phone" || !!inventoryItem.imei)) {
    // A sold device can be bought again (PUR-10), so putting the old row back in stock must not create a second active identity.
    const returnedImei = normalizeImei(inventoryItem.imei);
    if (returnedImei) await assertImeisAvailable(executor, storeId, [returnedImei], { excludeInventoryId: inventoryItem.id, excludePurchaseId: inventoryItem.purchaseId || undefined });
    await executor.update(schema.inventory).set({ status: "in_stock", saleId: null, itemStatus: "in_stock" })
      .where(and(eq(schema.inventory.id, saleItem.inventoryId), eq(schema.inventory.storeId, storeId)));
    if (inventoryItem.purchaseId) {
      await executor.update(schema.supplierPurchases).set({ status: "in_stock" })
        .where(and(eq(schema.supplierPurchases.id, inventoryItem.purchaseId), eq(schema.supplierPurchases.storeId, storeId)));
    }
  } else {
    await executor.update(schema.inventory).set({
      quantity: (inventoryItem.quantity || 0) + quantity,
      status: "in_stock",
    }).where(and(eq(schema.inventory.id, saleItem.inventoryId), eq(schema.inventory.storeId, storeId)));
  }

  await postStockWriterMovement(executor, { actor: {storeId,userId}, item: inventoryItem, quantityBefore: inventoryItem.productType === "phone" || inventoryItem.imei ? 0 : Number(inventoryItem.quantity || 0), quantityAfter: inventoryItem.productType === "phone" || inventoryItem.imei ? quantity : Number(inventoryItem.quantity || 0) + quantity, unitCostDinar: Number(saleItem.purchaseCostDinar ?? inventoryItem.totalCostDinar ?? inventoryItem.purchasePriceDinar ?? 0), movement: {
    id: nanoid(), storeId, inventoryItemId: saleItem.inventoryId, movementType: "in", quantity,
    productName: saleItem.name || saleItem.model || "منتج", productType: saleItem.productType || "phone", imei: saleItem.imei,
    source: referenceType, destination: "inventory", referenceType, referenceId, performedBy: userId, notes, movementDate,
  } });
}

async function applyReturnFinancialEffects(executor: Executor, params: { sale: any; amount: number; returnId: string; storeId: string; userId: string; returnDate: string; customerName: string; isWholeSale: boolean; partialState?: PartialSaleState; bankSelection: V6CReturnSelection; }) {
  const { sale, amount, returnId, storeId, userId, returnDate, customerName, isWholeSale } = params;
  const {bank, refundAllocations: allocations, requestId, user} = params.bankSelection;
  const strictFunding=v2Enabled(storeId,'bank');
  if(allocations && (!strictFunding || !requestId || !['credit','partial','installment'].includes(sale.saleType)))
    throw new TRPCError({code:'BAD_REQUEST',message:'التوزيع يخص فائض إيصالات الدين أو القسط فقط ويتطلب مرجع طلب ثابتاً'});
  const accounts=[...(bank?[bank]:[]),...(allocations??[]).flatMap(r=>r.bank?[r.bank]:[])];
  for(const selected of accounts.sort((a,b)=>a.accountId<b.accountId?-1:a.accountId>b.accountId?1:0))
    await prepareV5BankDocument(executor,user,{bank:selected,requestId,currency:'IQD',paymentMethod:'electronic'});
  const refund = (value: number) => postV6CReturnRefund(executor,schema,{storeId,userId,amountIQD:value,description:`مرتجع فاتورة ${sale.invoiceNumber} — ${returnId}`,referenceType:"sale",referenceId:sale.id,relatedParty:customerName,entryDate:returnDate},params.bankSelection,sale.paymentMethod,[sale.id]);
  const releasedRefund = async (kind: "debt" | "installment", accountId:string, released: Awaited<ReturnType<typeof releasePaidExcess>>) => {
    if(!v2Enabled(storeId,"bank") && !params.bankSelection.bank) return postReleasedNonCashRefunds(executor,{storeId,userId,kind,released,description:`مرتجع فاتورة ${sale.invoiceNumber} — ${returnId}`,relatedParty:customerName,entryDate:returnDate});
    if(!released.nonCash.length) return;
    const table = kind === "debt" ? schema.debtPayments : schema.installmentPayments;
    const rows = await executor.select().from(table).where(eq(kind === "debt" ? schema.debtPayments.debtId : schema.installmentPayments.installmentId,accountId)).for("update");
    for (const part of released.nonCash) await postV6CReturnRefund(executor,schema,{storeId,userId,amountIQD:Number(part.minor)/100,description:`مرتجع فاتورة ${sale.invoiceNumber} — ${returnId}`,referenceType:kind === "debt" ? "debt_payment" : "installment_payment",referenceId:part.receiptId,relatedParty:customerName,entryDate:returnDate},{...params.bankSelection,bank:part.bank ?? bank},part.method,rows.map((r:any)=>r.id));
  };
  let cashRefund = sale.saleType === "cash" && (!sale.paymentMethod || sale.paymentMethod === "cash") ? amount : 0;
  // RET-03: a cash-type sale paid by transfer/card is refunded on that channel, never from the till.
  if (sale.saleType === "cash" && sale.paymentMethod && sale.paymentMethod !== "cash" && amount > 0) {
    await refund(amount);
  }

  if (sale.saleType === "credit" && sale.linkedDebtId) {
    const [debt] = await executor.select().from(schema.debts)
      .where(and(eq(schema.debts.id, sale.linkedDebtId), eq(schema.debts.storeId, storeId))).limit(1).for("update");
    if (!debt) throw new TRPCError({ code: "BAD_REQUEST", message: "سجل الدين المرتبط غير موجود" });
    assertSaleDebtProfileLink(sale, debt);
    const oldTotal = Number(debt.totalAmount) || 0;
    const oldPaid = Number(debt.paidAmount) || 0;
    const newTotal = Math.max(0, oldTotal - amount);
    const newPaid = Math.min(oldPaid, newTotal);
    const newRemaining = Math.max(0, newTotal - newPaid);
    const released = await releasePaidExcess(executor, { allocations, strictFunding, kind: "debt", accountId: debt.id, oldPaid: debt.paidAmount, newPaid, eventId: returnId, eventDate: returnDate, description: `مرتجع فاتورة ${sale.invoiceNumber}` });
    cashRefund += released.cashNumber;
    await releasedRefund("debt",debt.id,released);
    await executor.update(schema.debts).set({ totalAmount: String(newTotal), paidAmount: String(newPaid), remainingAmount: String(newRemaining), status: newRemaining === 0 ? "paid" : "active", updatedAt: new Date() })
      .where(and(eq(schema.debts.id, debt.id), eq(schema.debts.storeId, storeId)));
    await executor.insert(schema.debtTransactions).values({
      id: `dtx-${nanoid(10)}`, debtId: debt.id, type: "adjustment", amount: String(-amount), description: `تسوية مرتجع فاتورة ${sale.invoiceNumber}`,
      transactionDate: returnDate, saleId: sale.id, notes: `مرجع المرتجع: ${returnId}`,
    });
  }

  if (sale.saleType === "partial") {
    const settled = await decreaseReturnPartialCharge(executor, {
      sale, storeId, userId, amount, state: params.partialState, allocations, strictFunding, postRelease:releasedRefund,
      event: { eventId: returnId, eventDate: returnDate, description: `تسوية مرتجع فاتورة ${sale.invoiceNumber}`, notes: `مرجع المرتجع: ${returnId}` },
    });
    cashRefund += settled.cashOut;
    if (settled.nonCashRefund > 0) await refund(settled.nonCashRefund);
  }
  if (sale.saleType === "installment" && sale.linkedInstallmentId) {
    const [installment] = await executor.select().from(schema.installments)
      .where(and(eq(schema.installments.id, sale.linkedInstallmentId), eq(schema.installments.storeId, storeId))).limit(1).for("update");
    if (!installment) throw new TRPCError({ code: "BAD_REQUEST", message: "عقد الأقساط المرتبط غير موجود" });
    const oldTotal = Number(installment.totalPrice) || 0;
    const oldPaid = Number(installment.paidAmount) || 0;
    const newTotal = Math.max(0, oldTotal - amount);
    const newPaid = Math.min(oldPaid, newTotal);
    const newRemaining = Math.max(0, newTotal - newPaid);
    const released = await releasePaidExcess(executor, { allocations, strictFunding, kind: "installment", accountId: installment.id, oldPaid: installment.paidAmount, newPaid, eventId: returnId, eventDate: returnDate, description: `مرتجع فاتورة ${sale.invoiceNumber}` });
    cashRefund += released.cashNumber;
    await releasedRefund("installment",installment.id,released);
    await executor.update(schema.installments).set({
      totalPrice: String(newTotal), paidAmount: String(newPaid), remainingAmount: String(newRemaining),
      status: newTotal === 0 ? "cancelled" : newRemaining === 0 ? "completed" : "active", updatedAt: new Date(),
      nextPaymentDate: newRemaining === 0 ? null : installment.nextPaymentDate,
      notes: `${installment.notes || ""}\nتسوية مرتجع ${returnId}`.trim(),
    }).where(and(eq(schema.installments.id, installment.id), eq(schema.installments.storeId, storeId)));
    await executor.insert(schema.installmentTransactions).values({
      id: `itx-${nanoid(10)}`, installmentId: installment.id, type: "return", amount: String(-amount),
      transactionDate: returnDate, saleId: sale.id, returnId, notes: `تسوية مرتجع فاتورة ${sale.invoiceNumber}`,
    });
  }

  if (sale.saleType === "delivery" && sale.deliveryCompanyId) {
    const [company] = await executor.select().from(schema.deliveryCompanies)
      .where(and(eq(schema.deliveryCompanies.id, sale.deliveryCompanyId), eq(schema.deliveryCompanies.storeId, storeId))).limit(1).for("update");
    if (!company) throw new TRPCError({ code: "BAD_REQUEST", message: "شركة التوصيل المرتبطة غير موجودة" });
    const pending = company.pendingBalanceDinar || 0;
    // Settlements are aggregate, not allocated to this invoice. Reverse its
    // exact obligation as company credit; never invent a customer cash payout.
    const receivableReduction = amount;
    await executor.update(schema.deliveryCompanies).set({
      pendingBalanceDinar: pending - receivableReduction,
      totalDeliveries: isWholeSale ? Math.max(0, (company.totalDeliveries || 0) - 1) : company.totalDeliveries,
      updatedAt: new Date(),
    }).where(and(eq(schema.deliveryCompanies.id, company.id), eq(schema.deliveryCompanies.storeId, storeId)));
    await executor.insert(schema.deliveryTransactions).values({
      id: nanoid(), storeId, deliveryCompanyId: company.id, saleId: sale.id, transactionType: "return", amountDinar: -receivableReduction,
      transactionDate: returnDate, notes: `مرتجع فاتورة ${sale.invoiceNumber} — مرجع ${returnId}`,
    });
  }

  if (sale.saleType === "partial" && cashRefund > 0) await assertSalesTillOpen(storeId, executor);
  const cash = cashRefund > 0 ? await requireCashTransaction({
    closedMessage: "القاصة مغلقة: افتح جلسة القاصة لرد مبلغ المرتجع نقداً",
    storeId, userId, transactionType: "return_refund", direction: "out", amountIQD: cashRefund,
    description: `رد مبلغ مرتجع فاتورة #${sale.invoiceNumber} — ${customerName}`,
    referenceType: "return", referenceId: returnId, executor,
  }) : null;
  const journal = await addJournalEntry({
    storeId, userId, entryType: "sale_return", description: `مرتجع فاتورة #${sale.invoiceNumber} — ${customerName}`,
    creditAmountIQD: amount, referenceType: "return", referenceId: returnId, relatedParty: customerName, entryDate: returnDate, executor,
  });
  if (bank && (!params.bankSelection.bankRefundJournalIds.length || (allocations && !params.bankSelection.bankRefundLinks?.some(link=>link.referenceType==="sale")))) throw new TRPCError({code:"BAD_REQUEST",message:"لا توجد دفعة إلكترونية قابلة للرد بهذا الحساب"});
  return { cashTransactionId: cash?.id || null, journalEntryId: journal.id, cashRefund, ...(v2Enabled(storeId,"bank") ? { bankRefundJournalIds: params.bankSelection.bankRefundJournalIds, bankRefundLinks: params.bankSelection.bankRefundLinks || [] } : {}) };
}

async function applyExchangePriceDifference(executor: Executor, params: { sale: any; amount: number; exchangeId: string; storeId: string; userId: string; exchangeDate: string; partialState?: PartialSaleState; }) {
  const { sale, amount, exchangeId, storeId, userId, exchangeDate } = params;
  if (amount === 0) return { cashTransactionId: null, journalEntryId: null };
  let cashAmount = sale.saleType === "cash" && (!sale.paymentMethod || sale.paymentMethod === "cash") ? amount : 0;
  // RET-03: a price drop on a transfer/card sale is refunded on that channel, not from the till.
  if (sale.saleType === "cash" && sale.paymentMethod && sale.paymentMethod !== "cash" && amount < 0) {
    await postNonCashRefund(executor, { storeId, userId, amountIQD: -amount, description: `فرق استبدال فاتورة ${sale.invoiceNumber} — ${exchangeId}`, referenceType: "sale", referenceId: sale.id, relatedParty: sale.customerName, entryDate: exchangeDate });
  }

  if (sale.saleType === "credit" && sale.linkedDebtId) {
    const [debt] = await executor.select().from(schema.debts).where(and(eq(schema.debts.id, sale.linkedDebtId), eq(schema.debts.storeId, storeId))).limit(1).for("update");
    if (!debt) throw new TRPCError({ code: "BAD_REQUEST", message: "سجل الدين المرتبط غير موجود" });
    assertSaleDebtProfileLink(sale, debt);
    const oldTotal = Number(debt.totalAmount) || 0;
    const oldPaid = Number(debt.paidAmount) || 0;
    const newTotal = Math.max(0, oldTotal + amount);
    const newPaid = Math.min(oldPaid, newTotal);
    const newRemaining = Math.max(0, newTotal - newPaid);
    // Paid money above the reduced total goes BACK to the customer (cash OUT).
    const released = await releasePaidExcess(executor, { kind: "debt", accountId: debt.id, oldPaid: debt.paidAmount, newPaid, eventId: exchangeId, eventDate: exchangeDate, description: `فرق استبدال فاتورة ${sale.invoiceNumber}` });
    cashAmount -= released.cashNumber;
    await postReleasedNonCashRefunds(executor, { storeId, userId, kind: "debt", released, description: `فرق استبدال فاتورة ${sale.invoiceNumber} — ${exchangeId}`, relatedParty: sale.customerName, entryDate: exchangeDate });
    await executor.update(schema.debts).set({ totalAmount: String(newTotal), paidAmount: String(newPaid), remainingAmount: String(newRemaining), status: newRemaining === 0 ? "paid" : "active", updatedAt: new Date() }).where(and(eq(schema.debts.id, debt.id), eq(schema.debts.storeId, storeId)));
    await executor.insert(schema.debtTransactions).values({ id: `dtx-${nanoid(10)}`, debtId: debt.id, type: "adjustment", amount: String(amount), description: `فرق استبدال فاتورة ${sale.invoiceNumber}`, transactionDate: exchangeDate, saleId: sale.id, notes: `مرجع الاستبدال: ${exchangeId}` });
  }

  if (sale.saleType === "partial") {
    const event = { eventId: exchangeId, eventDate: exchangeDate, description: `فرق استبدال فاتورة ${sale.invoiceNumber}`, notes: `مرجع الاستبدال: ${exchangeId}` };
    if (amount > 0) {
      await increasePartialSaleCharge(executor, { sale, storeId, amount, event });
    } else {
      const settled = await decreaseReturnPartialCharge(executor, { sale, storeId, userId, amount: -amount, event, state: params.partialState });
      cashAmount -= settled.cashOut;
      if (settled.nonCashRefund > 0) await postNonCashRefund(executor, { storeId, userId, amountIQD: settled.nonCashRefund, description: `فرق استبدال فاتورة ${sale.invoiceNumber} — ${exchangeId}`, referenceType: "sale", referenceId: sale.id, relatedParty: sale.customerName, entryDate: exchangeDate });
    }
  }
  if (sale.saleType === "installment" && sale.linkedInstallmentId) {
    const [installment] = await executor.select().from(schema.installments).where(and(eq(schema.installments.id, sale.linkedInstallmentId), eq(schema.installments.storeId, storeId))).limit(1).for("update");
    if (!installment) throw new TRPCError({ code: "BAD_REQUEST", message: "عقد الأقساط المرتبط غير موجود" });
    const oldTotal = Number(installment.totalPrice) || 0;
    const oldPaid = Number(installment.paidAmount) || 0;
    const newTotal = Math.max(0, oldTotal + amount);
    const newPaid = Math.min(oldPaid, newTotal);
    const newRemaining = Math.max(0, newTotal - newPaid);
    const released = await releasePaidExcess(executor, { kind: "installment", accountId: installment.id, oldPaid: installment.paidAmount, newPaid, eventId: exchangeId, eventDate: exchangeDate, description: `فرق استبدال فاتورة ${sale.invoiceNumber}` });
    cashAmount -= released.cashNumber;
    await postReleasedNonCashRefunds(executor, { storeId, userId, kind: "installment", released, description: `فرق استبدال فاتورة ${sale.invoiceNumber} — ${exchangeId}`, relatedParty: sale.customerName, entryDate: exchangeDate });
    await executor.update(schema.installments).set({ totalPrice: String(newTotal), paidAmount: String(newPaid), remainingAmount: String(newRemaining), status: newTotal === 0 ? "cancelled" : newRemaining === 0 ? "completed" : "active", nextPaymentDate: newRemaining === 0 ? null : installment.nextPaymentDate || installmentDueDate(exchangeDate, 1), updatedAt: new Date(), notes: `${installment.notes || ""}\nفرق استبدال ${exchangeId}`.trim() }).where(and(eq(schema.installments.id, installment.id), eq(schema.installments.storeId, storeId)));
    await executor.insert(schema.installmentTransactions).values({
      id: `itx-${nanoid(10)}`, installmentId: installment.id, type: "exchange", amount: String(amount),
      transactionDate: exchangeDate, saleId: sale.id, exchangeId, notes: `فرق استبدال فاتورة ${sale.invoiceNumber}`,
    });
  }

  if (sale.saleType === "delivery" && sale.deliveryCompanyId) {
    const [company] = await executor.select().from(schema.deliveryCompanies).where(and(eq(schema.deliveryCompanies.id, sale.deliveryCompanyId), eq(schema.deliveryCompanies.storeId, storeId))).limit(1).for("update");
    if (!company) throw new TRPCError({ code: "BAD_REQUEST", message: "شركة التوصيل المرتبطة غير موجودة" });
    const pending = company.pendingBalanceDinar || 0;
    // Preserve the full signed company obligation even after settlements.
    const newPending = pending + amount;
    await executor.update(schema.deliveryCompanies).set({ pendingBalanceDinar: newPending, updatedAt: new Date() }).where(and(eq(schema.deliveryCompanies.id, company.id), eq(schema.deliveryCompanies.storeId, storeId)));
    await executor.insert(schema.deliveryTransactions).values({ id: nanoid(), storeId, deliveryCompanyId: company.id, saleId: sale.id, transactionType: "adjustment", amountDinar: amount, transactionDate: exchangeDate, notes: `فرق استبدال فاتورة ${sale.invoiceNumber} — مرجع ${exchangeId}` });
  }

  if (sale.saleType === "partial" && cashAmount !== 0) await assertSalesTillOpen(storeId, executor);
  const cash = cashAmount !== 0 ? await requireCashTransaction({ closedMessage: "القاصة مغلقة: افتح جلسة القاصة لتسجيل فرق الاستبدال نقداً", storeId, userId, transactionType: "exchange_adjustment", direction: cashAmount > 0 ? "in" : "out", amountIQD: Math.abs(cashAmount), description: `فرق استبدال فاتورة #${sale.invoiceNumber} — ${sale.customerName}`, referenceType: "exchange", referenceId: exchangeId, executor }) : null;
  // exchange_adjustment is a financial adjustment, not a money receipt in
  // daily reports. Persist electronic top-ups separately on the sale channel.
  if (sale.saleType === "cash" && sale.paymentMethod && sale.paymentMethod !== "cash" && amount > 0) {
    await addJournalEntry({ storeId, userId, entryType: "sale_down_payment", debitAmountIQD: amount, referenceType: "sale", referenceId: sale.id, description: `تحصيل فرق استبدال ${sale.invoiceNumber} — ${exchangeId}`, relatedParty: sale.customerName, entryDate: exchangeDate, executor });
  }
  const journal = await addJournalEntry({ storeId, userId, entryType: "exchange_adjustment", description: `فرق استبدال فاتورة #${sale.invoiceNumber} — ${sale.customerName}`, debitAmountIQD: amount > 0 ? amount : 0, creditAmountIQD: amount < 0 ? Math.abs(amount) : 0, referenceType: "exchange", referenceId: exchangeId, relatedParty: sale.customerName, entryDate: exchangeDate, executor });
  return { cashTransactionId: cash?.id || null, journalEntryId: journal.id };
}

async function reverseReturnBenefits(executor: Executor, params: { sale: any; saleItem: any; returnId: string; storeId: string; userId: string; refundAmount: number; fullyReturned: boolean; cumulativeRefunded: number; invoiceFullyReturned: boolean; }) {
  const { sale, saleItem, returnId, storeId, userId, refundAmount, fullyReturned, cumulativeRefunded, invoiceFullyReturned } = params;
  if (fullyReturned) {
    await executor.update(schema.warranties).set({ status: "voided", updatedAt: new Date() })
      .where(and(eq(schema.warranties.storeId, storeId), eq(schema.warranties.saleId, sale.id), eq(schema.warranties.saleItemId, saleItem.id), eq(schema.warranties.status, "active")));
  }
  if (refundAmount <= 0) return;
  await reverseSaleLoyalty(executor, { storeId, userId }, sale, {
    reason: "return", id: returnId, cumulativeRefunded, full: invoiceFullyReturned,
  });
}

async function finalizeReturn(executor: Executor, params: { returnId: string; storeId: string; userId: string; bankSelection:V6CReturnSelection; }) {
  const [returnRecord] = await executor.select().from(schema.returns)
    .where(and(eq(schema.returns.id, params.returnId), eq(schema.returns.storeId, params.storeId))).limit(1).for("update");
  if (!returnRecord) throw new TRPCError({ code: "NOT_FOUND", message: "سجل المرتجع غير موجود" });
  if (returnRecord.status === "completed") return returnRecord;
  if (returnRecord.status === "reversed") throw new TRPCError({ code: "CONFLICT", message: "المرتجع معكوس؛ لا يمكن اعتماده مجدداً" });
  await assertAccountingPeriodOpen({ storeId: params.storeId, effectiveDate: returnRecord.returnDate, executor });
  const { sale, saleItem } = await getSaleItemContext(executor, params.storeId, returnRecord.saleId, returnRecord.saleItemId);
  await assertSaleHistoryWritable({ storeId: params.storeId, saleDate: sale.saleDate, effectiveDate: returnRecord.returnDate, executor });
  const quantity = returnRecord.quantity || 1;
  const priorReturns = await executor.select().from(schema.returns).where(and(
    eq(schema.returns.saleItemId, saleItem.id), eq(schema.returns.storeId, params.storeId), eq(schema.returns.status, "completed"),
  )).for("update");
  const historicalReturnedQuantity = priorReturns.reduce((sum: number, row: any) => sum + (row.quantity || 0), 0);
  const returnedQuantity = Math.max(saleItem.returnedQuantity || 0, historicalReturnedQuantity);
  if (quantity <= 0 || returnedQuantity + quantity > (saleItem.quantity || 1)) throw new TRPCError({ code: "BAD_REQUEST", message: "كمية المرتجع تتجاوز الكمية المباعة" });
  const maximumRefund = (saleItem.priceDinar || 0) * quantity;
  if ((returnRecord.refundAmountDinar || 0) < 0 || (returnRecord.refundAmountDinar || 0) > maximumRefund) throw new TRPCError({ code: "BAD_REQUEST", message: "مبلغ المرتجع غير صالح" });
  assertNoUsdAmount(returnRecord.refundAmountUSD);
  const history = await loadReturnHistory(executor, sale, params.storeId);
  const baseEligibility = refundEligibility(history, saleItem.id, quantity);
  const partialState = await validateReturnSettlement(executor, sale, params.storeId, baseEligibility.invoiceRemaining, history);
  const eligibility = applyWarrantyRefundCap(baseEligibility, await loadWarrantyRefundHistory(executor, params.storeId, sale.id), saleItem.id, history);
  const invoiceItems = history.items;
  const exchanged = history.exchanges;
  const exchangedIds = new Set<string>(exchanged.map((row) => row.originalItemId));
  const billedItems = invoiceItems.filter((row: any) => !exchangedIds.has(row.id)).sort((a: any, b: any) => a.id.localeCompare(b.id));
  const completedRefunds = history.returns;
  const alreadyRefunded = eligibility.refunded;
  // Existing direct-return clients send gross unit prices. Keep that safe
  // compatibility: persist/post only the net capped amount, never the request.
  const refundAmount = Math.min(returnRecord.refundAmountDinar || eligibility.maximumRefund, eligibility.maximumRefund);
  if (!Number.isSafeInteger(refundAmount) || refundAmount < 0) throw new TRPCError({ code: "BAD_REQUEST", message: "مبلغ المرتجع غير صالح" });
  // Persist the EXACT resolved/clamped charge, including zero, before effects.
  // Otherwise a later return/void could reverse the same value twice.
  if (returnRecord.refundAmountDinar !== refundAmount) {
    await executor.update(schema.returns).set({ refundAmountDinar: refundAmount }).where(and(eq(schema.returns.id, returnRecord.id), eq(schema.returns.storeId, params.storeId)));
  }
  const fullyReturned = returnedQuantity + quantity === (saleItem.quantity || 1);
  // RET-13: the invoice counts as one delivery, so it is only "whole" once EVERY billed
  // (non-exchanged-out) line is fully returned, not when just this line is.
  const invoiceFullyReturned = billedItems.every((row: any) => row.id === saleItem.id
    ? fullyReturned
    : (row.returnedQuantity || 0) >= (row.quantity || 1) || row.status === "returned");
  // R5: older item snapshots may lag completed return history. Count only the
  // final outstanding unit; never infer delivery completion from refund money.
  const deliveryFullyReturned = sale.saleType === "delivery"
    ? !hasRemainingDeliveryQuantity(
      billedItems.map((row: any) => row.id === saleItem.id ? { ...row, returnedQuantity: returnedQuantity + quantity } : row),
      completedRefunds,
      exchangedIds,
    ) : invoiceFullyReturned;

  const before = await captureReturnPosting(executor, sale, saleItem, params.storeId);
  await restoreInventoryForSaleItem(executor, { saleItem, storeId: params.storeId, userId: params.userId, quantity, referenceId: returnRecord.id, referenceType: "return", movementDate: returnRecord.returnDate, notes: `إرجاع من فاتورة #${sale.invoiceNumber}` });
  await executor.update(schema.saleItems).set({ returnedQuantity: returnedQuantity + quantity, status: fullyReturned ? "returned" : saleItem.status }).where(and(eq(schema.saleItems.id, saleItem.id), eq(schema.saleItems.storeId, params.storeId)));
  const effects = await applyReturnFinancialEffects(executor, { sale, amount: refundAmount, returnId: returnRecord.id, storeId: params.storeId, userId: params.userId, returnDate: returnRecord.returnDate, customerName: sale.customerName, isWholeSale: deliveryFullyReturned, partialState, bankSelection:params.bankSelection });
  await reverseReturnBenefits(executor, { sale, saleItem, returnId: returnRecord.id, storeId: params.storeId, userId: params.userId, refundAmount, fullyReturned, cumulativeRefunded: alreadyRefunded + refundAmount, invoiceFullyReturned });
  const after = await captureReturnPosting(executor, sale, saleItem, params.storeId);
  await saveReturnPosting(executor, { sale, item: saleItem, record: { ...returnRecord, quantity, refundAmountDinar: refundAmount }, before, after, effects, storeId: params.storeId, priorReturnIds: completedRefunds.map(row => (row as any).id), exchangeIds: exchanged.map(row => (row as any).id) });
  await executor.update(schema.returns).set({ status: "completed", updatedAt: new Date() }).where(and(eq(schema.returns.id, returnRecord.id), eq(schema.returns.storeId, params.storeId)));
  return { ...returnRecord, refundAmountDinar: refundAmount, status: "completed", effects };
}

export const returnsRouter = router({
  refundQuote: protectedProcedure.use(requireAnyPermission("returnsManage", "salesEdit")).input(z.object({ saleId: z.string(), saleItemId: z.string(), quantity: z.number().int().min(1) })).query(async ({ input, ctx }) => db.transaction(async tx => {
    await lockStoreFinance(ctx.user.storeId, tx);
    const { sale } = await getSaleItemContext(tx, ctx.user.storeId, input.saleId, input.saleItemId);
    const history = await loadReturnHistory(tx, sale, ctx.user.storeId);
    const baseEligibility = refundEligibility(history, input.saleItemId, input.quantity);
    const partialState = await validateReturnSettlement(tx, sale, ctx.user.storeId, baseEligibility.invoiceRemaining, history);
    const eligibility = applyWarrantyRefundCap(baseEligibility, await loadWarrantyRefundHistory(tx, ctx.user.storeId, sale.id), input.saleItemId, history);
    let maximumPayout = eligibility.maximumRefund;
    let accountRemaining=0;
    if (sale.saleType === "delivery") maximumPayout = 0;
    if (sale.saleType === "credit" || sale.saleType === "installment" || sale.saleType === "partial") {
      const table = sale.saleType === "installment" ? schema.installments : schema.debts;
      const accountId = sale.saleType === "installment" ? sale.linkedInstallmentId : sale.linkedDebtId;
      const [account] = await tx.select().from(table).where(and(eq(table.id, accountId), eq(table.storeId, ctx.user.storeId))).limit(1).for("update");
      const debtCut = partialState ? Math.min(partialState.owed, eligibility.maximumRefund) : eligibility.maximumRefund;
      accountRemaining=Number(account.remainingAmount);
      maximumPayout = eligibility.maximumRefund - debtCut + Math.max(0, debtCut - Number(account.remainingAmount));
    }
    let bankRefundEligible=false;
    if(v2Enabled(ctx.user.storeId,"bank") && maximumPayout>0) {
      bankRefundEligible=["cash","partial"].includes(sale.saleType) && !!sale.paymentMethod && sale.paymentMethod!=="cash";
      if(["credit","installment","partial"].includes(sale.saleType)) {
        const installment=sale.saleType === "installment",table=installment?schema.installmentPayments:schema.debtPayments;
        const rows=await tx.select().from(table).where(eq(installment?schema.installmentPayments.installmentId:schema.debtPayments.debtId,installment?sale.linkedInstallmentId:sale.linkedDebtId));
        bankRefundEligible ||= rows.some((p:any)=>p.paymentMethod && p.paymentMethod!=="cash" && Number(p.amount)>0);
      }
    }
    return { maximumRefund: eligibility.maximumRefund, maximumPayout, ...(v2Enabled(ctx.user.storeId,"bank") ? { bankRefundEligible, canSplitReceipts: ["credit","installment","partial"].includes(sale.saleType), debtLimit: Math.min(partialState?.owed ?? eligibility.maximumRefund, eligibility.maximumRefund), uncollected: Math.min(accountRemaining, eligibility.maximumRefund) } : {}), currency: "IQD" as const };
  })),
  list: protectedProcedure.use(requirePermission("returnsView")).query(({ ctx }) => db.select().from(schema.returns).where(eq(schema.returns.storeId, ctx.user.storeId)).orderBy(desc(schema.returns.createdAt))),
  listBySale: protectedProcedure.use(requirePermission("returnsView")).input(z.string()).query(({ input, ctx }) => db.select().from(schema.returns).where(and(eq(schema.returns.saleId, input), eq(schema.returns.storeId, ctx.user.storeId)))),
  saleSummaries: protectedProcedure.use(requirePermission("returnsView")).input(z.object({ saleIds: z.array(z.string()).max(500) })).query(({ input, ctx }) => {
    const saleIds = [...new Set(input.saleIds)];
    if (saleIds.length === 0) return [];
    return db.select({
      id: schema.sales.id,
      customerName: schema.sales.customerName,
      invoiceNumber: schema.sales.invoiceNumber,
    }).from(schema.sales).where(and(
      eq(schema.sales.storeId, ctx.user.storeId),
      inArray(schema.sales.id, saleIds),
    ));
  }),
  create: protectedProcedure.use(requirePermission("returnsManage")).input(z.object({ refundAllocations:refundAllocations.optional(), bank:bankDocumentSelection.optional(), requestId: operationRequestId.optional(), saleId: z.string(), saleItemId: z.string(), returnDate: z.string().refine(isCanonicalBusinessDate, "التاريخ غير صالح"), reason: z.string().optional(), refundAmountDinar: z.number().int().min(0).max(2_000_000_000).default(0), refundAmountUSD: z.number().min(0).default(0), quantity: z.number().int().min(1).default(1), notes: z.string().optional(), status: z.enum(["pending", "completed", "cancelled"]).default("completed") })).mutation(async ({ input, ctx }) => {
    assertNoUsdAmount(input.refundAmountUSD);
    return db.transaction(async (tx) => withV5BankOperation(tx, ctx.user, "returns.create", input, async () => {
      const id = nanoid();
      const { requestId: _requestId, bank: _bank, refundAllocations: _allocations, ...recordInput } = input;
      await lockStoreFinance(ctx.user.storeId, tx);
      await getSaleItemContext(tx, ctx.user.storeId, input.saleId, input.saleItemId);
      await tx.insert(schema.returns).values({
        id,
        storeId: ctx.user.storeId,
        ...recordInput,
        status: input.status === "completed" ? "pending" : input.status,
      });
      if((input.bank || input.refundAllocations) && input.status!=="completed") throw new TRPCError({code:"BAD_REQUEST",message:"اختر حساب الرد عند الاعتماد فقط"});
      if (input.status !== "completed") return { id, status: input.status };
      const finalized = await finalizeReturn(tx, { returnId: id, storeId: ctx.user.storeId, userId: ctx.user.userId, bankSelection:{user:ctx.user,bank:input.bank,refundAllocations:input.refundAllocations,requestId:input.requestId,bankRefundJournalIds:[],bankRefundLinks:[]} });
      return { id, status: finalized.status, effects: (finalized as any).effects };
    }));
  }),
  reversalHistory: protectedProcedure.use(requirePermission("returnsView")).query(async ({ ctx }) => {
    const rows = await db.select({ returnId: returnPostings.returnId, id: returnPostings.reversalId, reversalDate: returnPostings.reversalDate, reason: returnPostings.reversalReason, reversedBy: returnPostings.reversedBy }).from(returnPostings).where(eq(returnPostings.storeId, ctx.user.storeId));
    return rows.filter(row => row.id !== null);
  }),
  reverse: protectedProcedure.use(requirePermission("returnsManage")).use(requirePermission("accountingManage")).input(z.object({ requestId: operationRequestId.optional(), id: z.string(), reversalDate: z.string().refine(isCanonicalBusinessDate, "التاريخ غير صالح"), reason: z.string().trim().min(3).max(1000), confirmRefundRecovered: z.literal(true) })).mutation(async ({ input, ctx }) => db.transaction(async tx => withV5BankOperation(tx, ctx.user, "returns.reverse", input, async () => reverseV6CReturnBank(tx,schema,ctx.user,input,reversePostedReturn)))),
  updateStatus: protectedProcedure.use(requirePermission("returnsManage")).input(z.object({ refundAllocations:refundAllocations.optional(), bank:bankDocumentSelection.optional(), requestId: operationRequestId.optional(), id: z.string(), status: z.enum(["pending", "completed", "cancelled"]) })).mutation(async ({ input, ctx }) => db.transaction(async (tx) => withV5BankOperation(tx, ctx.user, "returns.updateStatus", input, async () => {
    await lockStoreFinance(ctx.user.storeId, tx);
    const [record] = await tx.select().from(schema.returns).where(and(eq(schema.returns.id, input.id), eq(schema.returns.storeId, ctx.user.storeId))).limit(1);
    if (!record) throw new TRPCError({ code: "NOT_FOUND", message: "سجل المرتجع غير موجود" });
    await tx.select({ id: schema.sales.id }).from(schema.sales).where(and(eq(schema.sales.id, record.saleId), eq(schema.sales.storeId, ctx.user.storeId))).limit(1).for("update");
    const [current] = await tx.select().from(schema.returns).where(and(eq(schema.returns.id, record.id), eq(schema.returns.storeId, ctx.user.storeId))).limit(1).for("update");
    if (!current) throw new TRPCError({ code: "NOT_FOUND", message: "سجل المرتجع غير موجود" });
    if (current.status === "reversed") throw new TRPCError({ code: "BAD_REQUEST", message: "المرتجع معكوس؛ لا يمكن تعديل تاريخه أو اعتماده مجدداً" });
    if (current.status === "completed" && input.status !== "completed") throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن إلغاء مرتجع مكتمل؛ أنشئ عملية عكس مستقلة" });
    if (input.status === "completed") { await finalizeReturn(tx, { returnId: record.id, storeId: ctx.user.storeId, userId: ctx.user.userId, bankSelection:{user:ctx.user,bank:input.bank,refundAllocations:input.refundAllocations,requestId:input.requestId,bankRefundJournalIds:[],bankRefundLinks:[]} }); return { success: true }; }
    if(input.bank || input.refundAllocations) throw new TRPCError({code:"BAD_REQUEST",message:"اختر حساب الرد عند الاعتماد فقط"});
    await tx.update(schema.returns).set({ status: input.status, updatedAt: new Date() }).where(and(eq(schema.returns.id, record.id), eq(schema.returns.storeId, ctx.user.storeId)));
    return { success: true };
  }))),
  delete: protectedProcedure.use(requirePermission("returnsManage")).input(z.string()).mutation(async ({ input, ctx }) => db.transaction(async (tx) => {
    await lockStoreFinance(ctx.user.storeId, tx);
    const [record] = await tx.select().from(schema.returns).where(and(eq(schema.returns.id, input), eq(schema.returns.storeId, ctx.user.storeId))).limit(1);
    if (!record) throw new TRPCError({ code: "NOT_FOUND", message: "سجل المرتجع غير موجود" });
    await tx.select({ id: schema.sales.id }).from(schema.sales).where(and(eq(schema.sales.id, record.saleId), eq(schema.sales.storeId, ctx.user.storeId))).limit(1).for("update");
    const [current] = await tx.select().from(schema.returns).where(and(eq(schema.returns.id, record.id), eq(schema.returns.storeId, ctx.user.storeId))).limit(1).for("update");
    if (!current) throw new TRPCError({ code: "NOT_FOUND", message: "سجل المرتجع غير موجود" });
    if (["completed", "reversed"].includes(current.status)) throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن حذف مرتجع مرحل أو معكوس؛ يجب حفظ السجل المالي" });
    await tx.delete(schema.returns).where(and(eq(schema.returns.id, record.id), eq(schema.returns.storeId, ctx.user.storeId)));
    return { success: true };
  })),
});

export const exchangesRouter = router({
  list: protectedProcedure.use(requireAnyPermission("returnsView", "salesView")).query(({ ctx }) => db.select().from(schema.exchanges).where(eq(schema.exchanges.storeId, ctx.user.storeId)).orderBy(desc(schema.exchanges.createdAt))),
  listBySale: protectedProcedure.use(requireAnyPermission("returnsView", "salesView")).input(z.string()).query(({ input, ctx }) => db.select().from(schema.exchanges).where(and(eq(schema.exchanges.saleId, input), eq(schema.exchanges.storeId, ctx.user.storeId)))),
  create: protectedProcedure.use(requirePermission("salesEdit")).input(z.object({ requestId: operationRequestId.optional(), saleId: z.string(), originalItemId: z.string(), newInventoryId: z.string(), exchangeDate: z.string().refine(isCanonicalBusinessDate, "التاريخ غير صالح"), reason: z.string().optional(), priceDifferenceDinar: z.number().int().min(-2_000_000_000).max(2_000_000_000), priceDifferenceUSD: z.number().default(0), notes: z.string().optional(), status: z.enum(["pending", "completed", "cancelled"]).default("completed") })).mutation(async ({ input, ctx }) => db.transaction(async (tx) => withOperation(tx, ctx.user, "exchanges.create", input, async () => {
    if (input.status !== "completed") throw new TRPCError({ code: "BAD_REQUEST", message: "الاستبدال يحفظ فقط بعد إكماله لضمان سلامة المخزون" });
    assertNoUsdAmount(input.priceDifferenceUSD, "فرق الاستبدال بالدولار غير مدعوم حالياً؛ أدخل الفرق بالدينار العراقي فقط (الدولار يجب أن يكون صفراً)");
    await lockStoreFinance(ctx.user.storeId, tx);
    await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: input.exchangeDate, executor: tx });
    const { sale, saleItem: original } = await getSaleItemContext(tx, ctx.user.storeId, input.saleId, input.originalItemId);
    await assertSaleHistoryWritable({ storeId: ctx.user.storeId, saleDate: sale.saleDate, effectiveDate: input.exchangeDate, executor: tx });
    if ((original.quantity || 1) !== 1) throw new TRPCError({ code: "BAD_REQUEST", message: "استبدال الأصناف الكمية يتم عبر مرتجع ثم بيع جديد" });
    const history = await loadReturnHistory(tx, sale, ctx.user.storeId);
    const baseEligibility = refundEligibility(history, original.id, 1);
    const eligibility = applyWarrantyRefundCap(baseEligibility, await loadWarrantyRefundHistory(tx, ctx.user.storeId, sale.id), original.id, history);
    if (input.priceDifferenceDinar < -eligibility.maximumRefund) throw new TRPCError({ code: "BAD_REQUEST", message: `فرق الاستبدال يتجاوز الحد الأقصى المستحق: ${eligibility.maximumRefund} IQD` });
    const replacementPrice = (original.priceDinar || 0) + input.priceDifferenceDinar;
    const newInvoiceTotal = eligibility.currentNet + input.priceDifferenceDinar;
    const newSubtotal = (sale.subtotalDinar ?? sale.totalPriceDinar ?? 0) + input.priceDifferenceDinar;
    if (![replacementPrice, newInvoiceTotal, newSubtotal].every(value => Number.isSafeInteger(value) && value >= 0 && value <= 2_000_000_000)) throw new TRPCError({ code: "BAD_REQUEST", message: "إجمالي الاستبدال يتجاوز الحد المالي" });
    const partialState = await validateReturnSettlement(tx, sale, ctx.user.storeId, baseEligibility.invoiceRemaining, history);
    const [replacement] = await tx.select().from(schema.inventory).where(and(eq(schema.inventory.id, input.newInventoryId), replacementInventoryConditions(ctx.user.storeId))).limit(1).for("update");
    if (!replacement) throw new TRPCError({ code: "BAD_REQUEST", message: "الصنف البديل غير متاح في مخزون متجرك" });
    let replacementDecision: ReturnType<typeof calculateSaleInventoryDecision>;
    try {
      replacementDecision = calculateSaleInventoryDecision(replacement, 1);
    } catch (error: any) {
      throw new TRPCError({ code: "CONFLICT", message: `${replacement.name}: ${error.message}` });
    }
    const id = nanoid();
    await restoreInventoryForSaleItem(tx, { saleItem: original, storeId: ctx.user.storeId, userId: ctx.user.userId, quantity: 1, referenceId: id, referenceType: "exchange", movementDate: input.exchangeDate, notes: `استبدال من فاتورة #${sale.invoiceNumber}` });
    // The original unit is back in stock: record it as returned so a later
    // invoice void does not restore it a second time.
    await tx.update(schema.saleItems).set({ status: "returned", returnedQuantity: original.quantity || 1 }).where(and(eq(schema.saleItems.id, original.id), eq(schema.saleItems.storeId, ctx.user.storeId)));
    const newItemId = nanoid();
    await tx.insert(schema.saleItems).values({ id: newItemId, userId: ctx.user.userId, storeId: ctx.user.storeId, saleId: sale.id, inventoryId: replacement.id, productType: replacement.productType || "phone", name: replacement.name || replacement.model || "", model: replacement.model, color: replacement.color, imei: replacement.imei, storage: replacement.storage, quantity: 1, priceDinar: replacementPrice, priceUSD: original.priceUSD || 0, purchaseCostDinar: replacement.totalCostDinar || replacement.purchasePriceDinar || 0 });
    await tx.update(schema.warranties).set({ saleItemId: newItemId, deviceName: replacement.name || replacement.model || "جهاز", deviceModel: replacement.model, deviceColor: replacement.color, deviceImei: replacement.imei, deviceStorage: replacement.storage, updatedAt: new Date() })
      .where(and(eq(schema.warranties.storeId, ctx.user.storeId), eq(schema.warranties.saleId, sale.id), eq(schema.warranties.saleItemId, original.id), eq(schema.warranties.status, "active")));
    let exchangeQuantityBefore = Number(replacement.quantity);
    if (replacementDecision.isSerialized) {
      await tx.update(schema.inventory).set({ status: "sold", saleId: sale.id, itemStatus: "sold" }).where(and(eq(schema.inventory.id, replacement.id), eq(schema.inventory.storeId, ctx.user.storeId)));
      if (replacement.purchaseId) {
        await tx.update(schema.supplierPurchases).set({ status: "sold" }).where(and(eq(schema.supplierPurchases.id, replacement.purchaseId), eq(schema.supplierPurchases.storeId, ctx.user.storeId)));
      }
    }
    else {
      // RET-05: the original unit may have just been restored into THIS very row
      // (same-stock exchange). Re-read the locked row and derive the new quantity
      // from it, never from the stale pre-restore snapshot, or one unit is lost.
      const [freshReplacement] = await tx.select().from(schema.inventory).where(and(eq(schema.inventory.id, replacement.id), eq(schema.inventory.storeId, ctx.user.storeId))).limit(1).for("update");
      let freshDecision: ReturnType<typeof calculateSaleInventoryDecision>;
      try {
        freshDecision = calculateSaleInventoryDecision(freshReplacement || replacement, 1);
      } catch (error: any) {
        throw new TRPCError({ code: "CONFLICT", message: `${replacement.name}: ${error.message}` });
      }
      exchangeQuantityBefore = Number((freshReplacement || replacement).quantity);
      await tx.update(schema.inventory).set({ quantity: freshDecision.remainingQuantity, status: freshDecision.nextStatus, saleId: null }).where(and(eq(schema.inventory.id, replacement.id), eq(schema.inventory.storeId, ctx.user.storeId)));
    }
    await postStockWriterMovement(tx, { actor: ctx.user, item: replacement, quantityBefore: exchangeQuantityBefore, quantityAfter: exchangeQuantityBefore - 1, movement: { id: nanoid(), storeId: ctx.user.storeId, inventoryItemId: replacement.id, movementType: "out", quantity: 1, productName: replacement.name || replacement.model || "منتج", productType: replacement.productType || "phone", imei: replacement.imei, source: "inventory", destination: "exchange_sale", referenceType: "exchange", referenceId: id, performedBy: ctx.user.userId, notes: `استبدال لفاتورة #${sale.invoiceNumber}`, movementDate: input.exchangeDate } });
    await tx.insert(schema.exchanges).values({ id, storeId: ctx.user.storeId, saleId: sale.id, originalItemId: original.id, newItemId, exchangeDate: input.exchangeDate, reason: input.reason || null, priceDifferenceDinar: input.priceDifferenceDinar, priceDifferenceUSD: input.priceDifferenceUSD, notes: input.notes || null, status: "completed" });
    await applyExchangePriceDifference(tx, { sale, amount: input.priceDifferenceDinar, exchangeId: id, storeId: ctx.user.storeId, userId: ctx.user.userId, exchangeDate: input.exchangeDate, partialState });
    await tx.update(schema.sales).set({
      totalPriceDinar: newInvoiceTotal,
      subtotalDinar: newSubtotal,
      invoiceNumber: sale.invoiceNumber?.startsWith("SN") ? `SE${sale.invoiceNumber.slice(2)}` : sale.invoiceNumber,
      updatedAt: new Date(),
    }).where(and(eq(schema.sales.id, sale.id), eq(schema.sales.storeId, ctx.user.storeId)));
    return { id, newItemId };
  }))),
  delete: protectedProcedure.use(requirePermission("salesDelete")).input(z.string()).mutation(async ({ input, ctx }) => {
    const [record] = await db.select().from(schema.exchanges).where(and(eq(schema.exchanges.id, input), eq(schema.exchanges.storeId, ctx.user.storeId))).limit(1);
    if (!record) throw new TRPCError({ code: "NOT_FOUND", message: "سجل الاستبدال غير موجود" });
    throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن حذف استبدال مكتمل؛ أنشئ عملية عكس مستقلة" });
  }),
});
