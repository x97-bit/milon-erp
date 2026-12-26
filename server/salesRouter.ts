import { v2Enabled } from "./v2Gate";
import { bankDocumentSelection } from "../shared/v4bankSelection";
import { prepareV5BankDocument, postV5BankDocument, withV5BankOperation } from "./v5bankDocument";
import { postStockWriterMovement } from "./v4stockWriter";
import { captureSaleBasis, captureSaleVoid } from "./v6ESaleEvidence";
import { z } from "zod";
import { createHash } from "node:crypto";
import { customerWorkflowEnabled } from "./customerWorkflow";
import { customerGuestSales } from "../drizzle/customerGuests";
import { readCustomerBalance } from "./customerBalance";
import { assertImeisAvailable, normalizeImei } from "./imeiGuard";
import { decreaseReturnPartialCharge } from "./returnFinancialState";
import { operationRequestId, withOperation } from "./operationReceipt";
import { saleCheckoutIdentityError, saleIntentFingerprint } from "../shared/saleCheckout";
import { db, schema } from "./db";
import { eq, ne, desc, asc, sql, and, count, gte, lte, lt, like, or, inArray, sum, countDistinct, isNotNull } from "drizzle-orm";
import { nanoid } from "nanoid";
import { TRPCError } from "@trpc/server";
import { router, protectedProcedure } from "./trpc";
import { userHasPermission, requirePermission } from "./permissionMiddleware";
import { createSaleSchema, updateSaleSchema, saleItemSchema, saleItemUpdateSchema, warrantyPeriodToDays } from "./schemas";
import { auditSaleCreate, auditSaleDelete, auditSaleBulkDelete, auditSaleItemUpdate, auditSaleItemDelete } from "./middleware/auditTrail";
import { bulkOperationRateLimit } from "./middleware/trpcRateLimit";
import { addCashTransaction, addJournalEntry, assertSalesTillOpen, requireCashTransaction } from "./financePostingService";
import { employeeSaleDateError, paymentReferenceError } from "../shared/saleRules";
import { rawReturnOnPostedSale, rawSaleItemNotExchangedOut, saleItemNotExchangedOut, saleDiscountFactor } from "./accountingFragments";
import { postInstallmentReceipt } from "./installmentsInlineRouter";
import { loadPartialSaleSummaries, runPartialSaleTransaction } from "./partialSaleSettlement";
import { postNonCashRefund, postReleasedNonCashRefunds, releasePaidExcess } from "./paidExcessRefund";
import { assertAccountingPeriodOpen, parseCanonicalBusinessDate } from "./accountingPeriodGuard";
import { assertSaleHistoryWritable } from "./accountingHistoryGuard";
import { loadHistoricalProducts, loadHistoricalProductTotals } from "./historicalProductReport";
import { lockStoreFinance } from "./storeFinanceLock";
import { resolveOperationalAttribution } from "./operationalAttribution";
import { calculateSaleInventoryDecision } from "./saleInventory";
import { saleStockDecision, issueSaleStock, saleVoidStockPlan } from "./rem24inventorySale";
import { lockSalesInvoiceSequence, nextSalesInvoiceNumber } from "./salesInvoiceSequence";
import { businessDate, addBusinessDays, businessDayStartUtc, businessDayEndUtcExclusive, isCanonicalBusinessDate } from "../shared/businessDate";
import { applyWarrantyRefundCap, loadWarrantyRefundHistory } from "./warrantyRefund";
import { reserveWarrantyNumbers } from "./warrantySequence";
import { readSalesRegisterPage1218, salesRegisterInputSchema1218 } from "./salesRegisterQuery1218";
import { hasRemainingDeliveryQuantity } from "./deliveryCount";
import { installmentDueDate } from "../shared/installmentDueDate";
import { assertCustomerSaleRollout, assertProfileSnapshotUnchanged, assertSaleDebtProfileLink, lockCustomerSaleIdentity, assertCustomerProfileWritable } from "./customerSaleIdentity";
import {
  appendDebtIncrease,
  createReceivableDebtAccountWithIncrease,
  decimalNumberToMinor,
  resolveReceivableDebtAccount,
} from "./debtAccountLedger";

import { earnSaleLoyalty, reverseSaleLoyalty, legacyLoyaltyOnly } from "./customerLoyalty";

type Executor = any;

async function stockSaleOperation<T>(tx: any, actor: any, kind: string, input: any, run: () => Promise<T>) {
  await lockStoreFinance(actor.storeId, tx);
  return withOperation(tx, actor, kind, input, run);
}

const saleVoidReasonSchema = z.string()
  .trim()
  .min(3, "يرجى كتابة سبب واضح للإلغاء لا يقل عن 3 أحرف")
  .max(500, "سبب الإلغاء يجب ألا يتجاوز 500 حرف");

function requireFiniteNonNegativeMoney(value: number | undefined, field: string): number {
  const amount = value ?? 0;
  if (!Number.isFinite(amount) || amount < 0) {
    throw new TRPCError({ code: "BAD_REQUEST", message: `${field} يجب أن يكون مبلغاً غير سالب ومحدوداً` });
  }
  return amount;
}

function validateSaleFinancialInput(input: z.infer<typeof createSaleSchema>) {
  const subtotalDinar = input.items.reduce((subtotal, item) => {
    if (!Number.isFinite(item.quantity) || !Number.isInteger(item.quantity) || item.quantity < 1) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "كمية البيع يجب أن تكون عدداً صحيحاً أكبر من صفر" });
    }
    const priceDinar = requireFiniteNonNegativeMoney(item.priceDinar, "سعر البند بالدينار");
    const priceUSD = requireFiniteNonNegativeMoney(item.priceUSD, "سعر البند بالدولار");
    return {
      dinar: subtotal.dinar + (priceDinar * item.quantity),
      usd: subtotal.usd + (priceUSD * item.quantity),
    };
  }, { dinar: 0, usd: 0 });

  // The sale/subtotal columns are signed INT IQD: never rely on SQL truncation
  // or let a multi-line/quantity aggregate overflow after inventory writes.
  if (!Number.isSafeInteger(subtotalDinar.dinar) || subtotalDinar.dinar > 2_147_483_647 || !Number.isFinite(subtotalDinar.usd)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "إجمالي البيع غير صالح" });
  }

  // POS users with salesAdd are intentionally allowed to enter an approved
  // manual line price. Only integrity bounds are imposed here; this must not
  // be silently replaced with an inventory preset price.
  const discountAmount = requireFiniteNonNegativeMoney(input.discountAmount, "الخصم");
  requireFiniteNonNegativeMoney(input.discountValue, "قيمة الخصم");
  requireFiniteNonNegativeMoney(input.subtotalDinar, "المجموع الفرعي");
  requireFiniteNonNegativeMoney(input.deliveryFee, "أجور التوصيل");
  if (discountAmount > subtotalDinar.dinar) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "الخصم لا يمكن أن يتجاوز المجموع الفرعي" });
  }

  const totalDinar = subtotalDinar.dinar - discountAmount;
  const downPayment = requireFiniteNonNegativeMoney(input.installmentDownPayment, "الدفعة الأولى");
  if (input.saleType === "installment" && downPayment >= totalDinar) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "الدفعة الأولى يجب أن تكون أقل من المبلغ الإجمالي؛ استخدم البيع النقدي للدفع الكامل" });
  }
  if (downPayment > totalDinar) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "الدفعة الأولى لا يمكن أن تتجاوز إجمالي البيع" });
  }

  return { subtotalDinar: subtotalDinar.dinar, totalUSD: subtotalDinar.usd, discountAmount, totalDinar, downPayment };
}

const voidArchiveInputSchema = z.object({
  page: z.number().int().min(1).default(1).optional(),
  limit: z.number().int().min(1).max(100).default(25).optional(),
  search: z.string().trim().max(120).optional(),
  reason: z.string().trim().max(500).optional(),
  voidedBy: z.string().trim().max(64).optional(),
  dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isCanonicalBusinessDate, "التاريخ غير صالح").optional(),
  dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isCanonicalBusinessDate, "التاريخ غير صالح").optional(),
}).refine((value) => !value.dateFrom || !value.dateTo || value.dateFrom <= value.dateTo, {
  message: "تاريخ النهاية يجب ألا يسبق تاريخ البداية",
  path: ["dateTo"],
});

