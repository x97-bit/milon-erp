import { v2Enabled } from './v2Gate';
import { postStockWriterMovement } from "./v4stockWriter";
import { and, eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { nanoid } from "nanoid";
import { schema } from "./db";
import { returnPostings } from "../drizzle/rem24return";
import { assertAccountingPeriodOpen } from "./accountingPeriodGuard";
import { assertSaleHistoryWritable } from "./accountingHistoryGuard";
import { lockStoreFinance } from "./storeFinanceLock";
import { addJournalEntry, requireCashTransaction } from "./financePostingService";
import { calculateSaleInventoryDecision } from "./saleInventory";
import { replacementInventoryConditions } from "./replacementInventory";
import { normalizeImei, assertImeisAvailable } from "./imeiGuard";
import { assertCustomerProfileWritable, assertSaleDebtProfileLink } from "./customerSaleIdentity";
import { findLoyaltyCustomer, loyaltyAuditIdentity } from "./customerLoyalty";

type Executor = any;
function conflict(message = "تعذر العكس بأمان: تغير السجل المرتبط أو لا يتوفر دليل ترحيل مكتمل"): never {
  throw new TRPCError({ code: "CONFLICT", message });
}
function whole(value: unknown) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 0) conflict();
  return n;
}
const monetary = (row: any, installment: boolean) => ({
  total: whole(installment ? row.totalPrice : row.totalAmount), paid: whole(row.paidAmount), remaining: whole(row.remainingAmount),
});
const receiptFacts = (rows: any[]) => rows.map(row => ({ id: row.id, amount: Number(row.amount), method: row.paymentMethod || "cash" })).sort((a, b) => String(a.id).localeCompare(String(b.id)));
const chargeFacts = (rows: any[]) => rows.map(row => ({ id: row.id, amount: Number(row.amount), saleId: row.saleId })).sort((a, b) => String(a.id).localeCompare(String(b.id)));
/** Snapshot only return-owned state while caller holds store/sale/account locks. */
export async function captureReturnPosting(tx: Executor, sale: any, item: any, storeId: string) {
  const installment = sale.saleType === "installment";
  const accountId = installment ? sale.linkedInstallmentId : ["credit", "partial"].includes(sale.saleType) ? sale.linkedDebtId : null;
  let account: any = null, payments: any[] = [], charges: any[] = [];
  if (accountId) {
    const table = installment ? schema.installments : schema.debts;
    [account] = await tx.select().from(table).where(and(eq(table.id, accountId), eq(table.storeId, storeId))).limit(1).for("update");
    if (!account) conflict();
    const paymentTable = installment ? schema.installmentPayments : schema.debtPayments;
    payments = await tx.select().from(paymentTable).where(eq(installment ? schema.installmentPayments.installmentId : schema.debtPayments.debtId, accountId)).for("update");
    const chargeTable = installment ? schema.installmentTransactions : schema.debtTransactions;
    charges = await tx.select().from(chargeTable).where(and(eq(installment ? schema.installmentTransactions.installmentId : schema.debtTransactions.debtId, accountId), eq(chargeTable.saleId, sale.id))).for("update");
  }
  const warranties = await tx.select().from(schema.warranties).where(and(eq(schema.warranties.storeId, storeId), eq(schema.warranties.saleId, sale.id), eq(schema.warranties.saleItemId, item.id))).for("update");
  const loyalty = sale.customerProfileId || sale.customerPhone
    ? await findLoyaltyCustomer(tx, storeId, { customerProfileId: sale.customerProfileId, phone: sale.customerPhone || undefined }, true) : null;
  const points = loyalty ? await tx.select().from(schema.pointsTransactions).where(and(eq(schema.pointsTransactions.storeId, storeId), eq(schema.pointsTransactions.invoiceId, sale.id))).for("update") : [];
  let company: any = null;
  if (sale.saleType === "delivery" && sale.deliveryCompanyId) {
    [company] = await tx.select().from(schema.deliveryCompanies).where(and(eq(schema.deliveryCompanies.id, sale.deliveryCompanyId), eq(schema.deliveryCompanies.storeId, storeId))).limit(1).for("update");
    if (!company) conflict();
  }
  return { account, payments, charges, warranties, loyalty, points, company };
}
export async function saveReturnPosting(tx: Executor, params: { sale: any; item: any; record: any; before: any; after: any; effects: any; storeId: string; priorReturnIds: string[]; exchangeIds: string[] }) {
  const { sale, item, record, before, after, effects, storeId } = params;
  const added = (old: any[], fresh: any[]) => fresh.filter(row => !old.some(prior => prior.id === row.id));
  const payments = added(before.payments, after.payments);
  const charges = added(before.charges, after.charges);
  const points = added(before.points, after.points);
  const posting = { version: 1, saleType: sale.saleType, paymentMethod: sale.paymentMethod || "cash", itemStatus: item.status,
    priorReturnIds: params.priorReturnIds, exchangeIds: params.exchangeIds,
    before: { account: before.account, loyalty: before.loyalty }, after: { account: after.account, loyalty: after.loyalty },
    receiptFacts: receiptFacts(after.payments), chargeFacts: chargeFacts(after.charges),
    payments, charges, points, warranties: before.warranties.filter((row: any) => row.status === "active" && after.warranties.some((next: any) => next.id === row.id && next.status === "voided")).map((row: any) => row.id),
    deliveryCount: before.company && after.company ? whole(before.company.totalDeliveries || 0) - whole(after.company.totalDeliveries || 0) : 0,
    effects, amount: whole(record.refundAmountDinar), quantity: whole(record.quantity), inventoryId: item.inventoryId,
  };
  const postingJson = JSON.stringify(posting);
  if (Buffer.byteLength(postingJson) > 60_000) conflict("دليل المرتجع أكبر من الحد الآمن؛ تعذر الاعتماد");
  await tx.insert(returnPostings).values({ id: nanoid(), storeId, returnId: record.id, postingJson });
}

