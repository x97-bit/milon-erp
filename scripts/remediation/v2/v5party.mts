import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { v2partyRouter } from '../../../server/v2partyRouter.ts';
import { partyDirectoryRouter } from '../../../server/partyDirectory.ts';
import { cashRegisterRouter } from '../../../server/cashRegisterRouter.ts';
import { externalMaintenanceRouter } from '../../../server/maintenanceRouter.ts';
import { inventoryRouter } from '../../../server/inventoryRouter.ts';
import { salesRouter } from '../../../server/salesRouter.ts';
import { customerViewRouter } from '../../../server/customerViewRouter.ts';

export async function readLinks({ctx,rows}:any,store:string,refs:any){
  const {partyId,saleId,repairId,customerId}=refs;
  process.env.XM_V2_DEVELOPMENT_GRANTS=JSON.stringify({[store]:['party']});
  const api=v2partyRouter.createCaller(ctx(store));
  const sale=await salesRouter.createCaller(ctx(store)).getById(saleId);
  assert.equal(sale?.customerProfileId,customerId);assert.ok(sale?.linkedDebtId);
  const [repair]=await rows('SELECT customer_profile_id owner, linked_debt_id debt FROM external_maintenance WHERE store_id=? AND id=?',[store,repairId]);
  assert.equal(repair.owner,customerId);assert.ok(repair.debt);
  const docs=[...new Set([sale.linkedDebtId,repair.debt])];
  const [owner]=await rows('SELECT COUNT(*) n, SUM(remaining_amount) amount FROM debts WHERE store_id=? AND customer_profile_id=? AND id IN (?,?)',[store,customerId,sale.linkedDebtId,repair.debt]);
  assert.equal(Number(owner.n),docs.length);assert.equal(Number(owner.amount),80000);
  for(const [kind,sourceId] of [['sale',saleId],['maintenance',repairId],['debt',repair.debt]] as const){
    const original=await api.document({partyId,optedIn:true,kind,sourceId,currency:'IQD'});
    assert.equal(original.id,sourceId);assert.equal(original.kind,kind==='sale'?'invoice':kind==='maintenance'?'repair':'debt');assert.equal(original.customerProfileId,customerId);
  }
  const full=await api.statement({partyId,optedIn:true,role:'all',fullExport:true});
  assert.ok(full.fullExport && !full.hasMore && !full.incomplete && !full.restricted);
  const pages=[];
  for(const role of ['all','customer','party'] as const)for(const currency of ['IQD','USD'] as const){
    const result=await api.statement({partyId,optedIn:true,role,currency,offset:0});
    assert.equal(result.hasMore,false);
    const entries=result.items.map((i:any)=>[i.eventKey,i.sourceId,i.section,i.ref,i.remaining,i.amount,i.currency,i.side,i.reversalOf]).sort((a,b)=>String(a[0]).localeCompare(String(b[0])));
    if(role==='all'&&currency==='IQD')for(const id of docs)assert.ok(entries.some(e=>e[1]===id&&e[2]==='debt'));
    if(role==='all'&&currency==='IQD'){
      assert.equal(entries.filter(e=>e[2]==='sale'&&e[1]===saleId&&Number(e[5])===60000).length,1);
      assert.equal(entries.filter(e=>e[2]==='maintenance'&&e[1]===repairId&&Number(e[5])===20000).length,1);
    }
    const digest=createHash('sha256').update(JSON.stringify([result.totals,entries,result.incomplete,result.restricted])).digest('hex');
    pages.push({role,currency,count:entries.length,digest});
  }
  return {sourceDocuments:3,distinctDebts:docs.length,receivable:80000,pages,fullExportRows:full.items.length,roles:full.party.roles.slice().sort()};
}

