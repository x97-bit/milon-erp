import { assertNoActiveFreight } from "./v2freightGuard";
import { z } from 'zod';
import { TRPCError } from '@trpc/server';
import { randomUUID, createHash } from 'node:crypto';
import { and, eq, desc, sql } from 'drizzle-orm';
import { db, schema } from './db';
import { router, protectedProcedure } from './trpc';
import { requirePermission } from './permissionMiddleware';
import { requireV2 } from './v2Gate';
import { lockStoreFinance } from './storeFinanceLock';
import { assertAccountingPeriodOpen, isCanonicalBusinessDate } from './accountingPeriodGuard';
import { operationRequestId, withOperation } from './operationReceipt';
import { requireCashTransaction, addJournalEntry, getActiveSession, getLiveTillBalance } from './financePostingService';
import { operationSettlementDates } from './operationSettlement';
import { assertImeisAvailable } from './imeiGuard';
import { postInventoryMovement } from './rem24inventoryPosting';
import { loadPurchaseTermsState } from './purchasePaymentTerms';
import { reviewSupplierReturn } from './rem24SupplierReview';
import { parseUnits, formatUnits, limits, type Currency } from '../shared/operationMoney';
import { businessDate } from '../shared/businessDate';
import { loadPurchaseCorrections, correctedPurchase } from './purchaseCorrection';
import { loadPreturnPaymentEvidence, paymentLinks, evidenceUnits, PRETURN_PAYMENT_LINK, validatePreturnSettlement, validatePreturnEntries } from './v2preturnEvidence';
import { postPreturnBank } from './v2preturnBank';
import { preturnDocuments as documents, preturnLines as lines, preturnCredits as credits, preturnEntries as entries, preturnAllocations as allocations } from '../drizzle/v2preturn';
import { preturnSettlementBoundary, validatePreturnReversalLine } from './v4preturnEligibility';
import { PROPORTIONAL_PRETURN_POLICY, loadPreturnFreightBasis, requireProportionalPreturn, proportionalPreturnEnabled, preturnProportionalCalculation, validatePersistedPreturnPolicy } from './v5preturnPolicy';

const ref = z.string().trim().min(1).max(64);
const date = z.string().refine(isCanonicalBusinessDate, 'التاريخ غير صالح');
const money = z.string().trim().min(1).max(30);
const enabled = z.literal(true);
const policy = z.enum(['original-cost-v1', PROPORTIONAL_PRETURN_POLICY]);
const sourceInput = z.object({ optIn: enabled, purchaseId: ref, policy: policy.optional() }).strict();
const createInput = z.object({ optIn: enabled, policy, requestId: operationRequestId, purchaseId: ref, inventoryId: ref,
  expectedSnapshot: z.string().regex(/^[a-f0-9]{64}$/), quantity: z.number().int().min(1).max(100000), mode: z.enum(['full','partial']),
  effectiveDate: date, reducePayable: money, refund: money, futureCredit: money, supplierReference: z.string().trim().min(3).max(120), reason: z.string().trim().min(3).max(500),
  bankRefund: money.optional(), bankAccountId: ref.optional(), bankReference: z.string().trim().min(3).max(100).optional(),
}).strict();
const reversalInput = z.object({ optIn: enabled, requestId: operationRequestId, id: ref, effectiveDate: date, reason: z.string().trim().min(3).max(500), physicallyReceived: z.literal(true) }).strict();
const scope = (t: any, storeId: string, id: string) => and(eq(t.storeId, storeId), eq(t.id, id));
const fail = (message: string, code: 'CONFLICT'|'BAD_REQUEST'|'NOT_FOUND'|'PRECONDITION_FAILED' = 'CONFLICT'): never => { throw new TRPCError({ code, message }); };
export function preturnMoney(value: string | number, currency: Currency): bigint {
  try { return parseUnits(value, currency, currency === 'IQD' ? limits.int : limits.journalUSD); }
  catch { return fail('المبلغ غير صالح أو يتجاوز سعة العملة', 'BAD_REQUEST'); }
}
const amount = (n: bigint, currency: Currency) => Number(formatUnits(n, currency));
const storedUnits = (n: string | number | null, currency: Currency) => n===null?fail('مبلغ اليومية غير متاح'):preturnMoney(currency === 'IQD' ? String(n).replace(/\.0+$/, '') : n, currency);
const fingerprint = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const serialized = (i: any) => i.productType === 'phone' || Boolean(i.imei);

