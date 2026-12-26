import { beforeEach, describe, it, expect, vi } from 'vitest';
const h=vi.hoisted(()=>({transactions:0}));
vi.mock('./db',()=>({db:{transaction:async()=>{h.transactions++;throw Error('Unexpected database access');}},schema:{}}));
vi.mock('./trpc',async()=>{
 const {initTRPC,TRPCError}=await import('@trpc/server'); const t=initTRPC.context<any>().create();
 return {router:t.router,middleware:t.middleware,protectedProcedure:t.procedure.use(({ctx,next})=>{if(!ctx.user)throw new TRPCError({code:'UNAUTHORIZED'});return next({ctx});})};
});
vi.mock('./permissionMiddleware',async()=>{
 const {middleware}=await import('./trpc');const {TRPCError}=await import('@trpc/server');
 return {requirePermission:()=>middleware(({ctx,next}:any)=>{if(ctx.user.role!=='store_admin')throw new TRPCError({code:'FORBIDDEN'});return next({ctx});})};
});
vi.mock('./financePostingService',()=>({getActiveSession:vi.fn(),getLiveTillBalance:vi.fn(),requireCashTransaction:vi.fn(),addJournalEntry:vi.fn()}));
vi.mock('./purchasePaymentTerms',()=>({loadPurchaseTermsState:vi.fn()}));
vi.mock('./rem24inventoryPosting',()=>({postInventoryMovement:vi.fn()}));
const {v2preturnRouter,calculatePreturn,preturnMoney}=await import('./v2preturnRouter');
const {v2Enabled}=await import('./v2Gate');
const ctx:any={user:{storeId:'store-a',userId:'owner',role:'store_admin'},req:{},res:{}};
const api=v2preturnRouter.createCaller(ctx);
const s=(change:any={})=>({purchase:{id:'purchase-a',storeId:'store-a',supplierId:'supplier-a',quantity:10},item:{id:'inventory-a',productType:'accessory'},supplier:{id:'supplier-a'},currency:'IQD',unitSupplier:200000n,unitCost:200000,priorQuantity:0,priorSupplier:0n,priorCost:0n,eligible:10,outstanding:2000000n,refundable:0n,snapshot:'a'.repeat(64),...change});
const input=(change:any={}):any=>({optIn:true,policy:'original-cost-v1',requestId:'request-0001',purchaseId:'purchase-a',inventoryId:'inventory-a',expectedSnapshot:'a'.repeat(64),quantity:2,mode:'partial',effectiveDate:'2026-12-24',reducePayable:'400000',refund:'0',futureCredit:'0',supplierReference:'supplier-note-1',reason:'return goods',...change});
beforeEach(()=>{h.transactions=0;delete process.env.XM_V2_DEVELOPMENT_GRANTS;process.env.NODE_ENV='test';});
describe('V2 supplier return actual calculator using read-only supplier review',()=>{
 it('returns two of ten at original 200000 each',()=>{expect(calculatePreturn(s(),input())).toMatchObject({supplierUnits:400000n,cost:400000n,reduce:400000n,refund:0n,future:0n,coverage:'partial'});});
 it('allows future credit without invented cash or negative payable',()=>{expect(calculatePreturn(s({outstanding:0n}),input({reducePayable:'0',futureCredit:'400000'}))).toMatchObject({future:400000n,reduce:0n,refund:0n});});
 it('supports exact mixed settlement for partly paid purchase',()=>{expect(calculatePreturn(s({refundable:200000n,outstanding:1000000n}),input({reducePayable:'100000',refund:'200000',futureCredit:'100000'}))).toMatchObject({reduce:100000n,refund:200000n,future:100000n});});
 it('supports USD cents without live exchange rates',()=>{expect(calculatePreturn(s({currency:'USD',unitSupplier:101n,unitCost:1500,outstanding:1010n}),input({reducePayable:'2.02'}))).toMatchObject({supplierUnits:202n,cost:3000n});});
 it('full remaining after prior return reconciles original totals',()=>{expect(calculatePreturn(s({priorQuantity:2,priorSupplier:400000n,priorCost:400000n,eligible:8,outstanding:1600000n}),input({quantity:8,mode:'full',reducePayable:'1600000'}))).toMatchObject({supplierUnits:1600000n,coverage:'full-remaining'});});
 it.each([{eligible:1},{eligible:0},{priorQuantity:9,priorSupplier:1800000n,priorCost:1800000n,eligible:1}])('rejects reserved sold or excessive quantity %#',change=>{expect(()=>calculatePreturn(s(change),input())).toThrow('return_exceeds_eligible_quantity');});
 it('rejects full mode when some original units have been sold',()=>{expect(()=>calculatePreturn(s({eligible:8}),input({quantity:8,mode:'full',reducePayable:'1600000'}))).toThrow('full_return_requires_all_remaining_stock');});
 it.each([{reducePayable:'400001'},{refund:'400000',reducePayable:'0'},{reducePayable:'399999'},{reducePayable:'-1'},{reducePayable:'400000.01'}])('rejects invalid settlement %j',change=>{expect(()=>calculatePreturn(s(),input(change))).toThrow();});
 it('rejects over-reducing payable even if a future credit is requested',()=>{expect(()=>calculatePreturn(s({outstanding:100000n}),input({reducePayable:'200000',futureCredit:'200000'}))).toThrow('خفض الذمة');});
 it('rejects stale or wrong inventory identity',()=>{expect(()=>calculatePreturn(s(),input({expectedSnapshot:'b'.repeat(64)}))).toThrow('لقطة');expect(()=>calculatePreturn(s(),input({inventoryId:'other'}))).toThrow('لقطة');});
 it('rejects unproved prior return valuation',()=>{expect(()=>calculatePreturn(s({priorQuantity:1,priorSupplier:1n,priorCost:200000n,eligible:9}),input())).toThrow('prior_return_rounding_evidence_mismatch');});
 it('requires explicit serial identity eligibility',()=>{expect(calculatePreturn(s({purchase:{id:'phone',storeId:'store-a',supplierId:'supplier-a',quantity:1},item:{id:'inventory-a',productType:'phone',imei:'990001'},eligible:1}),input({quantity:1,mode:'full',reducePayable:'200000'}))).toMatchObject({coverage:'full-original'});});
 it.each(['NaN','Infinity','1e3','-1','0.01'])('rejects IQD input %s',value=>expect(()=>preturnMoney(value,'IQD')).toThrow());
});
describe('every reachable endpoint requires explicit server and caller opt-in',()=>{
 it('off gate rejects before database',async()=>{await expect(api.source({optIn:true,purchaseId:'p'})).rejects.toMatchObject({code:'FORBIDDEN'});await expect(api.list({optIn:true})).rejects.toMatchObject({code:'FORBIDDEN'});await expect(api.create(input())).rejects.toMatchObject({code:'FORBIDDEN'});await expect(api.reverse({optIn:true,requestId:'request-0001',id:'r',effectiveDate:'2026-12-24',reason:'return',physicallyReceived:true})).rejects.toMatchObject({code:'FORBIDDEN'});await expect(api.allocateCredit({optIn:true,requestId:'request-0001',creditId:'c',purchaseId:'p',amount:'1',effectiveDate:'2026-12-24'})).rejects.toMatchObject({code:'FORBIDDEN'});await expect(api.reverseAllocation({optIn:true,requestId:'request-0001',id:'a',effectiveDate:'2026-12-24',reason:'return'})).rejects.toMatchObject({code:'FORBIDDEN'});expect(h.transactions).toBe(0);});
 it('false or absent caller opt-in is invalid even with server enabled',async()=>{process.env.XM_V2_DEVELOPMENT_GRANTS=JSON.stringify({'store-a':['preturn']});await expect(api.create(input({optIn:false}))).rejects.toMatchObject({code:'BAD_REQUEST'});await expect(api.source({purchaseId:'p'} as any)).rejects.toMatchObject({code:'BAD_REQUEST'});expect(h.transactions).toBe(0);});
 it('authorization remains independent of feature permission',async()=>{process.env.XM_V2_DEVELOPMENT_GRANTS=JSON.stringify({'store-a':['preturn']});await expect(v2preturnRouter.createCaller({...ctx,user:{...ctx.user,role:'user'}}).create(input())).rejects.toMatchObject({code:'FORBIDDEN'});expect(h.transactions).toBe(0);});
 it('production, wildcard, malformed and other tenant grants remain OFF',()=>{for(const grant of ['bad','[]','{"*": ["preturn"]}','{"store-b": ["preturn"]}']){process.env.XM_V2_DEVELOPMENT_GRANTS=grant;expect(v2Enabled('store-a','preturn')).toBe(false);}process.env.XM_V2_DEVELOPMENT_GRANTS='{"store-a": ["preturn"]}';process.env.NODE_ENV='production';expect(v2Enabled('store-a','preturn')).toBe(false);});
 it('rejects impossible dates, missing original policy and missing reversal custody acknowledgment',async()=>{process.env.XM_V2_DEVELOPMENT_GRANTS='{"store-a": ["preturn"]}';await expect(api.create(input({effectiveDate:'2026-02-30'}))).rejects.toMatchObject({code:'BAD_REQUEST'});await expect(api.create(input({policy:'live-cost'}))).rejects.toMatchObject({code:'BAD_REQUEST'});await expect(api.reverse({optIn:true,requestId:'request-0001',id:'r',effectiveDate:'2026-12-24',reason:'return',physicallyReceived:false} as any)).rejects.toMatchObject({code:'BAD_REQUEST'});expect(h.transactions).toBe(0);});
});
