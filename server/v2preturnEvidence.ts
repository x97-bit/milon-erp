import { and, eq } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import { schema } from './db';
import { parseUnits, limits, type Currency } from '../shared/operationMoney';
import { advancesAllocations, advancesEvents } from '../drizzle/v2advances';
import { v2Enabled } from './v2Gate';
import { validatePreturnAdvanceEvidence } from './v4preturnEligibility';
import { isCanonicalBusinessDate } from '../shared/businessDate';

export const PRETURN_PAYMENT_LINK = 'xm_preturn_payment_allocation';
const fail = (message: string): never => { throw new TRPCError({ code: 'CONFLICT', message }); };
export function evidenceUnits(value: string | number | null, currency: Currency) {
  if(value===null)return fail('دليل مبلغ الدفع مفقود');
  try { return parseUnits(currency === 'IQD' ? String(value).replace(/\.0+$/, '') : value, currency, currency === 'IQD' ? limits.int : limits.journalUSD); }
  catch { return fail('مبلغ دليل الدفعة غير صالح'); }
}
export function decodePreturnPaymentLinks(rows: any[], storeId: string) {
  const seen = new Set<string>();
  return rows.map(row => {
    let d: any;
    try { d = JSON.parse(row.details); } catch { return fail('سجل تخصيص دفعة المورد غير قابل للقراءة'); }
    if (!d || typeof d !== 'object' || Array.isArray(d) || !row.id || seen.has(row.id) || row.storeId !== storeId || row.resource !== 'supplier_payments' || row.resourceId !== d.paymentId || d.version !== 1 || d.storeId !== storeId || typeof d.purchaseId !== 'string' || !d.purchaseId.trim() || typeof d.supplierId !== 'string' || !d.supplierId.trim() || !['IQD', 'USD'].includes(d.currency) || typeof d.units !== 'string' || !/^[1-9]\d{0,19}$/.test(d.units) || typeof d.reference !== 'string' || !d.reference.trim()) return fail('سجل تخصيص دفعة المورد غير متطابق');
    seen.add(row.id);
    return { ...d, auditId: row.id };
  });
}
export async function paymentLinks(tx: any, storeId: string) {
  return decodePreturnPaymentLinks(await tx.select().from(schema.auditLog).where(and(eq(schema.auditLog.storeId, storeId), eq(schema.auditLog.action, PRETURN_PAYMENT_LINK))).orderBy(schema.auditLog.id).for('update'), storeId);
}
export function sumPaymentEvidence(args: { storeId: string; supplierId: string; purchaseId: string; currency: Currency; terms: any; payments: any[]; reversals: any[]; links: any[]; advanceLinks?: any[]; advanceEvents?: any[] }) {
  const { storeId, supplierId, purchaseId, currency, terms, payments, reversals, links } = args;
  const known = new Set<string>();
  let paid = 0n;
  const evidence: any[] = [];
  const add = (paymentId: string, units: bigint, kind: string, reference: string, reconciliationDate: string | null = null) => {
    const p = payments.find(p => p.id === paymentId);
    if (!p || p.storeId !== storeId || p.supplierId !== supplierId || p.paymentCurrency !== currency || units <= 0n || units > evidenceUnits(p.amountOriginal, currency)) return fail('دفعة المصدر أو عملتها أو مبلغها غير متطابق');
    const all = links.filter(l => l.paymentId === paymentId).reduce((n, l) => n + BigInt(l.units), 0n);
    if (all > evidenceUnits(p.amountOriginal, currency)) return fail('تخصيصات الدفعة تتجاوز أصلها');
    if (kind === 'paid-now' && units !== evidenceUnits(p.amountOriginal,currency)) return fail('مبلغ دفعة الشراء لا يطابق شروط الدفع');
    if (kind === 'paid-now' && all > 0n) return fail('دفعة الشراء مخصصة مرة أخرى');
    known.add(paymentId);
    if (!reversals.some(r => r.sourceType === 'supplier_payment' && r.sourceId === paymentId)) { paid += units; evidence.push({ paymentId, units: String(units), kind, reference, date: p.paymentDate, reconciliationDate }); }
  };
  if (terms) {
    const t = terms.terms;
    if (t.sourceType !== 'supplier' || t.storeId !== storeId || t.purchaseId !== purchaseId || t.currency !== currency) return fail('شروط دفع الشراء لا تطابق مصدر المورد');
    const units = evidenceUnits(t.paidNow || '0', currency);
    if (units > 0n) { if (!t.supplierPaymentId) return fail('دفعة الشراء بلا مرجع دفع'); add(t.supplierPaymentId, units, 'paid-now', t.id); }
  }
  for (const l of links.filter(l => l.purchaseId === purchaseId)) {
    if (l.supplierId !== supplierId || l.currency !== currency) return fail('تخصيص الدفعة لا يطابق المورد والعملة');
    add(l.paymentId, BigInt(l.units), 'reconciled-payment', l.auditId, l.effectiveDate ?? null);
  }
  const advancePayments = new Set<string>();
  for (const l of args.advanceLinks ?? []) {
    if (l.purchaseId !== purchaseId) continue;
    const e = (args.advanceEvents ?? []).find(e => e.id === l.eventId);
    if (!e || e.kind !== 'allocation' || e.fundId !== l.fundId || e.currency !== currency || l.currency !== currency || l.supplierId !== supplierId || links.some(x => x.paymentId === l.paymentId) || known.has(l.paymentId) || advancePayments.has(l.paymentId)) return fail('دليل تخصيص السلفة غير متصالح');
    advancePayments.add(l.paymentId);
    known.add(l.paymentId);
    if (!(args.advanceEvents ?? []).some(r => r.reversalOf === e.id)) add(l.paymentId, evidenceUnits(l.amount, currency), 'supplier-advance', l.id, e.effectiveDate ?? null);
  }
  // Source-linked payments for OTHER invoices are known, but never counted as this purchase's paid amount.
  links.forEach(l => known.add(l.paymentId));
  (args.advanceLinks ?? []).forEach(l => known.add(l.paymentId));
  const ambiguous = payments.filter(p => p.paymentCurrency === currency && (!known.has(p.id) || (links.some(l => l.paymentId === p.id) && links.filter(l => l.paymentId === p.id).reduce((n,l)=>n+BigInt(l.units),0n) < evidenceUnits(p.amountOriginal,currency))) && !reversals.some(r => r.sourceType === 'supplier_payment' && r.sourceId === p.id));
  return { paid, evidence, ambiguous };
}
export async function loadPreturnPaymentEvidence(tx: any, storeId: string, supplierId: string, purchaseId: string, currency: Currency, terms: any) {
  const payments: (typeof schema.supplierPayments.$inferSelect)[] = await tx.select().from(schema.supplierPayments).where(and(eq(schema.supplierPayments.storeId, storeId), eq(schema.supplierPayments.supplierId, supplierId))).orderBy(schema.supplierPayments.id).for('update');
  const reversals = await tx.select().from(schema.financialReversals).where(and(eq(schema.financialReversals.storeId, storeId), eq(schema.financialReversals.sourceType, 'supplier_payment'))).orderBy(schema.financialReversals.id).for('update');
  const links = await paymentLinks(tx, storeId);
  // Do not require optional advances tables on installations where that capability is OFF.
  const advanceLinks: (typeof advancesAllocations.$inferSelect)[] = v2Enabled(storeId, 'advances') ? await tx.select().from(advancesAllocations).where(and(eq(advancesAllocations.storeId, storeId), eq(advancesAllocations.supplierId, supplierId))).orderBy(advancesAllocations.id).for('update') : [];
  const advanceEvents = v2Enabled(storeId, 'advances') ? await tx.select().from(advancesEvents).where(and(eq(advancesEvents.storeId, storeId), eq(advancesEvents.supplierId, supplierId))).orderBy(advancesEvents.id).for('update') : [];
  const otherTerms: (typeof schema.purchasePaymentTerms.$inferSelect)[] = await tx.select().from(schema.purchasePaymentTerms).where(and(eq(schema.purchasePaymentTerms.storeId, storeId), eq(schema.purchasePaymentTerms.sourceType, 'supplier'))).for('update');
  validatePreturnAdvanceEvidence(storeId, supplierId, advanceLinks, advanceEvents, payments);
  for (const link of links.filter(l => l.supplierId === supplierId)) {
    const payment = payments.find(p => p.id === link.paymentId);
    if (!payment || !isCanonicalBusinessDate(link.effectiveDate) || link.effectiveDate < payment.paymentDate || otherTerms.some(t => t.supplierPaymentId === link.paymentId) || advanceLinks.some(l => l.paymentId === link.paymentId)) return fail('تاريخ أو أصل تخصيص دفعة المورد غير متطابق');
  }
  const result = sumPaymentEvidence({ storeId, supplierId, purchaseId, currency, terms, payments, reversals, links, advanceLinks, advanceEvents });
  const otherPaidNow = new Set(otherTerms.map((t:{supplierPaymentId:string|null}) => t.supplierPaymentId).filter(Boolean));
  return { ...result, ambiguous: result.ambiguous.filter(p => !otherPaidNow.has(p.id)), links };
}

