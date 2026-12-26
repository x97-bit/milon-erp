import assert from 'node:assert/strict';
import original from './v6party.mts';
import { v2partyRouter } from '../../../server/v2partyRouter.ts';
export const activeReason='تسوية مورد وتقسيط باقية عند النسخ';
export async function projection(rows:any,sid:string) {
  const [f]=await rows(`SELECT (SELECT COUNT(*) FROM cash_register_transactions WHERE store_id=?) cashCount,
    (SELECT COUNT(*) FROM journal_entries WHERE store_id=?) journals,
    (SELECT SUM(totalPriceDinar) FROM sales WHERE store_id=?) sales`,[sid,sid,sid]);
  return Object.fromEntries(Object.entries(f).map(([k,v])=>[k,Number(v)]));
}
export async function participants(rows:any,sid:string){
  const s=await rows('SELECT id,balance_iqd due FROM suppliers WHERE store_id=? AND balance_iqd>0',[sid]);
  const i=await rows('SELECT id,remaining_amount due FROM installments WHERE store_id=? AND remaining_amount>0',[sid]);
  assert.equal(s.length,1);assert.equal(i.length,1);
  return {supplier:s[0].id,installment:i[0].id,position:[Number(s[0].due),Number(i[0].due)]};
}
export default async function run(input:any){
  const {storeA,rows,key,date,ctx}=input;const controls=await original(input);
  const a=await participants(rows,storeA);assert.deepEqual(a.position,[40000,80000]);
  const p=await rows('SELECT DISTINCT party_id partyId FROM xm_v2_party_settlements WHERE store_id=?',[storeA]);assert.equal(p.length,1);
  const partyId=p[0].partyId,api=v2partyRouter.createCaller(ctx(storeA));
  const read=async()=> (await api.statement({partyId,optedIn:true,role:'all',currency:'IQD'})).totals[0];
  process.env.XM_V2_DEVELOPMENT_GRANTS=JSON.stringify({[storeA]:['party','advances','preturn','freight']});
  const prior=await read();
  const {externalMaintenanceRouter}=await import('../../../server/maintenanceRouter.ts');
  const repairs=externalMaintenanceRouter.createCaller(ctx(storeA));
  const [customer]=await rows('SELECT name FROM store_customers WHERE store_id=? AND id=?',[storeA,partyId]);
  const {record}=await repairs.simpleReceive({clientRequestId:key(),customerProfileId:partyId,customerName:customer.name,deviceModel:'Counter',issueDescription:'صيانة بدفعة جزئية',privacyAcknowledged:true,pricing:{partSource:'none',quantity:1,partCharge:0,laborCharge:20000,actualLaborCost:0}});
  await repairs.simpleStart({id:record.id});await repairs.simpleComplete({id:record.id,requestId:key()});
  const deliver={id:record.id,requestId:key(),paymentMethod:'credit' as const,allocations:[{paymentMethod:'cash' as const,amountIqd:7000}]};
  const payment=await repairs.deliver(deliver);assert.deepEqual(await repairs.deliver(deliver),payment);
  assert.equal(payment.amountCollected,7000);assert.equal(payment.creditAmount,13000);
  const [debt]=await rows('SELECT d.remaining_amount due FROM external_maintenance m JOIN debts d ON m.store_id=d.store_id AND m.linked_debt_id=d.id WHERE m.store_id=? AND m.id=? AND m.customer_profile_id=? AND d.customer_profile_id=?',[storeA,record.id,partyId,partyId]);
  const paid=await read();assert.equal(Number(paid.claimNet)-Number(prior.claimNet),13000);
  assert.equal(Number(paid.observedEconomicNet)-Number(prior.observedEconomicNet),13000);
  assert.equal(paid.incomplete,0);assert.equal(paid.positionComplete,true);assert.equal(paid.economicNet,"40000");assert.equal(paid.claimNet,"28000");assert.equal(Number(debt.due),93000);
  const partialRepair={servicePayable:100000,creditSale:60000,repair:20000,paid:payment.amountCollected,remaining:payment.creditAmount,combinedDebt:Number(debt.due),prior,after:paid};
  const before=await projection(rows,storeA);
  const command={partyId,optedIn:true,approved:true,effectiveDate:date,reason:activeReason,requestId:key(),targets:[
    {sourceType:'supplier',sourceId:a.supplier,amount:'10000',currency:'IQD',expectedRemaining:'40000'},
    {sourceType:'installment',sourceId:a.installment,amount:'10000',currency:'IQD',expectedRemaining:'80000'}
  ]} as const;
  const applied=await api.setoffDocuments({...command,targets:[...command.targets]});
  assert.deepEqual(await api.setoffDocuments({...command,targets:[...command.targets]}),applied);
  const active=await participants(rows,storeA);assert.deepEqual(active.position,[30000,70000]);
  assert.deepEqual(await projection(rows,storeA),before);
  const statement=await api.statement({partyId,optedIn:true,role:'all',currency:'IQD'});
  const {claimNet,observedEconomicNet}=statement.totals[0];
  return {controls,partialRepair,before:a.position,active:active.position,claimNet,observedEconomicNet,financial:before};
}
