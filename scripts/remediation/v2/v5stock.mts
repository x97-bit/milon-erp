import assert from 'node:assert/strict';
import {v2stockRouter} from '../../../server/v2stockRouter.ts';
import {inventoryRouter} from '../../../server/inventoryRouter.ts';
import {inventoryMovementsRouter} from '../../../server/settingsRouter.ts';
import {accessoriesRouter} from '../../../server/accessoriesRouter.ts';
export default async function run({ctx,storeA,date,key,rows}:any){
  process.env.XM_V2_DEVELOPMENT_GRANTS=JSON.stringify({[storeA]:['stock']});
  const stock=v2stockRouter.createCaller(ctx()),inv=inventoryRouter.createCaller(ctx()),legacy=accessoriesRouter.createCaller(ctx());
  const reason='افتتاح موثق للمقارنة بعد الاستعادة المستقلة';
  const approve=async(identity:string)=>{
    const {approvalToken}=await stock.previewOpening({identity});
    const command={identity,approvalToken,confirmCount:true as const,requestId:key(),businessDate:date,reason};
    const recorded=await stock.approveOpening(command);assert.deepEqual(await stock.approveOpening(command),recorded);
  };
  const category=await legacy.categories.create({name:'إكسسوار مختبر'});
  const old=await legacy.inventory.create({name:'ملحق تاريخي',categoryId:category.id,quantity:4,purchasePriceDinar:500,salePriceDinar:1000});
  const original='legacy_accessory:'+old.id;await approve(original);
  const item=await inv.create({requestId:key(),name:'مخزون مستقل',productType:'accessory',quantity:10,purchaseCurrency:'IQD',purchasePriceDinar:1000,purchasePricePerUnit:1000});
  const identity='inventory:'+item.id;await approve(identity);
  await inv.addStock({id:item.id,quantity:3});
  await inventoryMovementsRouter.createCaller(ctx()).create({requestId:key(),inventoryItemId:item.id,movementType:'out',quantity:2,productName:'ملحق',movementDate:date});
  await inv.stockCount({id:item.id,physicalQuantity:10,expectedQuantity:11,countDate:date});
  const phone=await inv.create({requestId:key(),name:'هاتف افتتاح',productType:'phone',imei:'991'+String(parseInt(storeA.slice(1),16)).padStart(10,'0')+'12',quantity:1,purchaseCurrency:'IQD',purchasePriceDinar:200000,purchasePricePerUnit:200000});
  const serial='inventory:'+phone.id;await approve(serial);
  const pending='stock_only_pending_accounting_review' as const;
  const off={requestId:key(),inventoryId:phone.id,businessDate:date,kind:'loss' as const,confirmPermanent:true as const,financialTreatment:pending,reason:'محضر شطب هاتف تجريبي دون إثبات مصروف'};
  const counts=()=>rows('SELECT (SELECT COUNT(*) FROM expenses WHERE store_id=?) e,(SELECT COUNT(*) FROM journal_entries WHERE store_id=?) j,(SELECT COUNT(*) FROM cash_register_transactions WHERE store_id=?) c',[storeA,storeA,storeA]);
  const before=await counts();const write=await stock.writeOff(off);assert.deepEqual(await stock.writeOff(off),write);
  const document=await stock.writeOffDocument({writeOffId:write.id});assert.equal(document.costDinar,200000);assert.equal(document.valuationDeltaDinar,'-200000');assert.equal(document.financialTreatment,pending);
  const gone=await stock.reconcile({identity:serial});assert.ok(gone.verified);assert.equal(gone.reconstructed.physical,0);assert.equal(gone.reconstructed.value,'0');
  const undo={requestId:key(),writeOffId:write.id,businessDate:date,reason:'استعادة جهاز الاختبار بعد العثور عليه',confirmRecovered:true as const};
  const reversed=await stock.reverseWriteOff(undo);assert.deepEqual(await stock.reverseWriteOff(undo),reversed);assert.deepEqual(await counts(),before);
  const evidence=[];
  for(const id of [identity,serial,original]){
    const state=await stock.reconcile({identity:id});assert.ok(state.verified);assert.equal(state.unposted,0);
    if(id===identity){assert.equal(state.reconstructed.available,10);assert.equal(state.reconstructed.value,'10000');assert.equal(state.events.length,3);}
    if(id===serial){assert.equal(state.reconstructed.physical,1);assert.equal(state.reconstructed.value,'200000');assert.equal(state.reconstructed.imei,document.imei);}
    evidence.push({identity:id,...(id===serial?{document,pending,noFinancialEffect:true}:{}),reconstructed:state.reconstructed,events:state.events.length});
  }
  return evidence;
}
