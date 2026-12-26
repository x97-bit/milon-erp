import { TRPCError } from '@trpc/server';
import { isCanonicalBusinessDate } from '../shared/businessDate';
import { parseUnits, limits, type Currency } from '../shared/operationMoney';
import { PROPORTIONAL_PRETURN_POLICY } from './v5preturnPolicy';

const fail = (message: string): never => { throw new TRPCError({ code: 'CONFLICT', message }); };
const evidenceUnits = (value: string | number | null, currency: Currency): bigint => {
  if (value == null) return fail('دليل مبلغ تخصيص السلفة مفقود');
  try { return parseUnits(currency === 'IQD' ? String(value).replace(/\.0+$/, '') : value, currency, currency === 'IQD' ? limits.int : limits.journalUSD); }
  catch { return fail('مبلغ دليل تخصيص السلفة غير صالح'); }
};

/** Validate persisted advance legs; their supplier-payment rows represent allocation, not new cash. */
export function validatePreturnAdvanceEvidence(storeId: string, supplierId: string, legs: any[], events: any[], payments: any[]) {
  const paymentIds = new Set<string>();
  for (const leg of legs) {
    const event = events.find(e => e.id === leg.eventId);
    const payment = payments.find(p => p.id === leg.paymentId);
    if (paymentIds.has(leg.paymentId) || leg.storeId !== storeId || leg.supplierId !== supplierId || !['IQD', 'USD'].includes(leg.currency) ||
      !event || event.storeId !== storeId || event.supplierId !== supplierId || event.kind !== 'allocation' || event.fundId !== leg.fundId || event.currency !== leg.currency || !isCanonicalBusinessDate(event.effectiveDate) ||
      !payment || payment.storeId !== storeId || payment.supplierId !== supplierId || payment.paymentCurrency !== leg.currency || payment.paymentMethod !== 'party_allocation' || payment.reference !== event.id || payment.cashTransactionId || payment.journalEntryId || payment.paymentDate !== event.effectiveDate ||
      evidenceUnits(leg.amount, leg.currency) <= 0n || evidenceUnits(payment.amountOriginal, leg.currency) !== evidenceUnits(leg.amount, leg.currency)) return fail('دليل تخصيص السلفة أو دفعتها الأصلية غير متصالح');
    paymentIds.add(leg.paymentId);
  }
  for (const event of events.filter(e => e.kind === 'allocation')) {
    const own = legs.filter(l => l.eventId === event.id);
    if (!own.length || own.reduce((sum, l) => sum + evidenceUnits(l.amount, event.currency), 0n) !== evidenceUnits(event.amount, event.currency)) return fail('مجموع بنود السلفة لا يطابق حدث تخصيصها');
    const reversed = events.filter(e => e.reversalOf === event.id);
    if (reversed.length > 1 || reversed.some(r => r.storeId !== storeId || r.supplierId !== supplierId || r.fundId !== event.fundId || r.currency !== event.currency || r.kind !== 'allocation_reversal' || !isCanonicalBusinessDate(r.effectiveDate) || r.effectiveDate < event.effectiveDate || evidenceUnits(r.amount, event.currency) !== evidenceUnits(event.amount, event.currency))) return fail('عكس تخصيص السلفة غير متصالح');
  }
}

/** All source facts must exist no later than a posting; no backdated use of a later reconciliation. */
export function preturnSettlementBoundary(state: any): string {
  const dates = [state.purchase.purchaseDate, state.purchase.correctionDate,
    state.costPolicy?.effectiveDate,
    ...state.paymentEvidence.references.flatMap((r: any) => [r.date, r.reconciliationDate]),
    ...state.previous.map((r: any) => r.effectiveDate), ...state.targetAllocations.map((r: any) => r.effectiveDate)].filter(Boolean);
  if (dates.some(d => !isCanonicalBusinessDate(d))) return fail('تاريخ دليل تسوية الشراء غير صالح');
  return dates.sort().at(-1) || fail('تاريخ مصدر الشراء مفقود');
}

/** Reverse exactly the persisted item/cost/movement, never reconstruct a missing historical posting. */
export function validatePreturnReversalLine(doc: any, line: any, snapshot: any, item: any, movement: any): { before: number; next: number; unitCost: number } {
  let original: any;
  try { original = JSON.parse(line.identityJson); } catch { return fail('هوية بند المرتجع الأصلي غير قابلة للقراءة'); }
  const purchase = snapshot.purchase;
  if (!purchase || purchase.id !== doc.purchaseId || purchase.storeId !== doc.storeId || purchase.supplierId !== doc.supplierId || purchase.purchaseCurrency !== doc.currency ||
    line.storeId !== doc.storeId || line.documentId !== doc.id || line.purchaseId !== doc.purchaseId || line.quantity !== doc.quantity || !Number.isSafeInteger(line.quantity) || line.quantity <= 0 ||
    original.id !== line.inventoryId || original.purchaseId !== doc.purchaseId || original.supplierId !== doc.supplierId || original.purchaseCurrency !== doc.currency ||
    !item || item.storeId !== doc.storeId || item.id !== line.inventoryId || item.purchaseId !== doc.purchaseId || item.supplierId !== doc.supplierId || item.purchaseCurrency !== doc.currency || item.productType !== original.productType || (item.imei || '') !== (original.imei || '')) return fail('هوية وكلفة مصدر العكس غير متطابقة');
  const total = BigInt(line.inventoryCostIqd), count = BigInt(line.quantity);
  if (total < 0n || total % count !== 0n || total !== BigInt(doc.inventoryCostIqd)) return fail('كلفة بند المرتجع الأصلي غير متصالحة');
  const unitCost = Number(total / count);
  const expectedCost = snapshot.policy === PROPORTIONAL_PRETURN_POLICY ? snapshot.costPolicy?.inventoryUnit : Number(purchase.priceIQD);
  if (!Number.isSafeInteger(unitCost) || unitCost < 0 || unitCost > 2147483647 || unitCost !== expectedCost ||
    [item.maintenanceCostDinar, item.partsCost, item.laborCost].some(n => Number(n || 0) !== 0) || Number(item.totalCostDinar ?? item.purchasePriceDinar ?? 0) !== unitCost) return fail('كلفة المخزون تغيرت بعد المرتجع؛ يلزم تصالح قبل العكس');
  if (!movement || movement.storeId !== doc.storeId || movement.id !== line.movementId || movement.inventoryItemId !== item.id || movement.referenceType !== 'preturn' || movement.referenceId !== doc.id || movement.movementType !== 'out' || movement.quantity !== line.quantity || movement.movementDate !== doc.effectiveDate || (movement.imei || '') !== (original.imei || '')) return fail('حركة المخزون الأصلية للمرتجع مفقودة أو غير متطابقة');
  const serial = item.productType === 'phone' || Boolean(item.imei);
  if (!Number.isSafeInteger(item.quantity) || item.quantity < 0 || (serial && (item.quantity !== 1 || line.quantity !== 1 || purchase.quantity !== 1))) return fail('كمية هوية العكس غير صالحة');
  const before = item.status === 'returned' ? 0 : item.quantity, next = before + line.quantity;
  if (next > 100000 || next > purchase.quantity || (serial && before !== 0)) return fail('رصيد الكمية بعد العكس غير صالح');
  return { before, next, unitCost };
}
