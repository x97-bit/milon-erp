import {beforeEach,afterEach,describe,it,expect,vi} from 'vitest';
import {getTableName,getTableColumns} from 'drizzle-orm';
import {MySqlDialect} from 'drizzle-orm/mysql-core';
const state=vi.hoisted(()=>({rows:{} as Record<string,any[]>,events:[] as string[],balance:1000,fail:'',cash:vi.fn(),journal:vi.fn()}));
vi.mock('./financePostingService',()=>({
 getActiveSession:async()=>{state.events.push('till-lock');return {id:'till'};},
 getLiveTillBalance:async()=>({expectedIQD:state.balance,expectedUSD:'10.00'}),
 requireCashTransaction:async(p:any)=>{state.cash(p);state.events.push('cash');if(state.fail==='cash')throw Error('cash failed');const id='c-'+p.referenceId;state.rows.cash_register_transactions??=[];state.rows.cash_register_transactions.push({id,storeId:p.storeId,referenceType:p.referenceType,referenceId:p.referenceId,direction:p.direction,amountIQD:p.amountIQD,amountUSD:String(p.amountUSD),currency:p.currency});return {id,sessionId:'till'};},
 addJournalEntry:async(p:any)=>{state.journal(p);state.events.push('journal');if(state.fail==='journal')throw Error('journal failed');const id='j-'+p.referenceId;const {executor: _executor,...row}=p;state.rows.journal_entries??=[];state.rows.journal_entries.push({id,...row});return {id};},
}));
vi.mock('./operationSettlement',()=>({operationSettlementDates:async(_tx:any,_store:string,date:string,cash:any)=>({settlementDate:cash?date:null})}));
import {lockFreightPaymentChannel,postFreightPayment} from './v4freightPosting';
import {freightBankStatementEvidence} from './v4freightBankEvidence';
import {calculateFreight,freightComponent} from './v2freightCost';
import {journalEntries} from '../drizzle/schema';
const actor={storeId:'A',userId:'owner'};
const old=process.env.XM_V2_DEVELOPMENT_GRANTS;
function executor(){return {
 select(){let table:any,condition:any;const chain:any={from:(t:any)=>{table=t;return chain;},where:(c:any)=>{condition=c;return chain;},limit:()=>chain,for:()=>chain,orderBy:()=>chain,then:(resolve:any,reject:any)=>{
  const name=getTableName(table),query=new MySqlDialect().sqlToQuery(condition),cols=getTableColumns(table);let i=0;
  const predicates=[...query.sql.matchAll(/`[^`]+`\.`([^`]+)` = \?/g)].map(m=>{const key=Object.entries(cols).find(([,c])=>c.name===m[1])?.[0];return {key,value:query.params[i++]};});
  state.events.push('read:'+name);
  return Promise.resolve((state.rows[name]??[]).filter(r=>predicates.every(p=>r[p.key!]===p.value))).then(resolve,reject);
 }};return chain;},
 insert(t:any){return {values:async(row:any)=>{const name=getTableName(t);state.events.push('write:'+name);if(state.fail===name)throw Error('injected '+name);state.rows[name]??=[];state.rows[name].push(structuredClone(row));}};},
};}
async function transaction(work:(tx:any)=>Promise<any>){const before=structuredClone(state.rows);try{return await work(executor());}catch(e){state.rows=before;throw e;}}
const args=(change:any={})=>({currency:'IQD' as const,units:40n,partyId:'carrier',partyName:'ناقل',channel:'cash' as const,effectiveDate:'2026-12-24',reference:'payment-one',reason:'سداد مستندي موثق',...change});
function account(change:any={}){state.rows.xm_v2_bank_accounts=[{id:'bank',storeId:'A',currency:'IQD',openingAmount:'1000',openingDate:'2026-12-01',overdraftPolicy:'forbid',...change}];}
beforeEach(()=>{state.rows={};state.events=[];state.fail='';state.balance=1000;state.cash.mockClear();state.journal.mockClear();process.env.XM_V2_DEVELOPMENT_GRANTS=JSON.stringify({A:['freight','bank']});});
afterEach(()=>{if(old===undefined)delete process.env.XM_V2_DEVELOPMENT_GRANTS;else process.env.XM_V2_DEVELOPMENT_GRANTS=old;});
describe('XM-07-07 freight financial posting with in-memory transaction only',()=>{
 it('locks cash before business rows and posts exactly one withdrawal and journal, never an expense',async()=>{
  const r=await transaction(async tx=>{await lockFreightPaymentChannel(tx,actor,'cash');return postFreightPayment(tx,actor,'s',args());});
  expect(state.events).toEqual(['till-lock','cash','journal']);expect(state.cash).toHaveBeenCalledTimes(1);expect(state.cash.mock.calls[0][0]).toMatchObject({direction:'out',amountIQD:40,amountUSD:0,referenceType:'v4freight_settlement',referenceId:'s'});expect(state.journal.mock.calls[0][0]).toMatchObject({creditAmountIQD:40,debitAmountIQD:0});expect(r).toMatchObject({cashId:'c-s',bankOperationId:null,journalId:'j-s',settlementDate:'2026-12-24'});expect(state.rows.expenses).toBeUndefined();expect(state.rows.inventory).toBeUndefined();
 });
 it('rejects insufficient cash balance before any financial write',async()=>{
  state.balance=39;await expect(transaction(tx=>postFreightPayment(tx,actor,'s',args()))).rejects.toThrow('رصيد القاصة');expect(state.cash).not.toHaveBeenCalled();expect(state.journal).not.toHaveBeenCalled();
 });
 it('rolls back cash when journal posting fails rather than returning a successful proof',async()=>{
  state.fail='journal';await expect(transaction(tx=>postFreightPayment(tx,actor,'s',args()))).rejects.toThrow('journal failed');expect(state.rows).toEqual({});
 });
 it('records noncash withdrawal once in original bank account and leaves till untouched',async()=>{
  account();const r=await transaction(tx=>postFreightPayment(tx,actor,'s',args({channel:'bank_transfer',accountId:'bank'})));
  expect(state.cash).not.toHaveBeenCalled();expect(state.events).not.toContain('till-lock');expect(state.rows.xm_v2_bank_movements).toMatchObject([{storeId:'A',accountId:'bank',operationId:'s',signedAmount:'-40'}]);expect(state.rows.xm_v2_bank_operations).toMatchObject([{sourceType:'bank_source',sourceId:'j-s',journalEntryId:'j-s'}]);expect(r).toMatchObject({bankOperationId:'s',cashId:null,accountId:'bank',settlementDate:null});
 });
 it('fails closed for disabled bank, alien store, wrong currency and duplicate bank reference',async()=>{
  account();process.env.XM_V2_DEVELOPMENT_GRANTS=JSON.stringify({A:['freight']});await expect(transaction(tx=>postFreightPayment(tx,actor,'s',args({channel:'bank_transfer',accountId:'bank'})))).rejects.toMatchObject({code:'FORBIDDEN'});
  process.env.XM_V2_DEVELOPMENT_GRANTS=JSON.stringify({A:['bank','freight']});
  for(const change of [{storeId:'B'},{currency:'USD'}]){account(change);await expect(transaction(tx=>postFreightPayment(tx,actor,'s',args({channel:'bank_transfer',accountId:'bank'})))).rejects.toThrow('المتجر والعملة');}
  account();state.rows.xm_v2_bank_operations=[{id:'old',storeId:'A',reference:'payment-one'}];await expect(transaction(tx=>postFreightPayment(tx,actor,'s',args({channel:'bank_transfer',accountId:'bank'})))).rejects.toThrow('مرجع البنك');expect(state.journal).not.toHaveBeenCalled();
 });
 it('bank day-end overdraft rejects and rolls back the journal and operation',async()=>{
  account({openingAmount:'39'});const before=structuredClone(state.rows);await expect(transaction(tx=>postFreightPayment(tx,actor,'s',args({channel:'bank_transfer',accountId:'bank'})))).rejects.toThrow('رصيداً سالباً');expect(state.rows).toEqual(before);
 });
 it('failure writing bank movement rolls back all preceding writes',async()=>{
  account();state.fail='xm_v2_bank_movements';const before=structuredClone(state.rows);await expect(transaction(tx=>postFreightPayment(tx,actor,'s',args({channel:'bank_transfer',accountId:'bank'})))).rejects.toThrow('injected');expect(state.rows).toEqual(before);
 });
 it.each(['cash','bank_transfer'] as const)('reverses %s only with matching original journal and original movement',async channel=>{
  account();const original=await transaction(tx=>postFreightPayment(tx,actor,'s',args({channel,...(channel==='bank_transfer'?{accountId:'bank'}:{})})));
  const proof:any={version:1,currency:'IQD',originalId:'d',partyId:'carrier',partyName:'ناقل',partyKind:'third-party',amountUnits:'40',channel,sourceRef:'cost',reference:'payment-one',...original};
  const r=await transaction(tx=>postFreightPayment(tx,actor,'r',args({channel,...(channel==='bank_transfer'?{accountId:'bank'}:{}),reference:'reverse-one',original:proof,originalSettlementId:'s'})));
  expect(r.journalId).toBe('j-r');expect(state.journal.mock.calls.at(-1)?.[0]).toMatchObject({debitAmountIQD:40,creditAmountIQD:0});
  if(channel==='cash')expect(state.cash.mock.calls.at(-1)?.[0]).toMatchObject({direction:'in',amountIQD:40});else expect(state.rows.xm_v2_bank_movements.map(m=>m.signedAmount)).toEqual(['-40','40']);
  state.rows.journal_entries[0].creditAmountIQD=39;await expect(transaction(tx=>postFreightPayment(tx,actor,'r2',args({channel,...(channel==='bank_transfer'?{accountId:'bank'}:{}),reference:'reverse-two',original:proof,originalSettlementId:'s'})))).rejects.toThrow('يومية');
 });
 it('rejects forged original cash direction before writing reversal',async()=>{
  const original=await transaction(tx=>postFreightPayment(tx,actor,'s',args()));state.rows.cash_register_transactions[0].direction='in';
  const before=structuredClone(state.rows),proof:any={currency:'IQD',partyId:'carrier',channel:'cash',amountUnits:'40',...original};
  await expect(transaction(tx=>postFreightPayment(tx,actor,'r',args({reference:'reverse-one',original:proof,originalSettlementId:'s'})))).rejects.toThrow('القاصة الأصلية');expect(state.rows).toEqual(before);
 });
 it('proves freight settlement to the shared bank statement and rejects changed original journal',async()=>{
  account();const financial=await transaction(tx=>postFreightPayment(tx,actor,'s',args({channel:'bank_transfer',accountId:'bank'})));
  const result=calculateFreight('supplier','A','IQD',[{purchaseId:'p',inventoryId:'i',quantity:1,productUnits:1000n}],[freightComponent.parse({id:'ship',kind:'shipping',amount:'100',treatment:'capitalize',payeeKind:'third-party',partyId:'carrier',partyName:'ناقل',evidenceRef:'carrier-invoice',basis:'value'})],'cost-one');
  const payload={version:1,currency:'IQD',originalId:'d',partyId:'carrier',partyName:'ناقل',partyKind:'third-party',amountUnits:'40',channel:'bank_transfer',sourceRef:'cost-one',reference:'payment-one',...financial};
  state.rows.xm_v2_freight_documents=[{id:'d',storeId:'A',currency:'IQD',kind:'post',effectiveDate:'2026-12-24',sourceRef:'cost-one',payload:JSON.stringify(result)},{id:'s',storeId:'A',currency:'IQD',kind:'settlement',effectiveDate:'2026-12-24',sourceRef:'payment-one',payload:JSON.stringify(payload)}];
  state.rows.xm_v2_freight_liabilities=result.liabilities.map((p,i)=>({id:'e'+i,storeId:'A',currency:'IQD',documentId:'d',effectiveDate:'2026-12-24',evidenceRef:'carrier-invoice',...p}));
  const op=state.rows.xm_v2_bank_operations[0],m=state.rows.xm_v2_bank_movements[0];
  expect(await freightBankStatementEvidence(executor(),{journalEntries},'A',state.rows.xm_v2_bank_accounts[0],op,m)).toBe(true);
  const {bankStatementSourceValid}=await import('./v4bankStatementEvidence');
  const check=(store:string)=>bankStatementSourceValid(executor(),{journalEntries},store,state.rows.xm_v2_bank_accounts[0],op,m);
  expect(await check('A')).toBe(true);
  expect(await check('B')).toBe(false);
  state.rows.journal_entries[0].creditAmountIQD=39;expect(await freightBankStatementEvidence(executor(),{journalEntries},'A',state.rows.xm_v2_bank_accounts[0],op,m)).toBe(false);
  expect(await check('A')).toBe(false);
 });
});
