import { operationFingerprint as hash } from './operationReceipt';
import { isCanonicalBusinessDate } from '../shared/businessDate';

/** Only full backups have the independent evidence needed to explain the
 * additional returned counter on void. Neither portable imports nor the
 * persisted rows are changed. Unsupported histories stay in review. */
export function provedVoidUnits(rows:(table:string)=>any[]) {
  const units=new Map<unknown,number>(),consumed=new Set<string>();
  const check=(ok:unknown)=>{if(!ok)throw new Error('Restore reconciliation failed: sale_void evidence');};
  const one=(list:any[])=>{check(list.length===1);return list[0];};
  const sales=new Map(rows('sales').map(s=>[s.id,s]));
  const events=rows('audit_log').filter(e=>e.action==='v6E.sale_void');
  for(const record of events){
    const sale=sales.get(record.resourceId);
    check(sale&&sale.status==='voided'&&sale.voidedAt&&sale.voidedBy&&sale.voidReason);
    const storeId=sale.storeId,saleId=sale.id;
    function read(e:any,action:string){
      check(e.storeId===storeId&&e.resource==='sales'&&e.resourceId===saleId&&e.id==='v6E-'+hash({storeId,saleId,action}).slice(0,48));
      const d=JSON.parse(e.details);
      check(d.version===1&&d.storeId===storeId&&d.saleId===saleId&&d.payload.storeId===storeId&&d.payload.saleId===saleId&&d.fingerprint===hash(d.payload));
      return d.payload;
    }
    const event=read(record,'v6E.sale_void');
    const basis=read(one(rows('audit_log').filter(e=>e.action==='v6E.sale_basis'&&e.storeId===storeId&&e.resourceId===saleId)),'v6E.sale_basis');
    check(hash(basis)===event.basisFingerprint&&event.voidId&&event.reason===sale.voidReason&&isCanonicalBusinessDate(event.date)&&event.date>=sale.saleDate);
    const key=JSON.stringify([storeId,event.voidId]);check(!consumed.has(key));consumed.add(key);
    const refs=(t:string)=>rows(t).filter(r=>r.storeId===storeId&&r.referenceType==='sale_void'&&r.referenceId===event.voidId);
    const j=one(refs('journal_entries'));
    check(j.id===event.journalEntryId&&j.entryType==='sale_void'&&j.entryDate===event.date&&Number(j.creditAmountIQD)===sale.voidedTotalDinar&&Number(j.debitAmountIQD)===0&&event.reversedDinar===sale.voidedTotalDinar);
    if(event.cashRefund>0){const c=one(refs('cash_register_transactions'));check(c.id===event.cashTransactionId&&c.direction==='out'&&Number(c.amountIQD)===event.cashRefund);}
    const returns=rows('returns').filter(r=>r.saleId===saleId&&r.status==='completed');
    const exchanges=rows('exchanges').filter(r=>r.saleId===saleId&&r.status==='completed');
    check(hash(returns.map(r=>r.id).sort())===hash(event.returnIds)&&hash(exchanges.map(r=>r.id).sort())===hash(event.exchangeIds));
    check(basis.date===sale.saleDate&&Number(basis.totalMinor)===sale.totalPriceDinar&&basis.saleType===sale.saleType);
    const items=rows('sale_items').filter(r=>r.saleId===saleId);
    if(!exchanges.length){
      check(items.length===basis.items.length);
      for(const item of items){const b=one(basis.items.filter((r:any)=>r.id===item.id));check(b.inventoryId===item.inventoryId&&b.quantity===item.quantity&&Number(b.priceDinar)===item.priceDinar&&Number(b.purchaseCostDinar)===item.purchaseCostDinar);}
    }
    const moves=refs('inventory_movements');let cost=0n;
    for(const item of items){
      if(exchanges.some(e=>e.originalItemId===item.id))continue;
      const q=item.quantity-returns.filter(r=>r.saleItemId===item.id).reduce((n,r)=>n+r.quantity,0);
      check(q>=0&&item.storeId===storeId);if(!q)continue;
      check(item.status==='voided'&&item.returnedQuantity===item.quantity&&item.purchaseCostDinar!=null);
      const i=moves.findIndex(m=>m.inventoryItemId===item.inventoryId&&m.movementType==='in'&&m.source==='sale_void'&&m.destination==='inventory'&&m.movementDate===event.date&&m.quantity===q);
      check(i>=0);moves.splice(i,1);units.set(item.id,q);cost+=BigInt(q)*BigInt(item.purchaseCostDinar);
    }
    check(!moves.length&&String(cost)===event.remainingCostMinor);
  }
  return units;
}
