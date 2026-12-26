import { createHash } from 'node:crypto';
import { CUSTOMER_PURCHASE_SUPPLIER_ID, customerPurchaseDebtNote } from '../shared/customerPurchase';

type Source = { storeId: string; id: string; purchaseId: string; debtId: string; currency: string };
// A deterministic source identity, not an authorization token. The random purchase and
// debt keys distinguish otherwise identical purchases. Both FK ends retain the same id.
export function sellerMovementId(s: Source, profile: string, amount: number) {
  if (![s.storeId,s.id,s.purchaseId,s.debtId,profile].every(x=>typeof x==='string'&&x.trim()) ||
      !['IQD','USD'].includes(s.currency) || !Number.isFinite(amount) || amount<=0 ||
      !Number.isSafeInteger(Math.round(amount*100)) || Number(amount.toFixed(2))!==amount ||
      (s.currency==='IQD'&&!Number.isInteger(amount))) throw new Error('invalid seller source');
  const key = JSON.stringify([s.storeId,s.id,s.purchaseId,s.debtId,profile,s.currency,amount.toFixed(2)]);
  return 'dtx-cp6-'+createHash('sha256').update(key).digest('base64url');
}
type Row = Record<string,unknown>;
/** Exact minor units; malformed financial evidence never becomes a zero/default. */
export function sellerMinor(value: unknown, currency: unknown): bigint | undefined {
  if (!['IQD','USD'].includes(String(currency)) || !['string','number'].includes(typeof value) ||
      !/^-?\d+(?:\.\d{1,2})?$/.test(String(value))) return undefined;
  const text=String(value), negative=text.startsWith('-');
  const [whole,fraction='']=text.replace(/^-/, '').split('.');
  const amount=(negative?-1n:1n)*(BigInt(whole)*100n+BigInt(fraction.padEnd(2,'0')));
  return currency==='IQD'&&amount%100n!==0n ? undefined : amount;
}
/** Legacy proof is opt-in and requires the original purchase FK as well as both
 * debt FK ends. It never finds/relinks a person by name, phone, amount or date. */
export function matchesSellerSource(s:Row, d:Row, t:Row, owed:number, purchase?:Row) {
  const due=sellerMinor(owed,s.currency), amount=sellerMinor(s.amount,s.currency);
  if (![s.storeId,s.id,s.purchaseId,s.debtId,s.debtTransactionId].every(x=>typeof x==='string'&&!!x.trim()) ||
      s.storeId!==d.storeId || s.debtId!==d.id || d.direction!=='payable' || s.currency!==d.currency ||
      t.id!==s.debtTransactionId || t.debtId!==d.id || t.type!=='purchase' || t.saleId!=null || t.externalMaintenanceId!=null ||
      due===undefined || due<=0n || amount===undefined || sellerMinor(t.amount,s.currency)!==due ||
      t.notes!==customerPurchaseDebtNote(String(s.id)) ||
      (s.settlement==='payable'?amount!==due:s.settlement!=='partial'||amount<=due)) return false;
  if (purchase && (purchase.id!==s.purchaseId || purchase.storeId!==s.storeId ||
      purchase.supplierId!==CUSTOMER_PURCHASE_SUPPLIER_ID || purchase.purchaseCurrency!==s.currency ||
      sellerMinor(purchase.priceOriginal,s.currency)!==amount)) return false;
  const legacy=/^dtx-[A-Za-z0-9_-]{10}$/.test(String(t.id));
  if (d.customerProfileId==null) return legacy;
  if (typeof d.customerProfileId!=='string' || !d.customerProfileId.trim()) return false;
  if (legacy) return !!purchase && d.notes===customerPurchaseDebtNote(String(s.id));
  try {return t.id===sellerMovementId(s as Source,d.customerProfileId,owed);} catch {return false;}
}
/** A purchase owns one debt and one original movement; shared source ids would
 * allow two documents to cancel or expose the same payable. */
export function exclusiveSellerSource(s:Row, sources:Row[]) {
  return sources.filter(x=>x.debtId===s.debtId || x.debtTransactionId===s.debtTransactionId)
    .every(x=>x.id===s.id && x.storeId===s.storeId) &&
    sources.filter(x=>x.id===s.id && x.storeId===s.storeId).length===1;
}
export function sellerDebtHistory(d:Row, original:Row, movements:Row[], payments:Row[]) {
  const total=sellerMinor(d.totalAmount,d.currency), paid=sellerMinor(d.paidAmount,d.currency);
  if (total===undefined || paid===undefined || movements.filter(x=>x.id===original.id).length!==1) return false;
  let sum=0n, receipts=0n;
  for (const t of movements) {
    const amount=sellerMinor(t.amount,d.currency);
    if (t.debtId!==d.id || amount===undefined || t.saleId!=null || t.externalMaintenanceId!=null ||
        (t.id!==original.id && t.type!=='adjustment')) return false;
    sum+=amount;
  }
  for (const p of payments) {
    const amount=sellerMinor(p.amount,d.currency);
    if (p.debtId!==d.id || amount===undefined) return false;
    receipts+=amount;
  }
  return sum===total && receipts===paid;
}
export function consistentSellerParty(profileId:string, links:Row[], owners:Row[]) {
  return links.length<=1 && owners.length<=1 && links.every(x=>x.sourceKey===`customer:${profileId}` && x.role==='customer' && !!x.partyId) &&
    owners.every(x=>!!x.partyId && x.partyId===links[0]?.partyId);
}