/** Full reversal of one posted return (which may itself be partial). No legacy guessing. */
export async function reversePostedReturn(tx: Executor, actor: { storeId: string; userId: string }, input: { id: string; reversalDate: string; reason: string }) {
  const { storeId, userId } = actor;
  await lockStoreFinance(storeId, tx);
  const [record] = await tx.select().from(schema.returns).where(and(eq(schema.returns.id, input.id), eq(schema.returns.storeId, storeId))).limit(1).for("update");
  if (!record) throw new TRPCError({ code: "NOT_FOUND", message: "سجل المرتجع غير موجود" });
  const [evidence] = await tx.select().from(returnPostings).where(and(eq(returnPostings.returnId, record.id), eq(returnPostings.storeId, storeId))).limit(1).for("update");
  if (!evidence) conflict("هذا المرتجع تاريخي بلا دليل ترحيل تفصيلي؛ يلزم تصحيح معتمد منفصل، ولن تُخمن قنواته أو مزاياه");
  if (evidence.reversalId) {
    if (evidence.reversalReason !== input.reason || evidence.reversalDate !== input.reversalDate) conflict("المرتجع معكوس بالفعل؛ راجع دليل العكس الأصلي");
    return JSON.parse(evidence.resultJson);
  }
  if (record.status !== "completed") conflict("يمكن عكس مرتجع مكتمل فقط");
  if (input.reversalDate < record.returnDate) conflict("تاريخ العكس لا يسبق المرتجع الأصلي");
  const p = JSON.parse(evidence.postingJson);
  if ((p.effects?.bankRefundJournalIds?.length || p.effects?.bankRefundLinks?.length) && !v2Enabled(storeId,'bank')) conflict('لا يمكن عكس المستند دون استعادة ربط الحساب البنكي الأصلي');
  if (p.version !== 1 || p.amount !== whole(record.refundAmountDinar) || p.quantity !== whole(record.quantity)) conflict();
  await assertAccountingPeriodOpen({ storeId, effectiveDate: input.reversalDate, executor: tx });
  const [sale] = await tx.select().from(schema.sales).where(and(eq(schema.sales.id, record.saleId), eq(schema.sales.storeId, storeId))).limit(1).for("update");
  if (!sale || sale.status === "voided" || sale.saleType !== p.saleType || (sale.paymentMethod || "cash") !== p.paymentMethod) conflict();
  assertCustomerProfileWritable(sale);
  await assertSaleHistoryWritable({ storeId, saleDate: sale.saleDate, effectiveDate: input.reversalDate, executor: tx });
  if (record.returnDate < sale.saleDate) await assertSaleHistoryWritable({ storeId, saleDate: record.returnDate, effectiveDate: input.reversalDate, executor: tx });
  const [item] = await tx.select().from(schema.saleItems).where(and(eq(schema.saleItems.id, record.saleItemId), eq(schema.saleItems.saleId, sale.id), eq(schema.saleItems.storeId, storeId))).limit(1).for("update");
  if (!item || item.inventoryId !== p.inventoryId || whole(item.returnedQuantity) < p.quantity) conflict();
  // Cumulative discount rounding and benefit entitlement require LIFO correction.
  const later = await tx.select().from(schema.returns).where(and(eq(schema.returns.saleId, sale.id), eq(schema.returns.storeId, storeId), eq(schema.returns.status, "completed"))).for("update");
  if (!Array.isArray(p.priorReturnIds) || later.some((row: any) => row.id !== record.id && !p.priorReturnIds.includes(row.id))) conflict("اعكس أحدث مرتجع للفاتورة أولاً للحفاظ على توزيع الخصم والاستحقاق");
  const exchanges = await tx.select().from(schema.exchanges).where(and(eq(schema.exchanges.saleId, sale.id), eq(schema.exchanges.storeId, storeId), eq(schema.exchanges.status, "completed"))).for("update");
  if (!Array.isArray(p.exchangeIds) || exchanges.some((row: any) => row.originalItemId === item.id || !p.exchangeIds.includes(row.id))) conflict("تعذر العكس بعد استبدال لاحق؛ راجع التسلسل التجاري");
  const current = await captureReturnPosting(tx, sale, item, storeId);
  const installment = sale.saleType === "installment";
  if (p.after.account) {
    const account = current.account;
    if (!account || account.id !== p.after.account.id || account.currency !== "IQD") conflict();
    assertCustomerProfileWritable(account);
    if (!installment) { assertSaleDebtProfileLink(sale, account); if (account.direction !== "receivable") conflict(); }
    if (!["active", "paid", "completed", "overdue", "cancelled"].includes(account.status)) conflict();
    if (JSON.stringify(monetary(account, installment)) !== JSON.stringify(monetary(p.after.account, installment)) ||
      JSON.stringify(receiptFacts(current.payments)) !== JSON.stringify(p.receiptFacts) ||
      JSON.stringify(chargeFacts(current.charges)) !== JSON.stringify(p.chargeFacts)) conflict("تغير حساب التمويل بعد المرتجع؛ يلزم تسوية معتمدة قبل العكس");
  }
  const [inventory] = await tx.select().from(schema.inventory).where(and(eq(schema.inventory.id, item.inventoryId), replacementInventoryConditions(storeId))).limit(1).for("update");
  if (!inventory) conflict();
  let decision;
  try { decision = calculateSaleInventoryDecision(inventory, p.quantity); } catch { conflict("الكمية المرتجعة بيعت أو حجزت ولم تعد متاحة للعكس"); }
  if (decision.isSerialized) {
    if (inventory.saleId || normalizeImei(item.imei) !== normalizeImei(inventory.imei)) conflict("هوية الجهاز أو ملكيته تغيرت؛ تعذر العكس");
    const imei = normalizeImei(inventory.imei);
    if (imei) await assertImeisAvailable(tx, storeId, [imei], { excludeInventoryId: inventory.id, excludePurchaseId: inventory.purchaseId || undefined });
  }
  const reversalId = nanoid();
  const description = `عكس مرتجع ${record.id} — ${input.reason}`;
  // Customer explicitly returns the original refund; channels never change.
  // Never attach a recovery of cash debt receipts to an electronic sale's bank proof.
  const mixed = sale.saleType === 'partial' && p.paymentMethod !== 'cash';
  const cash = whole(p.effects.cashRefund) > 0 ? await requireCashTransaction({ storeId, userId, transactionType: "return_reversal", direction: "in", amountIQD: p.effects.cashRefund, referenceType: mixed ? "return_reversal" : "sale", referenceId: mixed ? reversalId : sale.id, description, executor: tx }) : null;
  if (cash) await addJournalEntry({ storeId, userId, entryType: "return_reversal", debitAmountIQD: p.effects.cashRefund, referenceType: "cash_transaction", referenceId: cash.id, description, entryDate: input.reversalDate, relatedParty: sale.customerName, executor: tx });
  const paymentTable = installment ? schema.installmentPayments : schema.debtPayments;
  const accountTable = installment ? schema.installments : schema.debts;
  const paymentResults: string[] = [];
  if (p.before.account) {
    const before = monetary(p.before.account, installment), after = monetary(p.after.account, installment);
    const released = p.payments.reduce((sum: number, row: any) => sum - Number(row.amount), 0);
    if (!Number.isSafeInteger(released) || released < 0 || before.paid - after.paid !== released) conflict();
    for (const payment of p.payments) {
      const amount = -Number(payment.amount); if (!Number.isSafeInteger(amount) || amount <= 0) conflict();
      const id = nanoid(); paymentResults.push(id);
      await tx.insert(paymentTable).values({ id, ...(installment ? { installmentId: p.before.account.id, monthNumber: null } : { debtId: p.before.account.id }), amount: String(amount), paymentDate: input.reversalDate, paymentMethod: payment.paymentMethod || "cash", notes: `${description} — إيصال الأصل ${payment.id}` });
      if (payment.paymentMethod && payment.paymentMethod !== "cash") await addJournalEntry({ storeId, userId, entryType: "sale_refund", debitAmountIQD: amount, referenceType: installment ? "installment_payment" : "debt_payment", referenceId: id, description, entryDate: input.reversalDate, relatedParty: sale.customerName, executor: tx });
    }
    await tx.update(accountTable).set({ ...(installment ? { totalPrice: String(before.total), nextPaymentDate: p.before.account.nextPaymentDate } : { totalAmount: String(before.total) }), paidAmount: String(before.paid), remainingAmount: String(before.remaining), status: p.before.account.status, updatedAt: new Date() }).where(and(eq(accountTable.id, p.before.account.id), eq(accountTable.storeId, storeId)));
    const chargeTable = installment ? schema.installmentTransactions : schema.debtTransactions;
    for (const charge of p.charges) await tx.insert(chargeTable).values({ id: nanoid(), ...(installment ? { installmentId: p.before.account.id, returnId: record.id } : { debtId: p.before.account.id, description }), type: "adjustment", amount: String(-Number(charge.amount)), transactionDate: input.reversalDate, saleId: sale.id, notes: `${description} — قيد الأصل ${charge.id}` });
  }
  const debtCut = p.charges.reduce((sum: number, row: any) => sum - Number(row.amount), 0);
  const upfront = sale.saleType === "partial" ? p.amount - debtCut : sale.saleType === "cash" ? p.amount : 0;
  if (!Number.isSafeInteger(upfront) || upfront < 0) conflict();
  if (upfront > 0 && p.paymentMethod !== "cash") await addJournalEntry({ storeId, userId, entryType: "sale_refund", debitAmountIQD: upfront, referenceType: "sale", referenceId: sale.id, description, relatedParty: sale.customerName, entryDate: input.reversalDate, executor: tx });
  if (sale.saleType === "delivery") {
    if (!current.company || !Number.isSafeInteger(current.company.pendingBalanceDinar)) conflict();
    await tx.update(schema.deliveryCompanies).set({ pendingBalanceDinar: current.company.pendingBalanceDinar + p.amount, totalDeliveries: whole(current.company.totalDeliveries || 0) + p.deliveryCount, updatedAt: new Date() }).where(and(eq(schema.deliveryCompanies.id, current.company.id), eq(schema.deliveryCompanies.storeId, storeId)));
    await tx.insert(schema.deliveryTransactions).values({ id: nanoid(), storeId, deliveryCompanyId: current.company.id, saleId: sale.id, transactionType: "adjustment", amountDinar: p.amount, transactionDate: input.reversalDate, notes: description });
  }
  if (p.points.length) {
    if (!current.loyalty || !p.before.loyalty || current.loyalty.id !== p.before.loyalty.id) conflict();
    const totalDelta = whole(p.before.loyalty.totalPoints) - whole(p.after.loyalty.totalPoints);
    const lifetimeDelta = whole(p.before.loyalty.lifetimePoints) - whole(p.after.loyalty.lifetimePoints);
    const total = whole(current.loyalty.totalPoints) + totalDelta, lifetime = whole(current.loyalty.lifetimePoints) + lifetimeDelta;
    if (totalDelta < 0 || lifetimeDelta < 0 || total > 2_000_000_000 || lifetime > 2_000_000_000) conflict();
    await tx.update(schema.loyaltyCustomers).set({ totalPoints: total, lifetimePoints: lifetime }).where(and(eq(schema.loyaltyCustomers.id, current.loyalty.id), eq(schema.loyaltyCustomers.storeId, storeId)));
    for (const point of p.points) await tx.insert(schema.pointsTransactions).values({ storeId, userId, ...loyaltyAuditIdentity(current.loyalty), invoiceId: sale.id, pointsAdded: 0, pointsDeducted: -whole(point.pointsDeducted), reason: "return", notes: `${description} — نقاط الأصل ${point.id}` });
  }
  for (const id of p.warranties) {
    const warranty = current.warranties.find((row: any) => row.id === id);
    if (!warranty || warranty.status !== "voided") conflict("تغير استحقاق الضمان بعد المرتجع؛ تعذر تفعيله تلقائياً");
    await tx.update(schema.warranties).set({ status: warranty.endDate < input.reversalDate ? "expired" : "active", updatedAt: new Date() }).where(and(eq(schema.warranties.id, id), eq(schema.warranties.storeId, storeId)));
  }
  await tx.update(schema.inventory).set(decision.isSerialized ? { status: "sold", itemStatus: "sold", saleId: sale.id } : { quantity: decision.remainingQuantity, status: decision.nextStatus }).where(and(eq(schema.inventory.id, inventory.id), eq(schema.inventory.storeId, storeId)));
  if (decision.isSerialized && inventory.purchaseId) await tx.update(schema.supplierPurchases).set({ status: "sold" }).where(and(eq(schema.supplierPurchases.id, inventory.purchaseId), eq(schema.supplierPurchases.storeId, storeId)));
  await postStockWriterMovement(tx, { actor, item: inventory, quantityBefore: Number(inventory.quantity), quantityAfter: Number(inventory.quantity) - p.quantity, unitCostDinar: Number(item.purchaseCostDinar ?? inventory.totalCostDinar ?? inventory.purchasePriceDinar ?? 0), movement: { id: nanoid(), storeId, inventoryItemId: inventory.id, movementType: "out", quantity: p.quantity, productName: item.name || item.model || "منتج", productType: item.productType, imei: item.imei, source: "inventory", destination: "return_reversal", referenceType: "return_reversal", referenceId: reversalId, performedBy: userId, notes: description, movementDate: input.reversalDate } });
  await tx.update(schema.saleItems).set({ returnedQuantity: whole(item.returnedQuantity) - p.quantity, status: p.itemStatus }).where(and(eq(schema.saleItems.id, item.id), eq(schema.saleItems.storeId, storeId)));
  // sale_return is an accounting adjustment in dailyMoney, NOT another receipt.
  // Actual recovered money is only the till entry / channel-preserving receipts above.
  const journal = await addJournalEntry({ storeId, userId, entryType: "sale_return", debitAmountIQD: p.amount, referenceType: "return_reversal", referenceId: reversalId, description, relatedParty: sale.customerName, entryDate: input.reversalDate, executor: tx });
  await tx.update(schema.returns).set({ status: "reversed", updatedAt: new Date() }).where(and(eq(schema.returns.id, record.id), eq(schema.returns.storeId, storeId)));
  const result = { id: reversalId, returnId: record.id, status: "reversed" as const, cashTransactionId: cash?.id || null, journalEntryId: journal.id, restoredPaymentIds: paymentResults };
  await tx.update(returnPostings).set({ reversalId, reversalDate: input.reversalDate, reversalReason: input.reason, reversedBy: userId, resultJson: JSON.stringify(result) }).where(and(eq(returnPostings.returnId, record.id), eq(returnPostings.storeId, storeId)));
  return result;
}