export default async function run(input:any){
  const {ctx,storeA:store,rows,s,add,date,key}=input;
  process.env.MILON_UNIFIED_PARTIES='1';
  process.env.XM_V2_DEVELOPMENT_GRANTS=JSON.stringify({[store]:['party']});
  const c=ctx(),api=v2partyRouter.createCaller(c),directory=partyDirectoryRouter.createCaller(c);
  await add(s.users,[{storeId:store,openId:c.user.userId,name:'Lab owner',role:'store_admin',isActive:false}]);
  await cashRegisterRouter.createCaller(c).openSession({requestId:key(),openingBalanceIQD:0});
  const {id:partyId}=await directory.create({requestId:key(),kind:'person',name:'مقدم خدمة '+store,category:'service_provider',phone:'',address:'',note:''});
  const base=()=>({partyId,optedIn:true as const,requestId:key(),effectiveDate:date,reason:'اختبار مستندين فعليين على ملف موحّد',approved:true as const});
  const payable=await api.createObligation({...base(),direction:'payable',currency:'IQD',amount:'100000',relationship:'service_provider',sourceReference:store+'-service'});
  const role=base(),linked=await api.createCustomerRole(role);
  assert.deepEqual(await api.createCustomerRole(role),linked);assert.equal(linked.id,partyId);
  await assert.rejects(api.createCustomerRole(base()),{code:'CONFLICT'});
  const [customer]=await rows('SELECT id,name FROM store_customers WHERE store_id=? AND id=?',[store,linked.id]);
  assert.equal(customer.id,partyId);
  const inv=await inventoryRouter.createCaller(c).create({requestId:key(),name:'قطعة بيع',productType:'accessory',quantity:1,purchaseCurrency:'IQD',purchasePriceDinar:40000,purchasePricePerUnit:40000});
  const customerBalanceVersion=(await customerViewRouter.createCaller(c).balance({id:customer.id})).version;
  const sales=salesRouter.createCaller(c);
  const order={requestId:key(),sellerName:c.user.name,saleDate:date,paymentMethod:'cash' as const,saleType:'credit' as const,guest:false,customerProfileId:customer.id,customerName:customer.name,customerBalanceVersion,items:[{inventoryId:inv.id,productType:'accessory' as const,name:'قطعة بيع',quantity:1,priceDinar:60000}]};
  const sale=await sales.create(order);assert.equal((await sales.create(order)).id,sale.id);
  const repairs=externalMaintenanceRouter.createCaller(c);
  const {record}=await repairs.simpleReceive({clientRequestId:key(),customerProfileId:customer.id,customerName:customer.name,deviceModel:'V5',issueDescription:'خدمة تجريبية',privacyAcknowledged:true,pricing:{partSource:'none',quantity:1,partCharge:0,laborCharge:20000,actualLaborCost:0}});
  await repairs.simpleStart({id:record.id});await repairs.simpleComplete({requestId:key(),id:record.id});
  const deliver={id:record.id,requestId:key(),paymentMethod:'credit' as const};
  await repairs.deliver(deliver);await repairs.deliver(deliver);
  const refs={partyId,saleId:sale.id,repairId:record.id,customerId:customer.id};
  const claims=await rows('SELECT id,remaining_amount balance FROM debts WHERE store_id=? AND customer_profile_id=? AND direction=? ORDER BY id',[store,customer.id,'receivable']);
  assert.equal(claims.reduce((n:number,d:any)=>n+Number(d.balance),0),80000);
  for(const d of claims)await api.linkObligation({...base(),debtId:d.id,expectedCustomerProfileId:customer.id,relationship:'debtor',sourceReference:store+'-customer-'+d.id});
  const cash=()=>rows('SELECT COUNT(*) n, SUM(amount_iqd) a FROM cash_register_transactions WHERE store_id=?',[store]);
  const position=async()=> (await rows('SELECT direction, SUM(remaining_amount) amount FROM debts WHERE store_id=? GROUP BY direction ORDER BY direction',[store])).map((r:any)=>[r.direction,Number(r.amount)]).sort();
  const before=await cash(),original=await position();assert.deepEqual(original,[['payable',100000],['receivable',80000]]);
  const target=(sourceId:string,amount:number,expected=amount)=>({sourceId,sourceType:'debt' as const,currency:'IQD' as const,amount:String(amount),expectedRemaining:String(expected)});
  const offsets=[];let remainder=100000;
  for(const debt of claims){
    const n=Number(debt.balance);const command={...base(),receivable:target(debt.id,n),payable:target(payable.id,n,remainder)};
    await assert.rejects(api.setoff({...command,requestId:key(),approved:false} as any));
    const offset=await api.setoff(command);assert.deepEqual(await api.setoff(command),offset);offsets.push(offset.id);remainder-=n;
  }
  const net=await position();assert.deepEqual(net,[['payable',20000],['receivable',0]]);assert.deepEqual(await cash(),before);
  for(const settlementId of offsets.reverse())await api.reverseAllocation({...base(),settlementId});
  assert.deepEqual(await cash(),before);assert.deepEqual(await position(),original);
  const composite={...base(),targets:[...claims.map((d:any)=>target(d.id,Number(d.balance))),target(payable.id,80000,100000)]};
  const settlement=await api.setoffDocuments(composite);assert.equal(settlement.cashEffect,'0');assert.deepEqual(await api.setoffDocuments(composite),settlement);
  assert.deepEqual(await position(),net);await api.reverseAllocation({...base(),settlementId:settlement.id});assert.deepEqual(await position(),original);
  const receipt={...base(),direction:'in' as const,currency:'IQD' as const,amount:'50000'};
  const advance=await api.createAdvance(receipt);assert.deepEqual(await api.createAdvance(receipt),advance);
  const economicChecks=[];
  const verifyPosition=async(receivable:number,unallocated:number)=>{
    const statement=await api.statement({partyId,optedIn:true,role:'all',currency:'IQD'});
    assert.equal(statement.positionComplete,true);
    const [t]=statement.totals;
    const measured=[t.receivable,t.payable,t.unallocatedIn,t.unallocatedOut,t.claimNet,t.economicNet].map(Number);
    assert.deepEqual(measured,[receivable,100000,unallocated,0,receivable-100000,-70000]);
    economicChecks.push(measured);
  };
  await verifyPosition(80000,50000);
  const cashAfterReceipt=await cash();const allocation={...base(),advanceId:advance.id,targets:claims.map((d:any)=>target(d.id,Number(d.balance)/2,Number(d.balance)))};
  const applied=await api.allocateAdvance(allocation);assert.deepEqual(await api.allocateAdvance(allocation),applied);assert.deepEqual(await cash(),cashAfterReceipt);
  assert.deepEqual(await position(),[['payable',100000],['receivable',40000]]);
  await verifyPosition(40000,10000);
  await assert.rejects(api.refundAdvance({...base(),advanceId:advance.id,amount:'10001'}));
  await api.reverseAllocation({...base(),settlementId:applied.id});assert.deepEqual(await position(),original);assert.deepEqual(await cash(),cashAfterReceipt);
  await verifyPosition(80000,50000);
  const release={...base(),advanceId:advance.id,amount:'50000'};const released=await api.refundAdvance(release);assert.deepEqual(await api.refundAdvance(release),released);
  const afterRefund=await cash();assert.equal(Number(afterRefund[0].n),Number(before[0].n)+2);
  assert.equal(Number((await rows("SELECT SUM(IF(direction='in',1,-1)*amount_iqd) net FROM cash_register_transactions WHERE store_id=?",[store]))[0].net),0);
  const usdOut=await api.createObligation({...base(),direction:'payable',currency:'USD',amount:'100.25',relationship:'service_provider',sourceReference:store+'-usd-pay'});
  const usdIn=await api.createObligation({...base(),direction:'receivable',currency:'USD',amount:'80.15',relationship:'debtor',sourceReference:store+'-usd-receive'});
  const usdTarget=(sourceId:string,expectedRemaining:string)=>({sourceId,sourceType:'debt' as const,currency:'USD' as const,amount:'80.15',expectedRemaining});
  const usTargets=[usdTarget(usdOut.id,'100.25'),usdTarget(usdIn.id,'80.15')];
  await assert.rejects(api.setoffDocuments({...base(),targets:[usTargets[1],target(payable.id,80,100000)]}));
  const usdPosition=async()=> (await rows("SELECT direction,remaining_amount balance FROM debts WHERE store_id=? AND currency='USD' ORDER BY direction",[store])).map((x:any)=>[x.direction,String(x.balance)]);
  const usdBefore=await usdPosition();const usdOffset=await api.setoffDocuments({...base(),targets:usTargets});
  const usdNet=await usdPosition();assert.deepEqual(usdNet,[['payable','20.10'],['receivable','0.00']]);
  await api.reverseAllocation({...base(),settlementId:usdOffset.id});assert.deepEqual(await usdPosition(),usdBefore);assert.deepEqual(await cash(),afterRefund);
  return {refs,economicChecks,original,net,usdBefore,usdNet,sameCustomerId:true,advance:{receipt:50000,applied:40000,reversed:40000,refunded:50000,netCash:0},mixedRejected:true,composite:true,offsetCashUnchanged:true,restored:await readLinks(input,store,refs)};
}