async function voidPostedSale(executor: Executor, params: {
  saleId: string;
  storeId: string;
  userId: string;
  performedBy: string;
  reason: string;
  voidDate: string;
}) {
  const { saleId, storeId, userId, performedBy, reason, voidDate } = params;
  await lockStoreFinance(storeId, executor);
  const effectiveVoidDate = parseCanonicalBusinessDate(voidDate);
  await assertAccountingPeriodOpen({ storeId, effectiveDate: effectiveVoidDate, executor });
  const [sale] = await executor.select().from(schema.sales)
    .where(and(eq(schema.sales.id, saleId), eq(schema.sales.storeId, storeId))).limit(1).for("update");
  if (!sale) throw new TRPCError({ code: "NOT_FOUND", message: "الفاتورة غير موجودة في متجرك" });
  assertCustomerProfileWritable(sale);
  if (sale.status === "voided") throw new TRPCError({ code: "BAD_REQUEST", message: "هذه الفاتورة ملغاة مسبقاً" });
  // Legacy status-based reports cannot reconstruct this invoice after a void.
  await assertSaleHistoryWritable({ storeId, saleDate: sale.saleDate, effectiveDate: effectiveVoidDate, executor });

  const [items, completedReturns, saleCashTransactions, completedExchanges] = await Promise.all([
    sale.saleType === "partial" || sale.saleType === "delivery"
      ? executor.select().from(schema.saleItems).where(and(eq(schema.saleItems.saleId, saleId), eq(schema.saleItems.storeId, storeId))).for("update")
      : executor.select().from(schema.saleItems).where(and(eq(schema.saleItems.saleId, saleId), eq(schema.saleItems.storeId, storeId))),
    sale.saleType === "partial" || sale.saleType === "delivery"
      ? executor.select().from(schema.returns).where(and(eq(schema.returns.saleId, saleId), eq(schema.returns.storeId, storeId), eq(schema.returns.status, "completed"))).for("update")
      : executor.select().from(schema.returns).where(and(eq(schema.returns.saleId, saleId), eq(schema.returns.storeId, storeId), eq(schema.returns.status, "completed"))),
    executor.select().from(schema.cashRegisterTransactions).where(and(eq(schema.cashRegisterTransactions.storeId, storeId), eq(schema.cashRegisterTransactions.referenceType, "sale"), eq(schema.cashRegisterTransactions.referenceId, saleId))),
    sale.saleType === "partial" || sale.saleType === "delivery"
      ? executor.select({ id: schema.exchanges.id, originalItemId: schema.exchanges.originalItemId }).from(schema.exchanges).where(and(eq(schema.exchanges.saleId, saleId), eq(schema.exchanges.storeId, storeId), eq(schema.exchanges.status, "completed"))).for("update")
      : executor.select({ id: schema.exchanges.id, originalItemId: schema.exchanges.originalItemId }).from(schema.exchanges).where(and(eq(schema.exchanges.saleId, saleId), eq(schema.exchanges.storeId, storeId), eq(schema.exchanges.status, "completed"))),
  ]);
  // Items swapped out by a completed exchange are already back in stock.
  const exchangedOutItemIds = new Set<string>(completedExchanges.map((row: any) => row.originalItemId));
  // R5: a full return already removed this invoice's delivery. Capture its
  // pre-void quantity state, independently of any retained/refunded money.
  const deliveryCountToReverse = sale.saleType === "delivery"
    && hasRemainingDeliveryQuantity(items, completedReturns, exchangedOutItemIds) ? 1 : 0;

  const returnedDinar = completedReturns.reduce((sum: number, row: any) => sum + (row.refundAmountDinar || 0), 0);
  const beforeWarranty = Math.max(0, (sale.totalPriceDinar || 0) - returnedDinar);
  const remainingDinar = applyWarrantyRefundCap({ maximumRefund: beforeWarranty, invoiceRemaining: beforeWarranty },
    await loadWarrantyRefundHistory(executor, storeId, saleId)).invoiceRemaining;
  // Cash differences collected or paid out by exchanges belong to the same invoice.
  const exchangeCashTransactions = completedExchanges.length > 0
    ? await executor.select().from(schema.cashRegisterTransactions).where(and(
      eq(schema.cashRegisterTransactions.storeId, storeId),
      eq(schema.cashRegisterTransactions.referenceType, "exchange"),
      inArray(schema.cashRegisterTransactions.referenceId, completedExchanges.map((row: any) => row.id)),
    ))
    : [];
  const originalCashIn = [...saleCashTransactions, ...exchangeCashTransactions].reduce((sum: number, row: any) => sum + (row.direction === "in" ? (row.amountIQD || 0) : -(row.amountIQD || 0)), 0);
  const voidId = `void-${nanoid(10)}`;
  const remainingCostMinor = v2Enabled(storeId, "ledger")
    ? String(items.filter((i: any) => !exchangedOutItemIds.has(i.id)).reduce((n: bigint, i: any) => n + BigInt(i.purchaseCostDinar ?? 0) * BigInt(Math.max(0, i.quantity - i.returnedQuantity)), 0n))
    : null;

  for (const item of items) {
    if (exchangedOutItemIds.has(item.id)) continue;
    const remainingQuantity = Math.max(0, (item.quantity || 0) - (item.returnedQuantity || 0));
    if (remainingQuantity <= 0) continue;
    const [inventoryItem] = await executor.select().from(schema.inventory)
      .where(and(eq(schema.inventory.id, item.inventoryId), eq(schema.inventory.storeId, storeId))).limit(1).for("update");
    if (!inventoryItem) throw new TRPCError({ code: "BAD_REQUEST", message: `عنصر مخزون الفاتورة غير موجود: ${item.name}` });
    const plan = saleVoidStockPlan(inventoryItem, item, saleId, remainingQuantity);

    // The stock record, not the editable sale line, decides serialized vs quantity restoration.
    if (plan.serialized) {
      const imei = normalizeImei(inventoryItem.imei);
      if (imei) await assertImeisAvailable(executor, storeId, [imei], { excludeInventoryId: inventoryItem.id, excludePurchaseId: inventoryItem.purchaseId || undefined });
      await executor.update(schema.inventory).set({ quantity: 1, status: "in_stock", saleId: null, itemStatus: "in_stock" })
        .where(and(eq(schema.inventory.id, item.inventoryId), eq(schema.inventory.storeId, storeId)));
      if (inventoryItem.purchaseId) {
        await executor.update(schema.supplierPurchases).set({ status: "in_stock" })
          .where(and(eq(schema.supplierPurchases.id, inventoryItem.purchaseId), eq(schema.supplierPurchases.storeId, storeId)));
      }
    } else {
      await executor.update(schema.inventory).set({ quantity: plan.after, status: "in_stock" })
        .where(and(eq(schema.inventory.id, item.inventoryId), eq(schema.inventory.storeId, storeId)));
    }

    await postStockWriterMovement(executor, { actor: {storeId,userId,name:performedBy}, item: inventoryItem, quantityBefore: plan.before, quantityAfter: plan.after, unitCostDinar: Number(item.purchaseCostDinar ?? inventoryItem.totalCostDinar ?? inventoryItem.purchasePriceDinar ?? 0), movement: {
      id: nanoid(), storeId, inventoryItemId: item.inventoryId, movementType: "in", quantity: remainingQuantity,
      productName: item.name, productType: item.productType, imei: item.imei,
      source: "sale_void", destination: "inventory", referenceType: "sale_void", referenceId: voidId,
      performedBy, notes: `إلغاء فاتورة #${sale.invoiceNumber}: ${reason}`, movementDate: effectiveVoidDate,
    } });
    await executor.update(schema.saleItems).set({ returnedQuantity: item.quantity || 0, status: "voided" })
      .where(and(eq(schema.saleItems.id, item.id), eq(schema.saleItems.storeId, storeId)));
  }

  // A partial sale's upfront money is part of P (already paid for this
  // invoice); it is settled below by the per-invoice split, not by originalCashIn.
  let cashRefund = sale.saleType === "partial" ? 0 : Math.max(0, Math.min(originalCashIn, remainingDinar));
  let noncashRefund = 0;
  if (sale.saleType === "partial") {
    const settled = await decreaseReturnPartialCharge(executor, {
      sale, storeId, userId, amount: remainingDinar,
      event: { eventId: voidId, eventDate: effectiveVoidDate, description: `إلغاء فاتورة ${sale.invoiceNumber}`, notes: `مرجع الإلغاء: ${voidId}` },
    });
    cashRefund += settled.cashOut;
    // A transfer/card upfront never leaves the till: record it as a non-cash refund event (SAL-10).
    noncashRefund += settled.nonCashRefund;
    if (settled.nonCashRefund > 0) await postNonCashRefund(executor, { storeId, userId, amountIQD: settled.nonCashRefund, description: `إلغاء فاتورة ${sale.invoiceNumber} — ${voidId}`, referenceType: "sale", referenceId: sale.id, relatedParty: sale.customerName, entryDate: effectiveVoidDate });
  }
  // A cash-type sale paid by transfer/card is refunded on that channel, never from the till (SAL-05).
  if (sale.saleType === "cash" && sale.paymentMethod && sale.paymentMethod !== "cash" && remainingDinar > 0) {
    noncashRefund += remainingDinar;
    await postNonCashRefund(executor, { storeId, userId, amountIQD: remainingDinar, description: `إلغاء فاتورة ${sale.invoiceNumber} — ${voidId}`, referenceType: "sale", referenceId: sale.id, relatedParty: sale.customerName, entryDate: effectiveVoidDate });
  }
  if (sale.saleType === "credit" && sale.linkedDebtId) {
    const [debt] = await executor.select().from(schema.debts).where(and(eq(schema.debts.id, sale.linkedDebtId), eq(schema.debts.storeId, storeId))).limit(1).for("update");
    if (!debt) throw new TRPCError({ code: "BAD_REQUEST", message: "سجل الدين المرتبط غير موجود" });
    assertSaleDebtProfileLink(sale, debt);
    const oldTotal = Number(debt.totalAmount) || 0;
    const oldPaid = Number(debt.paidAmount) || 0;
    const newTotal = Math.max(0, oldTotal - remainingDinar);
    const newPaid = Math.min(oldPaid, newTotal);
    const released = await releasePaidExcess(executor, { kind: "debt", accountId: debt.id, oldPaid: debt.paidAmount, newPaid, eventId: voidId, eventDate: effectiveVoidDate, description: `إلغاء فاتورة ${sale.invoiceNumber}` });
    cashRefund += released.cashNumber;
    noncashRefund += released.totalNumber - released.cashNumber;
    await postReleasedNonCashRefunds(executor, { storeId, userId, kind: "debt", released, description: `إلغاء فاتورة ${sale.invoiceNumber} — ${voidId}`, relatedParty: sale.customerName, entryDate: effectiveVoidDate });
    await executor.update(schema.debts).set({ totalAmount: String(newTotal), paidAmount: String(newPaid), remainingAmount: String(Math.max(0, newTotal - newPaid)), status: newTotal - newPaid === 0 ? "paid" : "active", updatedAt: new Date() })
      .where(and(eq(schema.debts.id, debt.id), eq(schema.debts.storeId, storeId)));
    await executor.insert(schema.debtTransactions).values({ id: `dtx-${nanoid(10)}`, debtId: debt.id, type: "adjustment", amount: String(-remainingDinar), description: `إلغاء فاتورة ${sale.invoiceNumber}`, transactionDate: effectiveVoidDate, saleId, notes: `مرجع الإلغاء: ${voidId}` });
  }

  if (sale.saleType === "installment" && sale.linkedInstallmentId) {
    const [installment] = await executor.select().from(schema.installments).where(and(eq(schema.installments.id, sale.linkedInstallmentId), eq(schema.installments.storeId, storeId))).limit(1).for("update");
    if (!installment) throw new TRPCError({ code: "BAD_REQUEST", message: "عقد الأقساط المرتبط غير موجود" });
    const oldTotal = Number(installment.totalPrice) || 0;
    const oldPaid = Number(installment.paidAmount) || 0;
    const newTotal = Math.max(0, oldTotal - remainingDinar);
    const newPaid = Math.min(oldPaid, newTotal);
    const released = await releasePaidExcess(executor, { kind: "installment", accountId: installment.id, oldPaid: installment.paidAmount, newPaid, eventId: voidId, eventDate: effectiveVoidDate, description: `إلغاء فاتورة ${sale.invoiceNumber}` });
    cashRefund += released.cashNumber;
    noncashRefund += released.totalNumber - released.cashNumber;
    await postReleasedNonCashRefunds(executor, { storeId, userId, kind: "installment", released, description: `إلغاء فاتورة ${sale.invoiceNumber} — ${voidId}`, relatedParty: sale.customerName, entryDate: effectiveVoidDate });
    await executor.update(schema.installments).set({ totalPrice: String(newTotal), paidAmount: String(newPaid), remainingAmount: String(Math.max(0, newTotal - newPaid)), status: newTotal === 0 ? "cancelled" : newTotal - newPaid === 0 ? "completed" : "active", nextPaymentDate: newTotal === newPaid ? null : installment.nextPaymentDate, notes: `${installment.notes || ""}\nإلغاء فاتورة ${sale.invoiceNumber}: ${voidId}`.trim(), updatedAt: new Date() })
      .where(and(eq(schema.installments.id, installment.id), eq(schema.installments.storeId, storeId)));
    await executor.insert(schema.installmentTransactions).values({ id: `itx-${nanoid(10)}`, installmentId: installment.id, type: "void", amount: String(-remainingDinar), transactionDate: effectiveVoidDate, saleId, notes: `إلغاء فاتورة ${sale.invoiceNumber} — ${voidId}` });
  }

  if (sale.saleType === "delivery" && sale.deliveryCompanyId) {
    const [company] = await executor.select().from(schema.deliveryCompanies).where(and(eq(schema.deliveryCompanies.id, sale.deliveryCompanyId), eq(schema.deliveryCompanies.storeId, storeId))).limit(1).for("update");
    if (!company) throw new TRPCError({ code: "BAD_REQUEST", message: "شركة التوصيل المرتبطة غير موجودة" });
    // SAL-06: the company account is an aggregate (settlements are not allocated per sale). Voiding removes exactly THIS sale's own
    // obligation. It must never be capped by, or consume, the receivables of other sales. If the money for it was already settled,
    // the account goes below zero: that negative balance is the evidenced company credit (store owes the carrier), not a receivable.
    const reversal = remainingDinar;
    await executor.update(schema.deliveryCompanies).set({ pendingBalanceDinar: (company.pendingBalanceDinar || 0) - reversal, totalDeliveries: Math.max(0, (company.totalDeliveries || 0) - deliveryCountToReverse), updatedAt: new Date() })
      .where(and(eq(schema.deliveryCompanies.id, company.id), eq(schema.deliveryCompanies.storeId, storeId)));
    await executor.insert(schema.deliveryTransactions).values({ id: nanoid(), storeId, deliveryCompanyId: company.id, saleId, transactionType: "void", amountDinar: -reversal, transactionDate: effectiveVoidDate, notes: `إلغاء فاتورة ${sale.invoiceNumber} — ${voidId}` });
  }

  let voidCashId: string | null = null;
  if (cashRefund > 0) {
    if (sale.saleType === "partial") await assertSalesTillOpen(storeId, executor);
    const receipt = await requireCashTransaction({ closedMessage: "القاصة مغلقة: افتح جلسة القاصة لرد مبلغ الفاتورة الملغاة نقداً", storeId, userId, transactionType: "sale_void", direction: "out", amountIQD: cashRefund, description: `إلغاء فاتورة #${sale.invoiceNumber} — ${sale.customerName} — السبب: ${reason}`, referenceType: "sale_void", referenceId: voidId, executor });
    voidCashId = receipt?.id ?? null;
  }
  const voidJournal = await addJournalEntry({ storeId, userId, entryType: "sale_void", description: `إلغاء فاتورة #${sale.invoiceNumber} — ${sale.customerName} — السبب: ${reason}`, creditAmountIQD: remainingDinar, referenceType: "sale_void", referenceId: voidId, relatedParty: sale.customerName, entryDate: effectiveVoidDate, executor });

  await executor.update(schema.warranties).set({ status: "voided", updatedAt: new Date() })
    .where(and(eq(schema.warranties.storeId, storeId), eq(schema.warranties.saleId, saleId), eq(schema.warranties.status, "active")));
  await reverseSaleLoyalty(executor, { storeId, userId }, sale, {
    reason: "void", id: voidId, cumulativeRefunded: sale.totalPriceDinar, full: true,
  });

  await executor.update(schema.sales).set({ status: "voided", voidedAt: new Date(), voidedBy: userId, voidReason: reason, voidedTotalDinar: remainingDinar, voidedTotalUSD: sale.totalPriceUSD || 0, updatedAt: new Date() })
    .where(and(eq(schema.sales.id, saleId), eq(schema.sales.storeId, storeId)));
  // Append-only evidence shares the source transaction; never posts the shadow
  // ledger automatically and never backfills an uncertain historical invoice.
  if (v2Enabled(storeId, "ledger")) await captureSaleVoid(executor, { storeId, userId }, sale, {
    voidId, date: effectiveVoidDate, reason, reversedDinar: remainingDinar, cashRefund, noncashRefund,
    cashTransactionId: voidCashId, journalEntryId: voidJournal?.id ?? null,
    returnIds: completedReturns.map((r: any) => r.id).sort(),
    exchangeIds: completedExchanges.map((r: any) => r.id).sort(),
    remainingCostMinor,
  });
  return { voidId, cashRefund, reversedDinar: remainingDinar };
}

