import { beforeEach, describe, it, expect, vi } from 'vitest';
const h=vi.hoisted(()=>({transactions:0}));
vi.mock('./db',()=>({db:{transaction:async()=>{h.transactions++;throw Error('No database permitted');}},schema:{}}));
vi.mock('./trpc',async()=>{const {initTRPC}=await import('@trpc/server');const t=initTRPC.context<any>().create();return {router:t.router,middleware:t.middleware,protectedProcedure:t.procedure};});
vi.mock('./permissionMiddleware',async()=>{const {middleware}=await import('./trpc');const {TRPCError}=await import('@trpc/server');return {requirePermission:()=>middleware(({ctx,next}:any)=>{if(ctx.user.role!=='store_admin')throw new TRPCError({code:'FORBIDDEN'});return next({ctx});})};});
vi.mock('./financePostingService',()=>({getActiveSession:vi.fn(),getLiveTillBalance:vi.fn(),requireCashTransaction:vi.fn(),addJournalEntry:vi.fn()}));
vi.mock('./purchasePaymentTerms',()=>({loadPurchaseTermsState:vi.fn()}));
vi.mock('./rem24inventoryPosting',()=>({postInventoryMovement:vi.fn()}));
const {v2preturnRouter,calculatePreturn}=await import('./v2preturnRouter');
const s=(change:any={})=>({purchase:{id:'p',storeId:'a',quantity:10},item:{id:'i',productType:'accessory'},supplier:{id:'sup'},currency:'IQD',unitSupplier:10000n,unitCost:12000,priorQuantity:0,priorSupplier:0n,priorCost:0n,eligible:10,outstanding:100000n,refundable:40000n,snapshot:'a'.repeat(64),...change});
const input=(change:any={}):any=>({optIn:true,policy:'original-cost-v1',requestId:'request-0001',purchaseId:'p',inventoryId:'i',expectedSnapshot:'a'.repeat(64),quantity:4,mode:'partial',effectiveDate:'2026-12-24',reducePayable:'0',refund:'40000',futureCredit:'0',supplierReference:'note',reason:'original goods',...change});
const api=v2preturnRouter.createCaller({user:{storeId:'a',userId:'owner',role:'store_admin'}} as any);
beforeEach(()=>{h.transactions=0;process.env.NODE_ENV='test';delete process.env.XM_V2_DEVELOPMENT_GRANTS;});
describe('mixed bank and cash return settlement remains exact and source-scoped',()=>{
 it('supports cash, bank, credit and payable together',()=>{expect(calculatePreturn(s({sourceOutstanding:60000n}),input({refund:'10000',bankRefund:'10000',bankAccountId:'bank-a',bankReference:'bank-reference',reducePayable:'10000',futureCredit:'10000'}))).toMatchObject({refund:10000n,bank:10000n,reduce:10000n,future:10000n,supplierUnits:40000n,cost:48000n});});
 it('checks cash plus bank against the same refundable source',()=>{expect(()=>calculatePreturn(s({refundable:10000n}),input({refund:'10000',bankRefund:'30000',bankAccountId:'b',bankReference:'ref'}))).toThrow('refund_exceeds_evidenced_available');});
 it.each([{bankRefund:'40000',refund:'0'},{bankRefund:'0',bankAccountId:'b'},{bankRefund:'40000',refund:'0',bankAccountId:'b'}])('rejects missing or meaningless bank references %j',c=>expect(()=>calculatePreturn(s(),input(c))).toThrow());
 it('blocks historical ambiguity for cash, bank and payable but permits explicit future credit',()=>{
   const state=s({paymentEvidence:{ambiguous:['unassigned']}});
   expect(()=>calculatePreturn(state,input())).toThrow('تاريخية');
   expect(()=>calculatePreturn(state,input({refund:'0',bankRefund:'40000',bankAccountId:'b',bankReference:'ref'}))).toThrow('تاريخية');
   expect(()=>calculatePreturn(state,input({refund:'0',reducePayable:'40000'}))).toThrow('تاريخية');
   expect(calculatePreturn(state,input({refund:'0',futureCredit:'40000'})).future).toBe(40000n);
 });
 it('does not consume another invoice payable even if supplier balance is enough',()=>{expect(()=>calculatePreturn(s({sourceOutstanding:1n}),input({refund:'0',reducePayable:'40000'}))).toThrow('لهذا الشراء');});
 it('uses corrected cost while preserving exact prior-return reconciliation',()=>{
   expect(calculatePreturn(s({unitSupplier:11000n,unitCost:13000,refundable:44000n}),input({refund:'44000'}))).toMatchObject({supplierUnits:44000n,cost:52000n});
   expect(()=>calculatePreturn(s({unitSupplier:11000n,priorQuantity:1,priorSupplier:10000n,priorCost:12000n,eligible:9}),input())).toThrow('prior_return_rounding_evidence_mismatch');
 });
 it('requires preturn opt-in before reconciliation touches transactions',async()=>{
   await expect(api.reconcilePayment({optIn:true,requestId:'request-0001',paymentId:'one',purchaseId:'p',amount:'1',effectiveDate:'2026-12-24',reference:'proof',reason:'source proof'})).rejects.toMatchObject({code:'FORBIDDEN'});expect(h.transactions).toBe(0);
 });
 it('requires the independent bank feature before database access',async()=>{
   process.env.XM_V2_DEVELOPMENT_GRANTS='{"a":["preturn"]}';
   await expect(api.create(input({refund:'0',bankRefund:'40000',bankAccountId:'bank',bankReference:'proof'}))).rejects.toMatchObject({code:'FORBIDDEN'});expect(h.transactions).toBe(0);
 });
});
