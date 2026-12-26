import { TRPCError } from '@trpc/server';
import { and, eq } from 'drizzle-orm';
import { freightAllocations as A, freightDocuments as D, freightLiabilities as L } from '../drizzle/v2freight';
import { isCanonicalBusinessDate } from '../shared/businessDate';
import { v2Enabled } from './v2Gate';
import { buildFreightStatement } from './v2freightStatement';
import { schema } from './db';

export const PROPORTIONAL_PRETURN_POLICY = 'proportional-nonrecoverable-freight-v1' as const;
const fail = (message: string): never => { throw new TRPCError({ code: 'CONFLICT', message }); };
const integer = (value: unknown): bigint => {
  if (typeof value !== 'string' || !/^-?\d{1,20}$/.test(value)) return fail('دليل توزيع تكلفة الوصول غير صالح');
  return BigInt(value);
};
const unit = (value: unknown): number => {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 0 || n > 2147483647) return fail('كلفة وحدة سياسة المرتجع غير صالحة');
  return n;
};

/** Separate positive per-store configuration; never enabled by a client or by production grants. */
export function proportionalPreturnEnabled(storeId: string): boolean {
  if (!v2Enabled(storeId, 'preturn') || !v2Enabled(storeId, 'freight')) return false;
  try {
    const config: unknown = JSON.parse(process.env.XM_V5_PRETURN_DEVELOPMENT_POLICIES || '{}');
    return !!config && typeof config === 'object' && !Array.isArray(config) && Object.hasOwn(config, storeId)
      && (config as Record<string, unknown>)[storeId] === PROPORTIONAL_PRETURN_POLICY;
  } catch { return false; }
}
export function requireProportionalPreturn(storeId: string): void {
  if (!proportionalPreturnEnabled(storeId)) throw new TRPCError({ code: 'FORBIDDEN', message: 'سياسة التوزيع النسبي غير مختارة صراحة لهذا المتجر التطويري' });
}

export type PreturnCostBasis = {
  policy: typeof PROPORTIONAL_PRETURN_POLICY; documentId: string; sourceRef: string; effectiveDate: string;
  originalQuantity: number; supplierUnit: number; inventoryUnit: number; supplierFreightUnit: number;
  nonRecoverableFreightUnit: number; previouslyExpensedUnits: string; originalSupplierUnits: string;
  originalInventoryCostIqd: string; freightEvidence: { document: any; allocation: any };
};

/** Only exact IQD unit allocations, one unchanged receipt and one active landed-cost document.
 * Supplier capitalized charges are recoverable from that supplier; third-party charges are NOT refunded.
 * Non-capitalized expenses and historical sold costs are never reallocated or rewritten. */
