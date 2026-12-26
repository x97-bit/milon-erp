import {describe,it,expect} from 'vitest';
import {openingStockReferences} from './restoreOpeningStock';
import {provedExchangeUnits} from './restoreExchangeStock';
import {assertPortableComposites} from './backupValidation';

const opening=()=>({
 inventory_manual_batches:[{id:'b',storeId:'s',journalEntryId:'j',itemCount:1,totalIqd:0,totalUsd:'9.00'}],
 inventory_manual_entries:[{id:'e',storeId:'s',inventoryId:'i',batchId:'b',purchaseId:'p',quantity:4,unitCost:'2.25',currency:'USD',totalCostIqd:0,totalCostUsd:9,productType:'accessory',status:'active',journalEntryId:'j'}],
 supplier_purchases:[{id:'p',storeId:'s',supplierId:'__existing_stock__',quantity:4,priceOriginal:'2.25',purchaseCurrency:'USD',productType:'accessory',status:'in_stock'}],
 journal_entries:[{id:'j',storeId:'s',entryType:'inventory_opening',referenceType:'inventory_manual_batch',referenceId:'b',debitAmountUSD:9,debitAmountIQD:0,creditAmountIQD:0,creditAmountUSD:0}],
});
const read=(data:any)=>(table:string)=>data[table]??[];
const line={id:'i',storeId:'s',supplierId:'__existing_stock__',purchaseId:'p'};
const exchange=()=>({
 sale_items:[{id:'a',storeId:'s',saleId:'s1',inventoryId:'x',priceDinar:300,quantity:1,status:'returned',returnedQuantity:1},{id:'b',storeId:'s',saleId:'s1',inventoryId:'y',priceDinar:250,quantity:1,status:'sold',returnedQuantity:0}],
 exchanges:[{id:'ex',storeId:'s',saleId:'s1',originalItemId:'a',newItemId:'b',status:'completed',exchangeDate:'2026-12-26',priceDifferenceDinar:-50,priceDifferenceUSD:0}],
 inventory_movements:['x','y'].map((inventoryItemId,i)=>({storeId:'s',referenceType:'exchange',referenceId:'ex',movementType:i?'out':'in',inventoryItemId,quantity:1,movementDate:'2026-12-26'})),
});
describe('Full-restore provenance for real inventory writers',()=>{
 it('binds an opening to its line, batch and exact USD journal, never to a payment',()=>{
  const prove=openingStockReferences(read(opening()));expect(prove('inventory',line)).toBe(true);
  expect(prove('inventory',{...line,supplierId:'ordinary'})).toBe(false);
  expect(()=>prove('supplierPayments',line)).toThrow();expect(()=>prove('inventory',{...line,id:'other'})).toThrow();
 });
 it.each(['missing','store','journal','decimal','void','duplicate'])('rejects invalid opening: %s',kind=>{
  const data=opening();const e=data.inventory_manual_entries[0];
  if(kind==='missing')data.inventory_manual_entries=[];
  if(kind==='store')e.storeId='other';
  if(kind==='journal')data.journal_entries[0].debitAmountIQD=9;
  if(kind==='decimal')e.unitCost='2.26';
  if(kind==='void')e.status='voided';
  if(kind==='duplicate')data.inventory_manual_entries.push({...e,id:'e2'});
  expect(()=>openingStockReferences(read(data))).toThrow();
 });
 it('counts an exchange only in a full snapshot with both stock legs',()=>{
  const d=exchange(),p={saleItems:d.sale_items,exchanges:d.exchanges};
  expect(()=>assertPortableComposites(p)).toThrow();
  const units=provedExchangeUnits(read(d),new Map());expect(units.get('a')).toBe(1);expect(()=>assertPortableComposites(p,{},units)).not.toThrow();
  expect(()=>provedExchangeUnits(read(d),new Map([['a',1]]))).toThrow();
 });
 it.each(['direction','price','tenant','quantity','missing','wrong sale','duplicate'])('rejects invalid exchange: %s',kind=>{
  const d=exchange();
  if(kind==='direction')d.inventory_movements[0].movementType='out';
  if(kind==='price')d.exchanges[0].priceDifferenceDinar=50;
  if(kind==='tenant')d.inventory_movements[1].storeId='other';
  if(kind==='quantity')d.sale_items[0].quantity=2;
  if(kind==='missing')d.inventory_movements.pop();
  if(kind==='wrong sale')d.sale_items[1].saleId='other';
  if(kind==='duplicate')d.exchanges.push({...d.exchanges[0]});
  expect(()=>provedExchangeUnits(read(d),new Map())).toThrow();
 });
});
