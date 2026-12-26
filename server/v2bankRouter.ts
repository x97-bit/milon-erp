import { z } from 'zod';
import { TRPCError } from '@trpc/server';
import { and, eq, lte, gte, asc, desc } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { router, protectedProcedure } from './trpc';
import { db, schema } from './db';
import { requirePermission, userHasPermission } from './permissionMiddleware';
import { requireV2 } from './v2Gate';
import { lockStoreFinance } from './storeFinanceLock';
import { assertAccountingPeriodOpen } from './accountingPeriodGuard';
import { assertAccountingPeriodOwner } from './accountingPeriodAuthorization';
import { operationRequestId, withOperation } from './operationReceipt';
import { addJournalEntry } from './financePostingService';
import { assertDebtProfileSelection } from './customerSaleIdentity';
import { bankAccounts as accounts, bankOperations as operations, bankMovements as movements, bankReconciliations as reconciliations } from '../drizzle/v2bank';
import { formatUnits, limits, type Currency } from '../shared/operationMoney';
import { cashMinor } from '../shared/cashMoney';
import { isCanonicalBusinessDate } from '../shared/businessDate';
import { reconcileFinancialAccount, type FinancialAccountEvent } from './rem24BankReview';
import { linkBankSourceInTransaction } from './v2bankPosting';
import { bankSourceDto, loadBankSourceProof } from './v2bankSource';
import { bankStatementSourceValid } from './v4bankStatementEvidence';

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
const date = z.string().refine(isCanonicalBusinessDate, 'التاريخ غير صالح');
const id = z.string().trim().min(1).max(64);
const money = z.string().trim().regex(/^-?(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/, 'أدخل مبلغاً دقيقاً');
const reference = z.string().trim().min(3).max(100);
const reason = z.string().trim().min(5).max(500);
const consent = { confirmed: z.literal(true), requestId: operationRequestId };
const view = protectedProcedure.use(requirePermission('accountingView'));
const manage = protectedProcedure.use(requirePermission('accountingManage'));
const customerProfileId = id.nullable().optional();
function fail(message:string, code:'CONFLICT'|'BAD_REQUEST'|'NOT_FOUND'='CONFLICT'):never { throw new TRPCError({code,message}); }
const accountCapacity=(currency:Currency)=>currency==='IQD'?999999999999n:99999999999999n;
function units(value:string,currency:Currency,positive=false) {
  try { const n=cashMinor(value,currency); if(positive&&n<=0n)fail('المبلغ يجب أن يكون موجباً','BAD_REQUEST'); if(n>accountCapacity(currency)||n< -accountCapacity(currency))fail('المبلغ يتجاوز سعة الحساب','BAD_REQUEST'); return n; }
  catch(e){if(e instanceof TRPCError)throw e;fail('المبلغ أو كسور العملة غير صالحة','BAD_REQUEST');}
}
function postable(n:bigint,currency:Currency,expense=false) { const max=currency==='IQD'?limits.int:expense?limits.expenseUSD:limits.journalUSD;if(n>max)fail('المبلغ يتجاوز سعة المستند واليومية','BAD_REQUEST'); }
const stamp=(operationId:string)=>`[xm-v2-bank:${operationId}]`;
const journalKind=(kind:string)=>kind==='customer_collection'?'debt_collection':kind==='customer_collection_reversal'?'debt_collection_reversal':kind;
async function permission(user:any,key:'purchasesManage'|'debtsManage'){if(!await userHasPermission(user,key))throw new TRPCError({code:'FORBIDDEN',message:'صلاحية المستند المالي غير متاحة'});}
async function account(tx:Tx,storeId:string,accountId:string){const [a]=await tx.select().from(accounts).where(and(eq(accounts.storeId,storeId),eq(accounts.id,accountId))).limit(1).for('update');if(!a)fail('الحساب غير موجود في متجرك','NOT_FOUND');return a;}
async function balance(tx:Tx,a:typeof accounts.$inferSelect,through?:string){const rs=await tx.select().from(movements).where(and(eq(movements.storeId,a.storeId),eq(movements.accountId,a.id),through?lte(movements.effectiveDate,through):undefined)).orderBy(asc(movements.effectiveDate),asc(movements.id));return rs.reduce((n,r)=>n+units(r.signedAmount,a.currency as Currency),units(a.openingAmount,a.currency as Currency));}
async function leg(tx:Tx,a:typeof accounts.$inferSelect,operationId:string,amount:bigint,effectiveDate:string){
  if(effectiveDate<a.openingDate)fail('الحركة تسبق افتتاح الحساب','BAD_REQUEST');
  const all=await tx.select().from(movements).where(and(eq(movements.storeId,a.storeId),eq(movements.accountId,a.id))).orderBy(asc(movements.effectiveDate),asc(movements.id));
  const currency=a.currency as Currency;
  const days=new Map<string,bigint>();
  for(const r of all)days.set(r.effectiveDate,(days.get(r.effectiveDate)??0n)+units(r.signedAmount,currency));
  days.set(effectiveDate,(days.get(effectiveDate)??0n)+amount);
  let projected=units(a.openingAmount,currency);
  for(const d of [...days.keys()].sort()){
    projected+=days.get(d)!;
    if(a.overdraftPolicy==='forbid'&&projected<0n)fail('الحركة تسبب رصيداً سالباً في تاريخ فعال');
    if(projected>accountCapacity(currency)||projected< -accountCapacity(currency))fail('الرصيد يتجاوز سعة الحساب');
  }
  await tx.insert(movements).values({id:randomUUID(),storeId:a.storeId,accountId:a.id,operationId,signedAmount:formatUnits(amount,currency),effectiveDate});
}
async function noDuplicate(tx:Tx,storeId:string,ref:string){const [r]=await tx.select({id:operations.id}).from(operations).where(and(eq(operations.storeId,storeId),eq(operations.reference,ref))).limit(1).for('update');if(r)fail('مرجع التحويل مسجل؛ راجع الإيصال ولا تسجله بمفتاح جديد');}
async function journal(tx:Tx,user:any,opId:string,kind:string,currency:Currency,amount:bigint,incoming:boolean,effectiveDate:string,description:string,sourceType='v2_bank',sourceId=opId,transfer=false){
 const n=Number(formatUnits(amount,currency));return addJournalEntry({storeId:user.storeId,userId:user.userId,entryType:journalKind(kind),description,entryDate:effectiveDate,referenceType:sourceType,referenceId:sourceId,executor:tx,...(currency==='IQD'?{debitAmountIQD:incoming||transfer?n:0,creditAmountIQD:!incoming||transfer?n:0}:{debitAmountUSD:incoming||transfer?n:0,creditAmountUSD:!incoming||transfer?n:0})});
}
async function statement(tx:Tx,storeId:string,accountId:string,from:string,to:string){
 const a=await account(tx,storeId,accountId);if(from<a.openingDate)fail('بداية الكشف تسبق افتتاح الحساب','BAD_REQUEST');
 const ms=await tx.select().from(movements).where(and(eq(movements.storeId,storeId),eq(movements.accountId,a.id),lte(movements.effectiveDate,to))).orderBy(asc(movements.effectiveDate),asc(movements.id));
 const events:FinancialAccountEvent[]=[];
 for(const m of ms){
  const [op]=await tx.select().from(operations).where(and(eq(operations.storeId,storeId),eq(operations.id,m.operationId))).limit(1);
  let valid=!!op&&op.currency===a.currency&&op.effectiveDate===m.effectiveDate;
  if(op?.sourceType==='bank_source')valid=valid&&await bankStatementSourceValid(tx,schema,storeId,a,op,m);
  if(op&&op.sourceType!=='bank_source'){const [j]=await tx.select().from(schema.journalEntries).where(and(eq(schema.journalEntries.storeId,storeId),eq(schema.journalEntries.id,op.journalEntryId))).limit(1);const n=units(op.amount,a.currency as Currency),signed=units(m.signedAmount,a.currency as Currency);valid=valid&&!!j&&j.entryDate===op.effectiveDate&&j.referenceType===op.sourceType&&j.referenceId===op.sourceId;
   if(j){const d=cashMinor(a.currency==='IQD'?j.debitAmountIQD:j.debitAmountUSD,a.currency as Currency),c=cashMinor(a.currency==='IQD'?j.creditAmountIQD:j.creditAmountUSD,a.currency as Currency);valid=valid&&(op.kind==='transfer'||op.kind==='transfer_reversal'?d===n&&c===n:signed>0n?d===n&&c===0n:c===n&&d===0n);}
   if(j)valid=valid&&j.entryType===journalKind(op.kind)&&(a.currency==='IQD'?cashMinor(j.debitAmountUSD,'USD')===0n&&cashMinor(j.creditAmountUSD,'USD')===0n:cashMinor(j.debitAmountIQD,'IQD')===0n&&cashMinor(j.creditAmountIQD,'IQD')===0n);
   const legs=await tx.select().from(movements).where(and(eq(movements.storeId,storeId),eq(movements.operationId,op.id)));valid=valid&&(op.kind==='transfer'||op.kind==='transfer_reversal'?legs.length===2&&legs.reduce((n,l)=>n+units(l.signedAmount,a.currency as Currency),0n)===0n:legs.length===1)&& (signed<0n?-signed:signed)===n;
   for(const l of legs){const [la]=await tx.select().from(accounts).where(and(eq(accounts.storeId,storeId),eq(accounts.id,l.accountId))).limit(1);valid=valid&&!!la&&la.currency===op.currency&&l.effectiveDate===op.effectiveDate;}
   if(op.reversalOf){const [r]=await tx.select().from(schema.financialReversals).where(and(eq(schema.financialReversals.storeId,storeId),eq(schema.financialReversals.id,op.sourceId))).limit(1);const [original]=await tx.select().from(operations).where(and(eq(operations.storeId,storeId),eq(operations.id,op.reversalOf))).limit(1);const [originalLeg]=await tx.select().from(movements).where(and(eq(movements.storeId,storeId),eq(movements.operationId,op.reversalOf),eq(movements.accountId,a.id))).limit(1);valid=valid&&!!r&&!!original&&!!originalLeg&&r.sourceType===original.sourceType&&r.sourceId===original.sourceId&&r.sourceJournalEntryId===original.journalEntryId&&r.reversalJournalEntryId===op.journalEntryId&&!r.sourceCashTransactionId&&!r.reversalCashTransactionId&&r.reversalDate===op.effectiveDate&&units(originalLeg.signedAmount,a.currency as Currency)===-signed&&cashMinor(a.currency==='IQD'?r.amountIQD:r.amountUSD,a.currency as Currency)===n;}
   if(op.sourceType==='supplier_payment'){const [p]=await tx.select().from(schema.supplierPayments).where(and(eq(schema.supplierPayments.storeId,storeId),eq(schema.supplierPayments.id,op.sourceId))).limit(1);valid=valid&&!!p&&p.paymentCurrency===a.currency&&p.paymentMethod==='bank_transfer'&&!p.cashTransactionId&&p.journalEntryId===op.journalEntryId&&units(p.amountOriginal,a.currency as Currency)===n;}
   if(op.sourceType==='expense'){const [e]=await tx.select().from(schema.expenses).where(and(eq(schema.expenses.storeId,storeId),eq(schema.expenses.id,op.sourceId))).limit(1);valid=valid&&!!e&&e.paymentMethod==='transfer'&&cashMinor(a.currency==='IQD'?e.amountDinar:e.amountUSD,a.currency as Currency)===n;}
   if(op.sourceType==='debt_payment'){const [p]=await tx.select().from(schema.debtPayments).where(eq(schema.debtPayments.id,op.sourceId)).limit(1);const [d]=p?await tx.select().from(schema.debts).where(and(eq(schema.debts.id,p.debtId),eq(schema.debts.storeId,storeId))).limit(1):[];valid=valid&&!!p&&!!d&&d.currency===a.currency&&p.paymentMethod==='transfer'&&units(p.amount,a.currency as Currency)===n;}
   const cash=await tx.select({id:schema.cashRegisterTransactions.id}).from(schema.cashRegisterTransactions).where(and(eq(schema.cashRegisterTransactions.storeId,storeId),eq(schema.cashRegisterTransactions.referenceType,op.sourceType),eq(schema.cashRegisterTransactions.referenceId,op.sourceId))).limit(1);valid=valid&&cash.length===0;
  }
  events.push({id:m.id,storeId,accountId:a.id,currency:a.currency as Currency,date:m.effectiveDate,signedAmount:m.signedAmount,operationId:m.operationId,journalEntryId:op?.journalEntryId??'missing',provenanceValid:valid,sourceType:op?.sourceType,sourceId:op?.sourceId,reference:op?.reference,reversalOf:op?.reversalOf});
 }
 const opening=events.filter(e=>e.date<from).reduce((n,e)=>n+units(e.signedAmount,a.currency as Currency),units(a.openingAmount,a.currency as Currency));
 const history=events.filter(e=>e.date>=from);const closing=history.reduce((n,e)=>n+units(e.signedAmount,a.currency as Currency),opening);
 return {account:a,opening:formatUnits(opening,a.currency as Currency),closing:formatUnits(closing,a.currency as Currency),history,events,from,to,scope:'internal-financial-account' as const};
}

export const v2bankRouter=router({
 list:view.query(async({ctx})=>{requireV2(ctx.user.storeId,'bank');return db.transaction(async tx=>{await lockStoreFinance(ctx.user.storeId,tx);const all=await tx.select().from(accounts).where(eq(accounts.storeId,ctx.user.storeId)).orderBy(asc(accounts.name));return Promise.all(all.map(async a=>({...a,balance:formatUnits(await balance(tx,a),a.currency as Currency)})));});}),
 createAccount:manage.input(z.object({...consent,name:z.string().trim().min(2).max(120),kind:z.enum(['bank','wallet','other']),currency:z.enum(['IQD','USD']),openingAmount:money,openingDate:date,openingReference:reference,overdraftPolicy:z.enum(['forbid','allow']).default('forbid')})).mutation(({ctx,input})=>{requireV2(ctx.user.storeId,'bank');assertAccountingPeriodOwner(ctx.user.role);return db.transaction(async tx=>{await lockStoreFinance(ctx.user.storeId,tx);return withOperation(tx,ctx.user,'v2bank.createAccount',input,async()=>{await assertAccountingPeriodOpen({storeId:ctx.user.storeId,effectiveDate:input.openingDate,executor:tx});const n=units(input.openingAmount,input.currency);if(n<0n&&input.overdraftPolicy==='forbid')fail('الافتتاح السالب يخالف سياسة الحساب','BAD_REQUEST');const accountId=randomUUID();await tx.insert(accounts).values({id:accountId,storeId:ctx.user.storeId,name:input.name,kind:input.kind,currency:input.currency,openingAmount:formatUnits(n,input.currency),openingDate:input.openingDate,openingReference:input.openingReference,overdraftPolicy:input.overdraftPolicy,approvedBy:ctx.user.userId});return {id:accountId};});});}),
 post:manage.input(z.object({...consent,accountId:id,toAccountId:id.optional(),kind:z.enum(['deposit','withdrawal','transfer','supplier_payment','customer_collection','expense','refund']),amount:money,effectiveDate:date,reference,reason,supplierId:id.optional(),debtId:id.optional(),customerProfileId,category:z.string().trim().min(1).max(100).optional()})).mutation(async({ctx,input})=>{
  requireV2(ctx.user.storeId,'bank');if(input.kind==='supplier_payment')await permission(ctx.user,'purchasesManage');if(input.kind==='customer_collection')await permission(ctx.user,'debtsManage');
  return db.transaction(async tx=>{await lockStoreFinance(ctx.user.storeId,tx);return withOperation(tx,ctx.user,'v2bank.post',input,async()=>{
   const storeId=ctx.user.storeId;await assertAccountingPeriodOpen({storeId,effectiveDate:input.effectiveDate,executor:tx});await noDuplicate(tx,storeId,input.reference);
   const a=await account(tx,storeId,input.accountId),currency=a.currency as Currency,n=units(input.amount,currency,true);postable(n,currency,input.kind==='expense');
   const opId=randomUUID(),incoming=['deposit','customer_collection'].includes(input.kind);let sourceType='v2_bank',sourceId=opId;const amount=Number(formatUnits(n,currency));
   let target:typeof accounts.$inferSelect|undefined;
   if(input.kind==='transfer'){if(!input.toAccountId||input.toAccountId===a.id)fail('اختر حساباً آخر للتحويل','BAD_REQUEST');target=await account(tx,storeId,input.toAccountId);if(target.currency!==currency)fail('التحويل يدعم العملة نفسها فقط؛ لا تحويل عملات ضمني','BAD_REQUEST');}
   if(input.kind==='supplier_payment'){
    if(!input.supplierId)fail('اختر المورد','BAD_REQUEST');const [s]=await tx.select().from(schema.suppliers).where(and(eq(schema.suppliers.storeId,storeId),eq(schema.suppliers.id,input.supplierId))).limit(1).for('update');if(!s)fail('المورد غير موجود','NOT_FOUND');const owing=cashMinor(currency==='IQD'?s.balanceIQD:s.balanceUSD,currency);if(n>owing)fail('الدفعة أكبر من مستحق المورد','BAD_REQUEST');
    sourceType='supplier_payment';sourceId=randomUUID();await tx.update(schema.suppliers).set(currency==='IQD'?{balanceIQD:Number(formatUnits(owing-n,currency)),updatedAt:new Date()}:{balanceUSD:formatUnits(owing-n,currency),updatedAt:new Date()}).where(and(eq(schema.suppliers.id,s.id),eq(schema.suppliers.storeId,storeId)));
   }
   if(input.kind==='customer_collection'){
    if(!input.debtId)fail('اختر حساب دين العميل','BAD_REQUEST');const [d]=await tx.select().from(schema.debts).where(and(eq(schema.debts.storeId,storeId),eq(schema.debts.id,input.debtId))).limit(1).for('update');if(!d)fail('دين العميل غير موجود','NOT_FOUND');if(d.currency!==currency||d.direction!=='receivable')fail('التحصيل يتطلب ذمة لنا وبعملة الحساب','BAD_REQUEST');const total=cashMinor(d.totalAmount,currency),paid=cashMinor(d.paidAmount,currency),remain=cashMinor(d.remainingAmount,currency);if(remain!==total-paid||n>remain)fail('رصيد العميل غير متسق أو المبلغ أكبر من المستحق');
    assertDebtProfileSelection(d,input.customerProfileId);
    const [maintenance]=await tx.select({id:schema.externalMaintenance.id}).from(schema.externalMaintenance).where(eq(schema.externalMaintenance.linkedDebtId,d.id)).limit(1);
    const maintenanceLinks=await tx.select().from(schema.debtTransactions).where(eq(schema.debtTransactions.debtId,d.id));
    if(maintenance||maintenanceLinks.some(l=>l.externalMaintenanceId))fail('تحصيل الصيانة يحتاج توزيعاً على إيصالات الأجهزة؛ استخدم مسار الصيانة','BAD_REQUEST');
    const [linkedSale]=await tx.select({id:schema.sales.id}).from(schema.sales).where(and(eq(schema.sales.storeId,storeId),eq(schema.sales.linkedDebtId,d.id))).limit(1);
    if(linkedSale||maintenanceLinks.some(l=>l.saleId))fail('هذا الدين مرتبط بفاتورة؛ يلزم تكامل رد الفاتورة مع الحساب قبل التحصيل هنا','BAD_REQUEST');
    sourceType='debt_payment';sourceId=randomUUID();await tx.insert(schema.debtPayments).values({id:sourceId,debtId:d.id,amount:formatUnits(n,currency),paymentDate:input.effectiveDate,paymentMethod:'transfer',notes:stamp(opId)+' '+input.reason});await tx.update(schema.debts).set({paidAmount:formatUnits(paid+n,currency),remainingAmount:formatUnits(remain-n,currency),status:remain===n?'paid':'active',updatedAt:new Date()}).where(and(eq(schema.debts.storeId,storeId),eq(schema.debts.id,d.id)));
   }
   if(input.kind==='expense'){sourceType='expense';sourceId=randomUUID();await tx.insert(schema.expenses).values({id:sourceId,storeId,userId:ctx.user.userId,category:input.category??'other',description:input.reason,amountDinar:currency==='IQD'?amount:0,amountUSD:currency==='USD'?formatUnits(n,currency):'0',expenseDate:input.effectiveDate,paymentMethod:'transfer',reference:input.reference,notes:stamp(opId)});}
   const j=await journal(tx,ctx.user,opId,input.kind,currency,n,incoming,input.effectiveDate,input.reason,sourceType,sourceId,input.kind==='transfer');
   if(input.kind==='supplier_payment')await tx.insert(schema.supplierPayments).values({id:sourceId,storeId,supplierId:input.supplierId!,paymentDate:input.effectiveDate,paymentCurrency:currency,amountOriginal:formatUnits(n,currency),amountUSD:currency==='USD'?formatUnits(n,currency):'0',paymentMethod:'bank_transfer',reference:input.reference,cashTransactionId:null,journalEntryId:j.id,notes:stamp(opId)+' '+input.reason});
   await tx.insert(operations).values({id:opId,storeId,kind:input.kind,currency,amount:formatUnits(n,currency),effectiveDate:input.effectiveDate,reference:input.reference,sourceType,sourceId,journalEntryId:j.id,reason:input.reason,actorId:ctx.user.userId});
   await leg(tx,a,opId,incoming?n:-n,input.effectiveDate);if(target)await leg(tx,target,opId,n,input.effectiveDate);
   return {id:opId,sourceType,sourceId,journalEntryId:j.id,cashTransactionId:null,balance:formatUnits(await balance(tx,a),currency)};
  });});
 }),
 reverse:manage.input(z.object({...consent,operationId:id,effectiveDate:date,reference,reason,customerProfileId})).mutation(async({ctx,input})=>{
  requireV2(ctx.user.storeId,'bank');return db.transaction(async tx=>{await lockStoreFinance(ctx.user.storeId,tx);return withOperation(tx,ctx.user,'v2bank.reverse',input,async()=>{
   const storeId=ctx.user.storeId;await assertAccountingPeriodOpen({storeId,effectiveDate:input.effectiveDate,executor:tx});await noDuplicate(tx,storeId,input.reference);
   const [op]=await tx.select().from(operations).where(and(eq(operations.storeId,storeId),eq(operations.id,input.operationId))).limit(1).for('update');if(!op)fail('الحركة غير موجودة','NOT_FOUND');if(op.reversalOf||input.effectiveDate<op.effectiveDate)fail('لا يمكن عكس عكس أو بتاريخ يسبق الأصل','BAD_REQUEST');
   if(op.sourceType==='bank_source')fail('اعكس المستند من مساره الأصلي ثم اربط يومية العكس بالحساب نفسه؛ لا تنشئ رداً مستقلاً','BAD_REQUEST');
   if(op.kind==='supplier_payment')await permission(ctx.user,'purchasesManage');if(op.kind==='customer_collection')await permission(ctx.user,'debtsManage');
   const [prior]=await tx.select().from(operations).where(and(eq(operations.storeId,storeId),eq(operations.reversalOf,op.id))).limit(1).for('update');if(prior)fail('الحركة معكوسة بالفعل');
   const ms=await tx.select().from(movements).where(and(eq(movements.storeId,storeId),eq(movements.operationId,op.id))).orderBy(asc(movements.accountId));if(ms.length!==(op.kind==='transfer'?2:1))fail('أصل الحركة غير مكتمل');
   const currency=op.currency as Currency,n=units(op.amount,currency,true),reverseId=randomUUID();const incoming=units(ms[0].signedAmount,currency)<0n;
   const proof=await statement(tx,storeId,ms[0].accountId,op.effectiveDate,op.effectiveDate);
   if(!proof.history.find(e=>e.id===ms[0].id)?.provenanceValid)fail('أصل اليومية أو المستند أو حركات الحساب غير مطابق؛ يلزم التدقيق قبل العكس');
   const [legacyUndo]=await tx.select().from(schema.financialReversals).where(and(eq(schema.financialReversals.storeId,storeId),eq(schema.financialReversals.sourceType,op.sourceType),eq(schema.financialReversals.sourceId,op.sourceId))).limit(1);if(legacyUndo)fail('المستند معكوس من مسار آخر؛ يلزم تدقيق');
   let expense:any=null;
   if(op.kind==='supplier_payment'){
    const [p]=await tx.select().from(schema.supplierPayments).where(and(eq(schema.supplierPayments.storeId,storeId),eq(schema.supplierPayments.id,op.sourceId))).limit(1).for('update');if(!p||p.journalEntryId!==op.journalEntryId||p.cashTransactionId||units(p.amountOriginal,currency)!==n)fail('دليل المورد غير مطابق');const [s]=await tx.select().from(schema.suppliers).where(and(eq(schema.suppliers.storeId,storeId),eq(schema.suppliers.id,p.supplierId))).limit(1).for('update');if(!s)fail('المورد غير موجود','NOT_FOUND');const owing=cashMinor(currency==='IQD'?s.balanceIQD:s.balanceUSD,currency);postable(owing+n,currency);await tx.update(schema.suppliers).set(currency==='IQD'?{balanceIQD:Number(formatUnits(owing+n,currency)),updatedAt:new Date()}:{balanceUSD:formatUnits(owing+n,currency),updatedAt:new Date()}).where(and(eq(schema.suppliers.storeId,storeId),eq(schema.suppliers.id,s.id)));
   }
   if(op.kind==='customer_collection'){
    const [selectedPayment]=await tx.select().from(schema.debtPayments).where(eq(schema.debtPayments.id,op.sourceId)).limit(1);
    const [selectedDebt]=selectedPayment?await tx.select().from(schema.debts).where(and(eq(schema.debts.storeId,storeId),eq(schema.debts.id,selectedPayment.debtId))).limit(1).for('update'):[];
    if(!selectedDebt)fail('دين العميل غير موجود','NOT_FOUND');assertDebtProfileSelection(selectedDebt,input.customerProfileId);
    const [maintenance]=await tx.select({id:schema.externalMaintenance.id}).from(schema.externalMaintenance).where(eq(schema.externalMaintenance.linkedDebtId,selectedDebt.id)).limit(1);
    const maintenanceLinks=await tx.select().from(schema.debtTransactions).where(eq(schema.debtTransactions.debtId,selectedDebt.id));
    if(maintenance||maintenanceLinks.some(l=>l.externalMaintenanceId))fail('رد تحصيل الصيانة يحتاج مسار توزيع إيصالات الأجهزة','BAD_REQUEST');
    const [linkedSale]=await tx.select({id:schema.sales.id}).from(schema.sales).where(and(eq(schema.sales.storeId,storeId),eq(schema.sales.linkedDebtId,selectedDebt.id))).limit(1);
    if(linkedSale||maintenanceLinks.some(l=>l.saleId))fail('الدين مرتبط بفاتورة؛ لا يمكن رد تحصيله هنا قبل تكامل توزيع الرد','BAD_REQUEST');
    if(cashMinor(selectedDebt.remainingAmount,currency)!==cashMinor(selectedDebt.totalAmount,currency)-cashMinor(selectedDebt.paidAmount,currency))fail('رصيد العميل غير متسق قبل العكس');
    const [p]=await tx.select().from(schema.debtPayments).where(eq(schema.debtPayments.id,op.sourceId)).limit(1).for('update');const [d]=p?await tx.select().from(schema.debts).where(and(eq(schema.debts.storeId,storeId),eq(schema.debts.id,p.debtId))).limit(1).for('update'):[];if(!p||!d||d.currency!==currency||units(p.amount,currency)!==n)fail('دليل تحصيل العميل غير مطابق');const paid=cashMinor(d.paidAmount,currency),total=cashMinor(d.totalAmount,currency);if(paid<n)fail('رد العميل يتجاوز الدفعات الباقية');await tx.insert(schema.debtPayments).values({id:reverseId,debtId:d.id,amount:formatUnits(-n,currency),paymentDate:input.effectiveDate,paymentMethod:'transfer',notes:stamp(reverseId)+' '+JSON.stringify({originalPaymentId:p.id,reason:input.reason})});await tx.update(schema.debts).set({paidAmount:formatUnits(paid-n,currency),remainingAmount:formatUnits(total-paid+n,currency),status:'active',updatedAt:new Date()}).where(and(eq(schema.debts.storeId,storeId),eq(schema.debts.id,d.id)));
   }
   if(op.kind==='expense'){[expense]=await tx.select().from(schema.expenses).where(and(eq(schema.expenses.storeId,storeId),eq(schema.expenses.id,op.sourceId))).limit(1).for('update');if(!expense)fail('المصروف غير موجود','NOT_FOUND');await tx.insert(schema.expenses).values({id:reverseId,storeId,userId:ctx.user.userId,category:expense.category,description:input.reason,amountDinar:currency==='IQD'?-Number(formatUnits(n,currency)):0,amountUSD:currency==='USD'?formatUnits(-n,currency):'0',expenseDate:input.effectiveDate,paymentMethod:'transfer',reference:'reversal:'+op.sourceId,notes:stamp(reverseId)});}
   const sourceType='financial_reversal',j=await journal(tx,ctx.user,reverseId,op.kind+'_reversal',currency,n,incoming,input.effectiveDate,input.reason,sourceType,reverseId,op.kind==='transfer');
   await tx.insert(schema.financialReversals).values({id:reverseId,storeId,sourceType:op.sourceType,sourceId:op.sourceId,reversalDate:input.effectiveDate,reason:input.reason,amountIQD:currency==='IQD'?Number(formatUnits(n,currency)):0,amountUSD:currency==='USD'?formatUnits(n,currency):'0',sourceCashTransactionId:null,sourceJournalEntryId:op.journalEntryId,reversalCashTransactionId:null,reversalJournalEntryId:j.id,reversedBy:ctx.user.userId});
   await tx.insert(operations).values({id:reverseId,storeId,kind:op.kind+'_reversal',currency,amount:formatUnits(n,currency),effectiveDate:input.effectiveDate,reference:input.reference,sourceType,sourceId:reverseId,journalEntryId:j.id,reversalOf:op.id,reason:input.reason,actorId:ctx.user.userId});
   for(const m of ms){const a=await account(tx,storeId,m.accountId);await leg(tx,a,reverseId,-units(m.signedAmount,currency),input.effectiveDate);}
   return {id:reverseId,reversalOf:op.id,journalEntryId:j.id,cashTransactionId:null};
  });});
 }),
 sourceCandidates:view.input(z.object({accountId:id,from:date,to:date}).refine(v=>v.from<=v.to,'نطاق التاريخ مقلوب')).query(async({ctx,input})=>{
  requireV2(ctx.user.storeId, 'bank');
  return db.transaction(async tx=>{
   await lockStoreFinance(ctx.user.storeId,tx);const a=await account(tx,ctx.user.storeId,input.accountId);
   const js=await tx.select().from(schema.journalEntries).where(and(eq(schema.journalEntries.storeId,ctx.user.storeId),gte(schema.journalEntries.entryDate,input.from),lte(schema.journalEntries.entryDate,input.to))).orderBy(desc(schema.journalEntries.entryDate),desc(schema.journalEntries.id)).limit(200);
   const rows=[];for(const j of js){
    const [linked]=await tx.select({id:operations.id}).from(operations).where(and(eq(operations.storeId,ctx.user.storeId),eq(operations.journalEntryId,j.id))).limit(1);if(linked)continue;
    try{const proof=await loadBankSourceProof(tx,schema,ctx.user.storeId,j,a.currency as Currency);if(await userHasPermission(ctx.user,proof.permission))rows.push(bankSourceDto(j,proof,a.currency as Currency));}catch{}
   }
   return {rows,limit:200,scope:'unlinked-noncash-journals' as const};
  });
 }),
 linkSource:manage.input(z.object({...consent,accountId:id,journalEntryId:id,reference,reason})).mutation(({ctx,input})=>{
  requireV2(ctx.user.storeId, 'bank');
  return db.transaction(async tx=>{await lockStoreFinance(ctx.user.storeId,tx);return withOperation(tx,ctx.user,'v2bank.linkSource',input,()=>linkBankSourceInTransaction(tx,ctx.user,input));});
 }),
 statement:view.input(z.object({accountId:id,from:date,to:date}).refine(v=>v.from<=v.to,'نطاق التاريخ مقلوب')).query(({ctx,input})=>{requireV2(ctx.user.storeId,'bank');return db.transaction(async tx=>{await lockStoreFinance(ctx.user.storeId,tx);const result=await statement(tx,ctx.user.storeId,input.accountId,input.from,input.to);const {events,...dto}=result;return dto;});}),
 reconcile:manage.input(z.object({...consent,accountId:id,from:date,to:date,statementReference:reference,openingAmount:money,closingAmount:money,lines:z.array(z.object({lineId:id,movementId:id,date,signedAmount:money})).max(200)}).refine(v=>v.from<=v.to,'نطاق التاريخ مقلوب')).mutation(({ctx,input})=>{
  requireV2(ctx.user.storeId,'bank');return db.transaction(async tx=>{await lockStoreFinance(ctx.user.storeId,tx);return withOperation(tx,ctx.user,'v2bank.reconcile',input,async()=>{
   await assertAccountingPeriodOpen({storeId:ctx.user.storeId,effectiveDate:input.to,executor:tx});const st=await statement(tx,ctx.user.storeId,input.accountId,input.from,input.to);
   let result;try{result=reconcileFinancialAccount({id:st.account.id,storeId:ctx.user.storeId,currency:st.account.currency as Currency,openingAmount:st.account.openingAmount,from:input.from,to:input.to},st.events,{openingAmount:input.openingAmount,closingAmount:input.closingAmount,lines:input.lines});}catch{fail('سطور الكشف مكررة أو خارج النطاق أو مبالغها غير صالحة','BAD_REQUEST');}
   const [prior]=await tx.select().from(reconciliations).where(and(eq(reconciliations.storeId,ctx.user.storeId),eq(reconciliations.accountId,input.accountId),eq(reconciliations.statementReference,input.statementReference))).limit(1).for('update');if(prior)fail('مرجع الكشف محفوظ مسبقاً؛ استخدم إيصال الطلب الأصلي');
   const reviewId=randomUUID();await tx.insert(reconciliations).values({id:reviewId,storeId:ctx.user.storeId,accountId:input.accountId,dateFrom:input.from,dateTo:input.to,statementReference:input.statementReference,statementOpening:input.openingAmount,statementClosing:input.closingAmount,statementLines:JSON.stringify(input.lines),result:JSON.stringify(result),actorId:ctx.user.userId});return {id:reviewId,...result};
  });});
 }),
 reviews:view.input(z.object({accountId:id})).query(({ctx,input})=>{requireV2(ctx.user.storeId,'bank');return db.select().from(reconciliations).where(and(eq(reconciliations.storeId,ctx.user.storeId),eq(reconciliations.accountId,input.accountId))).orderBy(asc(reconciliations.createdAt));}),
});