export function validatePreturnFreightBasis(storeId: string, purchase: any, item: any, documents: any[], allocations: any[]): PreturnCostBasis {
  if (purchase.purchaseCurrency !== 'IQD' || item.purchaseCurrency !== 'IQD' || purchase.correctionCount) return fail('السياسة النسبية تدعم شراء IQD غير مصحح فقط');
  const active = documents.filter(d => d.kind === 'post' && !documents.some(r => r.kind === 'reverse' && r.reversesId === d.id && r.storeId === storeId));
  const own = allocations.filter(a => a.storeId === storeId && a.purchaseId === purchase.id && active.some(d => d.id === a.documentId));
  if (own.length !== 1) return fail('يلزم مستند تكلفة وصول فعال وحيد مثبت للسياسة النسبية');
  const allocation = own[0], document = active.find(d => d.id === allocation.documentId)!;
  let payload: any, snapshot: any;
  try { payload = JSON.parse(document.payload); snapshot = JSON.parse(allocation.snapshot); } catch { return fail('دليل تكلفة الوصول غير قابل للقراءة'); }
  const quantity = purchase.quantity;
  if (document.storeId !== storeId || document.supplierId !== purchase.supplierId || document.currency !== 'IQD' || !isCanonicalBusinessDate(document.effectiveDate) || document.effectiveDate < purchase.purchaseDate ||
    purchase.storeId !== storeId || item.storeId !== storeId || item.supplierId !== purchase.supplierId || item.purchaseId !== purchase.id || allocation.inventoryId !== item.id ||
    !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 100000 || payload.version !== 1 || payload.currency !== 'IQD' || payload.sourceRef !== document.sourceRef || !document.sourceRef ||
    !Array.isArray(payload.lines) || !Array.isArray(payload.components) || !payload.components.length || !snapshot.purchase || !snapshot.stock) return fail('هوية دليل تكلفة الوصول غير متطابقة');
  const receipt = snapshot.purchase, stock = snapshot.stock;
  const fields = ['id','storeId','supplierId','purchaseCurrency','quantity','priceOriginal','priceIQD','productType','imei','purchaseDate'];
  if (fields.some(k => String(receipt[k] ?? '') !== String(purchase[k] ?? '')) || stock.id !== item.id || stock.storeId !== storeId || stock.purchaseId !== purchase.id || stock.supplierId !== purchase.supplierId || stock.quantity !== quantity ||
    stock.productType !== item.productType || (stock.imei || '') !== (item.imei || '') || stock.purchaseCurrency !== 'IQD' || stock.status !== 'in_stock' || Number(stock.reservedQuantity || 0) !== 0 || !snapshot.receiptId || snapshot.quantity !== quantity) return fail('مصدر تكلفة الوصول تغير أو دليل الاستلام مفقود');
  const line = payload.lines.filter((l: any) => l.purchaseId === purchase.id);
  if (line.length !== 1 || line[0].inventoryId !== item.id || line[0].quantity !== quantity || payload.lines.some((l: any, i: number) => payload.lines.findIndex((x: any) => x.purchaseId === l.purchaseId) !== i)) return fail('بند توزيع تكلفة الوصول غير متطابق');
  const q = BigInt(quantity), base = BigInt(unit(purchase.priceIQD)) * q;
  if (String(purchase.priceOriginal).replace(/\.0+$/, '') !== String(unit(purchase.priceIQD)) || integer(line[0].productUnits) !== base || unit(snapshot.beforeIQD) !== unit(purchase.priceIQD)) return fail('كلفة أصل الشراء لا تطابق دليل الوصول');
  let supplierDelta = 0n, capitalized = 0n, expensed = 0n, supplierFreight = 0n, thirdParty = 0n;
  const ids = new Set<string>();
  for (const component of payload.components) {
    if (!component.id || ids.has(component.id) || !component.evidenceRef || !['capitalize','expense'].includes(component.treatment) || !['supplier','third-party'].includes(component.payeeKind) || !component.partyId || !Array.isArray(component.allocations)) return fail('مكون تكلفة الوصول غير مثبت');
    ids.add(component.id);
    if ((component.payeeKind === 'supplier' && component.partyId !== purchase.supplierId) || (component.payeeKind === 'third-party' && component.partyId === purchase.supplierId)) return fail('طرف تكلفة الوصول غير متطابق');
    const discount = component.kind === 'supplier-discount';
    if (!['supplier-discount','shipping','handling','transportation','other-eligible','third-party-expense'].includes(component.kind) || (discount && (component.payeeKind !== 'supplier' || component.treatment !== 'capitalize')) || (component.payeeKind === 'supplier' && component.treatment === 'expense')) return fail('مكون تكلفة الوصول لا يملك سياسة استرداد مؤهلة');
    const parts = component.allocations;
    if (parts.length !== payload.lines.length || parts.some((a: any, i: number) => parts.findIndex((x: any) => x.purchaseId === a.purchaseId) !== i || !payload.lines.some((l: any) => l.purchaseId === a.purchaseId))) return fail('توزيع مكون تكلفة الوصول غير مكتمل');
    const total = parts.reduce((n: bigint, a: any) => n + integer(a.units), 0n);
    if (total !== integer(component.signedUnits) || (discount ? total >= 0n : total <= 0n) || parts.some((a: any) => discount ? integer(a.units) > 0n : integer(a.units) < 0n)) return fail('مجموع توزيع تكلفة الوصول غير متصالح');
    const ownUnits = integer(parts.find((a: any) => a.purchaseId === purchase.id).units);
    if (component.treatment === 'capitalize') {
      capitalized += ownUnits;
      if (component.payeeKind === 'supplier') { supplierDelta += ownUnits; if (!discount) supplierFreight += ownUnits; }
      else thirdParty += ownUnits;
    } else expensed += ownUnits;
  }
  const acquisition = base + capitalized, supplier = base + supplierDelta;
  if (capitalized !== integer(allocation.capitalizedUnits) || capitalized !== integer(allocation.inventoryDeltaIQD) || capitalized !== integer(line[0].capitalizedUnits) || expensed !== integer(allocation.expenseUnits) || expensed !== integer(line[0].expenseUnits) || acquisition !== integer(line[0].acquisitionUnits) || acquisition - supplier !== thirdParty ||
    [supplier, acquisition, supplierFreight, thirdParty].some(n => n < 0n || n % q !== 0n) || supplier <= 0n || unit(snapshot.afterIQD) !== Number(acquisition / q) || unit(item.totalCostDinar || item.purchasePriceDinar || 0) !== Number(acquisition / q) ||
    [item.maintenanceCostDinar, item.partsCost, item.laborCost].some(n => Number(n || 0) !== 0)) return fail('كلفة الوصول لا تقبل توزيع وحدة دقيقاً أو المخزون غير متصالح');
  return { policy: PROPORTIONAL_PRETURN_POLICY, documentId: document.id, sourceRef: document.sourceRef, effectiveDate: document.effectiveDate, originalQuantity: quantity,
    supplierUnit: unit(Number(supplier / q)), inventoryUnit: unit(Number(acquisition / q)), supplierFreightUnit: unit(Number(supplierFreight / q)), nonRecoverableFreightUnit: unit(Number(thirdParty / q)), previouslyExpensedUnits: String(expensed),
    originalSupplierUnits: String(supplier), originalInventoryCostIqd: String(acquisition), freightEvidence: { document, allocation } };
}

