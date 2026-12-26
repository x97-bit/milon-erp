import assert from 'node:assert/strict';
import runCustomer from './v5party.mts';
import { customerPurchasesRouter } from '../../../server/customerPurchaseRouter.ts';
import { partyDirectoryRouter } from '../../../server/partyDirectory.ts';
import { suppliersListRouter, supplierPurchasesRouter } from '../../../server/supplierRouter.ts';
import { inventoryRouter } from '../../../server/inventoryRouter.ts';
import { salesRouter } from '../../../server/salesRouter.ts';
import { externalMaintenanceRouter } from '../../../server/maintenanceRouter.ts';
import { v2partyRouter } from '../../../server/v2partyRouter.ts';

// Launched exclusively by the guarded v6compat runner; never constructs its own connection.
export default async function run(input:any){
  const {storeA,storeB,ctx,key,rows,date}=input;
  const baseline=await runCustomer(input);
  const {partyId,customerId}=baseline.refs;
  const c=ctx(); const api=v2partyRouter.createCaller(c), buy=customerPurchasesRouter.createCaller(c);
  const base=()=>({partyId,optedIn:true as const,approved:true as const,reason:'تسوية تجريبية موثقة بين صفات الطرف',effectiveDate:date,requestId:key()});
  const [profile]=await rows('SELECT name,phone FROM store_customers WHERE store_id=? AND id=?',[storeA,customerId]);
  const seller={customerProfileId:customerId,name:profile.name,phone:profile.phone||'07700000000'};
  const purchase=(currency:'IQD'|'USD')=>({requestId:key(),seller,purchaseDate:date,settlement:'payable' as const,condition:{grade:'good' as const},device:{name:'Lab device',productType:'phone' as const,imei:`V6-${storeA}-${currency}`},price:currency==='IQD'?100000:90.25,currency,destination:'inventory' as const});
  const order=purchase('IQD');
  await assert.rejects(customerPurchasesRouter.createCaller(ctx(storeB)).create(order),{code:'CONFLICT'});
  await assert.rejects(buy.create({...order,seller:{...seller,name:'مختبر آخر'}}),{code:'CONFLICT'});
  const doc=await buy.create(order);assert.deepEqual(await buy.create(order),doc);assert.ok(doc.debtId);
  const [proof]=await rows('SELECT d.customer_profile_id owner,d.remaining_amount amount,t.amount original FROM customer_purchases c INNER JOIN debts d ON d.id=c.debt_id AND d.store_id=c.store_id INNER JOIN debt_transactions t ON t.id=c.debt_transaction_id AND t.debt_id=d.id WHERE c.store_id=? AND c.id=?',[storeA,doc.customerPurchaseId]);
  assert.deepEqual([proof.owner,Number(proof.amount),Number(proof.original)],[customerId,100000,100000]);
  const directories=partyDirectoryRouter.createCaller(c);
  const supplier=await suppliersListRouter.createCaller(c).create({name:profile.name,preferredCurrency:'IQD'});
  const invoice=await supplierPurchasesRouter.createCaller(c).create({requestId:key(),supplierId:supplier.id,purchaseDate:date,productType:'spare_part',name:'قطعة اختبار الطرف',quantity:1,purchaseCurrency:'IQD',priceOriginal:40000,salePriceDinar:50000,destination:'inventory',payment:{method:'credit'}});
  const details=await directories.detail({key:`party:${partyId}`});
  await directories.link({id:partyId,version:details.profile!.version,sourceKey:`supplier:${supplier.id}`,expectedName:profile.name,confirmed:true});
  process.env.XM_V2_DEVELOPMENT_GRANTS=JSON.stringify({[storeA]:['party','advances']});
  const {v2advancesRouter}=await import('../../../server/v2advancesRouter.ts');
  const funds=v2advancesRouter.createCaller(c);
  const visible=async()=>{const d=await api.statement({partyId,optedIn:true,role:'all',currency:'IQD'});assert.equal(d.supplierAdvancesAvailable,true);return d.totals[0];};
  const noAdvance=await visible();assert.equal(noAdvance.supplierPaid,'0');
  const approved={supplierId:supplier.id,effectiveDate:date,reason:'قيد رصيد مورد موثق',approved:true as const};
  const fund=await funds.create({...approved,requestId:key(),currency:'IQD',amount:'12000',kind:'credit',sourceReference:'lab-'+storeA});
  const withAdvance=await visible();assert.equal(withAdvance.supplierPaid,'12000');assert.equal(withAdvance.claimNet,noAdvance.claimNet);
  assert.equal(Number(withAdvance.observedEconomicNet)-Number(noAdvance.observedEconomicNet),12000);
  const part=await inventoryRouter.createCaller(c).create({requestId:key(),name:'عينة تقسيط',productType:'accessory',quantity:1,purchaseCurrency:'IQD',purchasePriceDinar:35000,purchasePricePerUnit:35000});
  const sales=salesRouter.createCaller(c);
  const sale=await sales.create({requestId:key(),sellerName:c.user.name,saleDate:date,saleType:'installment',installmentMonths:4,installmentDownPayment:0,paymentMethod:'cash',guest:false,customerName:profile.name,customerProfileId:customerId,items:[{inventoryId:part.id,productType:'accessory',name:'عينة تقسيط',quantity:1,priceDinar:80000}]});
  const contract=(await sales.getById(sale.id))?.linkedInstallmentId;assert.ok(contract);
  const repairs=externalMaintenanceRouter.createCaller(c);
  const {record}=await repairs.simpleReceive({clientRequestId:key(),customerProfileId:customerId,customerName:profile.name,deviceModel:'Lab6',issueDescription:'استحقاق الفني',privacyAcknowledged:true,pricing:{partSource:'none',quantity:1,partCharge:0,laborCharge:15000,actualLaborCost:5000}});
  await repairs.simpleStart({id:record.id});await repairs.simpleComplete({requestId:key(),id:record.id});
  await repairs.deliver({id:record.id,requestId:key(),paymentMethod:'cash'});
  await repairs.recordTechnicianObligation({id:record.id,requestId:key(),technicianKind:'external',beneficiaryId:partyId,beneficiaryName:profile.name,costTreatment:'independent',effectiveDate:date});
  const financial=()=>rows(`SELECT (SELECT COUNT(*) FROM cash_register_transactions WHERE store_id=?) cashRows,(SELECT COUNT(*) FROM journal_entries WHERE store_id=?) journalRows,(SELECT SUM(totalPriceDinar) FROM sales WHERE store_id=?) revenue`,[storeA,storeA,storeA]);
  const position=async()=>{
    const [result]=await rows(`SELECT (SELECT remaining_amount FROM installments WHERE store_id=? AND id=?) i,(SELECT balance_iqd FROM suppliers WHERE store_id=? AND id=?) s,(SELECT remaining_amount FROM debts WHERE store_id=? AND id=?) d`,[storeA,contract,storeA,supplier.id,storeA,doc.debtId]);
    return [Number(result.i),Number(result.s),Number(result.d),(await repairs.technicianAccount({id:record.id})).outstandingIqd];
  };
  const initial=await position();assert.deepEqual(initial,[80000,40000,100000,5000]);const before=await financial();
  const target=(sourceType:string,sourceId:string,expectedRemaining:string,amount:string)=>({sourceType,sourceId,expectedRemaining,amount,currency:'IQD'});
  const targets=[target('installment',contract,'80000','35000'),target('debt',doc.debtId,'100000','20000'),target('supplier',supplier.id,'40000','10000'),target('technician_external',record.id,'5000','5000')];
  const cmd={...base(),targets} as any;await assert.rejects(api.setoffDocuments({...cmd,approved:false}));
  const applied=await api.setoffDocuments(cmd);assert.deepEqual(await api.setoffDocuments(cmd),applied);
  assert.deepEqual(await position(),[45000,30000,80000,0]);assert.deepEqual(await financial(),before);
  const cancel=(id:string)=>({requestId:key(),id,reason:'إلغاء بعد التحقق من المصدر'});
  await assert.rejects(buy.void(cancel(doc.purchaseId)),{code:'BAD_REQUEST'});
  await api.reverseAllocation({...base(),settlementId:applied.id});assert.deepEqual(await position(),initial);assert.deepEqual(await financial(),before);
  const usd=await buy.create(purchase('USD'));assert.ok(usd.debtId);
  for(const d of [doc,usd]){
    const rev=cancel(d.purchaseId);const result=await buy.void(rev);assert.deepEqual(await buy.void(rev),result);
    await assert.rejects(buy.void(cancel(d.purchaseId)),{code:'CONFLICT'});
    const [after]=await rows('SELECT d.customer_profile_id owner,d.remaining_amount amount,c.status state FROM customer_purchases c JOIN debts d ON d.id=c.debt_id AND d.store_id=c.store_id WHERE c.store_id=? AND c.id=?',[storeA,d.customerPurchaseId]);
    assert.deepEqual([after.owner,Number(after.amount),after.state],[customerId,0,'voided']);
    assert.equal((await rows('SELECT id FROM inventory WHERE store_id=? AND purchase_id=?',[storeA,d.purchaseId])).length,0);
  }
  assert.deepEqual(await financial(),before);
  return {supplierFunds:12000,economic:baseline.economicChecks,roles:5,offset:35000,initial,permittedReversal:true,currencies:['IQD','USD'],invoiceRecorded:!!invoice,cashAndJournalUnchanged:true};
}
