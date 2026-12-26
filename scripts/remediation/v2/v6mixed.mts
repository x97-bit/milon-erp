import assert from 'node:assert/strict';
import {exercise} from './v6faults.mts';
import {suppliersListRouter,supplierPurchasesRouter} from '../../../server/supplierRouter.ts';
import {v2preturnRouter} from '../../../server/v2preturnRouter.ts';
import {v2bankRouter} from '../../../server/v2bankRouter.ts';
import {cashRegisterRouter} from '../../../server/cashRegisterRouter.ts';
export default async function run(input:any){
  const {storeA,ctx,key,date,rows}=input;
  process.env.XM_V2_DEVELOPMENT_GRANTS=JSON.stringify({[storeA]:['preturn','bank','advances']});
  const account=v2bankRouter.createCaller(ctx()),cash=cashRegisterRouter.createCaller(ctx()),api=v2preturnRouter.createCaller(ctx()),sup=suppliersListRouter.createCaller(ctx()),pur=supplierPurchasesRouter.createCaller(ctx());
  await cash.openSession({requestId:key(),openingBalanceIQD:500000});
  const supplier=await sup.create({name:'مورد الإرجاع التجريبي',preferredCurrency:'IQD'});
  const create=(kind:'bank'|'wallet')=>account.createAccount({confirmed:true,requestId:key(),name:storeA+'-'+kind,kind,currency:'IQD',openingAmount:'0',openingDate:date,openingReference:storeA+'-open-'+kind,overdraftPolicy:'forbid'});
  const bank=await create('bank'),wallet=await create('wallet');
  const make=async(n:number)=>pur.create({requestId:key(),supplierId:supplier.id,purchaseDate:date,productType:'accessory',name:storeA+'-item-'+n,quantity:10,purchaseCurrency:'IQD',priceOriginal:10000,payment:{method:'partial',paidAmount:50000}});
  const p=await make(1),q=await make(2);
  const line=async(doc:any,accountId:string,bankRefund:string,refund:string)=>{
    const src=await api.source({optIn:true,purchaseId:doc.id});return {purchaseId:doc.id,inventoryId:src.inventoryId,expectedSnapshot:src.snapshot,quantity:4,mode:'partial' as const,reducePayable:'10000',refund,futureCredit:'10000',bankRefund,bankAccountId:accountId,bankReference:key()};
  };
  const order={optIn:true as const,requestId:key(),policy:'original-cost-v1' as const,supplierReference:key(),effectiveDate:date,reason:'إرجاع بندين بمراجع استرداد مستقلة',items:[await line(p,bank.id,'12000','8000'),await line(q,wallet.id,'15000','5000')]};
  const state=async()=>{const accounts=await account.list();const [s]=await rows('SELECT balance_iqd balance FROM suppliers WHERE store_id=? AND id=?',[storeA,supplier.id]);const inventory=await rows('SELECT quantity FROM inventory WHERE store_id=? ORDER BY id',[storeA]);const [t]=await rows("SELECT SUM(IF(direction='in',amount_iqd,-amount_iqd)) n FROM cash_register_transactions WHERE store_id=?",[storeA]);return [Number(s.balance),...inventory.map((r:any)=>r.quantity),...[bank,wallet].map(a=>Number(accounts.find(v=>v.id===a.id)!.balance)),Number(t.n)];};
  const initial=await state();assert.deepEqual(initial.slice(0,5),[100000,10,10,0,0]);
  const probe=await exercise(input,'v2preturn.createMany',()=>api.createMany(order),/^update `inventory`/i,true);
  const response=await api.createMany(order);assert.deepEqual(await api.createMany(order),response);assert.equal(response.documents.length,2);
  const after=await state();assert.deepEqual(after,[80000,6,6,12000,15000,initial[5]+13000]);
  for(const d of response.documents){assert.ok(d.creditId&&d.bankOperationId);const rev={optIn:true as const,id:d.id,requestId:key(),effectiveDate:date,reason:'استلام فعلي بعد إلغاء إشعار المورد',physicallyReceived:true as const};const result=await api.reverse(rev);assert.deepEqual(await api.reverse(rev),result);}
  const restored=await state();assert.deepEqual(restored,initial);
  return {initial,after,restored,columns:['payable','quantityA','quantityB','bank','wallet','netCashTransactions'],futureCredit:20000,receiptsReplayed:true,probe};
}