export async function loadPreturnFreightBasis(tx: any, storeId: string, purchase: any, item: any): Promise<PreturnCostBasis> {
  requireProportionalPreturn(storeId);
  const allocations = await tx.select().from(A).where(and(eq(A.storeId, storeId), eq(A.purchaseId, purchase.id))).orderBy(A.id).for('update');
  const documents = await tx.select().from(D).where(and(eq(D.storeId, storeId),eq(D.currency,'IQD'))).orderBy(D.id).for('update');
  const liabilities = await tx.select().from(L).where(and(eq(L.storeId,storeId),eq(L.currency,'IQD'))).orderBy(L.id).for('update');
  const statement = buildFreightStatement(storeId,'IQD',liabilities,documents);
  const basis = validatePreturnFreightBasis(storeId, purchase, item, documents, allocations);
  if(statement.entries.some(e=>e.sourceDocumentId===basis.documentId&&e.partyKind==='supplier'&&['settlement','settle-reverse'].includes(e.documentKind)))return fail('سداد شحن المورد يحتاج سياسة إثبات استرداد مستقلة؛ لا تستخدم التوزيع النسبي');
  const allocationSnapshot = JSON.parse(basis.freightEvidence.allocation.snapshot);
  const [receipt] = await tx.select().from(schema.inventoryMovements).where(and(eq(schema.inventoryMovements.storeId,storeId),eq(schema.inventoryMovements.id,allocationSnapshot.receiptId))).limit(1).for('update');
  if (!receipt || receipt.inventoryItemId !== item.id || receipt.referenceId !== purchase.id || receipt.movementType !== 'in' || receipt.source !== 'purchase' || receipt.destination !== 'inventory' || receipt.quantity !== purchase.quantity || receipt.movementDate !== purchase.purchaseDate || receipt.productType !== purchase.productType || (receipt.imei || '') !== (purchase.imei || '')) return fail('حركة استلام تكلفة الوصول الأصلية مفقودة أو غير متطابقة');
  return basis;
}

