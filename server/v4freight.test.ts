import {describe,it,expect} from 'vitest';
import {calculateFreight,freightComponent} from './v2freightCost';
import {buildFreightStatement} from './v2freightStatement';
import {freightPaymentEligibility,freightPayments,freightSettlementInput} from './v4freightSettlement';
const c=(change:any={})=>freightComponent.parse({id:'shipping',kind:'shipping',amount:'100',treatment:'capitalize',payeeKind:'third-party',partyId:'carrier',partyName:'ناقل',evidenceRef:'carrier-invoice',basis:'value',...change});
function fixture(currency:'IQD'|'USD'='IQD',components=[c()]){
 const result=calculateFreight('supplier','A',currency,[{purchaseId:'p',inventoryId:'i',quantity:10,productUnits:2000000n}],components,'purchase-cost');
 const d:any={id:'d',storeId:'A',supplierId:'supplier',currency,kind:'post',effectiveDate:'2026-12-24',sourceRef:result.sourceRef,payload:JSON.stringify(result)};
 const entries:any[]=result.liabilities.map((p,i)=>({id:'e'+i,storeId:'A',documentId:'d',partyId:p.partyId,partyName:p.partyName,partyKind:p.partyKind,currency,amountUnits:p.amountUnits,effectiveDate:d.effectiveDate,evidenceRef:p.evidenceRefs.join('|')}));
 return {result,d,entries};
}
function payment(f:ReturnType<typeof fixture>,id='s',amount='40',channel:'cash'|'bank_transfer'='cash',date='2026-12-25',partyId='carrier'){
 const party=f.result.liabilities.find(p=>p.partyId===partyId)!;
 return {id,storeId:'A',currency:f.d.currency,kind:'settlement',effectiveDate:date,sourceRef:id+'-reference',payload:JSON.stringify({version:1,currency:f.d.currency,originalId:'d',partyId,partyName:party.partyName,partyKind:party.partyKind,amountUnits:amount,channel,reference:id+'-reference',sourceRef:f.result.sourceRef,cashId:channel==='cash'?'cash-'+id:null,bankOperationId:channel==='bank_transfer'?id:null,accountId:channel==='bank_transfer'?'bank':null,journalId:'j-'+id,settlementDate:channel==='cash'?date:null})};
}
function reversal(s:ReturnType<typeof payment>,date='2026-12-28') {const p=JSON.parse(s.payload);return {...s,id:'r-'+s.id,sourceRef:'reverse-'+s.id,kind:'settle-reverse',reversesId:s.id,effectiveDate:date,payload:JSON.stringify({...p,reference:'reverse-'+s.id,cashId:p.channel==='cash'?'cash-r':null,bankOperationId:p.channel==='bank_transfer'?'r-'+s.id:null,journalId:'j-r',settlementDate:p.channel==='cash'?date:null,reversesSettlementId:s.id})};}
const statement=(f:ReturnType<typeof fixture>,docs:any[],asOf?:string)=>buildFreightStatement('A',f.d.currency,f.entries,docs,{asOf});
describe('XM-07-07 linked freight settlement regression',()=>{
 it('reconciles multiple cash and bank payments without expense or inventory cost duplication',()=>{
  const f=fixture(),before=structuredClone(f),cash=payment(f),bank=payment(f,'b','30','bank_transfer','2026-12-26');
  const r=statement(f,[f.d,bank,cash]);
  expect(r.entries.map(e=>e.runningBalanceUnits)).toEqual(['100','60','30']);expect(r.cashUnits).toBe('-40');expect(r.bankUnits).toBe('-30');
  expect(r.entries.reduce((s,e)=>s+BigInt(e.capitalizedUnits),0n)).toBe(100n);expect(r.entries.reduce((s,e)=>s+BigInt(e.expenseUnits),0n)).toBe(0n);expect(f).toEqual(before);
 });
 it('uses only the selected source and payee, rejects overpayments and discounts as payments',()=>{
  const f=fixture('IQD',[c(),c({id:'discount',kind:'supplier-discount',payeeKind:'supplier',partyId:'supplier',partyName:'مورد',amount:'10'})]),s=payment(f);
  expect(freightPaymentEligibility('A','IQD',[f.d,s],'d','carrier','2026-12-26','60').outstandingUnits).toBe('60');
  expect(()=>freightPaymentEligibility('A','IQD',[f.d,s],'d','carrier','2026-12-26','61')).toThrow('المتبقي');
  expect(()=>freightPaymentEligibility('A','IQD',[f.d],'d','supplier','2026-12-26','1')).toThrow('موجبة');
  expect(()=>freightPaymentEligibility('A','IQD',[f.d,s],'d','carrier','2026-12-24','1')).toThrow('لاحقة');
 });
 it('preserves historical balances and reverses only original payment amount and channel',()=>{
  const f=fixture(),s=payment(f),r=reversal(s),docs=[f.d,s,r];
  expect(statement(f,docs,'2026-12-25').balances[0].amountUnits).toBe('60');expect(statement(f,docs,'2026-12-28').balances[0].amountUnits).toBe('100');
  expect(statement(f,docs).cashUnits).toBe('0');expect(statement(f,docs).entries.at(-1)?.capitalizedUnits).toBe('0');
 });
 it('rejects a second reversal, changed payment source, channel, amount, or predated reversal',()=>{
  const f=fixture(),s=payment(f),r=reversal(s);
  expect(()=>freightPayments('A','IQD',[f.d,s,r,{...r,id:'duplicate'}])).toThrow('غير متصالحة');
  for(const change of [{originalId:'alien'},{amountUnits:'41'},{channel:'bank_transfer'}, {partyId:'alien'}]){
   expect(()=>freightPayments('A','IQD',[f.d,s,{...r,payload:JSON.stringify({...JSON.parse(r.payload),...change})}])).toThrow('غير متصالحة');
  }
  expect(()=>freightPayments('A','IQD',[f.d,s,{...r,effectiveDate:'2026-12-24'}])).toThrow('غير متصالحة');
 });
 it('requires payment reversal before cost reversal and refuses settlement after cost reversal',()=>{
  const f=fixture(),s=payment(f),r=reversal(s),costReverse={...f.d,id:'cost-r',kind:'reverse',reversesId:'d',effectiveDate:'2026-12-29',sourceRef:'reversal:d',payload:JSON.stringify({originalId:'d',...f.result})};
  expect(()=>freightPayments('A','IQD',[f.d,s,costReverse])).toThrow();
  expect(freightPayments('A','IQD',[f.d,s,r,costReverse])).toHaveLength(2);
  const sameDay={...costReverse,effectiveDate:r.effectiveDate},complete={...f,entries:[...f.entries,...f.entries.map(e=>({...e,id:'r-'+e.id,documentId:sameDay.id,effectiveDate:sameDay.effectiveDate,amountUnits:String(-BigInt(e.amountUnits))}))]};
  expect(statement(complete,[f.d,s,r,sameDay]).balances[0].amountUnits).toBe('0');
  expect(()=>freightPaymentEligibility('A','IQD',[f.d,costReverse],'d','carrier','2026-12-30','1')).toThrow('معكوس');
 });
it.each(['storeId','currency','reference','journalId','cashId','amountUnits'] as const)('fails closed on payment %s corruption including parties hidden by filter',field=>{
  const f=fixture(),s=payment(f),p=JSON.parse(s.payload);
  if(field==='storeId'||field==='currency') (s as any)[field]='alien';else s.payload=JSON.stringify({...p,[field]:field==='amountUnits'?'-1':null});
  expect(()=>buildFreightStatement('A','IQD',f.entries,[f.d,s],{partyId:'unrelated'})).toThrow('غير متصالحة');
 });
 it('supports exact USD cents and protects original snapshots after later payment',()=>{
  const f=fixture('USD',[c({amount:'0.03'})]),s=payment(f,'s','1'),r=reversal(s),before=structuredClone(f.result);
  expect(statement(f,[f.d,s]).balances[0].amount).toBe('0.02');expect(statement(f,[f.d,s,r]).balances[0].amount).toBe('0.03');expect(f.result).toEqual(before);
  expect(()=>freightPaymentEligibility('A','USD',[f.d],'d','carrier','2026-12-26','0.001')).toThrow('كسور');
 });
 it('reconciles supplier billed transport without paying the third party or original product liability',()=>{
  const f=fixture('IQD',[c(),c({id:'transport',kind:'transportation',payeeKind:'supplier',partyId:'supplier',partyName:'مورد',amount:'25'})]),s=payment(f,'supplier-pay','20','bank_transfer','2026-12-25','supplier');
  expect(statement(f,[f.d,s]).balances.map(b=>[b.partyId,b.amountUnits])).toEqual([['carrier','100'],['supplier','5']]);
  expect(freightPaymentEligibility('A','IQD',[f.d,s],'d','supplier','2026-12-26','5').outstandingUnits).toBe('5');
 });
 it('rejects unsupported payment channels and rejects client injected cash or journal proofs',()=>{
  const input={optIn:true,documentId:'d',partyId:'carrier',amount:'1',channel:'cash',effectiveDate:'2026-12-24',reference:'payment-ref',reason:'سبب موثق'};
  expect(freightSettlementInput.safeParse(input).success).toBe(true);expect(freightSettlementInput.safeParse({...input,channel:'unlinked-card'}).success).toBe(false);expect(freightSettlementInput.safeParse({...input,cashId:'forged'}).success).toBe(false);
 });
});
