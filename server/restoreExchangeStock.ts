import { backupMinor, type BackupRow } from './backupValidation';
import { isCanonicalBusinessDate } from '../shared/businessDate';

function check(value: unknown): asserts value {
  if (!value) throw new Error('Restore reconciliation failed: exchange stock evidence');
}
/** Only full restore has stock movements. Never infer a return from a counter alone. */
export function provedExchangeUnits(rows:(name:string)=>BackupRow[], voidUnits:ReadonlyMap<unknown,number>) {
  const units=new Map(voidUnits), replacements=new Set<unknown>();
  const completed=rows('exchanges').filter(e=>e.status==='completed');
  if (!completed.length) return units;
  const items=new Map(rows('sale_items').map(i=>[i.id,i]));
  const moves=new Map<unknown,BackupRow[]>();
  for(const m of rows('inventory_movements')) if(m.referenceType==='exchange') {
    const list=moves.get(m.referenceId)??[];list.push(m);moves.set(m.referenceId,list);
  }
  const edges=new Map<unknown,unknown>();
  for(const e of completed){
    const a=items.get(e.originalItemId),b=items.get(e.newItemId),pair=moves.get(e.id)??[];
    check(a && b && a.id!==b.id && a.inventoryId && b.inventoryId && a.inventoryId!==b.inventoryId && a.saleId===e.saleId && b.saleId===e.saleId && a.storeId===e.storeId && b.storeId===e.storeId);
    check(!units.has(a.id) && !replacements.has(b.id) && a.quantity===1 && b.quantity===1 && a.status==='returned' && a.returnedQuantity===1);
    check(typeof e.exchangeDate==='string' && isCanonicalBusinessDate(e.exchangeDate));
    check(backupMinor(e.priceDifferenceUSD,'exchange USD')===0n && backupMinor(a.priceDinar,'original')+backupMinor(e.priceDifferenceDinar,'difference')===backupMinor(b.priceDinar,'replacement'));
    check(pair.length===2 && pair.every(m=>m.storeId===e.storeId && m.quantity===1 && m.movementDate===e.exchangeDate) &&
      pair.some(m=>m.inventoryItemId===a.inventoryId && m.movementType==='in') && pair.some(m=>m.inventoryItemId===b.inventoryId && m.movementType==='out'));
    units.set(a.id,1);replacements.add(b.id);edges.set(a.id,b.id);
  }
  // A later exchange of a replacement is valid, but circular provenance is not.
  const done=new Set<unknown>();
  for(const start of edges.keys()){
    const chain=new Set<unknown>();let id=start;
    while(edges.has(id)&&!done.has(id)){check(!chain.has(id));chain.add(id);id=edges.get(id);}
    for(const key of chain)done.add(key);
  }
  return units;
}
