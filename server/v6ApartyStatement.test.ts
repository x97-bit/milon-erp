import { describe, expect, it, vi } from 'vitest';
import { MySqlDialect } from 'drizzle-orm/mysql-core';
vi.mock('./db',async()=>({schema:await import('../drizzle/schema'),db:{},queryCache:{},CACHE_TTL:{}}));
vi.mock('./auth',()=>({logAuditEvent:async()=>{}}));
vi.mock('./notificationRouter',()=>({createStoreNotification:async()=>{}}));
import { partyEconomicPosition, v6APartyStatementSQL } from './v6ApartyStatement';
import { planPartyOffset } from './v5partyDocuments';
import { applyClaim, planAllocation, planSetoff, verifyOriginal, type Claim } from './v2partyService';
const context={role:'all' as const,restricted:false,supplierLinked:false,incomplete:false};
const total=(receivable='80000',payable='100000',unallocatedIn='50000',unallocatedOut='0',currency='IQD')=>({currency,receivable,payable,unallocatedIn,unallocatedOut,incomplete:0});
const c=(sourceType:Claim['sourceType'],sourceId:string,side:Claim['side'],remaining=100000n,currency:Claim['currency']='IQD'):Claim=>({sourceType,sourceId,side,currency,remaining,paid:0n,total:remaining,row:{status:'active',technicianType:sourceType==='technician_internal'?'internal':'external',beneficiaryId:'person'}});
describe('V6 A claim and economic position, exact and independent',()=>{
  it('scenario A: 20000 claim payable and 70000 economic payable before allocation',()=>{
    const r=partyEconomicPosition([total()],context);
    expect(r.positionComplete).toBe(true);expect(r.missingSources).toEqual([]);
    expect(r.totals[0]).toMatchObject({claimNet:'-20000',economicNet:'-70000',economicReceivable:'80000',economicPayable:'150000',unallocatedIn:'50000'});
  });
  it('allocating 40000 changes claims and advance once; economic net remains 70000 payable; reversal restores both',()=>{
    const advance={direction:'in',currency:'IQD' as const,remaining:50000n},claim=c('debt','sale','receivable',60000n);
    const allocated=planAllocation(advance,[{claim,amount:40000n}]);expect(allocated).toBe(40000n);
    const before=partyEconomicPosition([total()],context),after=partyEconomicPosition([total('40000','100000','10000')],context);
    expect(after.totals[0]).toMatchObject({claimNet:'-60000',economicNet:'-70000',unallocatedIn:'10000'});
    expect(after.totals[0].economicNet).toBe(before.totals[0].economicNet);
    expect(partyEconomicPosition([total()],context)).toEqual(before);
  });
  it('USD cents and IQD stay isolated, including paid advances and large aggregate balances',()=>{
    const r=partyEconomicPosition([total(),total('0.30','0.10','0.20','0.05','USD')],context);
    expect(r.totals[1]).toMatchObject({claimNet:'0.20',economicNet:'0.05'});
    expect(r.totals[0].economicNet).toBe('-70000');
    expect(partyEconomicPosition([total('9007199254740993','0','1')],context).totals[0].economicNet).toBe('9007199254740992');
  });
  it.each(['supplier','restricted','filtered','evidence'])('withholds authoritative economic net when %s is incomplete',kind=>{
    const r=partyEconomicPosition([total()],{...context,supplierLinked:kind==='supplier',restricted:kind==='restricted',role:kind==='filtered'?'customer':'all',incomplete:kind==='evidence'});
    expect(r.positionComplete).toBe(false);expect(r.totals[0]).toMatchObject({economicNet:null,observedEconomicNet:'-70000',positionComplete:false});
    expect(r.missingSources).toContain(kind==='supplier'?'supplier_advances':kind==='restricted'?'permissions':kind==='filtered'?'role_filter':'source_evidence');
  });
  it('unknown currency, duplicate currency, malformed balances and fractional IQD never become valid positions',()=>{
    expect(partyEconomicPosition([total('1','0','0','0','EUR')],context).missingSources).toContain('source_evidence');
    expect(()=>partyEconomicPosition([total(),total()],context)).toThrow();
    for(const v of ['-1','1e5','NaN','1.001','0.01'])expect(()=>partyEconomicPosition([total(v)],context)).toThrow();
  });
  it('includes only available funds per currency once and never nets them against outstanding claims',()=>{
    const result=partyEconomicPosition([total('80000','100000','50000','3000')],{...context,supplierLinked:true,supplierFunds:{IQD:'12000',USD:'15.13'}});
    expect(result.totals[0]).toMatchObject({claimNet:'-20000',economicNet:'-55000',unallocatedOut:'15000',supplierPaid:'12000'});
    expect(result.totals[1]).toMatchObject({claimNet:'0.00',economicNet:'15.13'});
  });
  it('empty positions return explicit exact zero per requested currency',()=>{
    expect(partyEconomicPosition([],{...context,currency:'USD'}).totals).toEqual([expect.objectContaining({currency:'USD',claimNet:'0.00',economicNet:'0.00'})]);
  });
});
describe('V6 A explicit cross-role offset and noncash effects',()=>{
  const items=()=>[
    {claim:c('debt','device-seller','payable'),amount:30000n},
    {claim:c('supplier','supplier-person','payable'),amount:20000n},
    {claim:c('technician_external','repair-work','payable'),amount:10000n},
    {claim:c('debt','customer-sale','receivable'),amount:40000n},
    {claim:c('installment','customer-contract','receivable'),amount:20000n},
  ];
  it('balances five independently identified roles without changing history during planning',()=>{
    const a=items(),before=structuredClone(a);expect(planPartyOffset(a)).toBe(60000n);expect(a).toEqual(before);
  });
  it.each(['duplicate','currency','amount','side','unknown currency','unknown source'])('rejects %s rather than silently combining financial sources',kind=>{
    const a=items();if(kind==='duplicate')a.push(a[0]);if(kind==='currency')a[0].claim.currency='USD';if(kind==='amount')a[0].amount=100001n;if(kind==='side')a[0].claim.side='unknown' as any;if(kind==='unknown currency')for(const t of a)t.claim.currency='EUR' as any;if(kind==='unknown source')a[0].claim.sourceType='purchase' as any;
    expect(()=>planPartyOffset(a)).toThrow();
  });
  it('pair offset refuses the same claim, mixed currencies and unsupported currency',()=>{
    const r=c('debt','same','receivable'),p=c('debt','same','payable');expect(()=>planSetoff(r,p,1n,1n)).toThrow();
    expect(()=>planSetoff(r,c('supplier','supplier','payable',100n,'USD'),1n,1n)).toThrow();
    expect(()=>planSetoff({...r,currency:'EUR' as any},{...p,sourceId:'different',currency:'EUR' as any},1n,1n)).toThrow();
  });
  it('allocation refuses unknown direction, excessive consumption, supplier invoice claims and wrong side',()=>{
    expect(()=>planAllocation({direction:'invalid',currency:'IQD',remaining:10n},[{claim:c('debt','payable','payable'),amount:1n}])).toThrow();
    expect(()=>planAllocation({direction:'in',currency:'IQD',remaining:10n},[{claim:c('debt','sale','receivable'),amount:11n}])).toThrow();
    expect(()=>planAllocation({direction:'out',currency:'IQD',remaining:10n},[{claim:c('supplier','supplier','payable'),amount:1n}])).toThrow();
  });
  it('actual source payment adapters retain source IDs and reversal references without duplicate cash or income/expense',async()=>{
    const writes:any[]=[];const tx:any={insert:(t:any)=>({values:async(value:any)=>writes.push({table:t[Symbol.for('drizzle:Name')],value})}),update:(t:any)=>({set:(value:any)=>({where:async()=>writes.push({table:t[Symbol.for('drizzle:Name')],value})})})};
    const ctx:any={user:{storeId:'store-a',userId:'owner'}},sources=[c('debt','customer-sale','receivable'),c('supplier','supplier-person','payable'),c('technician_external','repair-work','payable')];
    tx.select=()=>({from:(t:any)=>({where:()=>({limit:()=>({for:async()=>writes.filter(w=>w.table===t[Symbol.for('drizzle:Name')]).map(w=>w.value)})})})});
    for(const claim of sources){
      const invoice={purchaseId:'invoice',boundary:'2026-12-23',remaining:100000n,paid:0n};
      if(claim.sourceType==='supplier')claim.row.supplierSettlementState={invoices:[invoice],ambiguous:[],balance:100000n};
      const id=await applyClaim(tx,ctx,claim,10000n,'offset','2026-12-24');
      if(claim.sourceType==='supplier'){
        const proof=JSON.parse(writes.find(w=>w.table==='audit_log').value.details);
        expect(proof.purchaseId).toBe('invoice');
        claim.row.supplierSettlementState={invoices:[{...invoice,remaining:90000n,paid:10000n}],ambiguous:[],balance:90000n};
        claim.row.supplierSettlementLinks=[proof];
      }
      await applyClaim(tx,ctx,{...claim,remaining:90000n,paid:10000n},-10000n,'reversal','2026-12-24',{paymentId:id,sourceId:claim.sourceId,currency:claim.currency,amount:'10000',settlementId:'offset'} as any);
    }
    expect(writes.some(w=>['cash_register_transactions','journal_entries','expenses','sales'].includes(w.table))).toBe(false);
    const payments=writes.filter(w=>w.table==='debt_payments');expect(payments.map(w=>w.value.amount)).toEqual(['10000','-10000']);
    expect(JSON.parse(payments[1].value.notes)).toMatchObject({originalPaymentId:payments[0].value.id,settlementId:'reversal',cashEffect:'0'});
    expect(writes.find(w=>w.table==='supplier_payments').value).toMatchObject({supplierId:'supplier-person',paymentMethod:'party_allocation',reference:'offset'});
    expect(writes.find(w=>w.table==='financial_reversals').value).toMatchObject({sourceType:'supplier_payment',amountIQD:10000});
    expect(writes.filter(w=>w.table==='maintenance_events').map(w=>w.value.eventType)).toEqual(['technician_payment','technician_payment_reversal']);
  });
  it.each(['foreign leg','foreign settlement','currency','parent','amount'])('reversal refuses %s before consulting the source or writing',async kind=>{
    const tx:any={select:vi.fn()},ctx:any={user:{storeId:'store-a'}},source:any={id:'offset',storeId:'store-a',currency:'IQD'},leg:any={storeId:'store-a',settlementId:'offset',currency:'IQD',amount:'1'};
    if(kind==='foreign leg')leg.storeId='store-b';if(kind==='foreign settlement')source.storeId='store-b';if(kind==='currency')leg.currency='USD';if(kind==='parent')leg.settlementId='different';if(kind==='amount')leg.amount='-1';
    await expect(verifyOriginal(tx,ctx,leg,source)).rejects.toMatchObject({code:'CONFLICT'});expect(tx.select).not.toHaveBeenCalled();
  });
});
describe('V6 A statement SQL preserves evidence and exact original navigation',()=>{
  const dialect=new MySqlDialect(),scope:any={storeId:'store-a',partyId:'person',customer:'customer-person',supplier:'supplier-person',delivery:'courier-person',can:{debt:true,installment:true,sale:true,maintenance:true,supplier:true,delivery:true,voucher:true}};
  it('keeps existing totals, document references, advances and deterministic bounded pagination',()=>{
    const q=v6APartyStatementSQL(scope,{role:'all',offset:50}),totals=dialect.sqlToQuery(q.totals),lines=dialect.sqlToQuery(q.lines);
    expect(totals.sql).toContain("section<>'advance'");expect(totals.sql).toContain("section='advance'");expect(totals.sql).toContain('unallocatedIn');
    expect(lines.sql).toContain('LIMIT 51 OFFSET');expect(lines.sql).toContain('ORDER BY e.eventDate DESC,e.eventKey DESC');
    expect(lines.sql).toContain('financialSourceId');expect(lines.sql).toContain('t.debt_id');expect(lines.sql).toContain('t.installment_id');expect(lines.params).toContain('store-a');
    expect(lines.sql).not.toContain('customer_purchases');
  });
  it('seller source projection is permission-controlled and tied to exact native debt movement, never phone/name',()=>{
    const q=dialect.sqlToQuery(v6APartyStatementSQL(scope,{role:'all',offset:0},[],true).lines);
    expect(q.sql).toContain('sellerDocumentId');expect(q.sql).toContain('BINARY t.id=BINARY cp.debt_transaction_id');expect(q.sql).toContain('BINARY cp.debt_id=BINARY e.financialSourceId');expect(q.sql).toContain('cp.store_id=?');expect(q.sql).toContain("d.direction='payable'");expect(q.sql).not.toContain('seller_phone');expect(q.sql).not.toContain('seller_name');
  });
});