export const salesRouter = router({
  // Transition policy: anonymous legacy requests remain independent operations
  // only in legacy workflow mode. Similar baskets are never an identity.
  creationCompatibility: protectedProcedure.use(requirePermission("salesAdd")).query(() => ({
    requestIdentity: "client_uuid" as const,
    legacyWithoutRequestId: customerWorkflowEnabled() ? "upgrade_required" as const : "accepted_unprotected" as const,
    duplicatePreventionWithoutIdentity: false,
    automaticRetryWithoutIdentity: false,
  })),
  // Read-only reconciliation of the existing deterministic sales.create receipt.
  // Same actor, tenant and exact intent are mandatory; no invoice-view privilege
  // is needed just to recover a cashier's own submitted operation.
  receiptStatus: protectedProcedure.use(requirePermission("salesAdd")).input(createSaleSchema).query(async ({ input, ctx }) => {
    if (!input.requestId) throw new TRPCError({ code: "BAD_REQUEST", message: "مرجع محاولة البيع مطلوب" });
    const id = `pos-${createHash("sha256").update(`${ctx.user.storeId}:${input.requestId}`).digest("hex").slice(0, 56)}`;
    const tag = `[xm-sale-intent:${createHash("sha256").update(saleIntentFingerprint(input)).digest("hex")}]`;
    const [sale] = await db.select().from(schema.sales).where(and(eq(schema.sales.id, id), eq(schema.sales.storeId, ctx.user.storeId))).limit(1);
    if (!sale) return { state: "unknown" as const };
    const [receipt] = await db.select().from(schema.journalEntries).where(and(eq(schema.journalEntries.storeId, ctx.user.storeId), eq(schema.journalEntries.referenceId, id), eq(schema.journalEntries.entryType, "sale"))).limit(1);
    if (sale.userId !== ctx.user.userId || !receipt?.description?.endsWith(tag)) throw new TRPCError({ code: "CONFLICT", message: "مرجع محاولة البيع لا يطابق المنفذ أو تفاصيل الفاتورة" });
    return { state: "committed" as const, result: { id: sale.id, invoiceNumber: sale.invoiceNumber, totalPriceDinar: sale.totalPriceDinar, linkedDebtId: sale.linkedDebtId } };
  }),
      // Get all sales with items - filtered by storeId for multi-tenant
  // OPTIMIZED: Uses batch loading instead of N+1 queries
  list: protectedProcedure.use(requirePermission("salesView")).input(salesRegisterInputSchema1218.optional()).query(async ({ input, ctx }) => {
    const storeId = ctx.user.storeId;
    const register = await readSalesRegisterPage1218(db, schema, storeId, input);
    const { rows: salesList, pagination, summary } = register;
    if (salesList.length === 0) {
      return { items: [], pagination, ...(summary ? { summary } : {}) };
    }
    
    // 2. Batch load ALL sale items for paginated sales in ONE query (fixes N+1)
    const saleIds = salesList.map(s => s.id);
    const [allItems, completedReturns, listExchanges] = await Promise.all([
      db.select().from(schema.saleItems).where(and(eq(schema.saleItems.storeId, storeId), inArray(schema.saleItems.saleId, saleIds))),
      db.select().from(schema.returns).where(and(inArray(schema.returns.saleId, saleIds), eq(schema.returns.storeId, storeId), eq(schema.returns.status, "completed"))),
      db.select({ originalItemId: schema.exchanges.originalItemId }).from(schema.exchanges).where(and(inArray(schema.exchanges.saleId, saleIds), eq(schema.exchanges.storeId, storeId), eq(schema.exchanges.status, "completed"))),
    ]);
    const exchangedOutItemIds = new Set(listExchanges.map((row) => row.originalItemId));
    const partialIds = salesList.filter((s) => s.saleType === "partial").map((s) => s.id);
    const partialSummaries = await loadPartialSaleSummaries(db, { storeId, saleIds: partialIds });
    const guestMarkers = await db.select({ saleId: customerGuestSales.saleId }).from(customerGuestSales)
      .where(and(eq(customerGuestSales.storeId, storeId), inArray(customerGuestSales.saleId, saleIds)));
    const guestIds = new Set(guestMarkers.map(row => row.saleId));
    // 3. Group items by saleId using a Map for O(1) lookup
    const itemsBySaleId = new Map<string, typeof allItems>();
    for (const item of allItems) {
      const existing = itemsBySaleId.get(item.saleId) || [];
      existing.push(item);
      itemsBySaleId.set(item.saleId, existing);
    }
    const refundBySaleId = new Map<string, number>();
    for (const returnRecord of completedReturns) {
      refundBySaleId.set(returnRecord.saleId, (refundBySaleId.get(returnRecord.saleId) || 0) + (returnRecord.refundAmountDinar || 0));
    }
    
    // 4. Assemble results without additional queries
    const items = salesList.map((sale) => {
      const saleItems = itemsBySaleId.get(sale.id) || [];
      // Exchanged-out lines are back in stock; only the replacement's cost counts.
      const totalCost = saleItems.reduce((sum, item) => exchangedOutItemIds.has(item.id) ? sum : sum + ((item.purchaseCostDinar || 0) * Math.max(0, (item.quantity || 1) - (item.returnedQuantity || 0))), 0);
      const totalRefundDinar = refundBySaleId.get(sale.id) || 0;
      const profit = (sale.totalPriceDinar || 0) - totalRefundDinar - totalCost;
      return {
        ...sale,
        guest: guestIds.has(sale.id),
        items: saleItems.map((item) => ({ ...item, exchangedOut: exchangedOutItemIds.has(item.id) })),
        totalPriceUSD: Number(sale.totalPriceUSD),
        totalRefundDinar,
        totalCost,
        profit,
        ...(sale.saleType === "partial" ? partialSummaries.get(sale.id) ?? { paidNowDinar: 0, remainingDinar: 0 } : {}),
      };
    });

    return {
      items,
      pagination,
      ...(summary ? { summary } : {}),
    };
  }),

  // Cancelled invoices remain immutable and are exposed only through this
  // same-store, permission-protected audit surface. Operational totals keep
  // using `sales.list` with its default `posted` status.
  voidArchive: protectedProcedure.use(requirePermission("salesView")).input(voidArchiveInputSchema.optional()).query(async ({ input, ctx }) => {
    const storeId = ctx.user.storeId;
    const page = input?.page || 1;
    const limit = input?.limit || 25;
    const offset = (page - 1) * limit;
    const search = input?.search?.trim();
    const reason = input?.reason?.trim();
    const voidedBy = input?.voidedBy?.trim();
    const conditions: any[] = [
      eq(schema.sales.storeId, storeId),
      eq(schema.sales.status, "voided"),
    ];

    if (reason) conditions.push(like(schema.sales.voidReason, `%${reason}%`));
    if (voidedBy) conditions.push(eq(schema.sales.voidedBy, voidedBy));
    if (input?.dateFrom) conditions.push(gte(schema.sales.voidedAt, businessDayStartUtc(input.dateFrom)));
    if (input?.dateTo) conditions.push(lt(schema.sales.voidedAt, businessDayEndUtcExclusive(input.dateTo)));
    if (search) {
      const pattern = `%${search}%`;
      conditions.push(or(
        like(schema.sales.invoiceNumber, pattern),
        like(schema.sales.customerName, pattern),
        like(schema.sales.sellerName, pattern),
        like(schema.sales.voidReason, pattern),
        like(schema.users.displayName, pattern),
        like(schema.users.name, pattern),
        like(schema.users.username, pattern),
        like(schema.hrEmployees.name, pattern),
      ));
    }

    const archiveWhere = and(...conditions);
    const voidedByName = sql<string>`COALESCE(${schema.hrEmployees.name}, ${schema.users.displayName}, ${schema.users.name}, ${schema.users.username}, ${schema.sales.voidedBy}, 'حساب قديم')`;
    const joinUsers = and(eq(schema.users.openId, schema.sales.voidedBy), eq(schema.users.storeId, storeId));
    const joinEmployees = and(eq(schema.hrEmployees.id, schema.users.employeeId), eq(schema.hrEmployees.storeId, storeId));

    const [archiveRows, [totalResult], cancellerRows, reasonRows] = await Promise.all([
      db.select({ sale: schema.sales, voidedByName })
        .from(schema.sales)
        .leftJoin(schema.users, joinUsers)
        .leftJoin(schema.hrEmployees, joinEmployees)
        .where(archiveWhere)
        .orderBy(desc(schema.sales.voidedAt), desc(schema.sales.createdAt))
        .limit(limit)
        .offset(offset),
      db.select({ count: sql<number>`COUNT(*)` })
        .from(schema.sales)
        .leftJoin(schema.users, joinUsers)
        .leftJoin(schema.hrEmployees, joinEmployees)
        .where(archiveWhere),
      db.selectDistinct({ id: schema.sales.voidedBy, name: voidedByName })
        .from(schema.sales)
        .leftJoin(schema.users, joinUsers)
        .leftJoin(schema.hrEmployees, joinEmployees)
        .where(and(eq(schema.sales.storeId, storeId), eq(schema.sales.status, "voided"), isNotNull(schema.sales.voidedBy)))
        .orderBy(asc(voidedByName)),
      db.selectDistinct({ value: schema.sales.voidReason })
        .from(schema.sales)
        .where(and(eq(schema.sales.storeId, storeId), eq(schema.sales.status, "voided"), isNotNull(schema.sales.voidReason), sql`${schema.sales.voidReason} <> ''`))
        .orderBy(asc(schema.sales.voidReason)),
    ]);

    const saleIds = archiveRows.map(({ sale }) => sale.id);
    const allItems = saleIds.length > 0
      ? await db.select().from(schema.saleItems).where(and(eq(schema.saleItems.storeId, storeId), inArray(schema.saleItems.saleId, saleIds)))
      : [];
    const itemsBySaleId = new Map<string, typeof allItems>();
    for (const item of allItems) {
      const existing = itemsBySaleId.get(item.saleId) || [];
      existing.push(item);
      itemsBySaleId.set(item.saleId, existing);
    }

    const items = archiveRows.map(({ sale, voidedByName: cancellerName }) => ({
      ...sale,
      items: itemsBySaleId.get(sale.id) || [],
      totalPriceUSD: Number(sale.totalPriceUSD),
      voidedTotalUSD: Number(sale.voidedTotalUSD || 0),
      voidedByName: cancellerName || "حساب قديم",
    }));
    const total = Number(totalResult?.count || 0);

    return {
      items,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
        hasNext: page * limit < total,
        hasPrev: page > 1,
      },
      facets: {
        cancellers: cancellerRows.filter((row): row is { id: string; name: string } => Boolean(row.id)).map((row) => ({ id: row.id, name: row.name || row.id })),
        reasons: reasonRows.map((row) => row.value).filter((value): value is string => Boolean(value)),
      },
    };
  }),

  // Get single sale by ID
  getById: protectedProcedure.use(requirePermission("salesView")).input(z.string()).query(async ({ input, ctx }) => {
    const [sale] = await db.select().from(schema.sales)
      .where(and(eq(schema.sales.id, input), eq(schema.sales.storeId, ctx.user.storeId)));
    if (!sale) return null;
    
    const [items, exchanges] = await Promise.all([
      db.select().from(schema.saleItems).where(and(eq(schema.saleItems.saleId, input), eq(schema.saleItems.storeId, ctx.user.storeId))),
      db.select({ originalItemId: schema.exchanges.originalItemId }).from(schema.exchanges).where(and(
        eq(schema.exchanges.saleId, input), eq(schema.exchanges.storeId, ctx.user.storeId), eq(schema.exchanges.status, "completed"),
      )),
    ]);
    const exchangedOut = new Set(exchanges.map(row => row.originalItemId));
    const [guest] = await db.select({ saleId: customerGuestSales.saleId }).from(customerGuestSales)
      .where(and(eq(customerGuestSales.storeId, ctx.user.storeId), eq(customerGuestSales.saleId, sale.id))).limit(1);
    const partial = sale.saleType === "partial"
      ? (await loadPartialSaleSummaries(db, { storeId: ctx.user.storeId, saleIds: [sale.id] })).get(sale.id)
      : undefined;
    return {
      ...sale,
      guest: Boolean(guest),
      items: items.map(item => ({ ...item, exchangedOut: exchangedOut.has(item.id) })),
      totalPriceUSD: Number(sale.totalPriceUSD),
      ...(partial ?? {}),
    };
  }),

  // Get next invoice number (scoped to store)
  getNextInvoiceNumber: protectedProcedure.use(requirePermission("salesAdd")).query(async ({ ctx }) => {
    const [result] = await db.select({ cnt: sql<number>`COUNT(*)` }).from(schema.sales)
      .where(eq(schema.sales.storeId, ctx.user.storeId));
    return (result?.cnt || 0) + 1;
  }),

  // Payment method summary stats
  paymentSummary: protectedProcedure.use(requirePermission("salesView")).query(async ({ ctx }) => {
    const storeId = ctx.user.storeId;
    // A method on an unpaid invoice is NOT a receipt. Only settled sales,
    // evidenced partial upfronts and actual month-zero installment payments
    // contribute. Never infer receipts from a schedule or cumulative paidAmount.
    const upfront = (cash: boolean) => {
      const saleMethod = cash
        ? sql`${schema.sales.paymentMethod} = 'cash'`
        : sql`${schema.sales.paymentMethod} IN ('electronic', 'card', 'transfer', 'zain_cash')`;
      const installmentMethod = cash
        ? sql`p.payment_method = 'cash'`
        : sql`p.payment_method IN ('electronic', 'card', 'transfer', 'zain_cash')`;
      return sql<number>`CASE WHEN ${schema.sales.saleType} = 'cash' AND ${saleMethod}
        THEN GREATEST(0, COALESCE(${schema.sales.totalPriceDinar}, 0))
        WHEN ${schema.sales.saleType} = 'partial' AND ${saleMethod} THEN
          (SELECT COALESCE(SUM(j.debit_amount_iqd), 0) FROM journal_entries j
           WHERE j.store_id = ${schema.sales.storeId} AND j.reference_id = ${schema.sales.id}
             AND j.reference_type = 'sale' AND j.entry_type = 'sale_down_payment' AND j.debit_amount_iqd > 0)
        WHEN ${schema.sales.saleType} = 'installment' THEN
          (SELECT COALESCE(SUM(p.amount), 0) FROM installment_payments p
           INNER JOIN installments i ON p.installment_id = i.id
           WHERE i.id = ${schema.sales.linkedInstallmentId} AND i.store_id = ${schema.sales.storeId}
             AND i.currency = 'IQD' AND p.month_number = 0 AND p.amount > 0 AND ${installmentMethod})
        ELSE 0 END`;
    };
    const cashUpfront = upfront(true);
    const electronicUpfront = upfront(false);
    const invoiceCount = (type: string) => sql<number>`COUNT(CASE WHEN ${schema.sales.saleType} = ${type} THEN 1 END)`;
    const invoiceTotal = (type: string) => sql<number>`COALESCE(SUM(CASE WHEN ${schema.sales.saleType} = ${type} THEN ${schema.sales.totalPriceDinar} ELSE 0 END), 0)`;
    // One statement gives a consistent read snapshot without six sequential
    // scans or any joins that multiply invoice/receipt values. Account dues are
    // intentionally NOT allocated to invoices: debt accounts may be shared.
    const [result] = await db.select({
      cashCount: sql<number>`COUNT(CASE WHEN ${cashUpfront} > 0 THEN 1 END)`,
      cashTotal: sql<number>`COALESCE(SUM(${cashUpfront}), 0)`,
      electronicCount: sql<number>`COUNT(CASE WHEN ${electronicUpfront} > 0 THEN 1 END)`,
      electronicTotal: sql<number>`COALESCE(SUM(${electronicUpfront}), 0)`,
      creditCount: invoiceCount("credit"), creditTotal: invoiceTotal("credit"),
      installmentCount: invoiceCount("installment"), installmentTotal: invoiceTotal("installment"),
      deliveryCount: invoiceCount("delivery"), deliveryTotal: invoiceTotal("delivery"),
      partialCount: invoiceCount("partial"), partialTotal: invoiceTotal("partial"),
      revenueCount: sql<number>`COUNT(*)`, revenueTotal: sql<number>`COALESCE(SUM(${schema.sales.totalPriceDinar}), 0)`,
      debtsDue: sql<number>`(SELECT COALESCE(SUM(GREATEST(0, d.remaining_amount)), 0) FROM debts d WHERE d.store_id = ${storeId} AND d.direction = 'receivable' AND d.status IN ('active', 'overdue') AND d.currency = 'IQD')`,
      debtsDueUSD: sql<number>`(SELECT COALESCE(SUM(GREATEST(0, d.remaining_amount)), 0) FROM debts d WHERE d.store_id = ${storeId} AND d.direction = 'receivable' AND d.status IN ('active', 'overdue') AND d.currency = 'USD')`,
      installmentsDue: sql<number>`(SELECT COALESCE(SUM(GREATEST(0, i.remaining_amount)), 0) FROM installments i WHERE i.store_id = ${storeId} AND i.status IN ('active', 'overdue') AND i.currency = 'IQD')`,
      installmentsDueUSD: sql<number>`(SELECT COALESCE(SUM(GREATEST(0, i.remaining_amount)), 0) FROM installments i WHERE i.store_id = ${storeId} AND i.status IN ('active', 'overdue') AND i.currency = 'USD')`,
      deliveryDue: sql<number>`(SELECT COALESCE(SUM(GREATEST(0, c.pending_balance_dinar)), 0) FROM delivery_companies c WHERE c.store_id = ${storeId})`,
    }).from(schema.sales).where(and(eq(schema.sales.storeId, storeId), eq(schema.sales.status, "posted")));
    const cash = { count: Number(result?.cashCount || 0), total: Number(result?.cashTotal || 0) };
    const electronic = { count: Number(result?.electronicCount || 0), total: Number(result?.electronicTotal || 0) };
    return {
      // Keep the six legacy buckets: method totals are receipts; type totals
      // remain invoice face values for existing consumers (not receivables).
      partial: { count: Number(result?.partialCount || 0), total: Number(result?.partialTotal || 0) },
      cash, electronic,
      credit: { count: Number(result?.creditCount || 0), total: Number(result?.creditTotal || 0) },
      installment: { count: Number(result?.installmentCount || 0), total: Number(result?.installmentTotal || 0) },
      delivery: { count: Number(result?.deliveryCount || 0), total: Number(result?.deliveryTotal || 0) },
      collections: { total: cash.total + electronic.total, basis: "original_upfront_receipts" as const, currency: "IQD" as const },
      revenue: { count: Number(result?.revenueCount || 0), total: Number(result?.revenueTotal || 0), basis: "posted_invoice_value_before_returns" as const, currency: "IQD" as const },
      receivables: {
        total: Number(result?.debtsDue || 0) + Number(result?.installmentsDue || 0) + Number(result?.deliveryDue || 0),
        totalUSD: Math.round((Number(result?.debtsDueUSD || 0) + Number(result?.installmentsDueUSD || 0)) * 100) / 100,
        basis: "current_store_accounts" as const,
      },
    };
  }),

  // Pending balances report (delivery + debts + overdue installments)
  pendingBalances: protectedProcedure.use(requirePermission("salesView")).query(async ({ ctx }) => {
    const storeId = ctx.user.storeId;
    
    // Deactivation only hides the sales selector; outstanding claims and credits survive.
    const deliveryCompanies = await db.select().from(schema.deliveryCompanies)
      .where(eq(schema.deliveryCompanies.storeId, storeId));
    const deliveryPending = deliveryCompanies.reduce((sum, c) => sum + Math.max(0, c.pendingBalanceDinar || 0), 0);
    
    // Active debts owed to the store (لنا); debts we owe (علينا) are not receivables.
    const activeDebts = await db.select().from(schema.debts)
      .where(and(eq(schema.debts.storeId, storeId), eq(schema.debts.direction, "receivable"), eq(schema.debts.status, "active")));
    // IQD and USD are never summed: totals are IQD, USD balances are separate.
    const isUsd = (currency: string | null | undefined) => (currency || "IQD").toUpperCase() === "USD";
    const pendingOf = (rows: Array<{ remainingAmount: string | null; currency: string | null }>, usd: boolean) =>
      rows.reduce((sum, row) => sum + (isUsd(row.currency) === usd ? parseFloat(row.remainingAmount || "0") || 0 : 0), 0);
    const debtsPending = pendingOf(activeDebts, false);
    const debtsPendingUSD = pendingOf(activeDebts, true);
    
    // Active/overdue installments
    const activeInstallments = await db.select().from(schema.installments)
      .where(and(eq(schema.installments.storeId, storeId), sql`${schema.installments.status} IN ('active', 'overdue')`));
    const installmentsPending = pendingOf(activeInstallments, false);
    const installmentsPendingUSD = pendingOf(activeInstallments, true);
    
    // Overdue items (past due date)
    const today = businessDate();
    const overdueDebts = activeDebts.filter(d => d.dueDate && d.dueDate < today);
    const overdueInstallments = activeInstallments.filter(i => i.nextPaymentDate && i.nextPaymentDate < today);
    const roundUsd = (value: number) => Math.round(value * 100) / 100;
    
    return {
      delivery: { total: deliveryPending, count: deliveryCompanies.filter(c => c.isActive || c.pendingBalanceDinar).length, payable: deliveryCompanies.reduce((sum, c) => sum + Math.max(0, -(c.pendingBalanceDinar || 0)), 0) },
      debts: { total: Math.round(debtsPending), totalUSD: roundUsd(debtsPendingUSD), count: activeDebts.length, overdue: overdueDebts.length },
      installments: { total: Math.round(installmentsPending), totalUSD: roundUsd(installmentsPendingUSD), count: activeInstallments.length, overdue: overdueInstallments.length },
      grandTotal: Math.round(deliveryPending + debtsPending + installmentsPending),
      grandTotalUSD: roundUsd(debtsPendingUSD + installmentsPendingUSD),
    };
  }),

  // Create new sale - supports all product types
  create: protectedProcedure.use(requirePermission("salesAdd")).use(auditSaleCreate).input(createSaleSchema).mutation(async ({ input, ctx }) => {
    try {
    const workflow = customerWorkflowEnabled();
    const rolloutError = (workflow && !input.requestId) || (!workflow && input.guest === true);
    // A committed receipt remains replayable after an operational flag rollback.
    // An unposted request still has to satisfy the current rollout policy below.
    if (rolloutError && !input.requestId) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "حدّث شاشة البيع قبل إعادة المحاولة" });
    }
    const identityError = saleCheckoutIdentityError(input, workflow);
    if (!input.requestId) assertCustomerSaleRollout(input);
    const isGuest = workflow && input.guest === true;
    const receiptHash = input.requestId ? createHash("sha256").update(saleIntentFingerprint(input)).digest("hex") : null;
    const receiptTag = receiptHash ? `[xm-sale-intent:${receiptHash}]` : "";
    let customerName = input.customerName;
    let customerPhone = input.customerPhone;
    const saleId = input.requestId ? `pos-${createHash("sha256").update(`${ctx.user.storeId}:${input.requestId}`).digest("hex").slice(0, 56)}` : nanoid();
    if (rolloutError) {
      const [posted] = await db.select({ id: schema.sales.id }).from(schema.sales)
        .where(and(eq(schema.sales.id, saleId), eq(schema.sales.storeId, ctx.user.storeId))).limit(1);
      if (!posted) throw new TRPCError({ code: "BAD_REQUEST", message: "حدّث شاشة البيع قبل إعادة المحاولة" });
      // This is only a fast rejection; the locked transaction below must still
      // authenticate the actor and exact intent before acknowledging any replay.
    }
    const userId = ctx.user.userId;
    const saleDate = parseCanonicalBusinessDate(input.saleDate);
    const { subtotalDinar, totalUSD, discountAmount, totalDinar, downPayment } = validateSaleFinancialInput(input);
    const dateError = employeeSaleDateError(ctx.user.role, saleDate, businessDate());
    if (dateError && !input.requestId) throw new TRPCError({ code: "BAD_REQUEST", message: dateError });
    const referenceError = paymentReferenceError({ paymentMethod: input.paymentMethod, saleType: input.saleType, downPayment, paidNow: input.paidNow, paymentReference: input.paymentReference });
    if (referenceError) throw new TRPCError({ code: "BAD_REQUEST", message: referenceError });
    const isPartialSale = input.saleType === "partial";
    const partialPaidNow = isPartialSale ? (input.paidNow ?? 0) : 0;
    if (isPartialSale) {
      if (!Number.isSafeInteger(partialPaidNow) || partialPaidNow < 1) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "المبلغ المدفوع الآن يجب أن يكون عدداً صحيحاً أكبر من صفر" });
      }
      if (!Number.isSafeInteger(totalDinar) || totalDinar > 2_000_000_000 || partialPaidNow >= totalDinar) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "المبلغ المدفوع الآن يجب أن يكون أقل من إجمالي الفاتورة؛ استخدم بيعاً نقدياً للدفع الكامل" });
      }
    }
    const partialRemaining = isPartialSale ? totalDinar - partialPaidNow : 0;

    const inventoryIds = input.items.map((item) => item.inventoryId);
    if (new Set(inventoryIds).size !== inventoryIds.length) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "الصنف مكرر في الفاتورة؛ اجمع كميته في سطر واحد" });
    }

    const warrantyDays = input.warrantyDays || 0;
    if (totalUSD > 0) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "بيع الدولار موقوف مؤقتاً حتى اكتمال ربط التسوية والقاصة واليومية بالدولار؛ استخدم الدينار العراقي",
      });
    }

    // ========== ATOMIC TRANSACTION: All core financial operations ==========
    // If ANY step fails, ALL changes are rolled back automatically
    const runSaleTransaction = isPartialSale
      ? <T>(callback: (tx: any) => Promise<T>) => runPartialSaleTransaction(db, callback)
      : <T>(callback: (tx: any) => Promise<T>) => db.transaction(callback);
    const txResult = await runSaleTransaction(async (tx) => {
      // Global invoice mutex must precede every per-store/business lock.
      const previousInvoiceSuffix = await lockSalesInvoiceSequence(tx);
      if(v2Enabled(ctx.user.storeId,"bank")) await lockStoreFinance(ctx.user.storeId,tx);
      if(input.bank && !["cash","partial"].includes(input.saleType)) throw new TRPCError({code:"BAD_REQUEST",message:"اختر الحساب لإيصال دفع فعلي فقط"});
      if(input.bank || (["cash","partial"].includes(input.saleType) && input.paymentMethod === "electronic")) await prepareV5BankDocument(tx,ctx.user,{...input,paymentMethod:input.paymentMethod,currency:"IQD"});
      if (input.requestId) {
        await lockStoreFinance(ctx.user.storeId, tx);
        const [previous] = await tx.select().from(schema.sales).where(and(eq(schema.sales.id, saleId), eq(schema.sales.storeId, ctx.user.storeId))).limit(1).for("update");
        if (previous) {
          const [receipt] = await tx.select().from(schema.journalEntries).where(and(eq(schema.journalEntries.storeId, ctx.user.storeId), eq(schema.journalEntries.referenceId, saleId), eq(schema.journalEntries.entryType, "sale"))).limit(1);
          if (previous.userId !== userId || !receipt?.description?.endsWith(receiptTag)) throw new TRPCError({ code: "CONFLICT", message: "طلب البيع السابق مختلف؛ لا يمكن إعادة استخدام مرجعه" });
          return { replay: previous, invoiceNumber: previous.invoiceNumber, soldItems: [], loyalty: { loyaltyPointsEarned: 0, loyaltyCustomerId: null, spinEligible: false, discountEligible: false, discountPoints: 0, customerTotalPoints: 0 } };
        }
      }
      if (dateError) throw new TRPCError({ code: "BAD_REQUEST", message: dateError });
      if (rolloutError) throw new TRPCError({ code: "BAD_REQUEST", message: "حدّث شاشة البيع قبل إعادة المحاولة" });
      if (input.saleType === "delivery" && !input.deliveryCompanyId) throw new TRPCError({ code: "BAD_REQUEST", message: "اختر شركة التوصيل" });
      if (input.saleType === "installment" && (!Number.isSafeInteger(input.installmentMonths) || (input.installmentMonths ?? 0) <= 0)) throw new TRPCError({ code: "BAD_REQUEST", message: "أدخل عدد أشهر التقسيط" });
      if (identityError) throw new TRPCError({ code: "BAD_REQUEST", message: "اختر ملف العميل أو وضع الضيف صراحةً؛ لا يمكن تمويل ضيف" });
      assertCustomerSaleRollout(input);
      await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: saleDate, executor: tx });
      const attribution = await resolveOperationalAttribution({ storeId: ctx.user.storeId, userId, executor: tx });
      // Every sale type needs today's till open (locked until this sale commits).
      await assertSalesTillOpen(ctx.user.storeId, tx);
      const identity = await lockCustomerSaleIdentity(tx, ctx.user.storeId, {
        ...input, customerName: input.customerName,
      });
      if (workflow && identity.customerProfileId && (input.saleType === "credit" || isPartialSale)) {
        const balance = await readCustomerBalance(tx, ctx.user.storeId, identity.customerProfileId, await userHasPermission(ctx.user, "debtsView"), true);
        if (!input.customerBalanceVersion || balance.version !== input.customerBalanceVersion) throw new TRPCError({ code: "CONFLICT", message: "تغير رصيد العميل؛ حدّث المعاينة وراجع المبالغ قبل التأكيد" });
      }
      customerName = identity.customerName;
      customerPhone = identity.customerPhone || undefined;
      // This current read follows the profile lock and remains inside the same
      // transaction through account creation: a second checkout sees its account.
      // Validate legacy explicit IDs before any invoice, inventory or money write too.
      const resolvedDebt = (input.saleType === "credit" || isPartialSale)
        ? await resolveReceivableDebtAccount(tx, { storeId: ctx.user.storeId, existingDebtId: input.existingDebtId, source: identity })
        : null;

      // Lock and validate the carrier BEFORE invoice/inventory writes, and keep
      // it locked through its financial posting so deactivation cannot race us.
      if (input.saleType === "delivery") {
        const [deliveryCompany] = await tx.select({ id: schema.deliveryCompanies.id }).from(schema.deliveryCompanies)
          .where(and(eq(schema.deliveryCompanies.id, input.deliveryCompanyId!), eq(schema.deliveryCompanies.storeId, ctx.user.storeId), eq(schema.deliveryCompanies.isActive, true)))
          .limit(1)
          .for("update");
        if (!deliveryCompany) throw new TRPCError({ code: "NOT_FOUND", message: "شركة التوصيل غير موجودة أو غير فعالة في متجرك" });
      }

      const validatedItems: Array<{
        request: (typeof input.items)[number];
        inventory: typeof schema.inventory.$inferSelect;
        decision: ReturnType<typeof calculateSaleInventoryDecision>;
      }> = [];
      for (const item of input.items) {
        const [inventoryItem] = await tx.select().from(schema.inventory)
          .where(and(eq(schema.inventory.id, item.inventoryId), eq(schema.inventory.storeId, ctx.user.storeId),
            sql`NOT EXISTS (SELECT 1 FROM maintenance AS sale_maintenance WHERE sale_maintenance.store_id = ${ctx.user.storeId} AND sale_maintenance.status NOT IN ('completed','cancelled') AND (sale_maintenance.inventory_id = ${schema.inventory.id} OR sale_maintenance.purchase_id = ${schema.inventory.purchaseId}))`))
          .limit(1)
          .for("update");
        if (!inventoryItem) {
          throw new TRPCError({ code: "NOT_FOUND", message: "أحد أصناف البيع غير موجود في مخزون متجرك" });
        }
        let decision: ReturnType<typeof calculateSaleInventoryDecision>;
        try {
          if (workflow && item.expectedCatalogPriceDinar !== undefined && item.expectedCatalogPriceDinar !== (inventoryItem.salePriceDinar || 0)) {
            throw new TRPCError({code: "CONFLICT",message: "تغيّر سعر المخزون. أعد اختيار الصنف قبل الحفظ."});
          }
          decision = saleStockDecision(inventoryItem, item.quantity);
        } catch (error: any) {
          throw new TRPCError({ code: "CONFLICT", message: `${inventoryItem.name}: ${error.message}` });
        }
        validatedItems.push({ request: item, inventory: inventoryItem, decision });
      }

      // 1. Current numeric read under the transaction's global SN mutex.
      const invoiceNumber = await nextSalesInvoiceNumber(tx, previousInvoiceSuffix);

      // 2. Insert sale record
      await tx.insert(schema.sales).values({
        id: saleId,
        userId,
        performedByEmployeeId: attribution.employeeId,
        storeId: ctx.user.storeId,
        invoiceNumber,
        sellerName: input.sellerName,
        customerName,
        customerPhone,
        ...(identity.customerProfileId ? { customerProfileId: identity.customerProfileId } : {}),
        saleDate,
        totalPriceDinar: totalDinar,
        totalPriceUSD: totalUSD,
        subtotalDinar: subtotalDinar || 0,
        discountType: input.discountType || null,
        discountValue: input.discountValue || 0,
        discountAmount: discountAmount || 0,
        warrantyDays,
        warrantyNotes: input.warrantyNotes,
        paymentMethod: input.paymentMethod || "cash",
        saleType: input.saleType || "cash",
        deliveryCompanyId: input.deliveryCompanyId || null,
        deliveryFee: input.deliveryFee || 0,
        paymentReference: input.paymentReference?.trim() || null,
      });

      if (isGuest) await tx.insert(customerGuestSales).values({ storeId: ctx.user.storeId, saleId });

      // 3. Insert items and update inventory (atomic)
      const soldItems: Array<{
        saleItemId: string;
        inventoryId: string;
        productType: string;
        name: string;
        model: string | null;
        color: string | null;
        imei: string | null;
        storage: string | null;
        quantity: number;
        remainingQuantity: number;
      }> = [];
      for (const { request: item, inventory: invItem, decision } of validatedItems) {
        const purchaseCostDinar = invItem.totalCostDinar ?? invItem.purchasePriceDinar ?? 0;
        const productType = invItem.productType || "other";
        const productName = invItem.name || invItem.model || "منتج";

        const saleItemId = nanoid();
        await tx.insert(schema.saleItems).values({
          id: saleItemId,
          userId,
          storeId: ctx.user.storeId,
          saleId,
          inventoryId: item.inventoryId,
          productType,
          name: productName,
          model: invItem.model || null,
          color: invItem.color || null,
          imei: invItem.imei || null,
          storage: invItem.storage || null,
          quantity: item.quantity,
          priceDinar: item.priceDinar,
          priceUSD: item.priceUSD,
          purchaseCostDinar,
        });

        // Update inventory based on product type
        await issueSaleStock(tx, ctx.user.storeId, saleId, invItem, decision);
        if (decision.isSerialized) {
          if (invItem?.purchaseId) {
            await tx.update(schema.supplierPurchases)
              .set({ status: "sold" })
              .where(and(eq(schema.supplierPurchases.id, invItem.purchaseId), eq(schema.supplierPurchases.storeId, ctx.user.storeId)));
          }
        }

        // Log inventory movement (inside transaction for consistency)
        await postStockWriterMovement(tx, { actor: ctx.user, item: invItem, quantityBefore: Number(invItem.quantity), quantityAfter: Number(invItem.quantity) - item.quantity, unitCostDinar: purchaseCostDinar, movement: {
          id: nanoid(),
          storeId: ctx.user.storeId,
          inventoryItemId: invItem.id,
          movementType: "out",
          quantity: item.quantity,
          productName,
          productType,
          imei: invItem.imei || null,
          source: "inventory",
          destination: "sale",
          referenceType: "sale",
          referenceId: saleId,
          performedBy: ctx.user.name || ctx.user.userId,
          performedByUserId: attribution.userId,
          performedByEmployeeId: attribution.employeeId,
          notes: `خروج بيع - العميل: ${customerName}`,
          movementDate: saleDate,
        } });
        soldItems.push({
          saleItemId,
          inventoryId: invItem.id,
          productType,
          name: productName,
          model: invItem.model,
          color: invItem.color,
          imei: invItem.imei,
          storage: invItem.storage,
          quantity: item.quantity,
          remainingQuantity: decision.remainingQuantity,
        });
      }

      // 4. Auto-create INSTALLMENT contract (inside transaction)
      if (input.saleType === "installment" && input.installmentMonths && input.installmentMonths > 0) {
        const installmentId = `inst-${nanoid(10)}`;
        const remainingAfterDown = totalDinar - downPayment;
        const monthlyPayment = Math.ceil(remainingAfterDown / input.installmentMonths);
        const nextPaymentDate = installmentDueDate(saleDate, 1);
        await tx.insert(schema.installments).values({
          id: installmentId,
          storeId: ctx.user.storeId,
          userId,
          customerName,
          customerPhone: customerPhone || null,
          itemDescription: input.items.map(i => i.name).join(", "),
          currency: "IQD",
          totalPrice: totalDinar.toString(),
          downPayment: downPayment.toString(),
          monthlyPayment: monthlyPayment.toString(),
          numberOfMonths: input.installmentMonths,
          paidMonths: 0,
          paidAmount: downPayment.toString(),
          remainingAmount: remainingAfterDown.toString(),
          startDate: saleDate,
          nextPaymentDate,
          status: "active",
          notes: `مرتبط بفاتورة ${invoiceNumber}`,
        });
        if (downPayment > 0) {
          const downPaymentId = nanoid();
          await tx.insert(schema.installmentPayments).values({
            id: downPaymentId,
            installmentId,
            amount: downPayment.toString(),
            paymentDate: saleDate,
            monthNumber: 0,
            paymentMethod: input.paymentMethod || "cash",
            notes: "دفعة أولى",
          });
          // The down payment is real money received at the counter: it must
          // reach the cash register (when paid in cash) and the journal,
          // exactly like a down payment on a standalone contract.
          await postInstallmentReceipt({
            tx,
            storeId: ctx.user.storeId,
            userId: ctx.user.userId,
            installmentId,
            paymentId: downPaymentId,
            customerName,
            currency: "IQD",
            amount: downPayment,
            paymentDate: saleDate,
            paymentMethod: input.paymentMethod || "cash",
            descriptionPrefix: `دفعة أولى لفاتورة تقسيط #${invoiceNumber}`,
          });
        }
        await tx.update(schema.sales).set({ linkedInstallmentId: installmentId }).where(eq(schema.sales.id, saleId));
      }

      // 5. Auto-create DEBT record (inside transaction)
      let linkedDebtId: string | null = null;
      if (input.saleType === "credit" || isPartialSale) {
        const debtDescription = isPartialSale
          ? `بيع جزئي (المتبقي) - فاتورة ${invoiceNumber}: ${input.items.map(i => i.name).join(", ")}`
          : `بيع بالأجل - فاتورة ${invoiceNumber}: ${input.items.map(i => i.name).join(", ")}`;
        // A partial sale books ONLY the unpaid remainder as receivable debt.
        const amountMinor = isPartialSale
          ? decimalNumberToMinor(partialRemaining, "المتبقي من البيع الجزئي")
          : decimalNumberToMinor(totalDinar, "إجمالي البيع الآجل");
        const existingDebt = resolvedDebt;
        if (existingDebt) {
          await appendDebtIncrease(tx, {
            storeId: ctx.user.storeId,
            debt: existingDebt,
            amountMinor,
            transactionDate: saleDate,
            description: debtDescription,
            notes: `فاتورة ${invoiceNumber}`,
            source: { saleId },
          });
          linkedDebtId = existingDebt.id;
          await tx.update(schema.sales).set({ linkedDebtId: existingDebt.id }).where(eq(schema.sales.id, saleId));
        } else {
          const created = await createReceivableDebtAccountWithIncrease(tx, {
            storeId: ctx.user.storeId,
            userId,
            customerName,
            customerPhone: customerPhone || null,
            ...(identity.customerProfileId ? { customerProfileId: identity.customerProfileId } : {}),
            description: debtDescription,
            notes: `مرتبط بفاتورة ${invoiceNumber}`,
            amountMinor,
            transactionDate: saleDate,
            transactionDescription: debtDescription,
            source: { saleId },
          });
          linkedDebtId = created.debtId;
          await tx.update(schema.sales).set({ linkedDebtId: created.debtId }).where(eq(schema.sales.id, saleId));
        }
      }

      // 6. Auto-create DELIVERY transaction (inside transaction)
      if (input.saleType === "delivery" && input.deliveryCompanyId) {
        const deliveryTxId = nanoid();
        await tx.insert(schema.deliveryTransactions).values({ id: deliveryTxId, storeId: ctx.user.storeId, deliveryCompanyId: input.deliveryCompanyId, saleId, transactionType: "sale", amountDinar: totalDinar, deliveryFee: input.deliveryFee || 0, transactionDate: saleDate, notes: `فاتورة ${invoiceNumber} - ${customerName}` });
        await tx.update(schema.deliveryCompanies).set({ pendingBalanceDinar: sql`pending_balance_dinar + ${totalDinar}`, totalDeliveries: sql`total_deliveries + 1` }).where(and(eq(schema.deliveryCompanies.id, input.deliveryCompanyId), eq(schema.deliveryCompanies.storeId, ctx.user.storeId)));
        await tx.update(schema.sales).set({ linkedDeliveryId: deliveryTxId }).where(eq(schema.sales.id, saleId));
      }

      if (input.paymentMethod === "cash" && input.saleType === "cash") {
        await requireCashTransaction({
          closedMessage: "القاصة مغلقة: افتح جلسة القاصة قبل تسجيل بيع نقدي، أو اختر طريقة دفع أخرى",
          storeId: ctx.user.storeId,
          userId: ctx.user.userId,
          transactionType: "sale",
          direction: "in",
          amountIQD: totalDinar,
          description: `بيع فاتورة #${invoiceNumber} — ${customerName}`,
          referenceType: "sale",
          referenceId: saleId,
          executor: tx,
        });
      }
      if (isPartialSale) {
        // The upfront money is its own evidence row: cash goes through the
        // till (open till required), electronic only reaches the journal.
        if (input.paymentMethod === "cash") {
          await requireCashTransaction({
            closedMessage: "القاصة مغلقة: افتح جلسة القاصة قبل تسجيل الدفعة المقدمة النقدية، أو اختر طريقة دفع أخرى",
            storeId: ctx.user.storeId,
            userId: ctx.user.userId,
            transactionType: "sale_down_payment",
            direction: "in",
            amountIQD: partialPaidNow,
            description: `دفعة مقدمة لفاتورة جزئية #${invoiceNumber} — ${customerName}`,
            referenceType: "sale",
            referenceId: saleId,
            executor: tx,
          });
        }
        const downPaymentJournal = await addJournalEntry({
          storeId: ctx.user.storeId,
          userId: ctx.user.userId,
          entryType: "sale_down_payment",
          description: `دفعة مقدمة لفاتورة جزئية #${invoiceNumber} — ${customerName} — ${partialPaidNow.toLocaleString()} IQD`,
          debitAmountIQD: partialPaidNow,
          referenceType: "sale",
          referenceId: saleId,
          relatedParty: customerName,
          entryDate: saleDate,
          executor: tx,
        });
        await postV5BankDocument(tx,ctx.user,{...input,paymentMethod:input.paymentMethod,currency:"IQD",journalEntryId:downPaymentJournal.id,reason:"دفعة بيع جزئي: "+invoiceNumber});
      }
      const saleJournal = await addJournalEntry({
        storeId: ctx.user.storeId,
        userId: ctx.user.userId,
        entryType: "sale",
        description: `بيع فاتورة #${invoiceNumber} — ${customerName} — ${totalDinar.toLocaleString()} IQD${receiptTag ? ` ${receiptTag}` : ""}`,
        debitAmountIQD: totalDinar,
        referenceType: "sale",
        referenceId: saleId,
        relatedParty: customerName,
        entryDate: saleDate,
        executor: tx,
      });

      if(input.saleType === "cash") await postV5BankDocument(tx,ctx.user,{...input,paymentMethod:input.paymentMethod,currency:"IQD",journalEntryId:saleJournal.id,reason:"بيع نقطة البيع: "+invoiceNumber});
      await captureSaleBasis(tx, ctx.user, saleId);
      // Loyalty monetary value and audit are part of the SAME sale transaction.
      const loyalty = isGuest ? { loyaltyPointsEarned: 0, loyaltyCustomerId: null, spinEligible: false, discountEligible: false, discountPoints: 0, customerTotalPoints: 0 } : await earnSaleLoyalty(tx, { storeId: ctx.user.storeId, userId }, {
        id: saleId, invoiceNumber, customerName, customerPhone,
        customerProfileId: identity.customerProfileId, totalPriceDinar: totalDinar,
      });
      // Serialized inventory is validated as quantity one per sale item. A
      // receipt with coverage must not commit without every covered phone.
      const covered = warrantyDays > 0 ? soldItems.filter(item => item.productType === "phone") : [];
      if (covered.length) {
        try {
          const numbers = await reserveWarrantyNumbers(tx, ctx.user.storeId, covered.length);
          const endDate = addBusinessDays(saleDate, warrantyDays);
          await tx.insert(schema.warranties).values(covered.map((item, index) => ({
            id: `wr-${nanoid(10)}`,
            storeId: ctx.user.storeId,
            saleId,
            saleItemId: item.saleItemId,
            warrantyNumber: numbers[index],
            customerName,
            customerPhone: customerPhone || null,
            deviceName: item.name,
            deviceModel: item.model || null,
            deviceColor: item.color || null,
            deviceImei: item.imei || null,
            deviceStorage: item.storage || null,
            warrantyType: "comprehensive",
            startDate: saleDate,
            durationDays: warrantyDays,
            endDate,
            conditions: null,
            exclusions: "لا تشمل: السقوط، الماء، الكسر، فتح الجهاز من جهة غير معتمدة",
            notes: input.warrantyNotes || null,
            status: "active",
          })));
        } catch (cause) {
          // Throw through the transaction boundary. Never swallow an insert
          // failure or expose raw SQL/device details to the cashier.
          throw new TRPCError({ code: "CONFLICT", message: "تعذر تسجيل ضمان الأجهزة، لم تُحفظ فاتورة البيع", cause });
        }
      }
      return { invoiceNumber, soldItems, loyalty, linkedDebtId };
    });
    // ========== END ATOMIC TRANSACTION ==========

    const invoiceNumber = txResult.invoiceNumber;
    if ("replay" in txResult && txResult.replay) {
      const previous = txResult.replay;
      const partial = previous.saleType === "partial" ? (await loadPartialSaleSummaries(db, { storeId: ctx.user.storeId, saleIds: [previous.id] })).get(previous.id) : undefined;
      return { ...txResult.loyalty, id: previous.id, invoiceNumber: previous.invoiceNumber, totalPriceDinar: previous.totalPriceDinar, totalPriceUSD: previous.totalPriceUSD, subtotalDinar: previous.subtotalDinar, discountAmount: previous.discountAmount, linkedDebtId: previous.linkedDebtId, duplicatePrevention: "request_identity" as const, guest: input.guest === true, activeRaffleTitle: null, ...(partial ?? {}) };
    }
    
    // === NON-CRITICAL SIDE EFFECTS (outside transaction — failures won't rollback the sale) ===

    const { loyaltyPointsEarned, loyaltyCustomerId, spinEligible, discountEligible,
      discountPoints, customerTotalPoints } = txResult.loyalty;
    // Raffle/public game participation is still legacy phone-only, never profile-owned.
    let activeRaffleTitle: string | null = null;
    if (!isGuest && customerPhone && !input.customerProfileId) {
      try {
        const [activeRaffle] = await db.select().from(schema.raffles)
          .where(and(eq(schema.raffles.storeId, ctx.user.storeId), sql`${schema.raffles.status} IN ('active', 'upcoming')`)).limit(1);
        activeRaffleTitle = activeRaffle?.title || null;
      } catch { /* display-only eligibility */ }
    }

    // Notifications for low stock (non-critical)
    for (const item of txResult.soldItems) {
      try {
        if (item.productType !== "phone") {
          const qty = item.remainingQuantity;
          if (qty <= 0) {
            const { createStoreNotification } = await import("./notificationRouter");
            await createStoreNotification({ storeId: ctx.user.storeId, type: "low_stock", category: "inventory", title: `نفذ المخزون: ${item.name}`, message: `${item.name} نفذ بالكامل - أعد الطلب من المورد`, relatedEntityId: item.inventoryId, relatedEntityType: "inventory", actionUrl: "/inventory", priority: "high" });
          } else if (qty <= 5) {
            const { createStoreNotification } = await import("./notificationRouter");
            await createStoreNotification({ storeId: ctx.user.storeId, type: "low_stock", category: "inventory", title: `مخزون منخفض: ${item.name}`, message: `الكمية المتبقية: ${qty} فقط`, relatedEntityId: item.inventoryId, relatedEntityType: "inventory", actionUrl: "/inventory", priority: "normal" });
          }
        }
      } catch (e) { /* non-critical */ }
    }

    return {
      id: saleId,
      invoiceNumber,
      subtotalDinar,
      discountAmount,
      totalPriceDinar: totalDinar,
      totalPriceUSD: totalUSD,
      linkedDebtId: txResult.linkedDebtId,
      duplicatePrevention: input.requestId ? "request_identity" as const : "not_guaranteed" as const,
      guest: isGuest,
      ...(isPartialSale ? { paidNowDinar: partialPaidNow, remainingDinar: partialRemaining } : {}),
      loyaltyPointsEarned,
      spinEligible,
      loyaltyCustomerId,
      discountEligible,
      discountPoints,
      activeRaffleTitle,
      customerTotalPoints,
    };
    } catch (error: any) {
      console.error('[Sales Create Error]', error?.message || error);
      throw error;
    }
  }),
  // Update sale
  update: protectedProcedure.use(requirePermission("salesEdit")).input(updateSaleSchema.extend({ reason: z.string().trim().min(3).max(500).optional() })).mutation(async ({ input, ctx }) => {
    const { id, warrantyPeriod, warrantyDays, reason, ...data } = input;
    let isProfileSale = false;
    let isGuestSale = false;
    await db.transaction(async (tx) => {
      await lockStoreFinance(ctx.user.storeId, tx);
      // SECURITY: Verify and lock the same-store source before a period-safe edit.
      const [existingSale] = await tx.select().from(schema.sales)
        .where(and(eq(schema.sales.id, id), eq(schema.sales.storeId, ctx.user.storeId)))
        .limit(1)
        .for("update");
      if (!existingSale) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'عملية البيع غير موجودة' });
      }
      if (existingSale.status === "voided") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن تعديل فاتورة ملغاة" });
      }
      await assertSaleHistoryWritable({ storeId: ctx.user.storeId, saleDate: existingSale.saleDate, effectiveDate: businessDate(), executor: tx });
      assertProfileSnapshotUnchanged(existingSale, data);
      isProfileSale = Boolean(existingSale.customerProfileId);
      if (customerWorkflowEnabled()) {
        const [guest] = await tx.select().from(customerGuestSales).where(and(eq(customerGuestSales.storeId, ctx.user.storeId), eq(customerGuestSales.saleId, id))).limit(1);
        isGuestSale = !!guest;
      }
      const updateData: any = { ...data };
      delete updateData.customerProfileId; // selector is immutable, never attach legacy history
      if (data.saleDate !== undefined) {
        const requestedDate = parseCanonicalBusinessDate(data.saleDate);
        const originalDate = parseCanonicalBusinessDate(existingSale.saleDate);
        await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: originalDate, executor: tx });
        await assertAccountingPeriodOpen({ storeId: ctx.user.storeId, effectiveDate: requestedDate, executor: tx });
        if (requestedDate !== originalDate) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن تغيير تاريخ فاتورة معتمدة مباشرة؛ استخدم تسوية محاسبية موثقة" });
        }
        updateData.saleDate = requestedDate;
      }
      if (warrantyDays !== undefined) {
        updateData.warrantyDays = warrantyDays;
      } else if (warrantyPeriod === "none") {
        updateData.warrantyDays = 0;
      }
      // One atomic, minimal before/after event. Unlike the non-blocking audit
      // middleware, a failed history insert cannot leave an unaudited edit.
      const before: Record<string, unknown> = {};
      const after: Record<string, unknown> = {};
      for (const key of ["sellerName", "customerName", "customerPhone", "saleDate", "warrantyDays", "warrantyNotes"] as const) {
        if (updateData[key] !== undefined && (existingSale[key] ?? null) !== (updateData[key] ?? null)) {
          before[key] = existingSale[key] ?? null;
          after[key] = updateData[key];
        }
      }
      await tx.update(schema.sales).set(updateData).where(and(eq(schema.sales.id, id), eq(schema.sales.storeId, ctx.user.storeId)));
      if (Object.keys(after).length) await tx.insert(schema.auditLog).values({
        id: nanoid(), storeId: ctx.user.storeId, userId: ctx.user.userId,
        action: "sales.update", resource: "sales", resourceId: id,
        details: JSON.stringify({ source: "sales.update", before, after, reason: reason || null, reasonProvided: Boolean(reason), actorRole: ctx.user.role }),
      });
    });

    // Sync loyalty customer when phone is added/updated on a sale
    if (input.customerPhone && !isProfileSale && !isGuestSale) {
      try {
        const [existing] = await db.select().from(schema.loyaltyCustomers)
          .where(and(
            eq(schema.loyaltyCustomers.storeId, ctx.user.storeId),
            eq(schema.loyaltyCustomers.phone, input.customerPhone),
            legacyLoyaltyOnly()
          ))
          .limit(1);
        if (existing) {
          // Update name if changed
          if (input.customerName && input.customerName !== existing.name) {
            await db.update(schema.loyaltyCustomers)
              .set({ name: input.customerName, lastVisit: new Date() })
              .where(eq(schema.loyaltyCustomers.id, existing.id));
          }
        } else {
          // Create loyalty customer from sale edit
          await db.insert(schema.loyaltyCustomers).values({
            userId: ctx.user.userId,
            storeId: ctx.user.storeId,
            phone: input.customerPhone,
            name: input.customerName || null,
            totalPoints: 0,
            lifetimePoints: 0,
          });
        }
      } catch (e) {
        console.error('[Loyalty Sync Error]', e);
      }
    }

    return { success: true };
  }),

  // Update sale item
  updateItem: protectedProcedure.use(requirePermission("salesEdit")).use(auditSaleItemUpdate).input(z.object({
    saleId: z.string(),
    itemId: z.string(),
    data: saleItemUpdateSchema,
  })).mutation(async ({ input, ctx }) => {
    // SECURITY: the parent sale and the line are locked in ONE transaction and
    // both are store-scoped (prevents IDOR and a race with a concurrent void).
    return db.transaction(async (tx) => {
      await lockStoreFinance(ctx.user.storeId, tx);
      const [parentSale] = await tx.select().from(schema.sales)
        .where(and(eq(schema.sales.id, input.saleId), eq(schema.sales.storeId, ctx.user.storeId)))
        .limit(1).for("update");
      if (!parentSale) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'عملية البيع غير موجودة' });
      }
      assertCustomerProfileWritable(parentSale);
      if (parentSale.status === "voided") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن تعديل بنود فاتورة ملغاة" });
      }
      await assertSaleHistoryWritable({ storeId: ctx.user.storeId, saleDate: parentSale.saleDate, effectiveDate: businessDate(), executor: tx });
      if (input.data.priceDinar !== undefined || input.data.priceUSD !== undefined || input.data.quantity !== undefined || input.data.inventoryId !== undefined) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن تعديل الكمية أو السعر في فاتورة معتمدة. استخدم مرتجعاً أو استبدالاً أو إلغاء الفاتورة." });
      }
      const [line] = await tx.select().from(schema.saleItems)
        .where(and(eq(schema.saleItems.id, input.itemId), eq(schema.saleItems.saleId, input.saleId), eq(schema.saleItems.storeId, ctx.user.storeId)))
        .limit(1).for("update");
      if (!line) {
        throw new TRPCError({ code: "NOT_FOUND", message: "بند الفاتورة غير موجود" });
      }
      // Source identity is immutable on a posted line: the classification and the
      // serial number decide how a later void/return restores stock. A changed
      // value is rejected; an unchanged value echoed by the form is accepted.
      if (input.data.productType !== undefined && input.data.productType !== line.productType) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن تغيير نوع المنتج في فاتورة معتمدة؛ يحدد نوع المنتج طريقة إعادة المخزون عند الإلغاء أو الإرجاع." });
      }
      if (input.data.imei !== undefined && (input.data.imei || null) !== (line.imei || null)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "لا يمكن تغيير IMEI في فاتورة معتمدة؛ استخدم الاستبدال لتغيير الجهاز." });
      }
      const safe: Record<string, string> = {};
      for (const key of ["name", "model", "color", "storage"] as const) {
        const value = input.data[key];
        if (value !== undefined) safe[key] = value;
      }
      if (Object.keys(safe).length > 0) {
        await tx.update(schema.saleItems).set(safe)
          .where(and(eq(schema.saleItems.id, input.itemId), eq(schema.saleItems.saleId, input.saleId), eq(schema.saleItems.storeId, ctx.user.storeId)));
      }
      return { success: true };
    });
  }),
  // Compatibility contract: the previous delete action now voids the posted
  // source document, including all remaining financial and inventory effects.
  delete: protectedProcedure.use(requirePermission("salesDelete")).use(auditSaleDelete).input(z.object({
    id: z.string().min(1),
    reason: saleVoidReasonSchema,
    requestId: operationRequestId.optional(),
  })).mutation(async ({ input, ctx }) => {
    return db.transaction((tx) => stockSaleOperation(tx, ctx.user, "sales.delete", input, async () => {
    const result = await voidPostedSale(tx, {
      saleId: input.id,
      storeId: ctx.user.storeId,
      userId: ctx.user.userId,
      performedBy: ctx.user.name || ctx.user.userId,
      reason: input.reason,
      voidDate: businessDate(),
    });
    return { success: true, status: "voided", ...result };
    }));
  }),

  // Delete sale item
  deleteItem: protectedProcedure.use(requirePermission("salesDelete")).use(auditSaleItemDelete).input(z.object({
    saleId: z.string(),
    itemId: z.string(),
  })).mutation(async ({ input, ctx }) => {
    // SECURITY: Verify parent sale belongs to user's store (prevents IDOR)
    const [parentSale] = await db.select({ id: schema.sales.id, status: schema.sales.status }).from(schema.sales)
      .where(and(eq(schema.sales.id, input.saleId), eq(schema.sales.storeId, ctx.user.storeId)))
      .limit(1);
    if (!parentSale) {
      throw new TRPCError({ code: 'NOT_FOUND', message: 'عملية البيع غير موجودة' });
    }
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: parentSale.status === "voided" ? "الفاتورة ملغاة مسبقاً" : "لا يمكن حذف بند من فاتورة معتمدة. استخدم المرتجع أو الاستبدال أو إلغاء الفاتورة.",
    });
  }),

  // Get profit statistics (scoped to store)
  // OPTIMIZED: Uses SQL aggregation instead of fetching all rows
  profitStats: protectedProcedure.use(requirePermission("salesView")).query(async ({ ctx }) => {
    const storeId = ctx.user.storeId;
    
    try {
    // Use parallel SQL aggregation queries instead of loading all rows
    const [salesAgg, costAgg, returnsAgg] = await Promise.all([
      // Sales aggregation
      db.execute(sql`SELECT 
        COALESCE(SUM(totalPriceDinar), 0) as totalSalesDinar,
        COALESCE(SUM(totalPriceUSD), 0) as totalSalesUSD,
        COUNT(*) as salesCount
        FROM sales WHERE store_id = ${storeId} AND status = 'posted'`),
      // COGS from sale_items (consistent with accounting overview)
      db.execute(sql`SELECT 
        COALESCE(SUM(si.purchase_cost_dinar * (si.quantity - si.returned_quantity)), 0) as totalPurchaseCostDinar,
        COUNT(*) as soldItemsCount
        FROM sale_items si
        JOIN sales s ON si.sale_id = s.id
        WHERE s.store_id = ${storeId} AND s.status = 'posted' AND ${rawSaleItemNotExchangedOut()}`),
      // Returns aggregation
      db.execute(sql`SELECT 
        COALESCE(SUM(refundAmountDinar), 0) as totalRefundsDinar,
        COUNT(*) as returnsCount
        FROM \`returns\` WHERE status = 'completed' AND store_id = ${storeId} AND ${rawReturnOnPostedSale('returns')}`),
    ]);
    
    const salesRow = (salesAgg as any)[0]?.[0] || {};
    const costRow = (costAgg as any)[0]?.[0] || {};
    const retRow = (returnsAgg as any)[0]?.[0] || {};
    
    const totalSalesDinar = Number(salesRow.totalSalesDinar) || 0;
    const totalSalesUSD = Number(salesRow.totalSalesUSD) || 0;
    const totalPurchaseCostDinar = Number(costRow.totalPurchaseCostDinar) || 0;
    const totalMaintenanceCostDinar = 0; // maintenance cost is included in purchaseCostDinar at sale time
    const totalRefundsDinar = Number(retRow.totalRefundsDinar) || 0;
    
    const totalCostDinar = totalPurchaseCostDinar + totalMaintenanceCostDinar;
    const grossProfitDinar = totalSalesDinar - totalCostDinar;
    const netProfitDinar = grossProfitDinar - totalRefundsDinar;
    const profitMargin = totalSalesDinar > 0 ? (netProfitDinar / totalSalesDinar) * 100 : 0;
    
    return {
      totalSalesDinar,
      totalSalesUSD,
      totalPurchaseCostDinar,
      totalMaintenanceCostDinar,
      totalCostDinar,
      totalRefundsDinar,
      grossProfitDinar,
      netProfitDinar,
      profitMargin,
      salesCount: Number(salesRow.salesCount) || 0,
      soldItemsCount: Number(costRow.soldItemsCount) || 0,
      returnsCount: Number(retRow.returnsCount) || 0,
    };
    } catch (error) {
      console.error("profitStats error:", error);
      return {
        totalSalesDinar: 0, totalSalesUSD: 0, totalPurchaseCostDinar: 0,
        totalMaintenanceCostDinar: 0, totalCostDinar: 0, totalRefundsDinar: 0,
        grossProfitDinar: 0, netProfitDinar: 0, profitMargin: 0,
        salesCount: 0, soldItemsCount: 0, returnsCount: 0,
      };
    }
  }),

  // Bulk action preserves every posted source sale and reverses all effects.
  bulkDelete: protectedProcedure.use(requirePermission("salesDelete")).use(bulkOperationRateLimit).use(auditSaleBulkDelete).input(z.object({
    ids: z.array(z.string().min(1)).min(1).max(100),
    reason: saleVoidReasonSchema,
    requestId: operationRequestId.optional(),
  })).mutation(async ({ input, ctx }) => {
    const voidDate = businessDate();
    return db.transaction((tx) => stockSaleOperation(tx, ctx.user, "sales.bulkDelete", input, async () => {
      for (const saleId of input.ids) {
        await voidPostedSale(tx, {
          saleId,
          storeId: ctx.user.storeId,
          userId: ctx.user.userId,
          performedBy: ctx.user.name || ctx.user.userId,
          reason: input.reason,
          voidDate,
        });
      }
    return { success: true, status: "voided", count: input.ids.length };
    }));
  }),

  // Product Turnover Analysis (معدل دوران الأصناف)
  productTurnover: protectedProcedure.use(requirePermission("salesView")).input(z.object({
    dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isCanonicalBusinessDate, "التاريخ غير صالح").optional(),
    dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isCanonicalBusinessDate, "التاريخ غير صالح").optional(),
    productType: z.enum(["phone", "accessory", "spare_part", "other"]).optional(),
    limit: z.number().min(1).max(100).default(20),
  }).optional()).query(async ({ input, ctx }) => {
    const storeId = ctx.user.storeId;
    const limit = input?.limit || 20;

    // Sale and return facts are attributed to their own effective business dates.
    const reportInput = { storeId, dateFrom: input?.dateFrom, dateTo: input?.dateTo, productType: input?.productType, limit };
    const [topSellers, topProfit, stats] = await Promise.all([
      loadHistoricalProducts(reportInput, "quantity"),
      loadHistoricalProducts(reportInput, "profit"),
      loadHistoricalProductTotals(reportInput),
    ]);
    return { topSellers, topProfit, stats };
  }),
});
