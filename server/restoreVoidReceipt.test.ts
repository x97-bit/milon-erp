import {describe,it,expect} from 'vitest';
import {assertPortableComposites} from './backupValidation';
import {provedVoidUnits} from './v6VoidRestore';
import {operationFingerprint} from './operationReceipt';
const read=(data:any)=>(table:string)=>data[table]??[];
function voidedSale(){
 const ref={storeId:'s',referenceType:'sale_void',referenceId:'void-one'};
 const request={id:'sale',reason:'cancel remainder',requestId:'request-01'};
 return {
  sales:[{id:'sale',storeId:'s',saleDate:'2026-12-24',status:'voided',voidedBy:'u',voidedAt:new Date(),voidReason:request.reason,voidedTotalDinar:3000}],
  sale_items:[{id:'i',saleId:'sale',storeId:'s',inventoryId:'lot',quantity:3,returnedQuantity:3,status:'voided',priceDinar:1500}],
  returns:[{saleId:'sale',saleItemId:'i',storeId:'s',quantity:1,status:'completed',refundAmountDinar:1500}],
  xm_operation_receipts:[{storeId:'s',actorId:'u',kind:'sales.delete',requestId:request.requestId,fingerprint:operationFingerprint(request),result:JSON.stringify({value:{success:true,status:'voided',voidId:'void-one',cashRefund:3000,reversedDinar:3000}})}],
  journal_entries:[{...ref,userId:'u',entryType:'sale_void',entryDate:'2026-12-26',creditAmountIQD:3000,debitAmountIQD:0,creditAmountUSD:0,debitAmountUSD:0}],
  cash_register_transactions:[{...ref,userId:'u',direction:'out',transactionType:'sale_void',amountIQD:3000,amountUSD:'0.00'}],
  inventory_movements:[{...ref,inventoryItemId:'lot',movementType:'in',source:'sale_void',destination:'inventory',movementDate:'2026-12-26',quantity:2}],
 };
}
const proveVoid=(d:ReturnType<typeof voidedSale>)=>assertPortableComposites({saleItems:d.sale_items,returns:d.returns},{},provedVoidUnits(read(d)));
describe('Keyed partial-return then cancellation, without shadow posting',()=>{
 it('proves exactly two more returned units in the full backup, never a portable input',()=>{
  const d=voidedSale();expect(()=>assertPortableComposites({saleItems:d.sale_items,returns:d.returns})).toThrow();
  expect(provedVoidUnits(read(d)).get('i')).toBe(2);expect(()=>proveVoid(d)).not.toThrow();
 });
 it.each(['hash','actor','receipt','duplicate','journal','cash','quantity','counter','tenant','direction','overlap','basis'])('rejects missing or inconsistent evidence: %s',kind=>{
  const d=voidedSale();
  if(kind==='hash')d.sales[0].voidReason='other';
  if(kind==='actor')d.xm_operation_receipts[0].actorId='other';
  if(kind==='receipt')d.xm_operation_receipts=[];
  if(kind==='duplicate')d.xm_operation_receipts.push(d.xm_operation_receipts[0]);
  if(kind==='journal')d.journal_entries[0].creditAmountIQD=2999;
  if(kind==='cash')d.cash_register_transactions[0].direction='in';
  if(kind==='quantity')d.inventory_movements[0].quantity=3;
  if(kind==='counter')d.sale_items[0].returnedQuantity=2;
  if(kind==='tenant')d.inventory_movements[0].storeId='other';
  if(kind==='direction')d.inventory_movements[0].movementType='out';
  if(kind==='overlap')d.inventory_movements.push(d.inventory_movements[0]);
  if(kind==='basis')Object.assign(d,{audit_log:[{action:'v6E.sale_basis',resourceId:'sale'}]});
  expect(()=>proveVoid(d)).toThrow();
 });
});