async function source(tx: any, storeId: string, purchaseId: string, selectedPolicy: z.infer<typeof policy> = 'original-cost-v1') {
  const [originalPurchase] = await tx.select().from(schema.supplierPurchases).where(scope(schema.supplierPurchases, storeId, purchaseId)).limit(1).for('update');
  if (!originalPurchase) return fail('الشراء غير موجود في متجرك', 'NOT_FOUND');
  if (originalPurchase.status === 'voided' || originalPurchase.supplierId.startsWith('__')) return fail('المصدر ليس شراء مورد فعالاً');
  const corrections = await loadPurchaseCorrections(tx, storeId, [purchaseId]);
  const purchase = correctedPurchase(originalPurchase, corrections);
  const [supplier] = await tx.select().from(schema.suppliers).where(scope(schema.suppliers, storeId, purchase.supplierId)).limit(1).for('update');
  if (!supplier) return fail('المورد غير موجود في متجرك', 'NOT_FOUND');
  if (!['IQD','USD'].includes(purchase.purchaseCurrency)) return fail('عملة المصدر غير مدعومة');
  const currency = purchase.purchaseCurrency as Currency;
  const stock = await tx.select().from(schema.inventory).where(and(eq(schema.inventory.storeId, storeId), eq(schema.inventory.purchaseId, purchaseId))).orderBy(schema.inventory.id).for('update');
  // Existing receipts contain one inventory identity; ambiguous split/merged historical batches fail closed.
  if (stock.length !== 1) return fail('يلزم مصدر مخزون وحيد ومثبت لهذا الشراء؛ راجع الدفعات المدمجة أو المنقولة');
  const item = stock[0];
  if (item.supplierId !== purchase.supplierId || item.productType !== purchase.productType || (item.imei || '') !== (purchase.imei || '') || item.purchaseCurrency !== currency) return fail('هوية المخزون لا تطابق المصدر الأصلي');
  if (serialized(item) && (purchase.quantity !== 1 || item.quantity !== 1)) return fail('المصدر المسلسل يجب أن يمثل جهازاً واحداً');
  const previous = await tx.select().from(documents).where(and(eq(documents.storeId, storeId), eq(documents.purchaseId, purchaseId), eq(documents.status, 'posted'))).orderBy(documents.id).for('update');
  const priorQuantity = previous.reduce((n: number, r: any) => n + r.quantity, 0);
  const priorSupplier = previous.reduce((n: bigint, r: any) => n + BigInt(r.supplierUnits), 0n);
  const priorCost = previous.reduce((n: bigint, r: any) => n + BigInt(r.inventoryCostIqd), 0n);
  const priorRefund = previous.reduce((n: bigint, r: any) => n + BigInt(r.refundUnits), 0n);
  const [maintenance] = await tx.select({ id: schema.maintenance.id }).from(schema.maintenance).where(and(eq(schema.maintenance.storeId, storeId), sql`${schema.maintenance.status} NOT IN ('completed', 'cancelled')`, sql`(${schema.maintenance.inventoryId} = ${item.id} OR ${schema.maintenance.purchaseId} = ${purchaseId})`)).limit(1).for('update');
  const remaining = purchase.quantity - priorQuantity;
  const reserved = Number(item.reservedQuantity || 0);
  if (!Number.isSafeInteger(remaining) || remaining < 0 || !Number.isSafeInteger(reserved) || reserved < 0 || reserved > item.quantity) return fail('رصيد الكمية أو الحجز غير متصالح');
  const eligible = item.status === 'in_stock' && ['ready','new','in_stock'].includes(item.itemStatus || '') && !maintenance
    ? Math.min(remaining, Math.max(0, item.quantity - reserved)) : 0;
  const costPolicy = selectedPolicy === PROPORTIONAL_PRETURN_POLICY ? await loadPreturnFreightBasis(tx, storeId, purchase, item) : null;
  const unitSupplier = costPolicy ? BigInt(costPolicy.supplierUnit) : storedUnits(purchase.priceOriginal, currency);
  const unitCost = costPolicy ? costPolicy.inventoryUnit : Number(purchase.priceIQD);
  if (!Number.isSafeInteger(unitCost) || unitCost < 0 || unitCost > 2147483647) return fail('الكلفة الأصلية غير صالحة');
  if (!Number.isSafeInteger(item.quantity) || item.quantity < 0 || !Number.isSafeInteger(purchase.quantity) || purchase.quantity < 1 || purchase.quantity > 100000) return fail('كمية المصدر غير صالحة');
  if ([item.maintenanceCostDinar, item.partsCost, item.laborCost].some(n => Number(n || 0) !== 0) || Number(item.totalCostDinar || item.purchasePriceDinar || 0) !== unitCost) return fail('كلفة المخزون تختلف عن كلفة الشراء المصححة؛ يلزم تصالح الكلفة قبل المرتجع');
  const historicalSales = costPolicy ? await tx.select().from(schema.saleItems).where(and(eq(schema.saleItems.storeId, storeId), eq(schema.saleItems.inventoryId, item.id))).orderBy(schema.saleItems.id).for('update') : [];
  let soldQuantity = 0, historicalSoldCostIqd = 0n;
  for (const sale of historicalSales) {
    if (sale.storeId !== storeId || sale.inventoryId !== item.id || !['sold','returned'].includes(sale.status) || !Number.isSafeInteger(sale.quantity) || sale.quantity < 1 || !Number.isSafeInteger(sale.returnedQuantity) || sale.returnedQuantity < 0 || sale.returnedQuantity > sale.quantity || !Number.isSafeInteger(sale.purchaseCostDinar) || sale.purchaseCostDinar < 0 || (sale.status === 'returned' && sale.returnedQuantity !== sale.quantity)) return fail('دليل المخزون المباع تاريخياً غير متصالح');
    const count = sale.quantity - sale.returnedQuantity;
    soldQuantity += count; historicalSoldCostIqd += BigInt(count) * BigInt(sale.purchaseCostDinar);
  }
  const physicalQuantity = item.status === 'returned' ? 0 : item.quantity;
  if (costPolicy && physicalQuantity + priorQuantity + soldQuantity !== purchase.quantity) return fail('الكميات المباعة والمتبقية والمرتجعة غير متصالحة');
  const outstanding = storedUnits(currency === 'IQD' ? supplier.balanceIQD : supplier.balanceUSD, currency);
  const terms = await loadPurchaseTermsState(tx, storeId, purchaseId);
  const paymentEvidence = await loadPreturnPaymentEvidence(tx, storeId, supplier.id, purchaseId, currency, terms);
  const paid = paymentEvidence.paid;
  const targetAllocations = await tx.select().from(allocations).where(and(eq(allocations.storeId, storeId), eq(allocations.purchaseId, purchaseId), sql`${allocations.reversalId} IS NULL`)).orderBy(allocations.id).for('update');
  const reduced = previous.reduce((n: bigint, r: any) => n + BigInt(r.reduceUnits), 0n);
  const allocatedCredit = targetAllocations.reduce((n: bigint, r: any) => n + BigInt(r.units), 0n);
  const sourceOutstanding = unitSupplier * BigInt(purchase.quantity) - paid - reduced - allocatedCredit;
  if (sourceOutstanding < 0n || priorRefund > paid) return fail('الدفعات أو التصحيحات أو المرتجعات السابقة غير متصالحة مع أصل الشراء');
  const refundable = paid > priorRefund ? paid - priorRefund : 0n;
  const raw = { purchase, originalPurchase, corrections, item, supplier, previous, targetAllocations, priorQuantity, priorSupplier: String(priorSupplier), priorCost: String(priorCost), eligible, maintenance: maintenance?.id ?? null, outstanding: String(outstanding), sourceOutstanding: String(sourceOutstanding), refundable: String(refundable), terms, paymentEvidence: { references: paymentEvidence.evidence, ambiguous: paymentEvidence.ambiguous.map(p => p.id), links: paymentEvidence.links }, ...(costPolicy ? { costPolicy, historicalSales, soldQuantity, historicalSoldCostIqd: String(historicalSoldCostIqd), physicalQuantity } : {}) };
  return { ...raw, currency, unitSupplier, unitCost, outstanding, sourceOutstanding, refundable, priorSupplier, priorCost, snapshot: fingerprint(raw) };
}

export function calculatePreturn(s: any, input: z.infer<typeof createInput>) {
  if (input.policy === PROPORTIONAL_PRETURN_POLICY ? s.costPolicy?.policy !== input.policy : !!s.costPolicy) return fail('سياسة المصدر لا تطابق سياسة المرتجع المختارة');
  const reduce = preturnMoney(input.reducePayable, s.currency), refund = preturnMoney(input.refund, s.currency), future = preturnMoney(input.futureCredit, s.currency);
  const bank = preturnMoney(input.bankRefund || '0', s.currency);
  if (bank > 0n && (!input.bankAccountId || !input.bankReference)) return fail('الاسترداد البنكي يحتاج حساباً ومرجع تحويل', 'BAD_REQUEST');
  if (bank === 0n && (input.bankAccountId || input.bankReference)) return fail('لا تُرسل بيانات بنك دون مبلغ استرداد', 'BAD_REQUEST');
  if (input.expectedSnapshot !== s.snapshot || input.inventoryId !== s.item.id) return fail('تغيرت لقطة الشراء أو المخزون؛ أعد المعاينة');
  if (reduce > s.outstanding) return fail('خفض الذمة يتجاوز رصيد المورد', 'BAD_REQUEST');
  if (s.paymentEvidence?.ambiguous?.length && (reduce > 0n || refund + bank > 0n)) return fail('توجد دفعات تاريخية غير مخصصة؛ صالحها بمراجع أصلية قبل خفض الذمة أو الاسترداد', 'BAD_REQUEST');
  if (s.sourceOutstanding !== undefined && reduce > s.sourceOutstanding) return fail('خفض الذمة يتجاوز المتبقي المثبت لهذا الشراء', 'BAD_REQUEST');
  const evidence = { storeId: s.purchase.storeId, supplierId: s.supplier.id, snapshotVersion: s.snapshot, evidenceRef: s.purchase.id };
  let reviewed;
  try {
    reviewed = reviewSupplierReturn({ storeId: evidence.storeId, supplierId: evidence.supplierId, expectedSnapshotVersion: s.snapshot }, {
      currency: s.currency, mode: input.mode,
      lines: [{ purchaseId: s.purchase.id, purchaseItemId: s.item.id, currency: s.currency, originalQuantity: s.purchase.quantity, priorReturnedQuantity: s.priorQuantity,
        availableQuantity: s.eligible, originalSupplierUnits: s.unitSupplier * BigInt(s.purchase.quantity), priorReturnedSupplierUnits: s.priorSupplier,
        originalInventoryCostUnits: BigInt(s.unitCost) * BigInt(s.purchase.quantity), priorReturnedInventoryCostUnits: s.priorCost,
        stock: serialized(s.item) ? { kind: 'serialized', serials: [{ serialRef: s.item.imei || s.item.id, inventoryRef: s.item.id, state: s.priorQuantity ? 'returned' : s.eligible ? 'eligible' : 'reserved', evidence }] } : { kind: 'bulk' },
        evidence, inventoryEvidence: evidence, priorReturnsEvidence: evidence }],
      requests: [{ purchaseItemId: s.item.id, quantity: input.quantity, serialRefs: serialized(s.item) ? [s.item.imei || s.item.id] : [] }],
      selectedPolicy: { rounding: 'cumulative-quantity-largest-remainder', evidence },
      settlement: { supplierCreditUnits: reduce + future, supplierRefundUnits: refund + bank, outstandingSupplierUnits: s.outstanding + future,
        refundAvailableUnits: s.refundable, currency: s.currency, evidence },
    });
  } catch (e) { return fail(e instanceof Error ? e.message : 'تعذر مراجعة المرتجع', 'BAD_REQUEST'); }
  if (reviewed.supplierUnits <= 0n) return fail('مرتجع بلا قيمة غير مدعوم', 'BAD_REQUEST');
  preturnMoney(formatUnits(reviewed.supplierUnits, s.currency), s.currency);
  const calculation = s.costPolicy ? preturnProportionalCalculation(s.costPolicy, input.quantity, s.physicalQuantity, s.priorQuantity, BigInt(s.historicalSoldCostIqd), s.soldQuantity) : null;
  return { reduce, refund, bank, future, supplierUnits: reviewed.supplierUnits, cost: reviewed.inventoryCostUnits, nonRecoverable: calculation ? BigInt(calculation.nonRecoverableFreightIqd) : 0n, calculation, coverage: reviewed.coverage };
}

