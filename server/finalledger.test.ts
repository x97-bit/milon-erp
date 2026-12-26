import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getTableName } from 'drizzle-orm';
const state=vi.hoisted(()=>({rows:{} as Record<string,any[]>,writes:[] as string[],reads:[] as string[],tx:undefined as any}));
// Only the SQL transport is replaced: source loading, mappings, independent
// checks, receipts, period validation and the protected router stay real.
vi.mock('drizzle-orm',async original=>({...await original<typeof import('drizzle-orm')>(),
 eq:(a:any,b:any)=>({op:'eq',a,b}),and:(...xs:any[])=>({op:'and',xs}),or:(...xs:any[])=>({op:'or',xs}),
 gte:(a:any,b:any)=>({op:'gte',a,b}),lte:(a:any,b:any)=>({op:'lte',a,b}),lt:(a:any,b:any)=>({op:'lt',a,b}),
 inArray:(a:any,b:any[])=>({op:'in',a,b}),isNull:(a:any)=>({op:'null',a}),
}));
vi.mock('./db',async()=>({schema:await import('../drizzle/schema'),db:{
 select:(...args:any[])=>state.tx.select(...args),
 transaction:async(fn:any)=>{const before=structuredClone(state.rows),writes=state.writes.length;try{return await fn(state.tx);}catch(e){state.rows=before;state.writes.length=writes;throw e;}},
},queryCache:{get:async()=>undefined,set:async()=>{},invalidate:async()=>{}},CACHE_TTL:{SUBSCRIPTION:60}}));
vi.mock('./storeFinanceLock',()=>({lockStoreFinance:async()=>{}}));
vi.mock('./businessFreshness',()=>({notifyCommittedBusinessMutation:(_store:any,_path:any,_type:any,next:any)=>next()}));
import { v2ledgerRouter } from './v2ledgerRouter';
import { financialSource, sourceList, defaultChart, assertMappingPolicy } from './v2ledgerService';
import { saleBasisDocument, projectSaleBasis, SALE_BASIS_ACTION, SALE_VOID_ACTION, assertExactSaleCancellation } from './v6ESaleEvidence';
import { operationFingerprint } from './operationReceipt';
import { reconcileSavedSource } from './v6EReconcile';
import { auditShadowEntries, compareShadowReversal } from './v5ledgerReconciliation';
import { capitalPreview } from './v6CapitalPreview';
const storeId='final-ledger',date='2026-12-31',next='2027-01-01',user={storeId,userId:'ledger-owner',role:'admin'};
const api=v2ledgerRouter.createCaller({user,req:{get:()=>undefined},res:{}} as any);
const entries='xm_v2_ledger_entries',lines='xm_v2_ledger_lines';
function value(v:any,ctx:Record<string,any>):any{
 if(v&&typeof v==='object'&&v.table&&typeof v.name==='string'){
  const key=Object.keys(v.table).find(k=>v.table[k]===v);return key?ctx[getTableName(v.table)]?.[key]:undefined;
 }return v;
}
function matches(c:any,ctx:Record<string,any>):boolean{
 if(!c)return true;const a=value(c.a,ctx),b=value(c.b,ctx);
 switch(c.op){case 'and':return c.xs.every((x:any)=>matches(x,ctx));case 'or':return c.xs.some((x:any)=>matches(x,ctx));case 'eq':return a===b;case 'gte':return a>=b;case 'lte':return a<=b;case 'lt':return a<b;case 'in':return b.includes(a);case 'null':return a==null;default:throw Error('Unsupported isolated query condition');}
}
function executor(){
 return {select:(selection?:any)=>{
  let name='',contexts:any[]=[],condition:any,limit:number|undefined;const q:any={
   from:(table:any)=>{name=getTableName(table);state.reads.push(name);contexts=(state.rows[name]??[]).map(row=>({[name]:row}));return q;},
   innerJoin:(table:any,on:any)=>{const other=getTableName(table);contexts=contexts.flatMap(ctx=>(state.rows[other]??[]).map(row=>({...ctx,[other]:row})).filter(ctx=>matches(on,ctx)));return q;},
   where:(c:any)=>{condition=c;return q;},orderBy:()=>q,limit:(n:number)=>{limit=n;return q;},for:()=>q,
   then:(resolve:any,reject:any)=>{try{let rows=contexts.filter(ctx=>matches(condition,ctx));if(limit!==undefined)rows=rows.slice(0,limit);return Promise.resolve(structuredClone(rows.map(ctx=>selection?Object.fromEntries(Object.entries(selection).map(([key,column]:any)=>[key,column&&ctx[safeTable(column)]!==undefined?ctx[safeTable(column)]:value(column,ctx)])):ctx[name]))).then(resolve,reject);}catch(e){return Promise.reject(e).then(resolve,reject);}},
  };return q;
 },insert:(table:any)=>({values:(data:any)=>{
  const name=getTableName(table);let duplicate=false;const execute=()=>{
   state.rows[name]??=[];for(const row of Array.isArray(data)?data:[data]){
    const same=state.rows[name].find(old=>old.id===row.id||name==='operation_receipts'&&old.storeId===row.storeId&&old.kind===row.kind&&old.requestId===row.requestId||name===entries&&old.storeId===row.storeId&&(old.sourceType===row.sourceType&&old.sourceId===row.sourceId||row.reversalOf&&old.reversalOf===row.reversalOf));
    if(same){if(duplicate)continue;throw Error('isolated unique constraint');}state.rows[name].push(structuredClone(row));state.writes.push(name);
   }return [{affectedRows:1}];
  };const q:any={onDuplicateKeyUpdate:()=>{duplicate=true;return q;},then:(resolve:any,reject:any)=>{try{return Promise.resolve(execute()).then(resolve,reject);}catch(e){return Promise.reject(e).then(resolve,reject);}}};return q;
 }}),update:(table:any)=>({set:(data:any)=>({where:async(c:any)=>{const name=getTableName(table);let n=0;for(const row of state.rows[name]??[])if(matches(c,{[name]:row})){Object.assign(row,structuredClone(data));n++;}state.writes.push(name);return [{affectedRows:n}];}})}),
 };
}
function safeTable(table:any){try{return getTableName(table);}catch{return '__not_table';}}
function add(table:string,...rows:any[]){state.rows[table]??=[];state.rows[table].push(...structuredClone(rows));}
function account(control:string,currency='IQD',category?:string){
 const existing=state.rows.xm_v2_ledger_accounts.find(a=>a.control===control&&a.currency===currency);if(existing)return existing;
 const a={id:control+'-'+currency,storeId,code:control,control,currency,category:category??'asset',approvalRef:'approved'};add('xm_v2_ledger_accounts',a);return a;
}
function mapping(eventKey:string,debit:string,credit:string,currency='IQD'){
 add('xm_v2_ledger_mappings',{id:eventKey+'-'+currency,storeId,eventKey,currency,debitAccountId:account(debit,currency).id,creditAccountId:account(credit,currency).id,approvalRef:'approved'});
}
function journal(id:string,entryType:string,referenceType:string,referenceId:string,entryDate:string,debit:number|string,credit:number|string){return {id,storeId,entryType,referenceType,referenceId,entryDate,debitAmountIQD:debit,creditAmountIQD:credit,debitAmountUSD:'0',creditAmountUSD:'0'};}
function evidence(saleId:string,payload:any,action=SALE_BASIS_ACTION){add('audit_log',{id:action+saleId,storeId,resource:'sales',resourceId:saleId,action,details:JSON.stringify({version:1,storeId,saleId,payload,fingerprint:operationFingerprint(payload)})});}
function saleFixture(type='cash',id='sale',total=100,cost=70){
 const sale={id,storeId,status:'posted',saleDate:date,saleType:type,paymentMethod:'cash',subtotalDinar:total,discountAmount:0,totalPriceDinar:total,...(type==='installment'?{linkedInstallmentId:'installment'}:{}),...(['credit','partial'].includes(type)?{linkedDebtId:'debt'}:{})};
 const items=[{id:id+'-item',storeId,saleId:id,inventoryId:'inventory',quantity:1,priceDinar:total,purchaseCostDinar:cost}];
 const js=[journal(id+'-journal','sale','sale',id,date,total,0),...(type==='partial'?[journal(id+'-upfront','sale_down_payment','sale',id,date,30,0)]:[])];
 add('sales',sale);add('sale_items',...items);add('journal_entries',...js);const basis=saleBasisDocument(sale,items,js);evidence(id,basis);return {sale,basis};
}
function cancellation(x:any){
 state.rows.sales.find(r=>r.id===x.sale.id).status='voided';
 const event={version:1,storeId,saleId:x.sale.id,voidId:'void-'+x.sale.id,date:next,reason:'approved cancellation',basisFingerprint:operationFingerprint(x.basis),remainingCostMinor:x.basis.costMinor,reversedDinar:Number(x.basis.totalMinor),cashRefund:x.basis.saleType==='cash'?Number(x.basis.totalMinor):x.basis.saleType==='partial'?30:0,noncashRefund:0,returnIds:[],exchangeIds:[],collections:[],cashTransactionId:'void-cash',journalEntryId:'void-journal'};
 evidence(x.sale.id,event,SALE_VOID_ACTION);add('journal_entries',journal('void-journal','sale_void','sale_void',event.voidId,next,event.reversedDinar===0?0:0,event.reversedDinar));
 if(event.cashRefund)add('cash_register_transactions',{id:'void-cash',storeId,transactionType:'sale_void',referenceType:'sale_void',referenceId:event.voidId,direction:'out',amountIQD:event.cashRefund,amountUSD:0});return event;
}
async function post(type:any,id:string,requestId='post-'+type+'-'+id){return api.post({optIn:true,type,id,requestId,approvalRef:'approved'});}
async function preview(type:any,id:string){return api.preview({optIn:true,type,id});}
function returnFixture(saleType='cash',partial=false){
 const sale={id:'return-sale',storeId,saleType,paymentMethod:'cash',saleDate:date,linkedDebtId:'return-debt'};
 const record={id:'return',storeId,status:'completed',returnDate:date,saleId:sale.id,saleItemId:'return-item',quantity:1,refundAmountDinar:50};
 const p:any={version:1,saleType,paymentMethod:'cash',quantity:1,amount:50,effects:{cashRefund:saleType==='cash'?50:partial?30:20},payments:[],before:{},after:{}};
 if(saleType!=='cash'){
  p.before.account={id:'return-debt',currency:'IQD',totalAmount:partial?70:100,paidAmount:partial?0:70,remainingAmount:partial?70:30};
  p.after.account={id:'return-debt',currency:'IQD',totalAmount:partial?50:50,paidAmount:partial?0:50,remainingAmount:partial?50:0};
  if(!partial)p.payments=[{id:'refund-payment',amount:'-20',paymentMethod:'cash'}];
  add('debts',{id:'return-debt',storeId,currency:'IQD',direction:'receivable'});
 }
 add('sales',sale);add('sale_items',{id:'return-item',storeId,saleId:sale.id,inventoryId:'inventory',quantity:2,purchaseCostDinar:35});add('returns',record);
 add('xm_return_postings',{id:'return-posting',storeId,returnId:record.id,postingJson:JSON.stringify(p)});return {sale,record,p};
}
function reverseReturn(x:any){
 const result={id:'return-reversal',returnId:x.record.id,status:'reversed',cashTransactionId:x.p.effects.cashRefund?'return-reversal-cash':null,journalEntryId:'return-reversal-journal',restoredPaymentIds:x.p.payments.map((_:any,i:number)=>'restored-'+i)};
 Object.assign(state.rows.xm_return_postings[0],{reversalId:result.id,reversalDate:next,reversalReason:'approved return reversal',resultJson:JSON.stringify(result)});state.rows.returns[0].status='reversed';
 for(const [i,p] of x.p.payments.entries())add('debt_payments',{id:result.restoredPaymentIds[i],debtId:x.p.before.account.id,paymentDate:next,paymentMethod:p.paymentMethod,amount:String(-Number(p.amount)),notes:'عكس مرتجع return — approved'});
 add('journal_entries',journal(result.journalEntryId,'sale_return','return_reversal',result.id,next,50,0));
 if(result.cashTransactionId)add('cash_register_transactions',{id:result.cashTransactionId,storeId,transactionType:'return_reversal',referenceType:'sale',referenceId:x.sale.id,direction:'in',amountIQD:x.p.effects.cashRefund,amountUSD:0});return result;
}
beforeEach(()=>{
 state.rows={};state.writes=[];state.reads=[];state.tx=executor();
 add('xm_v2_ledger_configs',{storeId,mode:'SHADOW',cutoverDate:'2026-12-01'});
 add('accounting_periods',{id:'dec',storeId,periodStart:'2026-12-01',periodEnd:date,status:'open'},{id:'jan',storeId,periodStart:next,periodEnd:'2027-01-31',status:'open'});
 add('xm_v2_ledger_accounts',...defaultChart.flatMap(([control,name,category])=>['IQD','USD'].map(currency=>({id:control+'-'+currency,storeId,code:control,control,name,category,currency,approvalRef:'approved'}))));
 account('party_payable','IQD','liability');account('party_payable','USD','liability');
 for(const [key,d,c] of [['sale.cash','cash','sales'],['sale.receivable','receivable','sales'],['sale.upfront.cash','cash','receivable'],['sale.cogs','cogs','inventory'],['return.cash','returns','cash'],['return.receivable','returns','receivable'],['return.cogs','inventory','cogs'],['debt_payment.cash','cash','receivable'],['debt_payment.payable.cash','party_payable','cash'],['debt_payment.payable.noncash','party_payable','bank'],['installment_payment.cash','cash','receivable'],['purchase.obligation','inventory','payable'],['supplier_payment.cash','payable','cash'],['expense.cash','operating','cash'],['delivery_settlement.cash','cash','delivery'],['delivery_settlement.fee','delivery_expense','delivery'],['technician.obligation','technician','technician_payable'],['party_allocation.customer_receivable','customer_advance','receivable'],['party_offset.party_payable_receivable','party_payable','receivable']] as const)mapping(key,d,c);
 mapping('debt_payment.payable.cash','party_payable','cash','USD');mapping('purchase.obligation','inventory','payable','USD');mapping('expense.cash','operating','cash','USD');
 vi.stubEnv('XM_V2_DEVELOPMENT_GRANTS',JSON.stringify({[storeId]:['ledger']}));
});
afterEach(()=>vi.unstubAllEnvs());
describe('XM-03-12 real protected ledger API with isolated SQL transport',()=>{
 it.each(['cash','credit','partial','installment'])('posts %s sale then exact dated cancellation once, keeping source and cost immutable',async type=>{
  const x=saleFixture(type),first=await post('sale','sale'),original=structuredClone(state.rows[entries][0]),oldLines=structuredClone(state.rows[lines]);const event=cancellation(x),beforeBusiness=structuredClone({sales:state.rows.sales,items:state.rows.sale_items,cash:state.rows.cash_register_transactions,journals:state.rows.journal_entries});
  const p=await preview('sale_cancellation','sale');expect(p.source.date).toBe(next);expect(p.lines).toHaveLength(oldLines.length);expect(p.source.reversal?.entryId).toBe(first.id);
  const reversed=await post('sale_cancellation','sale');expect(reversed.mode).toBe('SHADOW');const entry=state.rows[entries].find(e=>e.id===reversed.id),ls=state.rows[lines].filter(l=>l.entryId===entry.id);expect(compareShadowReversal(entry,original,oldLines,ls)).toBe('MATCH');
  expect(await post('sale_cancellation','sale','another-cancel-request')).toMatchObject({id:entry.id});expect(state.rows[entries]).toHaveLength(2);expect(state.rows[entries][0]).toEqual(original);expect(event.cashRefund).toBe(type==='cash'?100:type==='partial'?30:0);
  expect({sales:state.rows.sales,items:state.rows.sale_items,cash:state.rows.cash_register_transactions,journals:state.rows.journal_entries}).toEqual(beforeBusiness);
  const r=await api.reconciliation({optIn:true,from:date,through:next,types:['sale','sale_cancellation']});expect(r.independentSourceStatus).toBe('MATCH');expect(r.status).toBe('REVIEW');expect(r.independentBalances.every(b=>b.debitDifferenceMinor==='0'&&b.creditDifferenceMinor==='0')).toBe(true);expect(r.entryChecks.every(c=>c.status==='BALANCED')).toBe(true);expect(r.sqlIntegrationStatus).toBe('NOT_EXECUTED');
 });
 it('canonical receipt request replays, changed request fails, and explicit reverse prevents native cancellation',async()=>{
  const x=saleFixture();const a=await post('sale','sale','one-sale-request');expect(await post('sale','sale','one-sale-request')).toEqual(a);await expect(api.post({optIn:true,type:'sale',id:'sale',requestId:'one-sale-request',approvalRef:'different'})).rejects.toThrow('مرجع العملية');
  await api.reverse({optIn:true,id:a.id,date:next,reason:'approved reversal',approvalRef:'approved',requestId:'explicit-reversal'});cancellation(x);await expect(post('sale_cancellation','sale')).rejects.toThrow('لا عكس ثان');expect(state.rows[entries]).toHaveLength(2);
 });
 it('later collection, return, corrupt original and noncash refund cannot pass full cancellation',async()=>{
  const x=saleFixture();await post('sale','sale');const event=cancellation(x);
  for(const change of [{collections:[{id:'later',amount:'1'}]},{returnIds:['prior']},{remainingCostMinor:'69'},{cashRefund:99}]){const payload={...event,...change};state.rows.audit_log.find(r=>r.action===SALE_VOID_ACTION).details=JSON.stringify({version:1,storeId,saleId:'sale',payload,fingerprint:operationFingerprint(payload)});await expect(preview('sale_cancellation','sale')).rejects.toThrow('POLICY_HOLD');}
  state.rows.audit_log.find(r=>r.action===SALE_VOID_ACTION).details=JSON.stringify({version:1,storeId,saleId:'sale',payload:event,fingerprint:operationFingerprint(event)});state.rows[lines][0].debitMinor='101';state.rows[lines][1].creditMinor='101';await expect(preview('sale_cancellation','sale')).rejects.toThrow('سطور أصل البيع');
  const noncash={...x.basis,paymentMethod:'transfer'},source={type:'sale',id:'sale',...projectSaleBasis(noncash)},original={storeId,sourceType:'sale',sourceId:'sale',effectiveDate:date,sourceSnapshot:JSON.stringify(source)};
  expect(()=>assertExactSaleCancellation({...x.sale,status:'voided'},noncash,{...event,basisFingerprint:operationFingerprint(noncash),cashRefund:0,noncashRefund:100},original)).toThrow('POLICY_HOLD:sale_cancellation_account_refund');
 });
 it.each(['cash','credit','partial'])('reconciles %s return recognition and proved full return reversal independently',async type=>{
  const x=returnFixture(type,type==='partial'),before=await preview('return','return');expect(before.source.legs.filter(l=>l.eventKey!=='return.cogs').reduce((n,l)=>n+BigInt(l.amountMinor),0n)).toBe(50n);
  const original=await post('return','return'),snapshot=state.rows[entries][0].sourceSnapshot;reverseReturn(x);
  expect(await api.sources({optIn:true,type:'return',from:date,through:date})).toEqual([{id:'return',date}]);expect((await preview('return','return')).source).toEqual(before.source);
  expect(await api.sources({optIn:true,type:'return_reversal',from:next,through:next})).toEqual([{id:'return-posting',date:next}]);const p=await preview('return_reversal','return-posting');expect(p.source.reversal?.entryId).toBe(original.id);
  await post('return_reversal','return-posting');expect(await post('return_reversal','return-posting','repeat-return-reversal')).toMatchObject({mode:'SHADOW'});expect(state.rows[entries]).toHaveLength(2);expect(state.rows[entries][0].sourceSnapshot).toBe(snapshot);
  const r=await api.reconciliation({optIn:true,from:date,through:next,types:['return','return_reversal']});expect(r.independentSourceStatus).toBe('MATCH');expect(r.balances.every(b=>b.debitDifferenceMinor==='0'&&b.creditDifferenceMinor==='0')).toBe(true);
 });
 it('return reversal rejects tampered source, journal, receipt, absent evidence and repeated explicit reverse',async()=>{
  const x=returnFixture();const a=await post('return','return');reverseReturn(x);state.rows.cash_register_transactions[0].direction='out';await expect(preview('return_reversal','return-posting')).rejects.toThrow('إيصال عكس');state.rows.cash_register_transactions[0].direction='in';
  state.rows.journal_entries[0].entryDate=date;await expect(preview('return_reversal','return-posting')).rejects.toThrow('يومية عكس');state.rows.journal_entries[0].entryDate=next;
  await api.reverse({optIn:true,id:a.id,date:next,reason:'approved reverse',approvalRef:'approved',requestId:'explicit-return-reverse'});await expect(post('return_reversal','return-posting')).rejects.toThrow('لا عكس ثان');
 });
 it.each(['IQD','USD'])('payable %s payment is outgoing, does not generate receivable/revenue and keeps native precision',async currency=>{
  add('debts',{id:'payable',storeId,direction:'payable',currency});add('debt_payments',{id:'repayment',debtId:'payable',paymentDate:date,paymentMethod:'cash',amount:currency==='USD'?'0.10':'9007199254740993'});
  const p=await preview('debt_payment','repayment');expect(p.source.kind).toBe('payment');expect(p.source.legs[0]).toMatchObject({eventKey:'debt_payment.payable.cash',amountMinor:currency==='USD'?'10':'9007199254740993'});expect(p.lines.map(l=>l.accountId)).toEqual(['party_payable-'+currency,'cash-'+currency]);await post('debt_payment','repayment');
  expect(auditShadowEntries(state.rows[entries],state.rows[lines])[0].status).toBe('BALANCED');expect(()=>assertMappingPolicy('debt_payment.payable.cash',account('cash',currency),account('party_payable',currency))).toThrow();
 });
 it('payable bank repayment binds exact original bank and negative movement, never generic incoming debt',async()=>{
  add('debts',{id:'payable',storeId,direction:'payable',currency:'IQD'});add('debt_payments',{id:'repayment',debtId:'payable',paymentDate:date,paymentMethod:'transfer',amount:'100'});add('journal_entries',journal('repayment-journal','debt_repayment','debt_payment','repayment',date,0,100));
  const a=account('financial_account:original-bank');Object.assign(state.rows.xm_v2_ledger_accounts.find(r=>r.id===a.id),{control:'bank'});state.rows.xm_v2_ledger_mappings.find(m=>m.eventKey==='debt_payment.payable.noncash').creditAccountId=a.id;
  add('xm_v2_bank_accounts',{id:'original-bank',storeId,kind:'bank',currency:'IQD',openingDate:'2026-01-01'});add('xm_v2_bank_operations',{id:'bank-repayment',storeId,sourceType:'debt_payment',sourceId:'repayment',currency:'IQD',amount:'100',effectiveDate:date,journalEntryId:'repayment-journal'});add('xm_v2_bank_movements',{id:'movement',storeId,operationId:'bank-repayment',accountId:'original-bank',signedAmount:'-100',effectiveDate:date});
  const p=await preview('debt_payment','repayment');expect(p.source.legs[0].creditCode).toBe('financial_account:original-bank');expect(p.lines[1].accountId).toBe(a.id);await post('debt_payment','repayment');state.rows.xm_v2_bank_movements[0].signedAmount='100';await expect(preview('debt_payment','repayment')).rejects.toThrow('اتجاه حركة الحساب');
 });
 it('compound native purchases, supplier payment, receivable collection, expense and delivery fees reconcile without currency netting',async()=>{
  add('supplier_purchases',{id:'purchase',storeId,purchaseDate:date,purchaseCurrency:'USD',quantity:3,priceOriginal:'0.10',supplierId:'supplier'});add('supplier_payments',{id:'supplier-payment',storeId,paymentDate:date,paymentCurrency:'IQD',paymentMethod:'cash',amountOriginal:'20',supplierId:'supplier'});
  add('debts',{id:'receivable',storeId,direction:'receivable',currency:'IQD'});add('debt_payments',{id:'collection',debtId:'receivable',paymentDate:date,paymentMethod:'cash',amount:'50'});add('expenses',{id:'expense',storeId,expenseDate:date,paymentMethod:'cash',category:'operating',amountDinar:30,amountUSD:'0.10'});
  add('delivery_transactions',{id:'delivery',storeId,transactionType:'settlement',transactionDate:date,deliveryCompanyId:'carrier',amountDinar:40,deliveryFee:5,journalEntryId:'delivery-journal',cashTransactionId:'delivery-cash'});add('journal_entries',journal('delivery-journal','delivery_settlement','delivery_settlement','delivery',date,40,0));add('cash_register_transactions',{id:'delivery-cash',storeId,referenceId:'delivery',direction:'in',amountIQD:40,amountUSD:0});
  for(const [type,id] of [['purchase','purchase'],['supplier_payment','supplier-payment'],['debt_payment','collection'],['expense','expense'],['delivery_settlement','delivery']])await post(type,id);
  const r=await api.reconciliation({optIn:true,from:date,through:date,types:['purchase','supplier_payment','debt_payment','expense','delivery_settlement']});expect(r.status).toBe('MATCH');expect(r.independentSourceStatus).toBe('MATCH');expect(r.businessCoverageComplete).toBe(false);expect(new Set(r.balances.map(b=>b.currency))).toEqual(new Set(['IQD','USD']));expect(r.balances.every(b=>b.debitDifferenceMinor==='0'&&b.creditDifferenceMinor==='0')).toBe(true);
 });
 it('customer advance, no-cash allocation and real negative allocation reversal reconcile once across periods',async()=>{
  mapping('customer_advance.cash','cash','customer_advance');
  add('debts',{id:'allocated-debt',storeId,currency:'IQD',direction:'receivable'});
  add('xm_v2_party_advances',{id:'advance',storeId,partyId:'party',direction:'in',currency:'IQD',amount:'100',remaining:'70',effectiveDate:date,voucherId:'advance-voucher'});
  add('xm_v2_party_vouchers',{id:'advance-voucher',storeId,kind:'advance',direction:'in',currency:'IQD',amount:'100',effectiveDate:date,cashTransactionId:'advance-cash',journalEntryId:'advance-journal'});
  add('journal_entries',journal('advance-journal','party_advance','party_voucher','advance-voucher',date,100,0));add('cash_register_transactions',{id:'advance-cash',storeId,referenceType:'party_voucher',referenceId:'advance-voucher',direction:'in',amountIQD:100,amountUSD:0});
  const settlement={id:'allocation',storeId,partyId:'party',kind:'advance_allocation',currency:'IQD',amount:'30',effectiveDate:date,advanceId:'advance',reason:'approved allocation'};
  add('xm_v2_party_settlements',settlement);add('xm_v2_party_legs',{id:'allocation-leg',storeId,settlementId:'allocation',sourceType:'debt',sourceId:'allocated-debt',currency:'IQD',side:'receivable',amount:'30',paymentId:'allocated-payment'});
  add('debt_payments',{id:'allocated-payment',debtId:'allocated-debt',amount:'30',paymentDate:date,paymentMethod:'party_allocation',notes:JSON.stringify({version:2,kind:'party_allocation',settlementId:'allocation',cashEffect:'0'})});
  await post('customer_advance','advance');const a=await post('party_settlement','allocation');expect(await api.sources({optIn:true,type:'debt_payment',from:date,through:date})).toEqual([]);
  add('xm_v2_party_settlements',{...settlement,id:'allocation-reversal',kind:'allocation_reversal',reversalOf:'allocation',effectiveDate:next});add('xm_v2_party_legs',{id:'reversal-leg',storeId,settlementId:'allocation-reversal',sourceType:'debt',sourceId:'allocated-debt',currency:'IQD',side:'receivable',amount:'-30',paymentId:'reversed-payment'});
  add('debt_payments',{id:'reversed-payment',debtId:'allocated-debt',amount:'-30',paymentDate:next,paymentMethod:'party_allocation',notes:JSON.stringify({version:2,kind:'party_allocation_reversal',settlementId:'allocation-reversal',originalPaymentId:'allocated-payment',cashEffect:'0'})});
  const p=await preview('party_settlement','allocation-reversal');expect(p.source.reversal?.entryId).toBe(a.id);await post('party_settlement','allocation-reversal');expect(await api.sources({optIn:true,type:'debt_payment',from:next,through:next})).toEqual([]);
  const r=await api.reconciliation({optIn:true,from:date,through:next,types:['customer_advance','party_settlement','debt_payment']});expect(r.independentSourceStatus).toBe('MATCH');expect(r.balances.every(b=>b.debitDifferenceMinor==='0'&&b.creditDifferenceMinor==='0')).toBe(true);expect(state.writes.every(t=>[entries,lines,'xm_operation_receipts'].includes(t))).toBe(true);
  state.rows.debt_payments.find(p=>p.id==='reversed-payment').amount='-29';await expect(preview('party_settlement','allocation-reversal')).rejects.toThrow('إيصال عكس الذمة');
 });
 it('maintenance cash/deposit/credit, parts, technician liability/payment and payroll recovery reconcile without repeated cost',async()=>{
  for(const [k,d,c] of [['maintenance.cash','cash','maintenance'],['maintenance.receivable','receivable','maintenance'],['maintenance.deposit_applied','customer_advance','maintenance'],['maintenance.parts','cogs','inventory'],['journal.maintenance_technician_payment.credit','technician_payable','cash'],['payroll.cost.cash','payroll','cash'],['payroll.advance_setoff','payroll','employee_advance']] as const)mapping(k,d,c);
  add('external_maintenance',{id:'repair',storeId,status:'delivered',deliveredAt:new Date('2026-12-31T12:00:00Z'),chargeAmount:100,partsCost:20,paymentMethod:'cash'});
  add('maintenance_events',{id:'delivered',storeId,maintenanceId:'repair',maintenanceType:'external',eventType:'delivered',metadata:JSON.stringify({amountCollected:40,depositApplied:20,originalChargeAmount:100,paymentMethod:'cash',creditAmount:40,allocations:[{amountIqd:40,paymentMethod:'cash'}]})},{id:'technician',storeId,maintenanceId:'repair',maintenanceType:'external',eventType:'technician_obligation',metadata:JSON.stringify({costTreatment:'independent',sourceCostRecognized:true,effectiveDate:date,amountIqd:15})});
  add('journal_entries',journal('tech-payment','maintenance_technician_payment','maintenance_event','tech-event',date,0,15),journal('payroll-journal','payroll_payment','payroll','payroll',date,0,80));
  add('hr_payroll',{id:'payroll',storeId,journalEntryId:'payroll-journal',paymentMethod:'cash'});add('xm_hr_payroll_cost_events',{id:'payroll-cost',storeId,kind:'payment',effectiveDate:date,payrollId:'payroll',paymentEventId:'payroll-event',currency:'IQD',amount:100,advancesDeducted:20,journalEntryId:'payroll-journal'});
  for(const [type,id] of [['maintenance','repair'],['technician_obligation','technician'],['journal_event','tech-payment'],['payroll_cost','payroll-cost']])await post(type,id);
  expect(await api.sources({optIn:true,type:'journal_event',from:date,through:date})).toEqual([{id:'tech-payment',date}]);await expect(preview('journal_event','payroll-journal')).rejects.toThrow('ليست تكلفة راتب ثانية');
  const r=await api.reconciliation({optIn:true,from:date,through:date,types:['maintenance','technician_obligation','journal_event','payroll_cost']});expect(r.independentSourceStatus).toBe('MATCH');expect(r.status).toBe('MATCH');expect(r.entryChecks.every(c=>c.status==='BALANCED')).toBe(true);
 });
 it('valued inventory adjustment and a historical-cost writeoff use separate source identities without changing sale cost',async()=>{
  mapping('inventory_adjustment.increase','inventory','adjustment');mapping('inventory_adjustment.decrease','adjustment','inventory');
  add('xm_inventory_ledger',{id:'stock-adjustment',storeId,eventType:'adjustment',currency:'IQD',businessDate:date,ownershipDelta:2,unitCostDinar:70,valuationDeltaDinar:'140',snapshot:'{"historical":true}',inventoryIdentity:'inventory',postingId:'stock-posting',sourceDocument:'approved-count'},
   {id:'writeoff',storeId,eventType:'write_off',currency:'IQD',businessDate:date,ownershipDelta:-1,unitCostDinar:70,valuationDeltaDinar:'-70',snapshot:'{"historical":true}',inventoryIdentity:'inventory',postingId:'writeoff-posting',sourceDocument:'approved-loss'});
  await post('inventory_adjustment','stock-adjustment');await post('inventory_adjustment','writeoff');const r=await api.reconciliation({optIn:true,from:date,through:date,types:['inventory_adjustment']});expect(r.status).toBe('MATCH');expect(r.independentSourceStatus).toBe('MATCH');expect(r.independentBalances.every(b=>b.debitDifferenceMinor==='0'&&b.creditDifferenceMinor==='0')).toBe(true);
 });
 it('OFF and pre-cutover/closed-period sources cannot write, policy-held capitalization stays read-only',async()=>{
  saleFixture();vi.stubEnv('XM_V2_DEVELOPMENT_GRANTS','{}');await expect(preview('sale','sale')).rejects.toMatchObject({code:'FORBIDDEN'});expect(state.reads).toEqual([]);vi.stubEnv('XM_V2_DEVELOPMENT_GRANTS',JSON.stringify({[storeId]:['ledger']}));
  state.rows.accounting_periods[0].status='closed';await expect(post('sale','sale')).rejects.toThrow('مقفلة');expect(state.rows[entries]??[]).toEqual([]);expect(state.rows.operation_receipts??[]).toEqual([]);state.rows.accounting_periods[0].status='open';state.rows.xm_v2_ledger_configs[0].cutoverDate=next;await expect(post('sale','sale')).rejects.toThrow('تاريخ القطع');
  const event={id:'capital',storeId,maintenanceType:'internal',eventType:'completed',maintenanceId:'repair',metadata:JSON.stringify({inventoryId:'inventory',partsCostDinar:20,laborCostDinar:10,totalMaintenanceCostDinar:30})};add('maintenance_events',event);expect(capitalPreview(storeId,event,{optIn:true,eventId:'capital',parts:'eligible',labor:'already_expensed'}).posting).toBe('POLICY_HOLD');await expect(financialSource(state.tx,storeId,'inventory_capitalization','capital')).rejects.toThrow('POLICY_HOLD');
 });
});
describe('independent source and canonical alias failure guards',()=>{
 it('restored return receipt is visible only through its canonical reversal, never a second collection',async()=>{
  const x=returnFixture('credit');reverseReturn(x);
  expect(await sourceList(state.tx,storeId,next,next,'debt_payment')).toEqual([]);await expect(financialSource(state.tx,storeId,'debt_payment','restored-0')).rejects.toThrow('لا تحصيل ثان');state.rows.debt_payments[0].amount='21';await expect(sourceList(state.tx,storeId,next,next,'debt_payment')).rejects.toThrow('لا يطابق أصله');
 });
 it('saved source with empty legs, null mapping, repeated line identity or malformed document never MATCHes or throws',async()=>{
  saleFixture();await post('sale','sale');const entry=state.rows[entries][0],source=JSON.parse(entry.sourceSnapshot),ls=state.rows[lines];
  const empty={...source,legs:[]};expect(reconcileSavedSource(empty,{...entry,sourceFingerprint:operationFingerprint(empty)},[]).status).toBe('SOURCE_LEG_INVALID');expect(reconcileSavedSource(null,entry,ls).status).toBe('SOURCE_DOCUMENT_INVALID');
  expect(reconcileSavedSource(source,entry,ls.map(l=>({...l,mappingSnapshot:'null'}))).status).toBe('MAPPING_SNAPSHOT_INVALID');expect(reconcileSavedSource(source,entry,ls.map(l=>({...l,id:'duplicate'}))).status).toBe('SOURCE_LINE_INVALID');expect(reconcileSavedSource(source,entry,[...ls,...ls.map(l=>({...l,id:'extra-'+l.id}))]).status).toBe('SOURCE_GROSS_LINE_DIFFERENCE');
 });
});