/** A persisted return is a source, not a licence to infer missing cash/bank legs. */
export function validatePreturnSettlement(doc: any, snapshot: any) {
  const units = (value: unknown): bigint => {
    if (typeof value !== 'string' || !/^\d{1,20}$/.test(value)) return fail('تسوية المرتجع الأصلية غير متصالحة');
    return BigInt(value);
  };
  if (!snapshot || typeof snapshot !== 'object' || !['IQD','USD'].includes(doc.currency)) return fail('تسوية المرتجع الأصلية غير متصالحة');
  const reduce = units(doc.reduceUnits), refund = units(doc.refundUnits), future = units(doc.futureUnits), supplier = units(doc.supplierUnits);
  const settlement = snapshot.refundSettlement;
  const cash = settlement ? units(settlement.cashUnits) : refund, bank = settlement ? units(settlement.bankUnits) : 0n;
  if (supplier <= 0n || reduce + refund + future !== supplier || cash + bank !== refund || (bank > 0n && (!settlement.bank || settlement.bank.operationId !== doc.id || typeof settlement.bank.accountId !== 'string' || !settlement.bank.accountId.trim() || typeof settlement.bank.movementId !== 'string' || !settlement.bank.movementId.trim())) || (bank === 0n && settlement?.bank) || (cash > 0n && !doc.cashId) || (cash === 0n && doc.cashId)) return fail('تسوية المرتجع الأصلية غير متصالحة');
  return { cash, bank, reduce, future, supplier };
}

