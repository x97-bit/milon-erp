import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MySqlDialect } from 'drizzle-orm/mysql-core';
const h=vi.hoisted(()=>({rights:new Set<string>(),links:[] as any[],totals:[] as any[],lines:[] as any[],seller:[] as any[],queries:[] as any[],writes:[] as any[]}));
vi.mock('./trpc',async()=>{const {initTRPC}=await import('@trpc/server');const t=initTRPC.context<any>().create();return {router:t.router,protectedProcedure:t.procedure,middleware:t.middleware};});
vi.mock('./permissionMiddleware',async()=>{const {TRPCError}=await import('@trpc/server');return {userHasPermission:async(_:any,k:string)=>h.rights.has(k),requirePermission:(k:string)=>async({next}:any)=>{if(!h.rights.has(k))throw new TRPCError({code:'FORBIDDEN'});return next();}};});
vi.mock('./partyAccess',()=>({requireParty:async(_:any,ctx:any,key:string)=>{if(ctx.user.storeId!=='store-a'||!['party:person','customer:customer-person','supplier:supplier-person'].includes(key))throw Object.assign(Error('unavailable'),{code:'FORBIDDEN'});return {storeId:'store-a',name:'One Party'};}}));
vi.mock('./storeFinanceLock',()=>({lockStoreFinance:async()=>{}}));
vi.mock('./accountingPeriodGuard',()=>({isCanonicalBusinessDate:(s:string)=>/^\d{4}-\d{2}-\d{2}$/.test(s),assertAccountingPeriodOpen:async()=>{}}));
vi.mock('./auth',()=>({logAuditEvent:async()=>{}}));
vi.mock('./notificationRouter',()=>({createStoreNotification:async()=>{}}));
vi.mock('./db',async()=>({schema:await import('../drizzle/schema'),db:{transaction:async(run:any)=>run(tx)},queryCache:{},CACHE_TTL:{}}));
const dialect=new MySqlDialect(),tx:any={execute:async(q:any)=>{
  const compiled=dialect.sqlToQuery(q);h.queries.push(compiled);
  if(compiled.sql.startsWith('SELECT role,source_key'))return [h.links];
  if(compiled.sql.startsWith('SELECT DISTINCT l.source_type'))return [[]];
  if(compiled.sql.startsWith('SELECT id,maintenance_type'))return [[]];
  if(compiled.sql.startsWith('WITH raw_events'))return [h.totals];
  if(compiled.sql.startsWith('SELECT e.*'))return [h.lines];
  if(compiled.sql.startsWith('SELECT cp.id'))return [h.seller];
  throw Error('Unhandled synthetic query '+compiled.sql.slice(0,70));
},insert:()=>({values:async(v:any)=>h.writes.push(v)}),update:()=>({set:()=>({where:async()=>h.writes.push('update')})})};
import { v2partyRouter } from './v2partyRouter';
const ctx:any={user:{storeId:'store-a',userId:'owner',role:'store_admin'},req:{},res:{}},selected={partyId:'person',optedIn:true as const};
beforeEach(()=>{
  h.rights=new Set(['accountingView','accountingManage','debtsView','debtsManage','installmentsView','installmentsManage','maintenanceView','maintenancePrice','salesView','suppliersView','suppliersManage','purchasesView','salesAdd']);
  h.links=[{role:'customer',source_key:'customer:customer-person'}];
  h.totals=[{currency:'IQD',receivable:'80000',payable:'100000',unallocatedIn:'50000',unallocatedOut:'0',incomplete:0}];
  h.lines=[{eventKey:'debt:seller-debt',section:'debt',sourceId:'seller-debt',ref:'seller-debt',currency:'IQD',remaining:'100000',side:'payable',copies:1,incomplete:0,financialSourceType:'debt',financialSourceId:'seller-debt',sellerDocumentId:'cpur-original'}];
  h.seller=[{id:'cpur-original',purchaseId:'purchase-original',debtId:'seller-debt',debtTransactionId:'original-transaction',currency:'IQD'}];h.queries=[];h.writes=[];
  vi.stubEnv('XM_V2_DEVELOPMENT_GRANTS','{"store-a":["party"]}');vi.stubEnv('MILON_CUSTOMER_WORKFLOW_ENABLED','1');
});
describe('V6 A active Party API (synthetic transaction, no database)',()=>{
  it('active statement returns both nets and exact original IDs, without financial writes',async()=>{
    const d=await v2partyRouter.createCaller(ctx).statement(selected);
    expect(d.totals[0]).toMatchObject({claimNet:'-20000',economicNet:'-70000',unallocatedIn:'50000',economicPayable:'150000',positionComplete:true});expect(d.positionComplete).toBe(true);
    expect(d.items[0]).toMatchObject({financialSourceType:'debt',financialSourceId:'seller-debt',sellerDocumentId:'cpur-original'});expect(d.noAutomaticOffset).toBe(true);expect(h.writes).toEqual([]);
  });
  it('allocation display keeps economic position consistent while claims and advances each fall 40000',async()=>{
    const api=v2partyRouter.createCaller(ctx),before=await api.statement(selected);
    Object.assign(h.totals[0],{receivable:'40000',unallocatedIn:'10000'});const after=await api.statement(selected);
    expect(after.totals[0].claimNet).toBe('-60000');expect(after.totals[0].economicNet).toBe(before.totals[0].economicNet);expect(h.writes).toEqual([]);
  });
  it('supplier-linked Party clearly withholds unavailable advance economic net and rejects full export',async()=>{
    h.links.push({role:'supplier',source_key:'supplier:supplier-person'});const api=v2partyRouter.createCaller(ctx),d=await api.statement(selected);
    expect(d.incomplete).toBe(true);expect(d.positionComplete).toBe(false);expect(d.supplierAdvancesAvailable).toBe(false);expect(d.missingSources).toContain('supplier_advances');expect(d.totals[0].economicNet).toBeNull();
    await expect(api.statement({...selected,fullExport:true})).rejects.toMatchObject({code:'CONFLICT'});expect(h.writes).toEqual([]);
  });
  it('permission-restricted and role-filtered positions cannot claim whole Party economic completeness',async()=>{
    h.rights.delete('installmentsView');const d=await v2partyRouter.createCaller(ctx).statement(selected);expect(d.restricted).toBe(true);expect(d.positionComplete).toBe(false);expect(d.totals[0].economicNet).toBeNull();
    h.rights.add('installmentsView');const filtered=await v2partyRouter.createCaller(ctx).statement({...selected,role:'customer'});expect(filtered.missingSources).toContain('role_filter');expect(filtered.totals[0].economicNet).toBeNull();
  });
  it('full export uses a single complete authorized read and preserves references, no page concatenation',async()=>{
    h.lines=Array.from({length:51},(_,i)=>({...h.lines[0],eventKey:'native:'+i}));const d=await v2partyRouter.createCaller(ctx).statement({...selected,fullExport:true});
    expect(d.items).toHaveLength(51);expect(d.hasMore).toBe(false);expect(d.fullExport).toBe(true);expect(d.totals[0].economicNet).toBe('-70000');expect(h.writes).toEqual([]);
  });
  it.each(['duplicate','line incomplete','total incomplete','overflow'])('full export rejects %s evidence',async kind=>{
    if(kind==='duplicate')h.lines[0].copies=2;if(kind==='line incomplete')h.lines[0].incomplete=1;if(kind==='total incomplete')h.totals[0].incomplete=1;if(kind==='overflow')h.lines=Array.from({length:10001},()=>h.lines[0]);
    await expect(v2partyRouter.createCaller(ctx).statement({...selected,fullExport:true})).rejects.toMatchObject({code:'CONFLICT'});expect(h.writes).toEqual([]);
  });
  it('seller endpoint exposes exact IDs only after purchasesView and same-store transaction/owner SQL proof',async()=>{
    const d=await v2partyRouter.createCaller(ctx).sellerDocument({...selected,documentId:'cpur-original',currency:'IQD'});
    expect(d).toMatchObject({id:'cpur-original',purchaseId:'purchase-original',debtTransactionId:'original-transaction',noCashWrite:true});
    const q=h.queries.find(q=>q.sql.startsWith('SELECT cp.id'));expect(q.params).toContain('store-a');expect(q.params).toContain('person');expect(q.params).toContain('cpur-original');
    expect(q.sql).toContain('BINARY t.id=BINARY cp.debt_transaction_id');expect(q.sql).toContain('foreign_owner');expect(q.sql).toContain('store_customers');expect(q.sql).toContain('BINARY d.notes=BINARY');expect(q.sql).toContain('BINARY t.notes=BINARY');expect(q.sql).not.toContain('seller_phone');expect(q.sql).not.toContain('seller_name');expect(h.writes).toEqual([]);
  });
  it.each(['purchasesView','debtsView','accountingView'])('seller original navigation refuses revoked %s before document read',async permission=>{
    h.rights.delete(permission);await expect(v2partyRouter.createCaller(ctx).sellerDocument({...selected,documentId:'cpur-original',currency:'IQD'})).rejects.toMatchObject({code:'FORBIDDEN'});
    expect(h.queries.some(q=>q.sql.startsWith('SELECT cp.id'))).toBe(false);expect(h.writes).toEqual([]);
  });
  it.each(['missing or foreign proof','ambiguous documents'])('seller endpoint refuses %s instead of guessing by name',async kind=>{
    h.seller=kind==='ambiguous documents'?[h.seller[0],h.seller[0]]:[];await expect(v2partyRouter.createCaller(ctx).sellerDocument({...selected,documentId:'cpur-original',currency:'IQD'})).rejects.toMatchObject({code:'CONFLICT'});expect(h.writes).toEqual([]);
  });
  it('feature gate and store isolation still reject before any seller document read',async()=>{
    vi.stubEnv('XM_V2_DEVELOPMENT_GRANTS','{}');await expect(v2partyRouter.createCaller(ctx).sellerDocument({...selected,documentId:'cpur-original',currency:'IQD'})).rejects.toBeDefined();expect(h.queries).toEqual([]);
    vi.stubEnv('XM_V2_DEVELOPMENT_GRANTS','{"store-a":["party"],"store-b":["party"]}');await expect(v2partyRouter.createCaller({...ctx,user:{...ctx.user,storeId:'store-b'}}).sellerDocument({...selected,documentId:'cpur-original',currency:'IQD'})).rejects.toBeDefined();expect(h.writes).toEqual([]);
  });
});
