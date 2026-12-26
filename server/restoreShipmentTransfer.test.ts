import {expect,it} from 'vitest';
import {restoreShipmentTransfer} from './restoreShipmentTransfer';
function sample(){
  const base={saleId:'invoice',storeId:'store',amountUSD:0}, date='2026-12-24';
  const sale={id:'invoice',storeId:'store',linkedDeliveryId:'source',saleType:'delivery',saleDate:date,deliveryCompanyId:'B'};
  const original={...base,id:'source',deliveryCompanyId:'A',transactionType:'sale',amountDinar:3500};
  const reason='تبديل ناقل من A إلى B: تغيير معتمد';
  const data:Record<string,Array<Record<string,unknown>>>={
    xm_delivery_shipments:[{...base,id:'shipment',companyId:'B',expectedDinar:3500,version:4}],
    xm_delivery_shipment_events:[{storeId:'store',shipmentId:'shipment',toState:'assigned',reason,eventDate:date,collectedDinar:0,version:2}],
    delivery_transactions:['A','B'].map((deliveryCompanyId,i)=>({...base,id:'move'+i,deliveryCompanyId,transactionType:'adjustment',transactionDate:date,notes:reason,reference:'shipment',amountDinar:i?3500:-3500}))
  };
  return {sale,original,data,validate:()=>restoreShipmentTransfer(sale,original,n=>data[n])};
}
it('keeps the immutable original movement with a full carrier transfer chain',()=>expect(sample().validate()).toBe(true));
it('requires the original sale identity even with a balanced transfer',()=>{const s=sample(); s.original.saleId='foreign';expect(s.validate()).toBe(false)});
for(const [column,value] of Object.entries({amountDinar:3501,amountUSD:1,reference:'other',storeId:'other',deliveryCompanyId:'C',transactionDate:'2026-12-23',notes:'another'})) it(`refuses change of ${column}`,()=>{const s=sample();s.data.delivery_transactions[1][column]=value;expect(s.validate()).toBe(false)});
for(const table of ['xm_delivery_shipments','xm_delivery_shipment_events','delivery_transactions']) it(`refuses missing ${table}`,()=>{const s=sample();s.data[table].pop();expect(s.validate()).toBe(false)});
