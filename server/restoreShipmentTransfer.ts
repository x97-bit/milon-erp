import type { BackupRow as Row } from './backupValidation';

/** The original sale movement is immutable. A carrier change is not a second sale. */
export function restoreShipmentTransfer(sale:Row, original:Row, rows:(table:string)=>Row[]):boolean {
  if (original.saleId!==sale.id || original.storeId!==sale.storeId || original.id!==sale.linkedDeliveryId) return false;
  const shipments=rows('xm_delivery_shipments').filter(s=>s.saleId===sale.id && s.storeId===sale.storeId);
  const own = (r:Row) => r.saleId===sale.id && r.storeId===sale.storeId;
  const transactions=rows('delivery_transactions').filter(own);
  const pendingAdjustments=new Set(transactions.filter(m=>m.transactionType==='adjustment'));
  // Reversed COD returns and exchanges share the adjustment type with carrier transfers.
  // Consume a movement exactly once and only against its immutable source document.
  function consume(amount:unknown,date:unknown,notes:string){
    const matched=[...pendingAdjustments].filter(m=>m.reference===null && m.deliveryCompanyId===sale.deliveryCompanyId &&
      m.amountUSD===0 && m.amountDinar===amount && m.transactionDate===date && m.notes===notes);
    return matched.length===1 && pendingAdjustments.delete(matched[0]);
  }
  for (const r of (rows('returns') || []).filter(own).filter(r=>r.status==='reversed')) {
    const postings=rows('xm_return_postings').filter(p=>p.storeId===sale.storeId && p.returnId===r.id && p.reversalId);
    const amount=Number(r.refundAmountDinar);
    if(sale.saleType!=='delivery' || !Number.isSafeInteger(amount) || amount<=0 || postings.length!==1) return false;
    const refunds=transactions.filter(m=>m.transactionType==='return' && m.deliveryCompanyId===sale.deliveryCompanyId &&
      m.amountDinar===-amount && m.amountUSD===0 && m.transactionDate===r.returnDate && m.notes===`مرتجع فاتورة ${sale.invoiceNumber} — مرجع ${r.id}`);
    const [p]=postings;
    if(refunds.length!==1 || !consume(amount,p.reversalDate,`عكس مرتجع ${r.id} — ${p.reversalReason}`)) return false;
  }
  for (const e of (rows('exchanges') || []).filter(own).filter(e=>e.status==='completed' && e.priceDifferenceDinar)) {
    if(sale.saleType!=='delivery' || e.priceDifferenceUSD!==0 || !Number.isSafeInteger(e.priceDifferenceDinar) ||
      !consume(e.priceDifferenceDinar,e.exchangeDate,`فرق استبدال فاتورة ${sale.invoiceNumber} — مرجع ${e.id}`)) return false;
  }
  const moves=[...pendingAdjustments];
  if (!moves.length) return original.deliveryCompanyId===sale.deliveryCompanyId;
  if (shipments.length!==1 || original.transactionType!=='sale' || original.amountUSD!==0 || sale.saleType!=='delivery') return false;
  const [shipment]=shipments, amount=Number(original.amountDinar);
  if (shipment.companyId!==sale.deliveryCompanyId || shipment.expectedDinar!==amount || !Number.isSafeInteger(amount) || amount<=0) return false;
  const events=rows('xm_delivery_shipment_events').filter(e=>e.shipmentId===shipment.id && e.storeId===sale.storeId && e.toState==='assigned' && String(e.reason).startsWith('تبديل ناقل من ')).sort((a,b)=>Number(a.version)-Number(b.version));
  if (moves.length!==events.length*2 || !events.length || moves.some(m=>m.reference!==shipment.id || m.amountUSD!==0 || Math.abs(Number(m.amountDinar))!==amount)) return false;
  let company=original.deliveryCompanyId, version=0, date=String(sale.saleDate);
  const pending=new Set(moves);
  for (const e of events) {
    if (!Number.isSafeInteger(e.version) || Number(e.version)<=version || Number(e.version)>Number(shipment.version) || String(e.eventDate)<date || e.collectedDinar!==0) return false;
    const pair=[...pending].filter(m=>m.transactionDate===e.eventDate && m.notes===e.reason);
    const out=pair.find(m=>m.deliveryCompanyId===company && m.amountDinar===-amount);
    const into=pair.find(m=>m.deliveryCompanyId!==company && m.amountDinar===amount);
    if (!out || !into || out.id===into.id || !String(e.reason).startsWith(`تبديل ناقل من ${company} إلى ${into.deliveryCompanyId}: `)) return false;
    pending.delete(out); pending.delete(into); company=into.deliveryCompanyId; version=Number(e.version); date=String(e.eventDate);
  }
  return pending.size===0 && company===sale.deliveryCompanyId;
}
