import { beforeEach, describe, expect, it, vi } from 'vitest';
import { initTRPC } from '@trpc/server';
import { z } from 'zod';
import { readFileSync } from 'node:fs';
import { v6COperationMatrix } from './v6COperationMatrix';
const h=vi.hoisted(()=>({queue:[] as any[][],writes:[] as any[],journal:vi.fn(),cash:vi.fn(),post:vi.fn(),prepare:vi.fn(),original:vi.fn(),lock:vi.fn(),receipts:[] as any[]}));
function chain(){const q:any={};for(const key of ['from','where','limit','for','orderBy','offset'])q[key]=()=>q;q.then=(ok:any,bad:any)=>Promise.resolve(h.queue.shift()||[]).then(ok,bad);return q;}
const tx={rollback:()=>{},select:()=>chain(),insert:(table:any)=>({values:async(data:any)=>{h.writes.push({table,data,kind:'insert'});}}),update:(table:any)=>({set:(data:any)=>({where:async()=>{h.writes.push({table,data,kind:'update'});return [{affectedRows:1}];}})})};
vi.mock('./db',async()=>({schema:await import('../drizzle/schema'),db:{...tx,transaction:async(fn:any)=>{const before=h.writes.length;try{return await fn(tx);}catch(error){h.writes.splice(before);throw error;}}},queryCache:{get:async()=>undefined,set:async()=>{}},CACHE_TTL:{SUBSCRIPTION:1}}));
vi.mock('./trpc',()=>{const t=initTRPC.context<any>().create();return {router:t.router,protectedProcedure:t.procedure,publicProcedure:t.procedure,middleware:t.middleware};});
vi.mock('./permissionMiddleware',()=>({requirePermission:()=>async({next}:any)=>next(),requireAnyPermission:()=>async({next}:any)=>next(),userHasPermission:async()=>true}));
vi.mock('./operationReceipt',()=>({operationRequestId:z.string().min(8),withOperation:async(_tx:any,_u:any,kind:any,input:any,fn:any)=>{h.receipts.push({kind,input});return fn();},readOperation:async()=>({state:'unknown'})}));
vi.mock('./v5bankDocument',()=>({withV5BankOperation:async(executor:any,u:any,kind:any,input:any,fn:any)=>{await h.lock(u.storeId,executor);h.receipts.push({kind,input});return fn();},prepareV5BankDocument:h.prepare,postV5BankDocument:h.post,reverseV5BankDocument:vi.fn(),assertV5MaintenanceRefundAccount:vi.fn()}));
vi.mock('./v6CAccount',()=>({assertV6COriginalAccount:h.original}));
vi.mock('./storeFinanceLock',()=>({lockStoreFinance:h.lock}));
vi.mock('./accountingPeriodGuard',()=>({assertAccountingPeriodOpen:async()=>{},parseCanonicalBusinessDate:(value:string)=>value}));
vi.mock('./operationalAttribution',()=>({resolveOperationalAttribution:async()=>({userId:'owner',employeeId:null})}));
vi.mock('./financePostingService',()=>({addCashTransaction:h.cash,requireCashTransaction:h.cash,addJournalEntry:h.journal}));
vi.mock('./schemas',()=>({sanitizeInput:(s:string)=>s}));
vi.mock('./maintenanceQueue',()=>({assignMaintenanceTechnician:vi.fn(),pauseMaintenanceWork:vi.fn(),resumeMaintenanceWork:vi.fn(),setMaintenancePriority:vi.fn()}));
vi.mock('./maintenancePhotoStorage',()=>({getPrivateMaintenancePhotoUrl:vi.fn(),uploadPrivateMaintenancePhoto:vi.fn()}));
const {externalMaintenanceRouter}=await import('./maintenanceRouter');
const {deliveryRouter}=await import('./deliveryRouter');
const {schema}=await import('./db');
const user={userId:'owner',storeId:'lane-c',role:'store_admin',name:'owner'};
const ctx={req:{},res:{},user};const bank={accountId:'bank',currency:'IQD' as const,reference:'account-ref',confirmed:true as const};const operationId='12345678-1234-4234-8234-123456789012';
const repair={id:'repair',storeId:user.storeId,status:'in_progress',workflowTemplateSnapshot:null,customerName:'customer'};
const request={id:'part',storeId:user.storeId,externalMaintenanceId:'repair',requestType:'special_order',status:'ordered',depositAmount:0,depositRefundAmount:0};
beforeEach(()=>{vi.clearAllMocks();h.queue.length=0;h.writes.length=0;h.receipts.length=0;h.post.mockResolvedValue({id:'bank-op'});h.journal.mockResolvedValue({id:'source-j'});h.cash.mockResolvedValue({id:'cash'});h.prepare.mockResolvedValue(undefined);h.original.mockResolvedValue(undefined);process.env.XM_V2_DEVELOPMENT_GRANTS='{"lane-c":["bank"]}';});
describe('V6 C active router consumers',()=>{
 it('legacy part deposit persists source, event and bank operation inside the same transaction and separates receipt ID from part ID',async()=>{
  h.queue.push([repair],[request],[{totalAmount:100000}],[{deposits:0}],[]);
  const result=await externalMaintenanceRouter.createCaller(ctx as any).recordPartDeposit({id:'repair',requestId:'part',operationId,amount:20000,paymentMethod:'electronic',reference:'wire-ref',bank});
  expect(result).toMatchObject({bankPosting:{id:'bank-op'},cashTransactionId:null,journalEntryId:'source-j'});expect(h.cash).not.toHaveBeenCalled();
  expect(h.receipts[0]).toMatchObject({kind:'externalMaintenance.recordPartDeposit',input:{partRequestId:'part',requestId:operationId}});
  expect(h.prepare.mock.calls[0]).toEqual([tx,user,expect.objectContaining({bank,requestId:operationId,currency:'IQD'})]);expect(h.post.mock.calls[0]).toEqual([tx,user,expect.objectContaining({bank,journalEntryId:'source-j',requestId:operationId})]);
  expect(h.writes.some(w=>w.table===schema.maintenancePartRequests && w.data.depositJournalEntryId==='source-j')).toBe(true);expect(h.writes.some(w=>w.table===schema.maintenanceEvents && JSON.parse(w.data.metadata).requestId==='part')).toBe(true);
 });
 it('original-account full part refund is available after issue/return, never after delivered/application',async()=>{
  h.queue.push([repair],[{...request,status:'returned',depositAmount:20000,depositPaymentMethod:'electronic',depositJournalEntryId:'original-j'}]);
  const result=await externalMaintenanceRouter.createCaller(ctx as any).refundPartDeposit({id:'repair',requestId:'part',operationId,paymentMethod:'electronic',reference:'refund-ref',bank});
  expect(result).toMatchObject({amount:20000,bankPosting:{id:'bank-op'},cashTransactionId:null});expect(h.original).toHaveBeenCalledWith(tx,user,bank,'original-j',20000n);expect(h.cash).not.toHaveBeenCalled();
  h.writes.length=0;h.queue.push([{...repair,status:'delivered'}],[{...request,depositAmount:20000,depositPaymentMethod:'electronic'}]);
  await expect(externalMaintenanceRouter.createCaller(ctx as any).refundPartDeposit({id:'repair',requestId:'part',operationId,paymentMethod:'electronic',reference:'refund-ref',bank})).rejects.toMatchObject({code:'CONFLICT'});expect(h.writes).toEqual([]);
 });
 it('bank posting failure rolls back all original maintenance source/event writes',async()=>{
  h.queue.push([repair],[request],[{totalAmount:100000}],[{deposits:0}],[]);h.post.mockRejectedValueOnce(Error('bank movement failure'));
  await expect(externalMaintenanceRouter.createCaller(ctx as any).recordPartDeposit({id:'repair',requestId:'part',operationId,amount:20000,paymentMethod:'electronic',reference:'wire-ref',bank})).rejects.toThrow('bank movement failure');expect(h.writes).toEqual([]);
 });
 it('electronic maintenance delivery posts its own persisted source/journal with cash register independence',async()=>{
  h.queue.push([{...repair,status:'completed',qaStatus:'passed',chargeAmount:50000}],[{deposits:0}],[],[]);
  const result=await externalMaintenanceRouter.createCaller(ctx as any).deliver({id:'repair',requestId:operationId,paymentMethod:'card',bank});
  expect(result).toMatchObject({bankPosting:{id:'bank-op'},amountCollected:50000,cashTransactionId:null});expect(h.cash).not.toHaveBeenCalled();expect(h.post).toHaveBeenCalledWith(tx,user,expect.objectContaining({bank,journalEntryId:'source-j',requestId:operationId}));expect(h.writes.some(w=>w.table===schema.externalMaintenance && w.data.paymentMethod==='card')).toBe(true);
 });
 it('mixed maintenance electronic delivery is an explicit source hold, not a nonfunctional selector or silent account omission',async()=>{
  h.queue.push([{...repair,status:'completed',qaStatus:'passed',chargeAmount:50000}],[{deposits:0}],[]);
  await expect(externalMaintenanceRouter.createCaller(ctx as any).deliver({id:'repair',requestId:operationId,paymentMethod:'credit',allocations:[{paymentMethod:'cash',amountIqd:10000},{paymentMethod:'card',amountIqd:10000,paymentReference:'wire-ref'}],bank})).rejects.toMatchObject({code:'PRECONDITION_FAILED'});expect(h.writes).toEqual([]);expect(h.post).not.toHaveBeenCalled();
 });
 it('bank delivery-company payout has a negative source and never requires a cash session',async()=>{
  h.queue.push([{id:'company',storeId:user.storeId,name:'carrier',pendingBalanceDinar:-50000}]);
  const result=await deliveryRouter.createCaller(ctx as any).recordSettlement({companyId:'company',requestId:operationId,paymentMethod:'bank_transfer',bank,amountDinar:20000,direction:'out',settlementDate:'2026-12-24'});
  expect(result).toMatchObject({bankPosting:{id:'bank-op'},cashTransactionId:null,remainingBalanceDinar:-30000});expect(h.cash).not.toHaveBeenCalled();expect(h.writes.find(w=>w.table===schema.deliveryTransactions)?.data).toMatchObject({amountDinar:-20000,journalEntryId:'source-j'});expect(h.journal).toHaveBeenCalledWith(expect.objectContaining({creditAmountIQD:20000,debitAmountIQD:0}));
 });
 it('rejects account-bearing fee-only offsets before any journal or source mutation',async()=>{
  await expect(deliveryRouter.createCaller(ctx as any).recordSettlement({companyId:'company',requestId:operationId,paymentMethod:'bank_transfer',bank,amountDinar:0,feeDinar:10000,feeReason:'approved offset',settlementDate:'2026-12-24'})).rejects.toMatchObject({code:'BAD_REQUEST'});expect(h.journal).not.toHaveBeenCalled();expect(h.writes).toEqual([]);
 });
 it('live owned frontend forms submit supported account selections and invalidate account queries',()=>{
  for(const file of ['client/src/pages/ExternalMaintenanceTab.tsx','client/src/pages/LegacyExternalMaintenanceTab.tsx','client/src/components/maintenance/MaintenancePartsQaPanel.tsx','client/src/components/ReturnExchangeModal.tsx','client/src/pages/Returns.tsx','client/src/pages/Delivery.tsx']){const source=readFileSync(file,'utf8');expect(source).toContain('useV5BankEnabled');expect(source).toContain('BankDocumentControl');expect(source).toMatch(/v2bank[?.]*\.invalidate/);}
  expect(v6COperationMatrix.find(r=>r.operation==='maintenance_delivery_electronic')?.gap).toContain('Mixed');
 });
});
