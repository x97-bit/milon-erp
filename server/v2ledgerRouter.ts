import {capitalPreview,capitalInput} from './v6CapitalPreview';
import { z } from 'zod';
import { TRPCError } from '@trpc/server';
import { and, eq } from 'drizzle-orm';
import { db, schema as s } from './db';
import { router, protectedProcedure } from './trpc';
import { requirePermission } from './permissionMiddleware';
import { requireV2 } from './v2Gate';
import { lockStoreFinance } from './storeFinanceLock';
import { assertAccountingPeriodOwner } from './accountingPeriodAuthorization';
import { parseCanonicalBusinessDate } from './accountingPeriodGuard';
import { withOperation, operationRequestId, operationFingerprint } from './operationReceipt';
import { ledgerConfigs as configs, ledgerAccounts as accounts, ledgerMappings as mappings, ledgerEntries as entries, ledgerLines as lines } from '../drizzle/v2ledger';
import { sourceTypes, categories, defaultChart, uid, fail, scoped, config, financialSource, mappedLines, saveEntry, reportRows, trial, sourceList, assertMappingPolicy } from './v2ledgerService';
import { compareLedgerSource, reconcileLedgerMovements } from './v2ledgerReconciliation';
import { periodTrialBalance } from './v4ledgerPeriods';
import { ledgerCoverage } from './v4ledgerCoverage';
import { coverageForSources } from './v5ledgerCoverage';
import { isLedgerPolicyHold } from './v5ledgerPolicy';
import { auditShadowEntries, compareShadowReversal, reconciliationCoverage } from './v5ledgerReconciliation';
import { reconcileLedgerSavedSource as reconcileSavedSource, verifySavedLedgerOriginal, verifySavedLedgerReversal } from './v2ledgerReconciliation';