async function balanceDelta(tx: any, storeId: string, supplierId: string, currency: Currency, delta: bigint) {
  if (delta === 0n) return;
  const col = currency === 'IQD' ? schema.suppliers.balanceIQD : schema.suppliers.balanceUSD;
  const [supplier] = await tx.select().from(schema.suppliers).where(scope(schema.suppliers, storeId, supplierId)).limit(1).for('update');
  if (!supplier) return fail('المورد غير موجود', 'NOT_FOUND');
  const before = storedUnits(currency === 'IQD' ? supplier.balanceIQD : supplier.balanceUSD, currency);
  const after = before + delta;
  if (after < 0n) return fail('رصيد المورد غير كافٍ');
  preturnMoney(formatUnits(after, currency), currency);
  const result: any = await tx.update(schema.suppliers).set(currency === 'IQD' ? { balanceIQD: formatUnits(after, currency) } : { balanceUSD: formatUnits(after, currency) })
    .where(and(scope(schema.suppliers, storeId, supplierId), eq(col, formatUnits(before, currency))));
  if (Number(result?.[0]?.affectedRows ?? 0) !== 1) return fail('تغير رصيد المورد');
}

async function entry(tx: any, storeId: string, postingId: string, currency: Currency, effectiveDate: string, account: string, debit: bigint, credit: bigint, reversalOf?: string) {
  if (debit === 0n && credit === 0n) return;
  await tx.insert(entries).values({ id: randomUUID(), storeId, postingId, currency, effectiveDate, account, debitUnits: String(debit), creditUnits: String(credit), reversalOf });
}
async function financial(tx: any, actor: any, postingId: string, currency: Currency, effectiveDate: string, split: { reduce: bigint; refund: bigint; future: bigint; supplierUnits: bigint; nonRecoverable?: bigint }, reverse = false, reversalOf?: string) {
  const bank = (split as typeof split & { bank?: bigint }).bank || 0n;
  const nonRecoverable = split.nonRecoverable || 0n, inventoryUnits = split.supplierUnits + nonRecoverable;
  if (nonRecoverable < 0n || (nonRecoverable > 0n && currency !== 'IQD')) return fail('كلفة غير قابلة للاسترداد غير صالحة');
  preturnMoney(formatUnits(inventoryUnits, currency), currency);
  if (nonRecoverable) await tx.insert(schema.expenses).values({id:randomUUID(),storeId:actor.storeId,category:'preturn_nonrecoverable_freight',description:`${reverse?'عكس':'اعتراف'} تكلفة وصول غير مستردة لمرتجع المورد`,expenseDate:effectiveDate,amountDinar:Number(nonRecoverable)*(reverse?-1:1),amountUSD:'0',paymentMethod:'accrual',reference:postingId,notes:`policy=${PROPORTIONAL_PRETURN_POLICY}; no cash; no carrier liability reduction${reversalOf?`; reversalOf=${reversalOf}`:''}`});
  for (const [account, units] of [['supplier_payable', split.reduce], ['cash', split.refund], ['bank', bank], ['supplier_credit', split.future]] as const)
    await entry(tx, actor.storeId, postingId, currency, effectiveDate, account, reverse ? 0n : units, reverse ? units : 0n, reversalOf);
  await entry(tx, actor.storeId, postingId, currency, effectiveDate, 'nonrecoverable_freight', reverse ? 0n : nonRecoverable, reverse ? nonRecoverable : 0n, reversalOf);
  await entry(tx, actor.storeId, postingId, currency, effectiveDate, 'inventory_original_cost', reverse ? inventoryUnits : 0n, reverse ? 0n : inventoryUnits, reversalOf);
  return addJournalEntry({ storeId: actor.storeId, userId: actor.userId, entryType: reverse ? 'preturn_reversal' : 'supplier_return', referenceType: 'preturn', referenceId: postingId,
    description: `${reverse ? 'عكس' : 'اعتماد'} مرتجع المورد — خفض الذمة ${formatUnits(split.reduce,currency)}، استرداد نقدي ${formatUnits(split.refund,currency)}، بنكي ${formatUnits(bank,currency)}، رصيد مستقبلي ${formatUnits(split.future,currency)}؛ تكلفة وصول غير مستردة ${formatUnits(nonRecoverable,currency)} ${currency}`,
    debitAmountIQD: currency === 'IQD' ? amount(inventoryUnits, currency) : 0, creditAmountIQD: currency === 'IQD' ? amount(inventoryUnits, currency) : 0,
    debitAmountUSD: currency === 'USD' ? amount(inventoryUnits, currency) : 0, creditAmountUSD: currency === 'USD' ? amount(inventoryUnits, currency) : 0, entryDate: effectiveDate, executor: tx });
}
async function physicalCash(tx: any, actor: any, id: string, currency: Currency, units: bigint, effectiveDate: string, reverse = false) {
  if (!units) return { cash: null, settlementDate: null };
  if (reverse) {
    const live = await getLiveTillBalance(actor.storeId, tx);
    if (!live || preturnMoney(currency === 'IQD' ? live.expectedIQD : live.expectedUSD, currency) < units) return fail('رصيد القاصة غير كافٍ لإعادة الاسترداد', 'PRECONDITION_FAILED');
  }
  const cash = await requireCashTransaction({ storeId: actor.storeId, userId: actor.userId, transactionType: reverse ? 'preturn_reversal' : 'supplier_refund', direction: reverse ? 'out' : 'in',
    amountIQD: currency === 'IQD' ? amount(units, currency) : 0, amountUSD: currency === 'USD' ? amount(units, currency) : 0, currency, referenceType: 'preturn', referenceId: id, description: reverse ? 'رد استرداد المورد عند عكس المرتجع' : 'قبض استرداد مرتجع المورد', executor: tx });
  return { cash, ...(await operationSettlementDates(tx, actor.storeId, effectiveDate, cash)) };
}

