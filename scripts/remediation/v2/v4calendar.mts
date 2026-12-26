import assert from 'node:assert/strict';
import {v2advancesRouter} from '../../../server/v2advancesRouter.ts';
import {suppliersListRouter,supplierPurchasesRouter} from '../../../server/supplierRouter.ts';
export default async function run({ctx,storeA,storeB,rows,key}:any) {
 const owner=ctx(storeA),supplier=suppliersListRouter.createCaller(owner),purchase=supplierPurchasesRouter.createCaller(owner),fund=v2advancesRouter.createCaller(owner);
 const boundaries=[];
 for (const [first,last,next,corrected] of [['2025-12-30','2025-12-31','2026-01-01','2026-01-02'],['2026-02-27','2026-02-28','2026-03-01','2026-03-02']]) {
  const supplierId=(await supplier.create({name:'مورد تجريبي '+first,preferredCurrency:'IQD'})).id;
  const base=(effectiveDate:string)=>({supplierId,requestId:key(),effectiveDate,approved:true as const,reason:'تسوية تجريبية للفترة المحاسبية'});
  const invoice=await purchase.create({supplierId,requestId:key(),purchaseDate:first,productType:'spare_part',quantity:1,purchaseCurrency:'IQD',priceOriginal:120000,salePriceDinar:150000,destination:'inventory',payment:{method:'credit'},name:'صنف اختبار الفترة '+first});
  const {id:fundId}=await fund.create({...base(first),kind:'credit',currency:'IQD',amount:'80000',sourceReference:storeA+'-credit-'+first});
  const alloc=(d:string,amount:string)=>({...base(d),fundId,targets:[{purchaseId:invoice.id,amount,expectedRemaining:'120000'}]});
  const initial=alloc(last,'60000'),receipt=await fund.allocate(initial);
  await assert.rejects(v2advancesRouter.createCaller({...owner,user:{...owner.user,role:'user',userId:storeA+'-viewer'}}).allocate(alloc(last,'1')),{code:'FORBIDDEN'});
  await assert.rejects(v2advancesRouter.createCaller(ctx(storeB)).statement({supplierId}), (e:any)=>['FORBIDDEN','NOT_FOUND'].includes(e.code));
  const reverse={...base(next),fundId,eventId:receipt.id};const reversed=await fund.reverseAllocation(reverse);assert.deepEqual(await fund.reverseAllocation(reverse),reversed);
  const correctedInput=alloc(corrected,'40000');const final=await fund.allocate(correctedInput);assert.deepEqual(await fund.allocate(correctedInput),final);
  const daily=[];
  for(const [d,open,close,asset] of [[first,0,120000,'80000'],[last,120000,60000,'20000'],[next,60000,120000,'80000'],[corrected,120000,80000,'40000']] as const){
   const state=await fund.statement({supplierId,dateFrom:d,dateTo:d});const actual=[state.payable.openingBalance,state.payable.closingBalance,state.assetByCurrency.IQD.closing];assert.deepEqual(actual,[open,close,asset],d+': '+JSON.stringify(actual));daily.push({date:d,payableOpening:actual[0],payableClosing:actual[1],separateCredit:actual[2]});
  }
  boundaries.push({daily,reverseReplay:true,allocationReplay:true,foreignAndViewerDenied:true});
 }
 const cash=await rows('select count(*) n from cash_register_transactions where store_id=?',[storeA]);assert.equal(Number(cash[0].n),0);
 return {boundaries,cashMovements:0,verified:true};
}
