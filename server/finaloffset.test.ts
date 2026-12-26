import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import { getTableName, sql } from 'drizzle-orm';
import { MySqlDialect } from 'drizzle-orm/mysql-core';
const h=vi.hoisted(()=>({state:{} as Record<string,any[]>,writes:[] as string[],failInsert:'',rights:new Set<string>()}));
vi.mock('./db',async()=>({schema:await import('../drizzle/schema'),db:{}}));
vi.mock('./partyVouchers',()=>({
  ledgerMinor:(value:any,c:string)=>{const text=String(value??'0');if(!/^-?\d+(\.\d{1,2})?$/.test(text))throw Error('invalid');const negative=text.startsWith('-'),[w,f='']=text.replace(/^-/,'').split('.');if(c==='IQD'&&BigInt(f||'0')!==0n)throw Error('fraction');const n=BigInt(w)*(c==='USD'?100n:1n)+(c==='USD'?BigInt(f.padEnd(2,'0')):0n);return negative?-n:n;},
  formatMinor:(n:bigint,c:string)=>{const a=n<0n?-n:n;return c==='IQD'?String(n):`${n<0n?'-':''}${a/100n}.${String(a%100n).padStart(2,'0')}`;}
}));
vi.mock('./permissionMiddleware',()=>({userHasPermission:async(_:any,k:string)=>h.rights.has(k)}));
vi.mock('./partyAccess',()=>({requireParty:async()=>({})}));
vi.mock('./partyObligation',()=>({partyFinanceEnabled:()=>false}));
import { loadClaim, applyClaim, verifyOriginal } from './v2partyService';
import { supplierSettlementState, selectSupplierInvoice, type SupplierSettlementHistory } from './supplierSettlement';
import { advanceCommercialAdjustments } from './v2advancesCommercial';
import { calculateFreight } from './v2freightCost';
import { sup } from './unifiedsup';
const dialect=new MySqlDialect(),date='2026-12-24',ctx:any={user:{storeId:'store-a',userId:'owner-a'}};
function matches(table:any,condition:any,row:any) {
  if(!condition)return true;
  const q=dialect.sqlToQuery(sql`SELECT * FROM ${table} WHERE ${condition}`);
  const columns=Object.entries(table).filter(([,v]:any)=>v&&typeof v==='object'&&typeof v.name==='string');
  const names=[...q.sql.matchAll(/`[^`]+`\.`([^`]+)` = \?/g)].map(m=>m[1]);
  return names.every((name,i)=>{const property=columns.find(([,v]:any)=>v.name===name)?.[0];return !!property&&row[property]===q.params[i];});
}
const tx:any={
  execute:async()=>[[{party_id:'party-a',source_key:'supplier:supplier-a'}]],
  select:()=>({from:(table:any)=>{let condition:any,limit=Infinity;const q:any={where:(c:any)=>{condition=c;return q;},limit:(n:number)=>{limit=n;return q;},for:()=>q,orderBy:()=>q,then:(yes:any,no:any)=>Promise.resolve((h.state[getTableName(table)]??[]).filter(r=>matches(table,condition,r)).slice(0,limit)).then(yes,no)};return q;}}),
  insert:(table:any)=>({values:async(v:any)=>{const name=getTableName(table);h.writes.push(name);if(h.failInsert===name)throw Error('injected insert failure');(h.state[name]??=[]).push({...v});}}),
  update:(table:any)=>({set:(v:any)=>({where:async(c:any)=>{const name=getTableName(table);h.writes.push(name);for(const row of h.state[name]??[])if(matches(table,c,row))Object.assign(row,v);}})})
};
async function atomic(run:()=>Promise<any>) {const before=structuredClone(h.state);try{return await run();}catch(e){h.state=before;throw e;}}
const purchase=(extra:any={})=>({id:'p1',storeId:'store-a',supplierId:'supplier-a',name:'test only',purchaseCurrency:'IQD',purchaseDate:date,priceOriginal:'100',priceIQD:100,priceUSD:'0',quantity:1,status:'in_stock',...extra});
const history=(extra:Partial<SupplierSettlementHistory>={}):SupplierSettlementHistory=>({purchases:[purchase()],payments:[],reversals:[],terms:[],corrections:[],links:[],advanceLinks:[],advanceEvents:[],commercial:[],...extra});
const target=(extra:any={})=>({sourceType:'supplier' as const,sourceId:'supplier-a',currency:'IQD' as const,expectedRemaining:'100',amount:'40',...extra});
beforeEach(()=>{
  vi.stubEnv('XM_V2_DEVELOPMENT_GRANTS','{"store-a":["party","preturn","freight","advances"]}');
  h.state={suppliers:[{id:'supplier-a',storeId:'store-a',balanceIQD:100,balanceUSD:'0.00'}],supplier_purchases:[purchase()],supplier_payments:[],financial_reversals:[],purchase_payment_terms:[],audit_log:[]};
  h.writes=[];h.failInsert='';h.rights=new Set(['suppliersView','suppliersManage','purchasesView']);
});
afterEach(()=>vi.unstubAllEnvs());
describe('supplier exact invoice settlement and restore/reverse (no database/network)',()=>{
  it.each([['IQD','100','40'],['USD','0.30','0.20']] as const)('persists partial %s invoice proof, restores snapshot and reverses exact payment',async(currency,total,amount)=>{
    Object.assign(h.state.suppliers[0],currency==='IQD'?{balanceIQD:100}:{balanceIQD:0,balanceUSD:total});
    Object.assign(h.state.supplier_purchases[0],{purchaseCurrency:currency,priceOriginal:total});
    const t=target({currency,expectedRemaining:total,amount}),claim=await loadClaim(tx,ctx,'party-a',t);
    const n=currency==='IQD'?40n:20n;
    const paymentId=await atomic(()=>applyClaim(tx,ctx,claim,n,'setoff-a',date));
    expect(JSON.parse(h.state.supplier_payments[0].notes)).toMatchObject({purchaseId:'p1',settlementId:'setoff-a',cashEffect:'0'});
    const audit=JSON.parse(h.state.audit_log[0].details);expect(audit).toMatchObject({paymentId,purchaseId:'p1',currency,units:n.toString()});
    const saved=JSON.stringify(h.state);h.state=JSON.parse(saved); // recovery retains native references, not in-memory claim
    const original={storeId:'store-a',sourceType:'supplier',sourceId:'supplier-a',currency,side:'payable',amount,paymentId,settlementId:'setoff-a'};
    await verifyOriginal(tx,ctx,original,{storeId:'store-a',id:'setoff-a',currency,effectiveDate:date});
    const current=await loadClaim(tx,ctx,'party-a',t,false);
    await atomic(()=>applyClaim(tx,ctx,current,-n,'reverse-a',date,original));
    expect(currency==='IQD'?h.state.suppliers[0].balanceIQD:h.state.suppliers[0].balanceUSD).toBe(currency==='IQD'?100:total);
    expect(h.state.financial_reversals).toHaveLength(1);expect(h.state.financial_reversals[0].sourceId).toBe(paymentId);
    expect(JSON.parse(h.state.financial_reversals[0].reason).purchaseId).toBe('p1');
    await expect(verifyOriginal(tx,ctx,original,{storeId:'store-a',id:'setoff-a',currency,effectiveDate:date})).rejects.toMatchObject({code:'CONFLICT'});
    expect(h.writes).not.toEqual(expect.arrayContaining(['cash_register_transactions','journal_entries','expenses']));
  });
  it('fully settles an invoice then reverses zero supplier remainder',async()=>{
    const c=await loadClaim(tx,ctx,'party-a',target({amount:'100'})),paymentId=await applyClaim(tx,ctx,c,100n,'s',date);
    expect(h.state.suppliers[0].balanceIQD).toBe(0);
    const leg={sourceType:'supplier',sourceId:'supplier-a',currency:'IQD',amount:'100',paymentId,settlementId:'s'};
    const after=await loadClaim(tx,ctx,'party-a',target(),false);await applyClaim(tx,ctx,after,-100n,'r',date,leg);
    expect(h.state.suppliers[0].balanceIQD).toBe(100);
  });
  it('ambiguous multiple invoices reject, explicit original invoice is accepted without FIFO',async()=>{
    h.state.supplier_purchases.push(purchase({id:'p2'}));h.state.suppliers[0].balanceIQD=200;
    await expect(loadClaim(tx,ctx,'party-a',target({expectedRemaining:'200'}))).rejects.toMatchObject({code:'CONFLICT'});expect(h.writes).toEqual([]);
    const c=await loadClaim(tx,ctx,'party-a',target({expectedRemaining:'200',purchaseId:'p2'}));await applyClaim(tx,ctx,c,40n,'s',date);
    expect(JSON.parse(h.state.supplier_payments[0].notes).purchaseId).toBe('p2');
  });
  it.each(['missing invoice','changed invoice','duplicate link','cash effect','wrong currency','general payment'])('rejects %s on recovered reversal before writes',async(kind)=>{
    const c=await loadClaim(tx,ctx,'party-a',target()),paymentId=await applyClaim(tx,ctx,c,40n,'s',date);
    const p=h.state.supplier_payments[0],audit=JSON.parse(p.notes);
    if(kind==='missing invoice')delete audit.purchaseId;if(kind==='changed invoice')audit.purchaseId='p2';p.notes=JSON.stringify(audit);
    if(kind==='duplicate link')h.state.audit_log.push({...h.state.audit_log[0],id:'duplicate'});
    if(kind==='cash effect')p.cashTransactionId='cash';if(kind==='wrong currency')p.paymentCurrency='USD';
    if(kind==='general payment')h.state.supplier_payments.push({...p,id:'general',notes:'{}',amountOriginal:'1'});
    h.writes=[];await expect(verifyOriginal(tx,ctx,{storeId:'store-a',sourceType:'supplier',sourceId:'supplier-a',currency:'IQD',amount:'40',paymentId,settlementId:'s'},{storeId:'store-a',id:'s',currency:'IQD',effectiveDate:date})).rejects.toBeDefined();expect(h.writes).toEqual([]);
  });
  it('attribution insert failure rolls back payment and balance in caller transaction',async()=>{
    const c=await loadClaim(tx,ctx,'party-a',target()),before=structuredClone(h.state);h.failInsert='audit_log';await expect(atomic(()=>applyClaim(tx,ctx,c,40n,'s',date))).rejects.toThrow('injected');expect(h.state).toEqual(before);
  });
  it('loads native return and credit allocation effects before settlement, then keeps their reversals dated',async()=>{
    h.state.xm_v2_preturn_documents=[{id:'return',storeId:'store-a',supplierId:'supplier-a',purchaseId:'p1',currency:'IQD',status:'posted',effectiveDate:date,supplierUnits:'50',reduceUnits:'20',refundUnits:'0',futureUnits:'30'}];
    h.state.xm_v2_preturn_credits=[{id:'credit',storeId:'store-a',supplierId:'supplier-a',documentId:'return',currency:'IQD',status:'active',totalUnits:'30',allocatedUnits:'10'}];
    h.state.xm_v2_preturn_allocations=[{id:'allocation',storeId:'store-a',creditId:'credit',purchaseId:'p1',units:'10',effectiveDate:date}];
    h.state.suppliers[0].balanceIQD=70;
    const c=await loadClaim(tx,ctx,'party-a',target({expectedRemaining:'70'}));expect(c.row.supplierInvoice.remaining).toBe(70n);
    const paymentId=await applyClaim(tx,ctx,c,40n,'s',date);expect(h.state.suppliers[0].balanceIQD).toBe(30);
    const leg={sourceType:'supplier',sourceId:'supplier-a',currency:'IQD',amount:'40',paymentId,settlementId:'s'};
    const recovered=JSON.parse(JSON.stringify(h.state));h.state=recovered;
    const current=await loadClaim(tx,ctx,'party-a',target(),false);await applyClaim(tx,ctx,current,-40n,'r',date,leg);expect(h.state.suppliers[0].balanceIQD).toBe(70);
    Object.assign(h.state.xm_v2_preturn_allocations[0],{reversalId:'allocation-reverse',reversalDate:date});h.state.xm_v2_preturn_credits[0].allocatedUnits='0';
    Object.assign(h.state.xm_v2_preturn_documents[0],{status:'reversed',reversalId:'return-reverse',reversalDate:date});h.state.xm_v2_preturn_credits[0].status='reversed';h.state.suppliers[0].balanceIQD=100;
    expect((await loadClaim(tx,ctx,'party-a',target())).row.supplierInvoice.remaining).toBe(100n);
  });
  it('rejects missing return credit origin and mismatched allocated remainder',async()=>{
    h.state.xm_v2_preturn_documents=[{id:'return',storeId:'store-a',supplierId:'supplier-a',purchaseId:'p1',currency:'IQD',status:'posted',effectiveDate:date,supplierUnits:'30',reduceUnits:'0',refundUnits:'0',futureUnits:'30'}];
    await expect(loadClaim(tx,ctx,'party-a',target())).rejects.toMatchObject({code:'CONFLICT'});
    h.state.xm_v2_preturn_credits=[{id:'credit',storeId:'store-a',supplierId:'supplier-a',documentId:'return',currency:'IQD',status:'active',totalUnits:'30',allocatedUnits:'10'}];
    await expect(loadClaim(tx,ctx,'party-a',target())).rejects.toMatchObject({code:'CONFLICT'});expect(h.writes).toEqual([]);
  });
  it('missing zero balance is not accepted as an available supplier source',async()=>{
    h.state.suppliers[0].balanceIQD=null;h.state.supplier_purchases=[];
    await expect(loadClaim(tx,ctx,'party-a',target(),false)).rejects.toMatchObject({code:'CONFLICT'});expect(h.writes).toEqual([]);
  });
  it('refuses backdated allocation against a later exact purchase-payment proof',async()=>{
    h.state.supplier_purchases[0].purchaseDate='2026-12-20';
    h.state.supplier_payments=[{id:'later',storeId:'store-a',supplierId:'supplier-a',paymentCurrency:'IQD',amountOriginal:'20',paymentDate:date}];
    h.state.purchase_payment_terms=[{id:'terms',storeId:'store-a',sourceType:'supplier',purchaseId:'p1',currency:'IQD',paidNow:'20',supplierPaymentId:'later'}];
    h.state.suppliers[0].balanceIQD=80;
    const c=await loadClaim(tx,ctx,'party-a',target({expectedRemaining:'80'}));
    await expect(applyClaim(tx,ctx,c,40n,'s','2026-12-23')).rejects.toMatchObject({code:'CONFLICT'});expect(h.writes).toEqual([]);
  });
  it.each(['stale','unavailable','foreign','currency','permission'])('rejects %s supplier target with no business writes',async(kind)=>{
    if(kind==='unavailable')h.state.suppliers[0].balanceIQD=null;if(kind==='foreign')h.state.supplier_purchases[0].storeId='store-b';if(kind==='currency')h.state.supplier_purchases[0].purchaseCurrency='XYZ';if(kind==='permission')h.rights.delete('purchasesView');
    await expect(loadClaim(tx,ctx,'party-a',target({expectedRemaining:kind==='stale'?'101':'100'}))).rejects.toBeDefined();expect(h.writes).toEqual([]);
  });
});
describe('net commercial source proof and currency isolation',()=>{
  it('combines supplier discount/shipping/return/allocated credit once and ignores third-party freight',()=>{
    const p=purchase({priceOriginal:'1000',priceIQD:1000});
    const common={basis:'value' as const,evidenceRef:'test evidence',partyName:'test party',treatment:'capitalize' as const};
    const result=calculateFreight('supplier-a','store-a','IQD',[{purchaseId:'p1',inventoryId:'i',quantity:1,productUnits:1000n}],[
      {...common,id:'discount',kind:'supplier-discount',amount:'50',payeeKind:'supplier',partyId:'supplier-a'},
      {...common,id:'own-shipping',kind:'shipping',amount:'100',payeeKind:'supplier',partyId:'supplier-a'},
      {...common,id:'third-shipping',kind:'shipping',amount:'90',payeeKind:'third-party',partyId:'carrier'}
    ],'test source');
    const docs=[{id:'f',storeId:'store-a',supplierId:'supplier-a',currency:'IQD',kind:'post',sourceRef:'test source',effectiveDate:date,payload:JSON.stringify(result)}];
    const liabilities=result.liabilities.map((l,i)=>({...l,id:'l'+i,storeId:'store-a',documentId:'f',currency:'IQD',effectiveDate:date,evidenceRef:'test evidence'}));
    const returns=[{id:'ret',storeId:'store-a',supplierId:'supplier-a',purchaseId:'p1',currency:'IQD',status:'posted',effectiveDate:date,supplierUnits:'200',reduceUnits:'100',refundUnits:'50',futureUnits:'50'}];
    const commercial=advanceCommercialAdjustments('store-a','supplier-a',[p],docs,liabilities,returns,[{id:'a',creditDocumentId:'ret',storeId:'store-a',purchaseId:'p1',currency:'IQD',units:'20',effectiveDate:date}]);
    const s=supplierSettlementState('store-a','supplier-a','IQD',history({purchases:[p],commercial}));
    expect(s.balance).toBe(930n);expect(s.invoices[0].remaining).toBe(930n);expect(selectSupplierInvoice(s,930n).purchaseId).toBe('p1');
    expect(supplierSettlementState('store-a','supplier-a','USD',history({purchases:[p],commercial})).balance).toBe(0n);
  });
  it('partial purchase payment and supplier advance are attributed exactly once',()=>{
    const p={id:'paid-now',storeId:'store-a',supplierId:'supplier-a',paymentCurrency:'IQD',amountOriginal:'20',paymentDate:date};
    const a={id:'advance-payment',storeId:'store-a',supplierId:'supplier-a',paymentCurrency:'IQD',amountOriginal:'30',paymentDate:date,paymentMethod:'party_allocation',reference:'event'};
    const s=supplierSettlementState('store-a','supplier-a','IQD',history({payments:[p,a],terms:[{id:'t',storeId:'store-a',purchaseId:'p1',sourceType:'supplier',currency:'IQD',paidNow:'20',supplierPaymentId:'paid-now'}],advanceLinks:[{id:'l',storeId:'store-a',supplierId:'supplier-a',purchaseId:'p1',fundId:'fund',eventId:'event',paymentId:a.id,currency:'IQD',amount:'30'}],advanceEvents:[{id:'event',storeId:'store-a',supplierId:'supplier-a',fundId:'fund',kind:'allocation',currency:'IQD',amount:'30',effectiveDate:date}]}));
    expect(s.invoices[0]).toMatchObject({total:100n,paid:50n,remaining:50n});expect(s.balance).toBe(50n);expect(s.ambiguous).toEqual([]);
  });
  it('a general historical payment never fabricates an invoice allocation',()=>{
    const s=supplierSettlementState('store-a','supplier-a','IQD',history({payments:[{id:'general',storeId:'store-a',supplierId:'supplier-a',paymentCurrency:'IQD',amountOriginal:'20',paymentDate:date}]}));
    expect(s.balance).toBe(80n);expect(s.invoices[0].remaining).toBe(100n);expect(()=>selectSupplierInvoice(s,40n)).toThrow('غير منسوبة');
  });
  it('duplicate payment reversals cannot manufacture an available invoice amount',()=>{
    const p={id:'pay',storeId:'store-a',supplierId:'supplier-a',paymentCurrency:'USD',amountOriginal:'0.10',paymentDate:date};
    const r={id:'r',storeId:'store-a',sourceType:'supplier_payment',sourceId:'pay',reversalDate:date,amountIQD:0,amountUSD:'0.10'};
    expect(()=>supplierSettlementState('store-a','supplier-a','USD',history({purchases:[purchase({purchaseCurrency:'USD',priceOriginal:'0.30'})],payments:[p],reversals:[r,{...r,id:'r2'}]}))).toThrow('أكثر من عكس');
  });
  it('purchase terms and restored allocation audit cannot attribute the same paid unit twice',()=>{
    const p={id:'pay',storeId:'store-a',supplierId:'supplier-a',paymentCurrency:'IQD',amountOriginal:'20',paymentDate:date};
    expect(()=>supplierSettlementState('store-a','supplier-a','IQD',history({payments:[p],terms:[{id:'t',storeId:'store-a',sourceType:'supplier',purchaseId:'p1',currency:'IQD',paidNow:'20',supplierPaymentId:'pay'}],links:[{storeId:'store-a',supplierId:'supplier-a',paymentId:'pay',purchaseId:'p1',currency:'IQD',units:'20',effectiveDate:date}]}))).toThrow('تكررت');
  });
});
describe('unified supplier supplemental SQL is capability-scoped and evidence-only',()=>{
  const scope:any={storeId:'store-a',partyId:'party-a',supplier:'supplier-a',can:{supplier:true}};
  it('OFF keeps original four branches and never queries optional tables',()=>{
    vi.stubEnv('XM_V2_DEVELOPMENT_GRANTS','{}');const queries=sup(scope).map(q=>dialect.sqlToQuery(q));expect(queries).toHaveLength(4);expect(queries.map(q=>q.sql).join(' ')).not.toContain('xm_v2_');
  });
  it('return reductions and allocation reversals feed one balance; independent future credit does not',()=>{
    const queries=sup(scope).map(q=>dialect.sqlToQuery(q)),balance=queries.at(-1)!;
    expect(balance.sql.includes('d.reduce_units')).toBe(true);expect(balance.sql.includes('al.units')).toBe(true);expect(balance.sql.includes('fl.amount_units')).toBe(true);expect(balance.params).toContain('$.amountUnits');
    expect(balance.sql.match(/FROM suppliers s/g)).toHaveLength(1);
    const evidence=queries.slice(3,-1);expect(evidence.length).toBeGreaterThan(4);
    for(const q of evidence){expect(q.sql).toContain('NULL AS remaining,NULL AS side');expect(q.params).toContain('store-a');expect(q.params).toContain('supplier-a');expect(q.sql).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/);}
    const reductions=evidence.filter(q=>q.sql.startsWith("SELECT CONCAT('supplier-return:',d.id) AS eventKey"));expect(reductions).toHaveLength(1);expect(reductions[0].sql).toContain('-CAST(d.reduce_units');
    expect(balance.sql).not.toMatch(/SUM\([^)]*(future_units|total_units)/);
  });
});