const date=z.string().transform(parseCanonicalBusinessDate), ref=z.string().trim().min(3).max(255), id=z.string().min(1).max(128), currency=z.enum(['IQD','USD']);
const opt={optIn:z.literal(true)}, command={...opt,requestId:operationRequestId};
const sourceInput=z.object({...opt,type:z.enum(sourceTypes),id});
const range=z.object({...opt,from:date,through:date}).refine(v=>v.from<=v.through,'نطاق تاريخ غير صالح');
const view=protectedProcedure.use(requirePermission('accountingView'));
const manage=protectedProcedure.use(requirePermission('accountingManage'));
async function write<T>(ctx:any,kind:string,input:any,fn:(tx:any)=>Promise<T>):Promise<T>{
 return db.transaction(async tx=>{await lockStoreFinance(ctx.user.storeId,tx);return withOperation(tx,ctx.user,'v2ledger.'+kind,input,()=>fn(tx));});
}
async function post(tx:any,user:any,input:any){
 const c=await config(tx,user.storeId),source=await financialSource(tx,user.storeId,input.type,input.id);
 if(source.date<c.cutoverDate)fail('المصدر سابق لتاريخ القطع؛ وثق الافتتاح بدلاً من ترحيل التاريخ');
 if(input.type==='payroll_cost'){const [alias]=await tx.select().from(entries).where(and(eq(entries.storeId,user.storeId),eq(entries.sourceType,'journal_event'),eq(entries.sourceId,source.evidence.journalEntryId)));if(alias)fail('يومية الراتب مرحّلة مسبقاً؛ اعكس القيد البديل وراجع القطع قبل إثبات الكلفة الأصلية');}
 const originals=await tx.select().from(entries).where(and(eq(entries.storeId,user.storeId),eq(entries.sourceType,input.type),eq(entries.sourceId,input.id)));
 if(originals.length>1)fail('المصدر له أكثر من قيد؛ يلزم فحص مستقل');const old=originals[0];
 if(old){
  if(old.sourceFingerprint!==operationFingerprint(source))fail('المصدر تغير بعد الترحيل؛ استخدم عكساً موثقاً');
  const [reversed]=await tx.select().from(entries).where(and(eq(entries.storeId,user.storeId),eq(entries.reversalOf,old.id)));if(reversed)fail('قيد المصدر معكوس؛ لا يجوز إعادة اعتباره ترحيلاً فعالاً');
  const saved=await tx.select().from(lines).where(and(eq(lines.storeId,user.storeId),eq(lines.entryId,old.id)));
  if(old.kind==='reversal'){
   if(!source.reversal||old.reversalOf!==source.reversal.entryId||old.effectiveDate!==source.date)fail('هوية قيد العكس المحفوظ لا تطابق مصدره');
   const [original]=await tx.select().from(entries).where(scoped(entries,user.storeId,old.reversalOf));
   const originalLines=await tx.select().from(lines).where(and(eq(lines.storeId,user.storeId),eq(lines.entryId,old.reversalOf)));
   if(verifySavedLedgerOriginal(original,originalLines)!=='MATCH'||verifySavedLedgerReversal(old,original)!=='MATCH'||compareShadowReversal(old,original,originalLines,saved)!=='MATCH')fail('قيد العكس المحفوظ لا يطابق أصل العكس وسطوره؛ لا نجاح شكلي');
  }else if(verifySavedLedgerOriginal(old,saved)!=='MATCH')fail('القيد المحفوظ لا يطابق مصدره؛ لا نجاح شكلي');
  return {id:old.id,mode:'SHADOW' as const,effectiveDate:old.effectiveDate,lineCount:saved.length};
 }
 if(source.reversal){const prior=await tx.select().from(entries).where(and(eq(entries.storeId,user.storeId),eq(entries.reversalOf,source.reversal.entryId)));if(prior.length)fail('القيد معكوس بالفعل؛ لا عكس ثان من مسار آخر');}
 const entryId=uid(user.storeId),newLines=await mappedLines(tx,user.storeId,source,entryId);
 return saveEntry(tx,user,{id:entryId,sourceType:input.type,sourceId:input.id,date:source.date,kind:source.reversal?'reversal':source.kind,reversalOf:source.reversal?.entryId,source,approvalRef:input.approvalRef},newLines);
}
export const v2ledgerRouter=router({
 capitalPreview:view.use(requirePermission('maintenanceView')).use(requirePermission('inventoryView')).input(capitalInput).query(async({ctx,input})=>{
  const storeId=ctx.user.storeId;requireV2(storeId,'ledger');
  const [event]=await db.select().from(s.maintenanceEvents).where(and(eq(s.maintenanceEvents.storeId,storeId),eq(s.maintenanceEvents.id,input.eventId))).limit(1);
  return capitalPreview(storeId,event,input);
 }),
 configuration:view.input(z.object(opt)).query(async({ctx})=>{
  requireV2(ctx.user.storeId,'ledger');
  const [c]=await db.select().from(configs).where(eq(configs.storeId,ctx.user.storeId));
  return {scope:{storeId:ctx.user.storeId,userId:ctx.user.userId},config:c??null,accounts:await db.select().from(accounts).where(eq(accounts.storeId,ctx.user.storeId)),mappings:await db.select().from(mappings).where(eq(mappings.storeId,ctx.user.storeId)),periods:await db.select().from(s.accountingPeriods).where(eq(s.accountingPeriods.storeId,ctx.user.storeId)),sourceTypes,coverage:{...ledgerCoverage,...coverageForSources(sourceTypes)}};
 }),
 configure:manage.input(z.object({...command,cutoverDate:date,policyRef:ref,seedDefaultChart:z.boolean().default(false)})).mutation(async({ctx,input})=>{
  requireV2(ctx.user.storeId,'ledger');assertAccountingPeriodOwner(ctx.user.role);
  return write(ctx,'configure',input,async tx=>{
   const [old]=await tx.select().from(configs).where(eq(configs.storeId,ctx.user.storeId));
   if(old)fail('سياسة القطع معتمدة وغير قابلة لإعادة الكتابة؛ لا تمس الأرصدة القديمة');
   await tx.insert(configs).values({storeId:ctx.user.storeId,mode:'SHADOW',cutoverDate:input.cutoverDate,policyRef:input.policyRef,approvedBy:ctx.user.userId});
   if(input.seedDefaultChart)await tx.insert(accounts).values(defaultChart.flatMap(([code,name,category])=>['IQD','USD'].map(currency=>({id:uid(ctx.user.storeId),storeId:ctx.user.storeId,code,name,category,currency,control:code,approvalRef:input.policyRef}))));
   return {mode:'SHADOW' as const,cutoverDate:input.cutoverDate,historicalMigration:false};
  });
 }),
 addAccount:manage.input(z.object({...command,code:z.string().trim().min(1).max(64),name:ref,category:z.enum(categories),currency,control:z.string().trim().min(1).max(64),approvalRef:ref})).mutation(async({ctx,input})=>{
  requireV2(ctx.user.storeId,'ledger');assertAccountingPeriodOwner(ctx.user.role);
  return write(ctx,'addAccount',input,async tx=>{await config(tx,ctx.user.storeId);const accountId=uid(ctx.user.storeId);await tx.insert(accounts).values({id:accountId,storeId:ctx.user.storeId,code:input.code,name:input.name,category:input.category,currency:input.currency,control:input.control,approvalRef:input.approvalRef});return {id:accountId};});
 }),
 map:manage.input(z.object({...command,eventKey:z.string().regex(/^[a-z_]+\.[a-z_.]+$/).max(100),currency,debitAccountId:id,creditAccountId:id,approvalRef:ref})).mutation(async({ctx,input})=>{
  requireV2(ctx.user.storeId,'ledger');assertAccountingPeriodOwner(ctx.user.role);
  return write(ctx,'map',input,async tx=>{await config(tx,ctx.user.storeId);if(input.debitAccountId===input.creditAccountId)fail('حسابا القيد يجب أن يكونا مختلفين');
   const selected=[];for(const accountId of [input.debitAccountId,input.creditAccountId]){const [a]=await tx.select().from(accounts).where(scoped(accounts,ctx.user.storeId,accountId));if(!a||a.currency!==input.currency)fail('حساب مفقود أو متجر/عملة مختلفان');selected.push(a);}
   assertMappingPolicy(input.eventKey,selected[0],selected[1]);
   const [old]=await tx.select().from(mappings).where(and(eq(mappings.storeId,ctx.user.storeId),eq(mappings.eventKey,input.eventKey),eq(mappings.currency,input.currency)));
   const data={debitAccountId:input.debitAccountId,creditAccountId:input.creditAccountId,approvalRef:input.approvalRef};
   if(old)await tx.update(mappings).set(data).where(scoped(mappings,ctx.user.storeId,old.id));else await tx.insert(mappings).values({...data,id:uid(ctx.user.storeId),storeId:ctx.user.storeId,eventKey:input.eventKey,currency:input.currency});
   return {eventKey:input.eventKey,currency:input.currency};
  });
 }),
 createPeriod:manage.input(z.object({...command,from:date,through:date,approvalRef:ref}).refine(v=>v.from<=v.through)).mutation(async({ctx,input})=>{
  requireV2(ctx.user.storeId,'ledger');assertAccountingPeriodOwner(ctx.user.role);
  return write(ctx,'createPeriod',input,async tx=>{await config(tx,ctx.user.storeId);const existing=await tx.select().from(s.accountingPeriods).where(eq(s.accountingPeriods.storeId,ctx.user.storeId));if(existing.some((p:any)=>p.periodStart<=input.through&&p.periodEnd>=input.from))fail('الفترة تتداخل مع فترة موجودة');const periodId=uid(ctx.user.storeId.slice(0,24));await tx.insert(s.accountingPeriods).values({id:periodId,storeId:ctx.user.storeId,periodStart:input.from,periodEnd:input.through,status:'open',closingNotes:input.approvalRef});return {id:periodId};});
 }),
 setPeriodStatus:manage.input(z.object({...command,id:z.string().max(64),status:z.enum(['open','closed']),reason:ref})).mutation(async({ctx,input})=>{
  requireV2(ctx.user.storeId,'ledger');assertAccountingPeriodOwner(ctx.user.role);
  return write(ctx,'setPeriodStatus',input,async tx=>{await config(tx,ctx.user.storeId);const [p]=await tx.select().from(s.accountingPeriods).where(scoped(s.accountingPeriods,ctx.user.storeId,input.id));if(!p)throw new TRPCError({code:'NOT_FOUND'});
   await tx.update(s.accountingPeriods).set(input.status==='closed'?{status:'closed',closingNotes:input.reason,closedBy:ctx.user.userId,closedAt:new Date()}:{status:'open',reopenReason:input.reason,reopenedBy:ctx.user.userId,reopenedAt:new Date()}).where(scoped(s.accountingPeriods,ctx.user.storeId,input.id));return {id:p.id,status:input.status};});
 }),
 opening:manage.input(z.object({...command,date,approvalRef:ref,basisRef:ref,lines:z.array(z.object({accountId:id,currency,debitMinor:z.string().regex(/^\d{1,30}$/),creditMinor:z.string().regex(/^\d{1,30}$/),sourceRowRef:ref})).min(2).max(200)})).mutation(async({ctx,input})=>{
  requireV2(ctx.user.storeId,'ledger');assertAccountingPeriodOwner(ctx.user.role);
  return write(ctx,'opening',input,async tx=>{const c=await config(tx,ctx.user.storeId);if(input.date!==c.cutoverDate)fail('تاريخ الافتتاح يجب أن يساوي تاريخ القطع');const [old]=await tx.select().from(entries).where(and(eq(entries.storeId,ctx.user.storeId),eq(entries.sourceType,'opening')));if(old)fail('يوجد افتتاح موثق؛ التصحيح بقيد عكس لا بافتتاح ثان');const entryId=uid(ctx.user.storeId);
   return saveEntry(tx,ctx.user,{id:entryId,sourceType:'opening',sourceId:'approved-opening',date:input.date,kind:'opening_balance',source:{basisRef:input.basisRef,lines:input.lines},approvalRef:input.approvalRef},input.lines.map(l=>({...l,id:uid(ctx.user.storeId),entryId,storeId:ctx.user.storeId,mappingSnapshot:JSON.stringify({basisRef:input.basisRef,approvalRef:input.approvalRef})})));});
 }),
 adjustment:manage.input(z.object({...command,date,approvalRef:ref,basisRef:ref,reference:id,reason:ref,exchangeEvidence:ref.optional(),lines:z.array(z.object({accountId:id,currency,debitMinor:z.string().regex(/^\d{1,30}$/),creditMinor:z.string().regex(/^\d{1,30}$/),sourceRowRef:ref})).min(2).max(200)})).mutation(async({ctx,input})=>{
  requireV2(ctx.user.storeId,'ledger');assertAccountingPeriodOwner(ctx.user.role);
  return write(ctx,'adjustment',input,async tx=>{const entryId=uid(ctx.user.storeId);return saveEntry(tx,ctx.user,{id:entryId,sourceType:'adjustment',sourceId:input.reference,date:input.date,kind:'adjustment',source:{basisRef:input.basisRef,reason:input.reason,exchangeEvidence:input.exchangeEvidence??null,lines:input.lines},approvalRef:input.approvalRef},input.lines.map(l=>({...l,id:uid(ctx.user.storeId),entryId,storeId:ctx.user.storeId,mappingSnapshot:JSON.stringify({basisRef:input.basisRef,approvalRef:input.approvalRef})})));});
 }),
 preview:view.input(sourceInput).query(async({ctx,input})=>{
  requireV2(ctx.user.storeId,'ledger');return db.transaction(async tx=>{const c=await config(tx,ctx.user.storeId),source=await financialSource(tx,ctx.user.storeId,input.type,input.id);if(source.date<c.cutoverDate)fail('المصدر سابق لتاريخ القطع');const newLines=await mappedLines(tx,ctx.user.storeId,source,'preview');return {source,lines:newLines};});
 }),
 post:manage.input(sourceInput.extend({requestId:operationRequestId,approvalRef:ref})).mutation(async({ctx,input})=>{
  requireV2(ctx.user.storeId,'ledger');return write(ctx,'post',input,tx=>post(tx,ctx.user,input));
 }),
 reverse:manage.input(z.object({...command,id,date,reason:ref,approvalRef:ref})).mutation(async({ctx,input})=>{
  requireV2(ctx.user.storeId,'ledger');return write(ctx,'reverse',input,async tx=>{
   const [original]=await tx.select().from(entries).where(scoped(entries,ctx.user.storeId,input.id));if(!original||original.kind==='reversal')fail('قيد أصلي غير موجود أو هو عكس');if(input.date<original.effectiveDate)fail('العكس لا يسبق تاريخ الأصل');
   const [existing]=await tx.select().from(entries).where(and(eq(entries.storeId,ctx.user.storeId),eq(entries.reversalOf,original.id)));if(existing)fail('القيد معكوس بالفعل');
   const oldLines=await tx.select().from(lines).where(and(eq(lines.storeId,ctx.user.storeId),eq(lines.entryId,original.id)));const entryId=uid(ctx.user.storeId);
   if(verifySavedLedgerOriginal(original,oldLines)!=='MATCH')fail('أصل العكس لا يطابق مصدره وبصمته وسطوره المحفوظة');
   return saveEntry(tx,ctx.user,{id:entryId,sourceType:'reversal',sourceId:original.id,date:input.date,kind:'reversal',source:{originalId:original.id,sourceSnapshot:JSON.parse(original.sourceSnapshot),reason:input.reason},approvalRef:input.approvalRef,reversalOf:original.id},oldLines.map((l:any)=>({...l,id:uid(ctx.user.storeId),entryId,debitMinor:l.creditMinor,creditMinor:l.debitMinor,reversesLineId:l.id})));
  });
 }),
 sources:view.input(range.and(z.object({type:z.enum(sourceTypes)}))).query(async({ctx,input})=>{
  requireV2(ctx.user.storeId,'ledger');return db.transaction(async tx=>{await config(tx,ctx.user.storeId);const result=await sourceList(tx,ctx.user.storeId,input.from,input.through,input.type);if(result.length>500)fail('ضيّق نطاق القراءة إلى أقل من 501 مستند');return result;});
 }),
 trialBalance:view.input(range).query(async({ctx,input})=>{
  requireV2(ctx.user.storeId,'ledger');return db.transaction(async tx=>{await config(tx,ctx.user.storeId);return trial(await reportRows(tx,ctx.user.storeId,input.through),await tx.select().from(accounts).where(eq(accounts.storeId,ctx.user.storeId)),input.from,input.through);});
 }),
 periodTrialBalance:view.input(range).query(async({ctx,input})=>{
  requireV2(ctx.user.storeId,'ledger');return db.transaction(async tx=>{await config(tx,ctx.user.storeId);return periodTrialBalance(await reportRows(tx,ctx.user.storeId,input.through),await tx.select().from(accounts).where(eq(accounts.storeId,ctx.user.storeId)),await tx.select().from(s.accountingPeriods).where(eq(s.accountingPeriods.storeId,ctx.user.storeId)),input.from,input.through,trial);});
 }),
 statement:view.input(range.and(z.object({accountId:id}))).query(async({ctx,input})=>{
  requireV2(ctx.user.storeId,'ledger');return db.transaction(async tx=>{await config(tx,ctx.user.storeId);const [a]=await tx.select().from(accounts).where(scoped(accounts,ctx.user.storeId,input.accountId));if(!a)throw new TRPCError({code:'NOT_FOUND'});const rows=(await reportRows(tx,ctx.user.storeId,input.through)).filter((l:any)=>l.accountId===a.id);let balance=rows.filter((l:any)=>l.effectiveDate<input.from).reduce((n:bigint,l:any)=>n+BigInt(l.debitMinor)-BigInt(l.creditMinor),0n);const openingMinor=String(balance);const movements=rows.filter((l:any)=>l.effectiveDate>=input.from).map((l:any)=>{balance+=BigInt(l.debitMinor)-BigInt(l.creditMinor);return {...l,balanceMinor:String(balance)};});return {mode:'SHADOW' as const,account:a,openingMinor,closingMinor:String(balance),movements};});
 }),
 reconciliation:view.input(range.and(z.object({types:z.array(z.enum(sourceTypes)).min(1).max(sourceTypes.length)}))).query(async({ctx,input})=>{
  requireV2(ctx.user.storeId,'ledger');return db.transaction(async tx=>{
   const c=await config(tx,ctx.user.storeId);if(input.from<c.cutoverDate)fail('المقارنة لا تشمل التاريخ السابق للافتتاح');if(new Set(input.types).size!==input.types.length)fail('مصدر مكرر');
   const allEntries=await tx.select().from(entries).where(eq(entries.storeId,ctx.user.storeId));const allLines=await tx.select().from(lines).where(eq(lines.storeId,ctx.user.storeId));const checks:any[]=[];
   const expected:any[]=[],actual:any[]=[];
   const independentSourceChecks:any[]=[],independentExpected:any[]=[];
   const selectedEntries=allEntries.filter((e:any)=>e.effectiveDate>=input.from&&e.effectiveDate<=input.through&&(input.types.includes(e.sourceType)||e.kind==='reversal'&&allEntries.some((o:any)=>o.id===e.reversalOf&&input.types.includes(o.sourceType))));
   const selectedIds=new Set(selectedEntries.map((e:any)=>e.id));actual.push(...allLines.filter((l:any)=>selectedIds.has(l.entryId)));
   const expectedReversals=new Set<string>();
   for(const type of input.types){const candidates=await sourceList(tx,ctx.user.storeId,input.from,input.through,type);if(candidates.length>500)fail('ضيّق نطاق المقارنة؛ النتائج لا يجوز اقتطاعها');
    const seen=new Set<string>();for(const candidate of candidates){if(candidate.date<input.from||candidate.date>input.through)continue;seen.add(candidate.id);try{
      const source=await financialSource(tx,ctx.user.storeId,type,candidate.id);
      const matching=allEntries.filter((e:any)=>e.sourceType===type&&e.sourceId===candidate.id);
      if(matching.length>1){checks.push({type,id:candidate.id,status:'DUPLICATE_SOURCE_ENTRY'});independentSourceChecks.push({type,id:candidate.id,status:'DUPLICATE_SOURCE_ENTRY'});continue;}
      const entry=matching[0];const posted=entry?allLines.filter((l:any)=>l.entryId===entry.id):[];
      if(!source.reversal){const check=reconcileSavedSource(source,entry,posted);independentSourceChecks.push({type,id:candidate.id,entryId:entry?.id??null,status:check.status});independentExpected.push(...check.expected);}
      try{
       const boundBank=source.legs.some(l=>l.debitCode?.startsWith('financial_account:')||l.creditCode?.startsWith('financial_account:'));
       const historic=entry&&!source.reversal&&boundBank;
       if(historic&&(entry.storeId!==ctx.user.storeId||entry.sourceFingerprint!==operationFingerprint(source)||verifySavedLedgerOriginal(entry,posted)!=='MATCH'))fail('دليل القيد البنكي المحفوظ لا يطابق مصدره');
       const projected=await mappedLines(tx,ctx.user.storeId,source,'compare',historic?posted:undefined);if(source.reversal)expectedReversals.add(source.reversal.entryId);expected.push(...projected);
      const reversedOutsideRange=entry&&allEntries.some((e:any)=>e.reversalOf===entry.id&&(e.effectiveDate<input.from||e.effectiveDate>input.through));
      const status=entry&&entry.effectiveDate!==source.date?'DATE_DIFFERENCE':compareLedgerSource(source,projected,entry,posted,!!reversedOutsideRange);
      checks.push({type,id:candidate.id,entryId:entry?.id??null,status});
      }catch(e:any){checks.push({type,id:candidate.id,status:isLedgerPolicyHold(e)?'POLICY_HOLD':'UNMAPPED_OR_INVALID',message:e.message});}
     }catch(e:any){const status=isLedgerPolicyHold(e)?'POLICY_HOLD':'UNMAPPED_OR_INVALID';checks.push({type,id:candidate.id,status,message:e.message});independentSourceChecks.push({type,id:candidate.id,status,message:e.message});}}
    for(const e of allEntries.filter((e:any)=>e.sourceType===type&&e.effectiveDate>=input.from&&e.effectiveDate<=input.through&&!seen.has(e.sourceId))){checks.push({type,id:e.sourceId,entryId:e.id,status:'SOURCE_MISSING_REVIEW'});independentSourceChecks.push({type,id:e.sourceId,entryId:e.id,status:'SOURCE_MISSING_REVIEW'});}
   }
   for(const e of selectedEntries.filter((e:any)=>e.kind==='reversal')){
    const original=allEntries.find((o:any)=>o.id===e.reversalOf),oldLines=allLines.filter((l:any)=>l.entryId===original?.id),reversedLines=allLines.filter((l:any)=>l.entryId===e.id);
    const integrity=verifySavedLedgerOriginal(original,oldLines);
    const document=verifySavedLedgerReversal(e,original);
    const status=integrity!=='MATCH'?'REVERSAL_ORIGINAL_'+integrity:document!=='MATCH'?document:compareShadowReversal(e,original,oldLines,reversedLines);
    if(e.reversalOf&&!expectedReversals.has(e.reversalOf)&&original)expected.push(...oldLines.map((l:any)=>({...l,debitMinor:l.creditMinor,creditMinor:l.debitMinor})));
    checks.push({type:'reversal',id:e.sourceId,entryId:e.id,status:'REVERSAL_MOVEMENT_REVIEW',verificationStatus:allEntries.filter((o:any)=>o.reversalOf===e.reversalOf).length===1?status:'DUPLICATE_REVERSAL',effectiveDate:e.effectiveDate});
    const independentStatus=allEntries.filter((o:any)=>o.reversalOf===e.reversalOf).length===1?status:'DUPLICATE_REVERSAL';
    independentSourceChecks.push({type:'reversal',id:e.sourceId,entryId:e.id,status:independentStatus});
    if(original)independentExpected.push(...oldLines.map((l:any)=>({...l,debitMinor:l.creditMinor,creditMinor:l.debitMinor})));
   }
   const balances=reconcileLedgerMovements(expected,actual),entryChecks=auditShadowEntries(selectedEntries,allLines);
   const independentBalances=reconcileLedgerMovements(independentExpected,actual),independentClean=independentSourceChecks.every(c=>c.status==='MATCH'||c.status==='POLICY_HOLD')&&independentBalances.every(b=>b.debitDifferenceMinor==='0'&&b.creditDifferenceMinor==='0')&&entryChecks.every(c=>c.status==='BALANCED');
   const independentSourceStatus=!independentClean?'REVIEW':independentSourceChecks.some(c=>c.status==='POLICY_HOLD')?'POLICY_HOLD':independentSourceChecks.length?'MATCH':'INCOMPLETE';
   return {mode:'SHADOW' as const,basis:'SELECTED_SOURCE_MOVEMENT_EXCLUDING_OPENING',coverage:input.types,unsupportedBusinessSources:ledgerCoverage.excluded,excludedSourceTypes:sourceTypes.filter(type=>!input.types.includes(type)),reversalsIncluded:true,checks,balances,entryChecks,independentSourceChecks,independentBalances,independentSourceStatus,sqlIntegrationStatus:'NOT_EXECUTED' as const,...reconciliationCoverage(input.types,sourceTypes,checks,balances,entryChecks)};
  });
 }),
});