/** Match every original account once, including original-cost and USD returns. */
export function validatePreturnEntries(doc: any, rows: any[], split: {cash:bigint;bank:bigint;reduce:bigint;future:bigint}, inventoryUnits: bigint, nonRecoverable: bigint) {
  const expected = new Map<string,[bigint,bigint]>([
    ['supplier_payable',[split.reduce,0n]],['cash',[split.cash,0n]],['bank',[split.bank,0n]],['supplier_credit',[split.future,0n]],
    ['nonrecoverable_freight',[nonRecoverable,0n]],['inventory_original_cost',[0n,inventoryUnits]],
  ].filter(([,v]) => (v as bigint[]).some(n => n !== 0n)) as Array<[string,[bigint,bigint]]>);
  if (rows.length !== expected.size || rows.some(row => {
    const pair = expected.get(row.account);
    if (!pair || row.storeId !== doc.storeId || row.postingId !== doc.id || row.currency !== doc.currency || row.effectiveDate !== doc.effectiveDate || row.reversalOf || typeof row.debitUnits !== 'string' || !/^\d{1,20}$/.test(row.debitUnits) || typeof row.creditUnits !== 'string' || !/^\d{1,20}$/.test(row.creditUnits) || BigInt(row.debitUnits) !== pair[0] || BigInt(row.creditUnits) !== pair[1]) return true;
    expected.delete(row.account); return false;
  }) || expected.size) return fail('بنود قيد تكلفة المرتجع الأصلي غير متصالحة');
}