export function preturnProportionalCalculation(basis: PreturnCostBasis, quantity: number, physicalQuantity: number, priorQuantity: number, historicalSoldCostIqd: bigint, soldQuantity: number) {
  if (![quantity, physicalQuantity, priorQuantity, soldQuantity].every(n => Number.isSafeInteger(n) && n >= 0) || quantity < 1 || quantity > physicalQuantity || physicalQuantity + priorQuantity + soldQuantity !== basis.originalQuantity || historicalSoldCostIqd < 0n) return fail('الكميات المتبقية والمباعة والمرتجعة غير متصالحة للسياسة النسبية');
  const count = BigInt(quantity), cost = BigInt(basis.inventoryUnit) * count, supplier = BigInt(basis.supplierUnit) * count;
  if (cost > 2147483647n) return fail('قيمة المرتجع تتجاوز سعة القيد المالي');
  return { policy: basis.policy, supplierCostIqd: String(supplier), recoverableSupplierFreightIqd: String(BigInt(basis.supplierFreightUnit) * count), recoverableThirdPartyFreightIqd: '0',
    nonRecoverableFreightIqd: String(BigInt(basis.nonRecoverableFreightUnit) * count), inventoryCostIqd: String(cost), remainingInventoryCostIqd: String(BigInt(basis.inventoryUnit) * BigInt(physicalQuantity - quantity)),
    previouslyConsumedCostIqd: basis.previouslyExpensedUnits, historicalSoldCostIqd: String(historicalSoldCostIqd), soldQuantity, freightObligationEffectIqd: '0' };
}

/** A restored snapshot is evidence, not authorization; revalidate both saved and live freight. */
export function validatePersistedPreturnPolicy(doc: any, snapshot: any, live: PreturnCostBasis): void {
  if (snapshot.policy !== PROPORTIONAL_PRETURN_POLICY || !snapshot.costPolicy) return fail('سياسة المرتجع الأصلية مفقودة');
  const saved = snapshot.costPolicy as PreturnCostBasis;
  const rebuilt = validatePreturnFreightBasis(doc.storeId, snapshot.purchase, snapshot.inventory, [saved.freightEvidence?.document], [saved.freightEvidence?.allocation]);
  for (const key of ['policy','documentId','sourceRef','effectiveDate','originalQuantity','supplierUnit','inventoryUnit','supplierFreightUnit','nonRecoverableFreightUnit','previouslyExpensedUnits','originalSupplierUnits','originalInventoryCostIqd'] as const)
    if (saved[key] !== rebuilt[key] || saved[key] !== live[key]) return fail('دليل سياسة المرتجع الأصلية تغير؛ لا عكس فوق تكلفة لاحقة');
  for(const key of ['id','storeId','supplierId','currency','sourceRef','effectiveDate','kind','payload'])if(saved.freightEvidence.document[key]!==live.freightEvidence.document[key])return fail('دليل مكونات تكلفة الوصول الأصلية تغير');
  for(const key of ['id','storeId','documentId','purchaseId','inventoryId','capitalizedUnits','expenseUnits','inventoryDeltaIQD','snapshot'])if(saved.freightEvidence.allocation[key]!==live.freightEvidence.allocation[key])return fail('دليل تخصيص تكلفة الوصول الأصلي تغير');
  if (BigInt(doc.supplierUnits) !== BigInt(saved.supplierUnit) * BigInt(doc.quantity) || BigInt(doc.inventoryCostIqd) !== BigInt(saved.inventoryUnit) * BigInt(doc.quantity)) return fail('قيمة المرتجع لا تطابق السياسة الأصلية');
}