const createManyInput = createInput.omit({purchaseId:true,inventoryId:true,expectedSnapshot:true,quantity:true,mode:true,reducePayable:true,refund:true,futureCredit:true,bankRefund:true,bankAccountId:true,bankReference:true}).extend({
  items:z.array(createInput.omit({optIn:true,policy:true,requestId:true,effectiveDate:true,supplierReference:true,reason:true})).min(2).max(25),
}).strict();
/** Existing storage has one purchase per item. Preserve those documents and
 * reversal identities; the receipt and transaction group the whole selection. */
export function calculatePreturnBatch(sources:any[],inputs:Array<z.infer<typeof createInput>>){
  if(sources.length!==inputs.length||sources.length<2||sources.length>25)return fail('اختر من بندين إلى 25 بنداً','BAD_REQUEST');
  if(new Set(inputs.map(i=>i.purchaseId)).size!==inputs.length||new Set(inputs.map(i=>i.inventoryId)).size!==inputs.length)return fail('مصدر مرتجع مكرر','BAD_REQUEST');
  const first=sources[0];
  if(sources.some((s,i)=>s.purchase.id!==inputs[i].purchaseId||s.purchase.storeId!==first.purchase.storeId||s.supplier.id!==first.supplier.id||s.currency!==first.currency||s.outstanding!==first.outstanding))return fail('المرتجع المتعدد يتطلب المورد والمتجر والعملة ولقطة الذمة نفسها','BAD_REQUEST');
  const plans=sources.map((s,i)=>calculatePreturn(s,inputs[i]));
  if(plans.reduce((n,p)=>n+p.reduce,0n)>first.outstanding)return fail('مجموع خفض الذمة يتجاوز رصيد المورد','BAD_REQUEST');
  const refs=inputs.filter((_,i)=>plans[i].bank>0n).map(i=>i.bankReference);
  if(new Set(refs).size!==refs.length)return fail('مرجع استرداد بنكي مكرر بين البنود','BAD_REQUEST');
  return plans;
}
async function postCalculatedPreturn(tx:any,actor:any,input:z.infer<typeof createInput>,s:any,p:ReturnType<typeof calculatePreturn>,batchRequestId?:string){
  const id=randomUUID();
  const {cash,settlementDate}=await physicalCash(tx,actor,id,s.currency,p.refund,input.effectiveDate);
  const journal=await financial(tx,actor,id,s.currency,input.effectiveDate,p);
  const bank=p.bank?await postPreturnBank(tx,actor,{postingId:id,accountId:input.bankAccountId!,currency:s.currency,units:p.bank,effectiveDate:input.effectiveDate,reference:input.bankReference!,reason:input.reason,journalId:journal.id}):null;
  const next=s.item.quantity-input.quantity;
  const result:any=await tx.update(schema.inventory).set({quantity:serialized(s.item)?1:next,status:next===0?'returned':'in_stock'})
    .where(and(scope(schema.inventory,actor.storeId,s.item.id),eq(schema.inventory.quantity,s.item.quantity),eq(schema.inventory.reservedQuantity,s.item.reservedQuantity),eq(schema.inventory.status,'in_stock')));
  if(Number(result?.[0]?.affectedRows??0)!==1)return fail('تغيرت كمية المخزون');
  const movementId=await postInventoryMovement(tx,{actor,item:{...s.item,totalCostDinar:s.unitCost,purchasePriceDinar:s.unitCost},movementType:'out',quantityBefore:s.item.quantity,quantityAfter:next,sourceType:'preturn',sourceDocument:id,source:'inventory',destination:'supplier',date:input.effectiveDate,notes:`مرتجع ${input.policy}؛ لا إعادة حساب لتكلفة المبيعات السابقة؛ لا استرداد تلقائي من ناقل الشحن`});
  await balanceDelta(tx,actor.storeId,s.supplier.id,s.currency,-p.reduce);
  await tx.insert(documents).values({id,storeId:actor.storeId,supplierId:s.supplier.id,purchaseId:s.purchase.id,effectiveDate:input.effectiveDate,currency:s.currency,quantity:input.quantity,
    supplierUnits:String(p.supplierUnits),inventoryCostIqd:String(p.cost),reduceUnits:String(p.reduce),refundUnits:String(p.refund+p.bank),futureUnits:String(p.future),status:'posted',supplierReference:input.supplierReference,reason:input.reason,
    snapshotJson:JSON.stringify({purchase:s.purchase,originalPurchase:s.originalPurchase,corrections:s.corrections,inventory:s.item,policy:input.policy,coverage:p.coverage,paymentEvidence:s.paymentEvidence,...(batchRequestId?{batchRequestId}:{}),...(s.costPolicy?{costPolicy:s.costPolicy,calculation:p.calculation}:{}),refundSettlement:{cashUnits:String(p.refund),bankUnits:String(p.bank),bank}}),actorId:actor.userId,cashId:cash?.id,journalId:journal.id,settlementDate});
  await tx.insert(lines).values({id:randomUUID(),storeId:actor.storeId,documentId:id,purchaseId:s.purchase.id,inventoryId:s.item.id,quantity:input.quantity,supplierUnits:String(p.supplierUnits),inventoryCostIqd:String(p.cost),identityJson:JSON.stringify(s.item),movementId});
  let creditId:string|null=null;
  if(p.future){creditId=randomUUID();await tx.insert(credits).values({id:creditId,storeId:actor.storeId,supplierId:s.supplier.id,documentId:id,currency:s.currency,totalUnits:String(p.future),allocatedUnits:'0',status:'active'});}
  return {id,status:'posted' as const,currency:s.currency,quantity:input.quantity,supplierAmount:formatUnits(p.supplierUnits,s.currency),inventoryCostIqd:String(p.cost),calculation:p.calculation,reducePayable:formatUnits(p.reduce,s.currency),refund:formatUnits(p.refund,s.currency),bankRefund:formatUnits(p.bank,s.currency),bankOperationId:bank?.operationId??null,futureCredit:formatUnits(p.future,s.currency),creditId,cashId:cash?.id??null,journalId:journal.id,movementId,effectiveDate:input.effectiveDate,settlementDate};
}
const manage = protectedProcedure.use(requirePermission('purchasesManage', 'inventoryManage', 'accountingManage'));
const view = protectedProcedure.use(requirePermission('purchasesView', 'accountingView'));
const assertCurrentDate = (effectiveDate: string) => { if (effectiveDate > businessDate()) return fail('لا يُرحّل مرتجع أو تخصيص بتاريخ مستقبلي', 'BAD_REQUEST'); };
export const v2preturnRouter = router({
  source: view.input(sourceInput).query(async ({ ctx, input }) => {
    requireV2(ctx.user.storeId, 'preturn');
    return db.transaction(async tx => {
      await lockStoreFinance(ctx.user.storeId, tx);
      const s = await source(tx, ctx.user.storeId, input.purchaseId, input.policy);
      return { purchaseId: s.purchase.id, inventoryId: s.item.id, supplierId: s.supplier.id, supplierName: s.supplier.name, name: s.purchase.name, imei: s.purchase.imei,
        currency: s.currency, originalQuantity: s.purchase.quantity, eligibleQuantity: s.eligible, priorQuantity: s.priorQuantity,
        minimumEffectiveDate: preturnSettlementBoundary(s), originalReceiptUnitCost: s.originalPurchase.priceOriginal, originalReceiptUnitCostIqd: s.originalPurchase.priceIQD,
        originalUnitCost: formatUnits(s.unitSupplier, s.currency), originalUnitCostIqd: s.unitCost, outstanding: formatUnits(s.outstanding,s.currency), sourceOutstanding: formatUnits(s.sourceOutstanding,s.currency), refundable: formatUnits(s.refundable,s.currency), snapshot: s.snapshot, policy: input.policy || 'original-cost-v1',
        proportionalPolicyEnabled: proportionalPreturnEnabled(ctx.user.storeId), costPolicy: s.costPolicy ? { ...s.costPolicy, freightEvidence: undefined } : null,
        physicalQuantity: s.costPolicy ? s.physicalQuantity : undefined, soldQuantity: s.costPolicy ? s.soldQuantity : undefined, historicalSoldCostIqd: s.costPolicy ? s.historicalSoldCostIqd : undefined,
        correctionCount: s.purchase.correctionCount, paymentReferences: s.paymentEvidence.references, ambiguousPaymentIds: s.paymentEvidence.ambiguous };
    });
  }),
  list: view.input(z.object({ optIn: enabled, supplierId: ref.optional() }).strict()).query(async ({ ctx, input }) => {
    requireV2(ctx.user.storeId, 'preturn');
    const docs = await db.select().from(documents).where(and(eq(documents.storeId,ctx.user.storeId), input.supplierId ? eq(documents.supplierId,input.supplierId) : undefined)).orderBy(desc(documents.createdAt)).limit(100);
    const credit = await db.select().from(credits).where(and(eq(credits.storeId,ctx.user.storeId), input.supplierId ? eq(credits.supplierId,input.supplierId) : undefined)).limit(100);
    const allocated = await db.select().from(allocations).where(and(eq(allocations.storeId,ctx.user.storeId), input.supplierId ? sql`${allocations.creditId} IN (SELECT id FROM xm_v2_preturn_credits WHERE store_id = ${ctx.user.storeId} AND supplier_id = ${input.supplierId})` : undefined)).orderBy(desc(allocations.effectiveDate),desc(allocations.id)).limit(100);
    return { documents: docs, credits: credit, allocations: allocated };
  }),
  reconcilePayment: manage.input(z.object({optIn:enabled,policy:policy.optional(),requestId:operationRequestId,paymentId:ref,purchaseId:ref,amount:money,effectiveDate:date,reference:z.string().trim().min(3).max(120),reason:z.string().trim().min(3).max(500)}).strict()).mutation(async({ctx,input})=>{
    requireV2(ctx.user.storeId,'preturn');
    if(input.policy===PROPORTIONAL_PRETURN_POLICY)requireProportionalPreturn(ctx.user.storeId);
    return db.transaction(async tx=>{
      await lockStoreFinance(ctx.user.storeId,tx);
      return withOperation(tx,ctx.user,'v2preturn.reconcilePayment',input,async()=>{
        assertCurrentDate(input.effectiveDate);
        await assertAccountingPeriodOpen({storeId:ctx.user.storeId,effectiveDate:input.effectiveDate,executor:tx});
        const [purchase]=await tx.select().from(schema.supplierPurchases).where(scope(schema.supplierPurchases,ctx.user.storeId,input.purchaseId)).limit(1).for('update');
        const [payment]=await tx.select().from(schema.supplierPayments).where(scope(schema.supplierPayments,ctx.user.storeId,input.paymentId)).limit(1).for('update');
        if(!purchase||!payment)return fail('مصدر المصالحة غير موجود في متجرك','NOT_FOUND');
        if(purchase.status==='voided'||purchase.supplierId.startsWith('__')||payment.supplierId!==purchase.supplierId||payment.paymentCurrency!==purchase.purchaseCurrency||!['cash','bank_transfer'].includes(payment.paymentMethod||''))return fail('المصالحة تتطلب دفعة مالية من المورد والعملة نفسيهما','BAD_REQUEST');
        if(input.effectiveDate<payment.paymentDate||input.effectiveDate<purchase.purchaseDate)return fail('تاريخ المصالحة يسبق المصدر','BAD_REQUEST');
        const currency=purchase.purchaseCurrency as Currency,units=preturnMoney(input.amount,currency),links=await paymentLinks(tx,ctx.user.storeId);
        const terms=await tx.select().from(schema.purchasePaymentTerms).where(and(eq(schema.purchasePaymentTerms.storeId,ctx.user.storeId),eq(schema.purchasePaymentTerms.supplierPaymentId,payment.id))).for('update');
        const reversals=await tx.select().from(schema.financialReversals).where(and(eq(schema.financialReversals.storeId,ctx.user.storeId),eq(schema.financialReversals.sourceType,'supplier_payment'),eq(schema.financialReversals.sourceId,payment.id))).for('update');
        if(terms.length||reversals.length)return fail('الدفعة مرتبطة بشراء عند الإنشاء أو معكوسة؛ لا تُخصص ثانية');
        if(units<=0n||units+links.filter(l=>l.paymentId===payment.id).reduce((n,l)=>n+BigInt(l.units),0n)>evidenceUnits(payment.amountOriginal,currency))return fail('المبلغ يتجاوز الجزء غير المخصص من الدفعة','BAD_REQUEST');
        const [journal]=await tx.select().from(schema.journalEntries).where(scope(schema.journalEntries,ctx.user.storeId,payment.journalEntryId||'missing')).limit(1).for('update');
        const paid=evidenceUnits(payment.amountOriginal,currency);
        if(!journal||journal.entryType!=='supplier_payment'||journal.entryDate!==payment.paymentDate||journal.referenceType!=='supplier_payment'||journal.referenceId!==payment.id||evidenceUnits(currency==='IQD'?journal.creditAmountIQD:journal.creditAmountUSD,currency)!==paid||evidenceUnits(currency==='IQD'?journal.debitAmountIQD:journal.debitAmountUSD,currency)!==0n)return fail('قيد الدفعة الأصلي غير متطابق؛ لا تعتمد دفعة تاريخية مبهمة');
        if(payment.paymentMethod==='cash'){
          const [cash]=await tx.select().from(schema.cashRegisterTransactions).where(scope(schema.cashRegisterTransactions,ctx.user.storeId,payment.cashTransactionId||'missing')).limit(1).for('update');
          if(!cash||cash.currency!==currency||cash.direction!=='out'||cash.referenceType!=='supplier_payment'||cash.referenceId!==payment.id||evidenceUnits(currency==='IQD'?cash.amountIQD:cash.amountUSD,currency)!==paid)return fail('أصل صرف الدفعة النقدية غير مثبت');
        }else if(payment.cashTransactionId||!payment.reference||input.reference!==payment.reference)return fail('مرجع الدفعة البنكية غير متطابق','BAD_REQUEST');
        const s=await source(tx,ctx.user.storeId,purchase.id,input.policy);
        if(input.effectiveDate<preturnSettlementBoundary(s))return fail('تاريخ المصالحة يسبق دليل تكلفة أو تسوية المصدر','BAD_REQUEST');
        if(units>s.sourceOutstanding)return fail('تخصيص الدفعة يتجاوز المتبقي المثبت للشراء','BAD_REQUEST');
        const id=randomUUID();
        await tx.insert(schema.auditLog).values({id,storeId:ctx.user.storeId,userId:ctx.user.userId,action:PRETURN_PAYMENT_LINK,resource:'supplier_payments',resourceId:payment.id,details:JSON.stringify({version:1,storeId:ctx.user.storeId,supplierId:purchase.supplierId,purchaseId:purchase.id,paymentId:payment.id,currency,units:String(units),effectiveDate:input.effectiveDate,reference:input.reference,reason:input.reason,journalId:journal.id,cashId:payment.cashTransactionId,requestId:input.requestId})});
        return {id,paymentId:payment.id,purchaseId:purchase.id,currency,amount:formatUnits(units,currency),financialEffect:'0' as const};
      });
    });
  }),
  create: manage.input(createInput).mutation(async ({ ctx, input }) => {
    requireV2(ctx.user.storeId, 'preturn');
    if(input.policy===PROPORTIONAL_PRETURN_POLICY)requireProportionalPreturn(ctx.user.storeId);
    if (input.bankRefund && !/^[0.,\s]+$/.test(input.bankRefund)) requireV2(ctx.user.storeId, 'bank');
    return db.transaction(async tx => {
      await lockStoreFinance(ctx.user.storeId,tx);
      return withOperation(tx,ctx.user,'v2preturn.create',input,async () => {
        assertCurrentDate(input.effectiveDate);
        await assertAccountingPeriodOpen({ storeId:ctx.user.storeId,effectiveDate:input.effectiveDate,executor:tx });
        await getActiveSession(ctx.user.storeId,tx,{lock:true});
        if (input.policy !== PROPORTIONAL_PRETURN_POLICY) await assertNoActiveFreight(tx,ctx.user.storeId,{purchaseId:input.purchaseId});
        const s = await source(tx,ctx.user.storeId,input.purchaseId,input.policy);
        if (input.effectiveDate < preturnSettlementBoundary(s)) return fail('تاريخ المرتجع يسبق الشراء أو آخر تصحيح أو تسوية مثبتة','BAD_REQUEST');
        return postCalculatedPreturn(tx,ctx.user,input,s,calculatePreturn(s,input));
      });
    });
  }),
  createMany:manage.input(createManyInput).mutation(async({ctx,input})=>{
    requireV2(ctx.user.storeId,'preturn');
    if(input.policy===PROPORTIONAL_PRETURN_POLICY)requireProportionalPreturn(ctx.user.storeId);
    if(input.items.some(i=>preturnMoney(i.bankRefund||'0','USD')>0n))requireV2(ctx.user.storeId,'bank');
    return db.transaction(async tx=>{
      await lockStoreFinance(ctx.user.storeId,tx);
      return withOperation(tx,ctx.user,'v2preturn.createMany',input,async()=>{
        assertCurrentDate(input.effectiveDate);
        await assertAccountingPeriodOpen({storeId:ctx.user.storeId,effectiveDate:input.effectiveDate,executor:tx});
        await getActiveSession(ctx.user.storeId,tx,{lock:true});
        // Load and validate ALL locked sources before posting anything. Stable
        // order and one store lock retain transaction/financial lock ownership.
        const selected=input.items.map(item=>({...item,optIn:input.optIn,policy:input.policy,requestId:input.requestId,effectiveDate:input.effectiveDate,supplierReference:input.supplierReference,reason:input.reason})).sort((a,b)=>a.purchaseId.localeCompare(b.purchaseId));
        const sources=[];
        for(const item of selected){
          if(input.policy!==PROPORTIONAL_PRETURN_POLICY)await assertNoActiveFreight(tx,ctx.user.storeId,{purchaseId:item.purchaseId});
          const s=await source(tx,ctx.user.storeId,item.purchaseId,input.policy);
          if(input.effectiveDate<preturnSettlementBoundary(s))return fail('تاريخ المرتجع يسبق تسوية أحد البنود','BAD_REQUEST');
          sources.push(s);
        }
        const plans=calculatePreturnBatch(sources,selected),posted=[];
        for(let i=0;i<selected.length;i++)posted.push(await postCalculatedPreturn(tx,ctx.user,selected[i],sources[i],plans[i],input.requestId));
        return {id:input.requestId,status:'posted' as const,currency:sources[0].currency as Currency,documents:posted};
      });
    });
  }),
  reverse: manage.input(reversalInput).mutation(async ({ctx,input}) => {
    requireV2(ctx.user.storeId,'preturn');
    return db.transaction(async tx => {
      await lockStoreFinance(ctx.user.storeId,tx);
      const [policyDocument]=await tx.select().from(documents).where(scope(documents,ctx.user.storeId,input.id)).limit(1).for('update');
      if(policyDocument){
        let saved:any;try{saved=JSON.parse(policyDocument.snapshotJson);}catch{return fail('لقطة سياسة المرتجع الأصلية غير قابلة للقراءة');}
        if(saved.policy===PROPORTIONAL_PRETURN_POLICY)requireProportionalPreturn(ctx.user.storeId);
      }
      return withOperation(tx,ctx.user,'v2preturn.reverse',input,async () => {
        assertCurrentDate(input.effectiveDate);
        await assertAccountingPeriodOpen({storeId:ctx.user.storeId,effectiveDate:input.effectiveDate,executor:tx});
        await getActiveSession(ctx.user.storeId,tx,{lock:true});
        const [doc] = await tx.select().from(documents).where(scope(documents,ctx.user.storeId,input.id)).limit(1).for('update');
        if(!doc)return fail('المرتجع غير موجود في متجرك','NOT_FOUND');
        if(doc.status!=='posted')return fail('المرتجع معكوس بالفعل');
        if(input.effectiveDate<doc.effectiveDate)return fail('تاريخ العكس يسبق المرتجع','BAD_REQUEST');
        const snapshot=JSON.parse(doc.snapshotJson),settlement=snapshot.refundSettlement;
        const savedSplit=validatePreturnSettlement(doc,snapshot);
        const proportional = snapshot.policy === PROPORTIONAL_PRETURN_POLICY;
        if (!proportional) {
          if ((snapshot.policy && snapshot.policy !== 'original-cost-v1') || snapshot.costPolicy) return fail('سياسة المرتجع الأصلية غير معروفة');
          await assertNoActiveFreight(tx,ctx.user.storeId,{purchaseId:doc.purchaseId});
        }
        const cashUnits=savedSplit.cash,bankUnits=savedSplit.bank;
        if(bankUnits>0n)requireV2(ctx.user.storeId,'bank');
        const journalUnits = proportional ? BigInt(doc.inventoryCostIqd) : BigInt(doc.supplierUnits);
        const [originalJournal]=await tx.select().from(schema.journalEntries).where(scope(schema.journalEntries,ctx.user.storeId,doc.journalId||'missing')).limit(1).for('update');
        if(!originalJournal||originalJournal.entryType!=='supplier_return'||originalJournal.entryDate!==doc.effectiveDate||originalJournal.referenceType!=='preturn'||originalJournal.referenceId!==doc.id||storedUnits(doc.currency==='IQD'?originalJournal.debitAmountIQD:originalJournal.debitAmountUSD,doc.currency as Currency)!==journalUnits||storedUnits(doc.currency==='IQD'?originalJournal.creditAmountIQD:originalJournal.creditAmountUSD,doc.currency as Currency)!==journalUnits)return fail('قيد المرتجع الأصلي مفقود أو غير متطابق');
        if(cashUnits>0n){
          const [originalCash]=await tx.select().from(schema.cashRegisterTransactions).where(scope(schema.cashRegisterTransactions,ctx.user.storeId,doc.cashId||'missing')).limit(1).for('update');
          if(!originalCash||originalCash.currency!==doc.currency||originalCash.direction!=='in'||originalCash.referenceType!=='preturn'||originalCash.referenceId!==doc.id||storedUnits(doc.currency==='IQD'?originalCash.amountIQD:originalCash.amountUSD,doc.currency as Currency)!==cashUnits)return fail('أصل الاسترداد النقدي مفقود أو غير متطابق');
        }
        const [credit] = await tx.select().from(credits).where(and(eq(credits.storeId,ctx.user.storeId),eq(credits.documentId,doc.id))).limit(1).for('update');
        if(BigInt(doc.futureUnits)>0n&&(!credit||credit.status!=='active'||BigInt(credit.totalUnits)!==BigInt(doc.futureUnits)))return fail('رصيد المورد الأصلي غير متطابق');
        if(credit && BigInt(credit.allocatedUnits)!==0n)return fail('اعكس تخصيص الرصيد قبل عكس المرتجع');
        const docLines = await tx.select().from(lines).where(and(eq(lines.storeId,ctx.user.storeId),eq(lines.documentId,doc.id))).for('update');
        if(docLines.length!==1)return fail('بنود المرتجع غير مكتملة');
        const line=docLines[0], original=JSON.parse(line.identityJson);
        if(line.purchaseId!==doc.purchaseId||line.quantity!==doc.quantity||BigInt(line.supplierUnits)!==BigInt(doc.supplierUnits)||BigInt(line.inventoryCostIqd)!==BigInt(doc.inventoryCostIqd)||line.reversalMovementId)return fail('بند المرتجع الأصلي غير متطابق');
        const [item]=await tx.select().from(schema.inventory).where(scope(schema.inventory,ctx.user.storeId,line.inventoryId)).limit(1).for('update');
        if(!item || item.purchaseId!==doc.purchaseId || item.imei!==original.imei || item.supplierId!==doc.supplierId || item.productType!==original.productType)return fail('هوية المخزون تغيرت؛ لا يمكن العكس');
        if(item.reservedQuantity!==0 || !['in_stock','returned'].includes(item.status) || item.itemStatus!==original.itemStatus)return fail('المخزون محجوز أو مستهلك أو تحت الصيانة');
        const [maintenance]=await tx.select({id:schema.maintenance.id}).from(schema.maintenance).where(and(eq(schema.maintenance.storeId,ctx.user.storeId),sql`${schema.maintenance.status} NOT IN ('completed', 'cancelled')`,sql`(${schema.maintenance.inventoryId} = ${item.id} OR ${schema.maintenance.purchaseId} = ${doc.purchaseId})`)).limit(1).for('update');
        if(maintenance)return fail('المصدر تحت الصيانة');
        let nonRecoverable = 0n;
        if (proportional) {
          const [currentPurchase] = await tx.select().from(schema.supplierPurchases).where(scope(schema.supplierPurchases,ctx.user.storeId,doc.purchaseId)).limit(1).for('update');
          if (!currentPurchase || currentPurchase.status === 'voided') return fail('مصدر الشراء الأصلي غير فعال');
          const corrected = correctedPurchase(currentPurchase, await loadPurchaseCorrections(tx,ctx.user.storeId,[doc.purchaseId]));
          const live = await loadPreturnFreightBasis(tx,ctx.user.storeId,corrected,item);
          if (input.effectiveDate < live.effectiveDate) return fail('تاريخ العكس يسبق دليل الوصول');
          validatePersistedPreturnPolicy(doc,snapshot,live);
          nonRecoverable = BigInt(live.nonRecoverableFreightUnit) * BigInt(doc.quantity);
          const originalExpenses = await tx.select().from(schema.expenses).where(and(eq(schema.expenses.storeId,ctx.user.storeId),eq(schema.expenses.reference,doc.id),eq(schema.expenses.category,'preturn_nonrecoverable_freight'))).for('update');
          if (nonRecoverable ? originalExpenses.length !== 1 || originalExpenses[0].expenseDate !== doc.effectiveDate || originalExpenses[0].paymentMethod !== 'accrual' || storedUnits(originalExpenses[0].amountDinar,'IQD') !== nonRecoverable || storedUnits(originalExpenses[0].amountUSD,'USD') !== 0n : originalExpenses.length !== 0) return fail('دليل مصروف تكلفة المرتجع غير المستردة مفقود أو غير متطابق');
        }
        const originalEntries = await tx.select().from(entries).where(and(eq(entries.storeId,ctx.user.storeId),eq(entries.postingId,doc.id))).for('update');
        validatePreturnEntries(doc,originalEntries,savedSplit,journalUnits,nonRecoverable);
        const [originalMovement]=await tx.select().from(schema.inventoryMovements).where(scope(schema.inventoryMovements,ctx.user.storeId,line.movementId||'missing')).limit(1).for('update');
        const {before,next,unitCost}=validatePreturnReversalLine(doc,line,snapshot,item,originalMovement);
        if(serialized(item))await assertImeisAvailable(tx,ctx.user.storeId,item.imei?[item.imei]:[],{excludeInventoryId:item.id,excludePurchaseId:doc.purchaseId});
        const id=randomUUID(),currency=doc.currency as Currency,p={reduce:BigInt(doc.reduceUnits),refund:cashUnits,bank:bankUnits,future:BigInt(doc.futureUnits),supplierUnits:BigInt(doc.supplierUnits),nonRecoverable};
        const {cash,settlementDate}=await physicalCash(tx,ctx.user,id,currency,p.refund,input.effectiveDate,true);
        const journal=await financial(tx,ctx.user,id,currency,input.effectiveDate,p,true,doc.id);
        const bank=p.bank?await postPreturnBank(tx,ctx.user,{postingId:id,accountId:settlement.bank.accountId,currency,units:p.bank,effectiveDate:input.effectiveDate,reference:`preturn-reverse:${doc.id}`,reason:input.reason,journalId:journal.id,reversalOf:settlement.bank.operationId,originalJournalId:originalJournal.id,originalMovementId:settlement.bank.movementId}):null;
        await balanceDelta(tx,ctx.user.storeId,doc.supplierId,currency,p.reduce);
        const restored:any=await tx.update(schema.inventory).set({quantity:serialized(item)?1:next,status:'in_stock'}).where(and(scope(schema.inventory,ctx.user.storeId,item.id),eq(schema.inventory.quantity,item.quantity),eq(schema.inventory.status,item.status),eq(schema.inventory.reservedQuantity,0)));
        if(Number(restored?.[0]?.affectedRows??0)!==1)return fail('تغير المخزون أثناء العكس');
        const movementId=await postInventoryMovement(tx,{actor:ctx.user,item:{...item,totalCostDinar:unitCost,purchasePriceDinar:unitCost},movementType:'in',quantityBefore:before,quantityAfter:next,sourceType:'preturn_reversal',sourceDocument:id,source:'supplier',date:input.effectiveDate,reversalOf:line.movementId,notes:`عكس مرتجع ${doc.id}`});
        await tx.update(lines).set({reversalMovementId:movementId}).where(scope(lines,ctx.user.storeId,line.id));
        if(credit)await tx.update(credits).set({status:'reversed'}).where(scope(credits,ctx.user.storeId,credit.id));
        await tx.update(documents).set({status:'reversed',reversalId:id,reversalDate:input.effectiveDate,reversalReason:input.reason,reversalActor:ctx.user.userId,reversalCashId:cash?.id,reversalJournalId:journal.id}).where(scope(documents,ctx.user.storeId,doc.id));
        return {id,documentId:doc.id,status:'reversed' as const,cashId:cash?.id??null,bankOperationId:bank?.operationId??null,journalId:journal.id,movementId,effectiveDate:input.effectiveDate,settlementDate};
      });
    });
  }),
  allocateCredit: manage.input(z.object({optIn:enabled,policy:policy.optional(),requestId:operationRequestId,creditId:ref,purchaseId:ref,amount:money,effectiveDate:date}).strict()).mutation(async({ctx,input})=>{
    requireV2(ctx.user.storeId,'preturn');
    if(input.policy===PROPORTIONAL_PRETURN_POLICY)requireProportionalPreturn(ctx.user.storeId);
    return db.transaction(async tx=>{
      await lockStoreFinance(ctx.user.storeId,tx);
      return withOperation(tx,ctx.user,'v2preturn.allocateCredit',input,async()=>{
        assertCurrentDate(input.effectiveDate);
        await assertAccountingPeriodOpen({storeId:ctx.user.storeId,effectiveDate:input.effectiveDate,executor:tx});
        const [credit]=await tx.select().from(credits).where(scope(credits,ctx.user.storeId,input.creditId)).limit(1).for('update');
        if(!credit)return fail('رصيد المورد غير موجود','NOT_FOUND');
        const [doc]=await tx.select().from(documents).where(scope(documents,ctx.user.storeId,credit.documentId)).limit(1).for('update');
        if(credit.status!=='active'||doc?.status!=='posted')return fail('رصيد المورد غير فعال');
        const [purchase]=await tx.select().from(schema.supplierPurchases).where(scope(schema.supplierPurchases,ctx.user.storeId,input.purchaseId)).limit(1).for('update');
        if(!purchase||purchase.supplierId!==credit.supplierId||purchase.purchaseCurrency!==credit.currency)return fail('شراء التخصيص لا يطابق المورد والعملة','BAD_REQUEST');
        if(input.effectiveDate<doc.effectiveDate||input.effectiveDate<purchase.purchaseDate)return fail('تاريخ التخصيص يسبق المصدر','BAD_REQUEST');
        const currency=credit.currency as Currency,units=preturnMoney(input.amount,currency);
        if(units<=0n||units>BigInt(credit.totalUnits)-BigInt(credit.allocatedUnits))return fail('مبلغ التخصيص يتجاوز الرصيد المتاح','BAD_REQUEST');
        const target=await source(tx,ctx.user.storeId,purchase.id,input.policy);
        if(target.paymentEvidence.ambiguous.length)return fail('صالح الدفعات العامة قبل تخصيص رصيد المورد');
        if(input.effectiveDate<preturnSettlementBoundary(target))return fail('تاريخ تخصيص الرصيد يسبق آخر تسوية مثبتة','BAD_REQUEST');
        if(units>target.sourceOutstanding)return fail('مبلغ التخصيص يتجاوز ذمة الشراء المستهدف بعد الدفعات والتخصيصات السابقة','BAD_REQUEST');
        await balanceDelta(tx,ctx.user.storeId,credit.supplierId,currency,-units);
        const id=randomUUID();
        await entry(tx,ctx.user.storeId,id,currency,input.effectiveDate,'supplier_payable',units,0n);
        await entry(tx,ctx.user.storeId,id,currency,input.effectiveDate,'supplier_credit',0n,units);
        const journal=await addJournalEntry({storeId:ctx.user.storeId,userId:ctx.user.userId,entryType:'preturn_credit_allocation',referenceType:'preturn_credit',referenceId:id,description:`تخصيص رصيد المورد للشراء ${purchase.id}`,entryDate:input.effectiveDate,debitAmountIQD:currency==='IQD'?amount(units,currency):0,creditAmountIQD:currency==='IQD'?amount(units,currency):0,debitAmountUSD:currency==='USD'?amount(units,currency):0,creditAmountUSD:currency==='USD'?amount(units,currency):0,executor:tx});
        await tx.insert(allocations).values({id,storeId:ctx.user.storeId,creditId:credit.id,purchaseId:purchase.id,units:String(units),effectiveDate:input.effectiveDate,actorId:ctx.user.userId,journalId:journal.id});
        await tx.update(credits).set({allocatedUnits:String(BigInt(credit.allocatedUnits)+units)}).where(scope(credits,ctx.user.storeId,credit.id));
        return {id,creditId:credit.id,amount:formatUnits(units,currency),currency,journalId:journal.id};
      });
    });
  }),
  reverseAllocation: manage.input(z.object({optIn:enabled,requestId:operationRequestId,id:ref,effectiveDate:date,reason:z.string().trim().min(3).max(500)}).strict()).mutation(async({ctx,input})=>{
    requireV2(ctx.user.storeId,'preturn');
    return db.transaction(async tx=>{
      await lockStoreFinance(ctx.user.storeId,tx);
      return withOperation(tx,ctx.user,'v2preturn.reverseAllocation',input,async()=>{
        assertCurrentDate(input.effectiveDate);
        await assertAccountingPeriodOpen({storeId:ctx.user.storeId,effectiveDate:input.effectiveDate,executor:tx});
        const [allocation]=await tx.select().from(allocations).where(scope(allocations,ctx.user.storeId,input.id)).limit(1).for('update');
        if(!allocation)return fail('التخصيص غير موجود','NOT_FOUND');
        if(allocation.reversalId||input.effectiveDate<allocation.effectiveDate)return fail('التخصيص معكوس أو تاريخ العكس غير صالح');
        const [credit]=await tx.select().from(credits).where(scope(credits,ctx.user.storeId,allocation.creditId)).limit(1).for('update');
        if(!credit||credit.status!=='active'||BigInt(credit.allocatedUnits)<BigInt(allocation.units))return fail('رصيد التخصيص غير متصالح');
        const [originalDoc]=await tx.select().from(documents).where(scope(documents,ctx.user.storeId,credit.documentId)).limit(1).for('update');
        const [purchase]=await tx.select().from(schema.supplierPurchases).where(scope(schema.supplierPurchases,ctx.user.storeId,allocation.purchaseId)).limit(1).for('update');
        if(!originalDoc||originalDoc.status!=='posted'||!purchase||purchase.supplierId!==credit.supplierId||purchase.purchaseCurrency!==credit.currency)return fail('مصادر تخصيص الرصيد غير متطابقة');
        const currency=credit.currency as Currency,units=BigInt(allocation.units),id=randomUUID();
        const [originalJournal]=await tx.select().from(schema.journalEntries).where(scope(schema.journalEntries,ctx.user.storeId,allocation.journalId||'missing')).limit(1).for('update');
        if(units<=0n||!originalJournal||originalJournal.referenceType!=='preturn_credit'||originalJournal.referenceId!==allocation.id||storedUnits(currency==='IQD'?originalJournal.debitAmountIQD:originalJournal.debitAmountUSD,currency)!==units||storedUnits(currency==='IQD'?originalJournal.creditAmountIQD:originalJournal.creditAmountUSD,currency)!==units)return fail('قيد تخصيص الرصيد الأصلي غير متطابق');
        await balanceDelta(tx,ctx.user.storeId,credit.supplierId,currency,units);
        await entry(tx,ctx.user.storeId,id,currency,input.effectiveDate,'supplier_credit',units,0n,allocation.id);
        await entry(tx,ctx.user.storeId,id,currency,input.effectiveDate,'supplier_payable',0n,units,allocation.id);
        const journal=await addJournalEntry({storeId:ctx.user.storeId,userId:ctx.user.userId,entryType:'preturn_allocation_reversal',referenceType:'preturn_credit',referenceId:id,description:`عكس تخصيص ${allocation.id}: ${input.reason}`,entryDate:input.effectiveDate,debitAmountIQD:currency==='IQD'?amount(units,currency):0,creditAmountIQD:currency==='IQD'?amount(units,currency):0,debitAmountUSD:currency==='USD'?amount(units,currency):0,creditAmountUSD:currency==='USD'?amount(units,currency):0,executor:tx});
        await tx.update(credits).set({allocatedUnits:String(BigInt(credit.allocatedUnits)-units)}).where(scope(credits,ctx.user.storeId,credit.id));
        await tx.update(allocations).set({reversalId:id,reversalDate:input.effectiveDate,reversalReason:input.reason}).where(scope(allocations,ctx.user.storeId,allocation.id));
        return {id,allocationId:allocation.id,journalId:journal.id};
      });
    });
  }),
});
