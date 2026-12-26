import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getTableName, getTableColumns } from 'drizzle-orm';
import { MySqlDialect } from 'drizzle-orm/mysql-core';
import { drizzle } from 'drizzle-orm/mysql2';
const h=vi.hoisted(()=>({rights:new Set<string>(),tables:new Map<string,any[]>(),queries:[] as any[],raw:[] as any[],writes:[] as any[],locks:[] as string[]}));
vi.mock('./trpc',async()=>{const {initTRPC}=await import('@trpc/server');const t=initTRPC.context<any>().create();return {router:t.router,protectedProcedure:t.procedure,middleware:t.middleware};});
vi.mock('./permissionMiddleware',async()=>{const {TRPCError}=await import('@trpc/server');return {userHasPermission:async(_:any,k:string)=>h.rights.has(k),requirePermission:(k:string)=>async({next}:any)=>{if(!h.rights.has(k))throw new TRPCError({code:'FORBIDDEN'});return next();}};});
vi.mock('./partyAccess',()=>({requireParty:async(_:any,ctx:any,key:string)=>{if(ctx.user.storeId!=='store-a'||key!=='party:party-a')throw Object.assign(Error('unavailable'),{code:'FORBIDDEN'});return {storeId:'store-a',name:'Person'};}}));
vi.mock('./storeFinanceLock',()=>({lockStoreFinance:async()=>{}}));
vi.mock('./accountingPeriodGuard',()=>({isCanonicalBusinessDate:(s:string)=>/^\d{4}-\d{2}-\d{2}$/.test(s),assertAccountingPeriodOpen:async()=>{}}));
vi.mock('./operationReceipt',async()=>{const {z}=await import('zod');return {operationRequestId:z.string().min(8),withOperation:async(_:any,_u:any,_k:any,_i:any,run:any)=>run(),readOperation:async()=>({state:'unknown'})};});
vi.mock('./auth',()=>({logAuditEvent:async()=>{}}));
vi.mock('./notificationRouter',()=>({createStoreNotification:async()=>{}}));
vi.mock('./db',async()=>({schema:await import('../drizzle/schema'),db:{transaction:async(run:any)=>run(tx),select:(...a:any[])=>tx.select(...a)},queryCache:{get:async()=>undefined,set:async()=>{}},CACHE_TTL:{SUBSCRIPTION:60000}}));
const dialect=new MySqlDialect();
function matches(t:any,w:any,row:any){
  if(!w)return true;
  const q=drizzle.mock().select().from(t).where(w).toSQL(),columns=t[Symbol.for('drizzle:Columns')];let n=0;
  for(const m of q.sql.split(' where ')[1].matchAll(/`[^`]+`\.`([^`]+)` = \?/g)){
    const key=Object.keys(columns).find(k=>columns[k].name===m[1]);if(key&&row[key]!==q.params[n++])return false;
  }return true;
}
const tx:any={
  execute:async(q:any)=>{const compiled=dialect.sqlToQuery(q);h.queries.push(compiled);return [h.raw.shift()??[]];},
  select:()=>{let t:any,w:any,limit=Infinity;const q:any={from:(x:any)=>{t=x;return q;},where:(x:any)=>{w=x;return q;},limit:(x:number)=>{limit=x;return q;},orderBy:()=>q,offset:()=>q,for:()=>{h.locks.push(getTableName(t));return q;},then:(yes:any,no:any)=>Promise.resolve((h.tables.get(getTableName(t))??[]).filter(row=>matches(t,w,row)).slice(0,limit)).then(yes,no)};return q;},
  insert:(t:any)=>({values:async(v:any)=>{h.writes.push({table:getTableName(t),kind:'insert',value:v});const rs=h.tables.get(getTableName(t))??[];rs.push(v);h.tables.set(getTableName(t),rs);}}),
  update:(t:any)=>({set:(v:any)=>({where:async(w:any)=>{h.writes.push({table:getTableName(t),kind:'update',value:v});for(const r of h.tables.get(getTableName(t))??[])if(matches(t,w,r))Object.assign(r,v);}})}),
};
import { v2partyRouter } from './v2partyRouter';
import { debtRouter } from './debtRouter';
import { loadClaim, verifyOriginal } from './v2partyService';
import { partyStatementSQL, partyStatementScope } from './v4partyStatement';
import { storeCustomers } from '../drizzle/customerDirectorySchema';
import { validateCustomerDirectorySnapshot } from './backupCustomerDirectory';
const ctx:any={user:{storeId:'store-a',userId:'owner-a',role:'store_admin'},req:{},res:{}};
const selected={partyId:'party-a',optedIn:true as const};
const base=()=>({...selected,requestId:'request-123456',effectiveDate:'2026-12-24',reason:'Explicit verified document',approved:true as const});
const target={sourceType:'debt' as const,sourceId:'d1',currency:'IQD' as const,expectedRemaining:'100',amount:'40'};
const debt=(extra:any={})=>({id:'d1',storeId:'store-a',customerProfileId:null,direction:'payable',currency:'IQD',status:'active',totalAmount:'100',paidAmount:'0',remainingAmount:'100',...extra});
beforeEach(()=>{h.rights=new Set(['accountingView','accountingManage','debtsView','debtsManage','installmentsView','maintenanceView','maintenancePrice','salesView']);h.tables.clear();h.raw=[];h.queries=[];h.writes=[];h.locks=[];vi.stubEnv('XM_V2_DEVELOPMENT_GRANTS','{"store-a":["party"]}');vi.stubEnv('MILON_CUSTOMER_DIRECTORY_ENABLED','1');vi.stubEnv('MILON_CUSTOMER_WORKFLOW_ENABLED','1');});
describe('V4 Party authoritative profile and source ownership',()=>{
  it('historical payable rejection is outdated: same saved person may own both directions and currencies',async()=>{
    h.tables.set(getTableName(storeCustomers),[{id:'profile-a',storeId:'store-a',name:'Person',phone:null}]);
    const api=debtRouter.createCaller(ctx),manual={customerProfileId:'profile-a',customerName:'Person',totalAmount:100};
    const r=await api.create(manual),p=await api.create({...manual,direction:'payable'}),usd=await api.create({...manual,direction:'payable',currency:'USD',totalAmount:0.30});
    expect(h.tables.get('debts')).toEqual(expect.arrayContaining([expect.objectContaining({id:r.id,direction:'receivable',customerProfileId:'profile-a'}),expect.objectContaining({id:p.id,direction:'payable',customerProfileId:'profile-a'}),expect.objectContaining({id:usd.id,currency:'USD',totalAmount:'0.3'})]));
    await expect(api.create(manual)).rejects.toMatchObject({code:'CONFLICT'});
    expect(h.writes.filter(w=>w.table==='debt_transactions')).toHaveLength(3);
    expect(h.writes.some(w=>['cash_register_transactions','journal_entries'].includes(w.table))).toBe(false);
  });
  it.each(['foreign','missing','wrong snapshot'])('rejects %s payable profile before all business writes',async(kind)=>{
    h.tables.set(getTableName(storeCustomers),kind==='missing'?[]:[{id:'profile-a',storeId:kind==='foreign'?'store-b':'store-a',name:'Person',phone:null}]);
    await expect(debtRouter.createCaller(ctx).create({customerProfileId:'profile-a',customerName:kind==='wrong snapshot'?'Namesake':'Person',direction:'payable',totalAmount:100})).rejects.toMatchObject({code:kind==='wrong snapshot'?'CONFLICT':'NOT_FOUND'});expect(h.writes).toEqual([]);
  });
  it('independent Party receivable never becomes a second reusable checkout profile account',async()=>{
    h.raw=[[],[{source_key:'customer:profile-a'}]];
    const result=await v2partyRouter.createCaller(ctx).createObligation({...base(),direction:'receivable',currency:'IQD',amount:'100',relationship:'debtor',sourceReference:'document-a'});
    expect(h.writes.find(w=>w.table==='debts').value).toMatchObject({id:result.id,customerProfileId:null,direction:'receivable'});
    expect(h.writes.find(w=>w.table==='xm_party_obligations').value).toMatchObject({debtId:result.id,partyId:'party-a',storeId:'store-a',sourceReference:'document-a'});
  });
  it.each(['foreign party','ambiguous','missing profile','conflicting profile','foreign source'])('rejects %s debt ownership',async kind=>{
    h.tables.set('debts',[debt({customerProfileId:kind==='missing profile'||kind==='conflicting profile'?'profile-a':null,storeId:kind==='foreign source'?'store-b':'store-a'})]);
    h.raw=[kind==='ambiguous'?[{party_id:'party-a'},{party_id:'party-a'}]:[{party_id:kind==='foreign party'?'party-b':'party-a'}],kind==='conflicting profile'?[{party_id:'party-b'}]:[]];
    await expect(loadClaim(tx,ctx,'party-a',target)).rejects.toBeDefined();expect(h.writes).toEqual([]);
  });
  it('profile with explicit owner still requires a live same-store profile join; read is lock-free',async()=>{
    h.tables.set('debts',[debt({customerProfileId:'profile-a'})]);h.raw=[[{party_id:'party-a'}],[{party_id:'party-a'}],[{incomplete:0,side:'payable',remaining:'100'}]];
    expect((await loadClaim(tx,ctx,'party-a',target,true,false)).side).toBe('payable');
    expect(h.queries[1].sql).toContain('INNER JOIN store_customers');expect(h.queries.every(q=>!q.sql.includes('FOR UPDATE'))).toBe(true);expect(h.locks).toEqual([]);
  });
  it('stale balance rejects before allocation writes',async()=>{h.tables.set('debts',[debt()]);h.raw=[[{party_id:'party-a'}],[{incomplete:0,side:'payable',remaining:'100'}]];await expect(loadClaim(tx,ctx,'party-a',{...target,expectedRemaining:'101'})).rejects.toMatchObject({code:'CONFLICT'});expect(h.writes).toEqual([]);});
  it('reversal validates exact original payment and noncash metadata, not an amount-only lookalike',async()=>{h.tables.set('debt_payments',[{id:'p1',debtId:'d1',amount:'40',paymentMethod:'party_allocation',notes:JSON.stringify({settlementId:'other',kind:'party_allocation',cashEffect:'0'})}]);await expect(verifyOriginal(tx,ctx,{sourceType:'debt',sourceId:'d1',paymentId:'p1',currency:'IQD',amount:'40'},{id:'s1'})).rejects.toMatchObject({code:'CONFLICT'});expect(h.writes).toEqual([]);});
});
describe('V4 actual setoff/reversal commands preserve every source without cash',()=>{
  const t=(id:string,amount:string,remaining:string,currency:'IQD'|'USD'='IQD')=>({...target,sourceId:id,amount,expectedRemaining:remaining,currency});
  const proofRows=(sources:any[])=>{h.raw=[[],...sources.flatMap(d=>[[{party_id:'party-a'}],[{incomplete:0,side:d.direction,remaining:d.remainingAmount}]])];};
  it('100000 owed, 60000 sale and 20000 maintenance: two explicit offsets and reversals restore exact obligations',async()=>{
    const p=debt({id:'p',totalAmount:'100000',remainingAmount:'100000'}),r=debt({id:'r',direction:'receivable',totalAmount:'60000',remainingAmount:'60000'}),m=debt({id:'m',direction:'receivable',totalAmount:'20000',remainingAmount:'20000'});
    h.tables.set('debts',[p,r,m]);const before=structuredClone([p,r,m]),api=v2partyRouter.createCaller(ctx);
    proofRows([p,r]);const first=await api.setoff({...base(),receivable:t('r','60000','60000'),payable:t('p','60000','100000')});
    expect([p.remainingAmount,r.remainingAmount,m.remainingAmount]).toEqual(['40000','0','20000']);
    proofRows([m,p]);const second=await api.setoff({...base(),requestId:'request-second',receivable:t('m','20000','20000'),payable:t('p','20000','40000')});
    expect([p.remainingAmount,r.remainingAmount,m.remainingAmount]).toEqual(['20000','0','0']);
    proofRows([m,p]);const reverseSecond=await api.reverseAllocation({...base(),requestId:'request-reverse-second',settlementId:second.id});
    proofRows([p,r]);const reverseFirst=await api.reverseAllocation({...base(),requestId:'request-reverse-first',settlementId:first.id});
    expect([p,r,m].map(d=>({id:d.id,total:d.totalAmount,paid:d.paidAmount,remaining:d.remainingAmount,direction:d.direction,profile:d.customerProfileId}))).toEqual(before.map(d=>({id:d.id,total:d.totalAmount,paid:d.paidAmount,remaining:d.remainingAmount,direction:d.direction,profile:d.customerProfileId})));
    const ss=h.tables.get('xm_v2_party_settlements')!,ls=h.tables.get('xm_v2_party_legs')!,payments=h.tables.get('debt_payments')!;
    expect(ss).toHaveLength(4);expect(ls).toHaveLength(8);expect(payments).toHaveLength(8);expect(ss.find(s=>s.id===reverseFirst.id).reversalOf).toBe(first.id);expect(ss.find(s=>s.id===reverseSecond.id).reversalOf).toBe(second.id);
    for(const leg of ls){const payment=payments.find(p=>p.id===leg.paymentId);expect(payment.debtId).toBe(leg.sourceId);expect(payment.amount).toBe(leg.amount);expect(JSON.parse(payment.notes).cashEffect).toBe('0');if(leg.amount.startsWith('-'))expect(JSON.parse(payment.notes).originalPaymentId).toBeTruthy();}
    expect(h.writes.some(w=>['cash_register_transactions','journal_entries','xm_v2_party_vouchers'].includes(w.table))).toBe(false);
    h.raw=[[]];await expect(api.reverseAllocation({...base(),settlementId:first.id})).rejects.toMatchObject({code:'CONFLICT'});expect(payments).toHaveLength(8);
  });
  it('USD cents setoff and reversal preserve original amounts exactly with no currency conversion',async()=>{
    const p=debt({id:'p',currency:'USD',totalAmount:'0.30',remainingAmount:'0.30'}),r=debt({id:'r',direction:'receivable',currency:'USD',totalAmount:'0.20',remainingAmount:'0.20'});h.tables.set('debts',[p,r]);const api=v2partyRouter.createCaller(ctx);
    proofRows([p,r]);const offset=await api.setoff({...base(),receivable:t('r','0.20','0.20','USD'),payable:t('p','0.20','0.30','USD')});expect([p.remainingAmount,r.remainingAmount]).toEqual(['0.10','0.00']);
    proofRows([p,r]);await api.reverseAllocation({...base(),settlementId:offset.id});expect([p.remainingAmount,r.remainingAmount]).toEqual(['0.30','0.20']);expect(h.tables.get('debt_payments')!.map(p=>p.amount)).toEqual(['0.20','0.20','-0.20','-0.20']);
  });
  it('mixed currency commands reject before any financial write',async()=>{const p=debt({id:'p',currency:'USD'}),r=debt({id:'r',direction:'receivable'});h.tables.set('debts',[p,r]);proofRows([p,r]);await expect(v2partyRouter.createCaller(ctx).setoff({...base(),receivable:t('r','40','100'),payable:t('p','40','100','USD')})).rejects.toMatchObject({code:'CONFLICT'});expect(h.writes).toEqual([]);});
});
describe('V4 actual Party statement read handler',()=>{
  it('source reader verifies same-store ownership and returns only the original financial snapshot without writes',async()=>{h.tables.set('debts',[debt()]);h.raw=[[],[{party_id:'party-a'}],[{incomplete:0,side:'payable',remaining:'100'}]];const r=await v2partyRouter.createCaller(ctx).source({...selected,sourceType:'debt',sourceId:'d1',currency:'IQD'});expect(r).toEqual({sourceType:'debt',sourceId:'d1',currency:'IQD',side:'payable',total:'100',paid:'0',remaining:'100',customerProfileId:null,noCashWrite:true});expect(h.writes).toEqual([]);expect(h.locks).toEqual([]);});
  it('source reader refuses an allocation source after debt view permission is revoked',async()=>{h.rights.delete('debtsView');h.raw=[[]];await expect(v2partyRouter.createCaller(ctx).source({...selected,sourceType:'debt',sourceId:'d1',currency:'IQD'})).rejects.toMatchObject({code:'FORBIDDEN'});expect(h.writes).toEqual([]);});
  it('returns real full currency totals and source references with bounded preview, never cash writes',async()=>{
    h.raw=[[],[{role:'customer',source_key:'customer:profile-a'}],[],[{currency:'IQD',count:70,receivable:'80000',payable:'100000',incomplete:0},{currency:'USD',count:1,receivable:'0.30',payable:'0.00',incomplete:0}],Array.from({length:51},(_,i)=>({eventKey:'v2-leg:l'+i,copies:1,sourceId:'d1',ref:'payment-'+i,reversalOf:'v2-settlement:s1'}))];
    const r=await v2partyRouter.createCaller(ctx).statement({...selected,role:'customer',offset:0});expect(r.items).toHaveLength(50);expect(r.hasMore).toBe(true);expect(r.totals[0]).toMatchObject({receivable:'80000',payable:'100000'});expect(r.items[0].ref).toBe('payment-0');expect(h.queries.at(-1).sql).toContain('LIMIT 51 OFFSET ?');expect(h.writes).toEqual([]);expect(h.locks).toEqual([]);
  });
  it('retained allocation cannot disclose revoked supplier source permissions',async()=>{h.raw=[[],[],[{sourceType:'supplier'}]];await expect(v2partyRouter.createCaller(ctx).statement({...selected,role:'party'})).rejects.toMatchObject({code:'FORBIDDEN'});expect(h.queries).toHaveLength(3);});
  it('foreign store Party is masked before statement source SQL',async()=>{await expect(v2partyRouter.createCaller({...ctx,user:{...ctx.user,storeId:'store-b'}}).statement(selected)).rejects.toMatchObject({code:'FORBIDDEN'});expect(h.queries).toEqual([]);});
  it('duplicate financial source fails closed rather than double-counting',async()=>{h.rights.delete('maintenanceView');h.raw=[[],[],[],[],[{eventKey:'d1',copies:2}]];await expect(v2partyRouter.createCaller(ctx).statement(selected)).rejects.toMatchObject({code:'CONFLICT'});});
  it('scope rejects duplicate or mismatched role keys without name or telephone inference',()=>{const can:any={};expect(()=>partyStatementScope('a','p',[{role:'customer',source_key:'supplier:s'}],can)).toThrow();expect(()=>partyStatementScope('a','p',[{role:'customer',source_key:'customer:x'},{role:'customer',source_key:'customer:y'}],can)).toThrow();});
  it('SQL keeps allocations as evidence, currency-filtered full totals and original reversal keys',()=>{const scope:any={storeId:'store-a',partyId:'party-a',customer:'profile-a',can:{debt:true,installment:true,sale:false,maintenance:false,supplier:false,delivery:false,voucher:true}},q=partyStatementSQL(scope,{role:'all',currency:'USD',offset:50}),tot=dialect.sqlToQuery(q.totals),lines=dialect.sqlToQuery(q.lines);expect(tot.sql).toContain('incomplete=0');expect(tot.sql).toContain('COUNT(*) OVER(PARTITION BY eventKey)');expect(tot.sql).toContain('l.payment_id ref');expect(tot.sql).toContain('NULL remaining,NULL side');expect(tot.sql).toContain("CONCAT('v2-settlement:',s.reversal_of)");expect(tot.params).toContain('USD');expect(lines.params.at(-1)).toBe(50);expect(tot.sql).not.toContain('GROUP BY name');});
});
describe('V4 canonical maintenance debt fixture keeps full backup ownership guard',()=>{
  function snapshot(){
    const p={...Object.fromEntries(Object.keys(getTableColumns(storeCustomers)).map(k=>[k,null])),id:'profile-a',storeId:'store-a',name:'Person',nameKey:'person',publicCode:'person-a',requestKeyHash:'a'.repeat(64),payloadHash:'b'.repeat(64)};
    return {stores:{rows:[{id:'store-a'},{id:'store-b'}]},store_customers:{rows:[p]},sales:{rows:[]},debts:{rows:[{id:'canonical-debt',storeId:'store-a',customerProfileId:'profile-a'}]},external_maintenance:{rows:[{id:'repair-a',storeId:'store-a',customerProfileId:'profile-a',linkedDebtId:'canonical-debt'}]}};
  }
  it('canonical customer debt matches repair profile and survives full snapshot validation',()=>{const s=snapshot();expect(()=>validateCustomerDirectorySnapshot(s,'2.1')).not.toThrow();expect(s.debts.rows[0].customerProfileId).toBe(s.external_maintenance.rows[0].customerProfileId);});
  it.each(['independent Party debt','missing debt','foreign store','missing tenant'])('refuses %s instead of discarding repair ownership',kind=>{const s:any=snapshot();if(kind==='independent Party debt')s.debts.rows[0].customerProfileId=null;if(kind==='missing debt')s.debts.rows=[];if(kind==='foreign store')s.debts.rows[0].storeId='store-b';if(kind==='missing tenant')s.stores.rows=[];expect(()=>validateCustomerDirectorySnapshot(s,'2.1')).toThrow(/ownership|identifier|reference/);});
});
