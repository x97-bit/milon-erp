import { z } from 'zod';
import { and, eq, inArray, desc, or } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import { nanoid } from 'nanoid';
import { db, schema as S } from './db';
import { router, protectedProcedure } from './trpc';
import { requirePermission } from './permissionMiddleware';
import { requireV2 } from './v2Gate';
import { lockStoreFinance } from './storeFinanceLock';
import { assertAccountingPeriodOpen, isCanonicalBusinessDate } from './accountingPeriodGuard';
import { withOperation, operationRequestId, operationFingerprint } from './operationReceipt';
import { parseUnits, formatUnits, convertAtSnapshot, type Currency } from '../shared/operationMoney';
import { calculateFreight, freightComponent, type CostSource } from './v2freightCost';
import { freightDocuments as D, freightAllocations as A, freightLiabilities as L } from '../drizzle/v2freight';
import { EXISTING_STOCK_SUPPLIER_ID } from '../shared/existingStock';
import { CUSTOMER_PURCHASE_SUPPLIER_ID } from '../shared/customerPurchase';
import { loadPurchaseCorrections } from './purchaseCorrection';
import { postInventoryLedger } from './rem24inventoryPosting';
import { buildFreightStatement } from './v2freightStatement';
import { freightSettlementInput, freightPaymentEligibility, freightPayments, paymentPayload, type FreightPayment } from './v4freightSettlement';
import { lockFreightPaymentChannel, postFreightPayment } from './v4freightPosting';

const ref=z.string().trim().min(1).max(64), evidenceRef=z.string().trim().min(3).max(160);
const date=z.string().refine(isCanonicalBusinessDate,'تاريخ غير صالح');
const proposal=z.object({
  optIn:z.literal(true), supplierId:ref, sourceRef:evidenceRef, effectiveDate:date, currency:z.enum(['IQD','USD']),
  reason:z.string().trim().min(3).max(300),
  lines:z.array(z.object({purchaseId:ref, weight:z.string().regex(/^[1-9]\d{0,17}$/).optional(), weightEvidenceRef:evidenceRef.optional()}).strict()).min(1).max(100),
  components:z.array(freightComponent).min(1).max(30),
}).strict();
const command=proposal.extend({requestId:operationRequestId,expectedSnapshot:z.string().regex(/^[a-f0-9]{64}$/)});
const views=protectedProcedure.use(requirePermission('purchasesView','accountingView'));
const writes=protectedProcedure.use(requirePermission('purchasesManage','accountingManage'));
type Tx=Parameters<Parameters<typeof db.transaction>[0]>[0];
const conflict=(message:string):never=>{throw new TRPCError({code:'CONFLICT',message});};
const readPayload=(s:string):any=>{try{return JSON.parse(s);}catch{return conflict('مستند تكلفة الوصول غير صالح');}};
function signedUnits(value:string|number|null,currency:Currency){const s=String(value??0);return s.startsWith('-')?-parseUnits(s.slice(1),currency):parseUnits(s,currency);}
function storedMoney(value:string|number|null,currency:Currency){const s=String(value??0);return parseUnits(currency==='IQD'?s.replace(/\.0{1,2}$/,''):s,currency);}
async function supplier(tx:Tx,storeId:string,id:string){
  if(id===EXISTING_STOCK_SUPPLIER_ID||id===CUSTOMER_PURCHASE_SUPPLIER_ID)conflict('المصدر ليس شراءً من مورد عادي');
  const [s]=await tx.select().from(S.suppliers).where(and(eq(S.suppliers.storeId,storeId),eq(S.suppliers.id,id))).limit(1).for('update');
  if(!s)throw new TRPCError({code:'NOT_FOUND',message:'المورد غير موجود في متجرك'});
  return s;
}
async function supplierAdjustment(tx:Tx,s:typeof S.suppliers.$inferSelect,currency:Currency,delta:bigint){
  const current=signedUnits(currency==='IQD'?s.balanceIQD:s.balanceUSD,currency),next=current+delta;
  const limit=currency==='IQD'?2147483647n:999999999999n;
  if(next>limit||next < -limit)conflict('رصيد المورد يتجاوز السعة');
  if(delta)await tx.update(S.suppliers).set(currency==='IQD'?{balanceIQD:Number(next)}:{balanceUSD:formatUnits(next,currency)}).where(and(eq(S.suppliers.storeId,s.storeId),eq(S.suppliers.id,s.id)));
}
async function eligible(tx:Tx,storeId:string,ids:string[],supplierId:string,currency:Currency){
  const purchases=await tx.select().from(S.supplierPurchases).where(and(eq(S.supplierPurchases.storeId,storeId),inArray(S.supplierPurchases.id,ids))).orderBy(S.supplierPurchases.id).for('update');
  const stock=await tx.select().from(S.inventory).where(and(eq(S.inventory.storeId,storeId),inArray(S.inventory.purchaseId,ids))).orderBy(S.inventory.id).for('update');
  const receipts=await tx.select().from(S.inventoryMovements).where(and(eq(S.inventoryMovements.storeId,storeId),inArray(S.inventoryMovements.referenceId,ids))).for('update');
  if(purchases.length!==ids.length)throw new TRPCError({code:'NOT_FOUND',message:'شراء غير موجود في متجرك'});
  if((await loadPurchaseCorrections(tx,storeId,ids)).length)conflict('الشراء المصحح يحتاج مراجعة تكلفة منفصلة؛ لا تستخدم السعر التاريخي');
  const sold=stock.length?await tx.select({id:S.saleItems.id}).from(S.saleItems).where(and(eq(S.saleItems.storeId,storeId),inArray(S.saleItems.inventoryId,stock.map(i=>i.id)))).limit(1):[];
  const maintained=await tx.select({id:S.maintenance.id}).from(S.maintenance).where(and(eq(S.maintenance.storeId,storeId),or(inArray(S.maintenance.purchaseId,ids),...(stock.length?[inArray(S.maintenance.inventoryId,stock.map(i=>i.id))]:[])))).limit(1);
  if(sold.length||maintained.length)conflict('للشراء تاريخ بيع أو صيانة؛ يلزم مستند تصحيح مستقل');
  return purchases.map(p=>{
    const own=stock.filter(i=>i.purchaseId===p.id);
    if(own.length!==1)conflict('يجب أن يكون للشراء صف مخزون واحد واضح');
    const i=own[0],ms=receipts.filter(m=>m.referenceId===p.id);
    if(p.supplierId!==supplierId||p.purchaseCurrency!==currency||i.supplierId!==supplierId||i.purchaseCurrency!==currency||p.status!=='in_stock'||i.status!=='in_stock'||i.itemStatus!=='ready'||i.saleId||i.reservedQuantity!==0||i.quantity!==p.quantity||p.quantity<1||p.quantity>100000||i.productType!==p.productType||i.imei!==p.imei||i.purchaseDate!==p.purchaseDate)conflict('الصنف مباع أو محجوز أو غير مطابق للشراء؛ لا تعاد كتابة تكلفة تاريخية');
    if(ms.length!==1||ms[0].inventoryItemId!==i.id||ms[0].movementType!=='in'||ms[0].source!=='purchase'||ms[0].destination!=='inventory'||ms[0].quantity!==p.quantity||ms[0].movementDate!==p.purchaseDate||ms[0].productType!==p.productType||ms[0].imei!==p.imei)conflict('إثبات استلام الشراء غير مكتمل');
    return {purchase:p,stock:i,receipt:ms[0]};
  });
}
async function prepare(tx:Tx,storeId:string,input:z.infer<typeof proposal>){
  if(new Set(input.lines.map(l=>l.purchaseId)).size!==input.lines.length)conflict('بنود شراء مكررة');
  const ids=input.lines.map(l=>l.purchaseId),s=await supplier(tx,storeId,input.supplierId);
  const bundles=await eligible(tx,storeId,ids,input.supplierId,input.currency);
  const allocations=await tx.select().from(A).where(and(eq(A.storeId,storeId),inArray(A.purchaseId,ids)));
  if(allocations.length){
    const docs=await tx.select().from(D).where(eq(D.storeId,storeId));
    if(allocations.some(a=>docs.some(d=>d.id===a.documentId&&d.kind==='post')&&!docs.some(d=>d.reversesId===a.documentId)))conflict('توجد تكلفة وصول فعالة؛ اعكس المستند قبل استبداله');
  }
  const sources:CostSource[]=bundles.map(b=>{
    const l=input.lines.find(l=>l.purchaseId===b.purchase.id)!;
    if((l.weight!==undefined)!==(l.weightEvidenceRef!==undefined))conflict('الوزن يحتاج مرجع إثبات مستقل');
    if(input.effectiveDate<b.purchase.purchaseDate)conflict('تكلفة الوصول لا تسبق الشراء');
    return {purchaseId:b.purchase.id,inventoryId:b.stock.id,quantity:b.purchase.quantity,productUnits:storedMoney(b.purchase.priceOriginal,input.currency)*BigInt(b.purchase.quantity),weight:l.weight?BigInt(l.weight):undefined};
  });
  const result=calculateFreight(input.supplierId,storeId,input.currency,sources,input.components,input.sourceRef);
  const lines=result.lines.map(l=>{
    const b=bundles.find(b=>b.purchase.id===l.purchaseId)!,quantity=BigInt(l.quantity),adjustment=BigInt(l.capitalizedUnits);
    // The current inventory/sales contract is per-unit INT IQD and two-decimal USD. Never silently round its rational allocation.
    if(adjustment%quantity!==0n)conflict('تخصيص البند لا يقبل تمثيل تكلفة الوحدة بدقة؛ اختر تخصيصاً يوافق الكمية');
    let deltaIQD=adjustment;
    if(input.currency==='USD'){
      const rate=parseUnits(b.purchase.exchangeRateAtPurchase??'0','USD');
      if(rate<=0n)conflict('لقطة سعر الصرف غير صالحة');
      const numerator=adjustment*rate;
      if(numerator%10000n!==0n)conflict('تحويل التكلفة لا يمثل ديناراً صحيحاً؛ لا يسمح بالتقريب الصامت');
      deltaIQD=convertAtSnapshot(adjustment,rate,10000n);
    }
    if(deltaIQD%quantity!==0n)conflict('تكلفة الوحدة بالدينار غير قابلة للتمثيل الدقيق');
    const beforeIQD=Number(b.stock.totalCostDinar||b.stock.purchasePriceDinar||0);
    if(!Number.isSafeInteger(beforeIQD)||beforeIQD<0||beforeIQD>2147483647)conflict('لقطة تكلفة المصدر غير صالحة');
    const afterIQD=BigInt(beforeIQD)+deltaIQD/quantity;
    const beforeUSD=b.stock.purchasePriceUSD??'0',afterUSD=parseUnits(beforeUSD,'USD')+(input.currency==='USD'?adjustment/quantity:0n);
    if(afterIQD<=0n||afterIQD>2147483647n||afterUSD<0n||afterUSD>9999999999n)conflict('التكلفة الناتجة خارج سعة المخزون أو تفعّل رجوعاً لسعر غير صحيح');
    return {...l,inventoryDeltaIQD:String(deltaIQD),snapshot:{purchase:b.purchase,stock:b.stock,receiptId:b.receipt.id,quantity:l.quantity,weightEvidenceRef:input.lines.find(x=>x.purchaseId===l.purchaseId)?.weightEvidenceRef,beforeIQD,afterIQD:Number(afterIQD),beforeStoredIQD:b.stock.totalCostDinar,beforeUSD,afterUSD:formatUnits(afterUSD,'USD')}};
  });
  return {s,result:{...result,lines}};
}
async function persist(tx:Tx,actor:{storeId:string;userId:string},id:string,result:any,effectiveDate:string,reverse=false){
  const storeId=actor.storeId;
  for(const l of result.lines){
    await tx.insert(A).values({id:nanoid(),storeId,documentId:id,purchaseId:l.purchaseId,inventoryId:l.inventoryId,capitalizedUnits:reverse?String(-BigInt(l.capitalizedUnits)):l.capitalizedUnits,expenseUnits:reverse?String(-BigInt(l.expenseUnits)):l.expenseUnits,inventoryDeltaIQD:reverse?String(-BigInt(l.inventoryDeltaIQD)):l.inventoryDeltaIQD,snapshot:JSON.stringify(l.snapshot)});
    await postInventoryLedger(tx,{actor,item:l.snapshot.stock,postingId:nanoid(),eventType:reverse?'landed_cost_reversal':'landed_cost',quantityBefore:l.quantity,quantityAfter:l.quantity,ownershipDelta:0,physicalDelta:0,reservationDelta:0,valuationDeltaDinar:Number(BigInt(l.inventoryDeltaIQD)*(reverse?-1n:1n)),unitCostDinar:reverse?l.snapshot.beforeIQD:l.snapshot.afterIQD,sourceType:'v2freight',sourceDocument:id,date:effectiveDate,reversalOf:reverse?result.originalId:undefined,notes:'تقييم تكلفة وصول فقط؛ لا أثر كمية أو قاصة'});
    await tx.update(S.inventory).set({totalCostDinar:reverse?l.snapshot.beforeStoredIQD:l.snapshot.afterIQD,purchasePriceUSD:reverse?l.snapshot.beforeUSD:l.snapshot.afterUSD}).where(and(eq(S.inventory.storeId,storeId),eq(S.inventory.id,l.inventoryId)));
  }
  for(const p of result.liabilities)await tx.insert(L).values({id:nanoid(),storeId,documentId:id,partyId:p.partyId,partyName:p.partyName,partyKind:p.partyKind,currency:result.currency,amountUnits:reverse?String(-BigInt(p.amountUnits)):p.amountUnits,effectiveDate,evidenceRef:p.evidenceRefs.join(' | ').slice(0,160)});
  // Only non-capitalized components become expenses. An unpaid accrual is not a cash payment.
  for(const c of result.components.filter((c:any)=>c.treatment==='expense')){
    const units=BigInt(c.signedUnits)*(reverse?-1n:1n),magnitude=units<0n?-units:units;
    if(magnitude>(result.currency==='IQD'?2147483647n:9999999999n))conflict('المصروف يتجاوز سعة المصدر المالي');
    await tx.insert(S.expenses).values({id:nanoid(),storeId,category:'freight_unpaid',description:`${reverse?'عكس':'استحقاق'} تكلفة وصول غير مرسملة: ${c.id} — ${c.partyName}`,expenseDate:effectiveDate,amountDinar:result.currency==='IQD'?Number(units):0,amountUSD:result.currency==='USD'?formatUnits(units,'USD'):'0',paymentMethod:'accrual',reference:id,notes:`${c.evidenceRef}; liability=${c.partyId}; no cash movement`});
  }
}

type FreightActor = {storeId:string;userId:string};
async function persistDocument(tx:Tx,ctx:{user:FreightActor},input:z.infer<typeof proposal>,s:typeof S.suppliers.$inferSelect,result:Awaited<ReturnType<typeof prepare>>['result']){
        const [duplicate]=await tx.select({id:D.id}).from(D).where(and(eq(D.storeId,ctx.user.storeId),eq(D.supplierId,input.supplierId),eq(D.sourceRef,input.sourceRef))).limit(1).for('update');
        if(duplicate)conflict('مرجع المستند مستخدم؛ لا تكرر الاعتراف المالي');
        const id=nanoid();
        await tx.insert(D).values({id,storeId:ctx.user.storeId,supplierId:input.supplierId,sourceRef:input.sourceRef,effectiveDate:input.effectiveDate,currency:input.currency,kind:'post',actorId:ctx.user.userId,reason:input.reason,payload:JSON.stringify(result)});
        await supplierAdjustment(tx,s,input.currency,BigInt(result.supplierDeltaUnits));
        await persist(tx,ctx.user,id,result,input.effectiveDate);
        return {id,...result};
}
/** New invoice lines have no database IDs at preview time. Bind each explicitly
 * confirmed acquisition amount by line index, never by the cost engine's sort. */
export async function postInvoiceCosts(tx:Tx,user:FreightActor,raw:unknown,expected:string[]){
  requireV2(user.storeId,'freight');
  const input=proposal.parse(raw);
  await assertAccountingPeriodOpen({storeId:user.storeId,effectiveDate:input.effectiveDate,executor:tx});
  const {s,result}=await prepare(tx,user.storeId,input);
  if(expected.length!==result.lines.length||input.lines.some((l,i)=>
    result.lines.find(r=>r.purchaseId===l.purchaseId)?.acquisitionUnits!==expected[i]))
    conflict('تكلفة أحد البنود لا تطابق المبلغ المعتمد؛ لم تُسجل الفاتورة');
  return persistDocument(tx,{user},input,s,result);
}

export const v2freightRouter=router({
  preview:views.input(proposal).mutation(async({ctx,input})=>{
    requireV2(ctx.user.storeId,'freight');
    return db.transaction(async tx=>{await lockStoreFinance(ctx.user.storeId,tx);await assertAccountingPeriodOpen({storeId:ctx.user.storeId,effectiveDate:input.effectiveDate,executor:tx});const {result}=await prepare(tx,ctx.user.storeId,input);return {...result,snapshot:operationFingerprint(result)};});
  }),
  post:writes.input(command).mutation(async({ctx,input})=>{
    requireV2(ctx.user.storeId,'freight');
    return db.transaction(async tx=>{
      await lockStoreFinance(ctx.user.storeId,tx);
      return withOperation(tx,ctx.user,'v2freight.post',input,async()=>{
        await assertAccountingPeriodOpen({storeId:ctx.user.storeId,effectiveDate:input.effectiveDate,executor:tx});
        const {s,result}=await prepare(tx,ctx.user.storeId,input);
        if(operationFingerprint(result)!==input.expectedSnapshot)conflict('تغيرت لقطة المعاينة؛ أعد مراجعة المستند قبل الاعتماد');
        return persistDocument(tx,ctx,input,s,result);
      });
    });
  }),
  reverse:writes.input(z.object({optIn:z.literal(true),requestId:operationRequestId,id:ref,effectiveDate:date,reason:z.string().trim().min(3).max(300)}).strict()).mutation(async({ctx,input})=>{
    requireV2(ctx.user.storeId,'freight');
    return db.transaction(async tx=>{
      await lockStoreFinance(ctx.user.storeId,tx);
      return withOperation(tx,ctx.user,'v2freight.reverse',input,async()=>{
        await assertAccountingPeriodOpen({storeId:ctx.user.storeId,effectiveDate:input.effectiveDate,executor:tx});
        const [d]=await tx.select().from(D).where(and(eq(D.storeId,ctx.user.storeId),eq(D.id,input.id))).limit(1).for('update');
        if(!d||d.kind!=='post')throw new TRPCError({code:'NOT_FOUND',message:'مستند غير موجود في متجرك'});
        if(input.effectiveDate<d.effectiveDate)conflict('العكس يجب ألا يسبق المستند الأصلي');
        const [reversal]=await tx.select({id:D.id}).from(D).where(and(eq(D.storeId,ctx.user.storeId),eq(D.reversesId,d.id))).limit(1);
        if(reversal)conflict('المستند معكوس سابقاً');
        const history=await tx.select().from(D).where(and(eq(D.storeId,ctx.user.storeId),eq(D.currency,d.currency))).for('update');
        const payments=freightPayments(ctx.user.storeId,d.currency as Currency,history).filter(p=>p.payment.originalId===d.id);
        const netPaid=payments.reduce((s,p)=>s+BigInt(p.payment.amountUnits)*(p.document.kind==='settlement'?1n:-1n),0n);
        if(netPaid!==0n || payments.some(p=>p.document.effectiveDate>input.effectiveDate))conflict('اعكس سداد المطالبات أولاً بتاريخ لا يسبق آخر تسوية؛ لا تُحذف حركة النقد أو البنك');
        const result=readPayload(d.payload),s=await supplier(tx,ctx.user.storeId,d.supplierId);
        const bundles=await eligible(tx,ctx.user.storeId,result.lines.map((l:any)=>l.purchaseId),d.supplierId,d.currency as Currency);
        for(const l of result.lines){const b=bundles.find(b=>b.stock.id===l.inventoryId);if(!b||b.stock.totalCostDinar!==l.snapshot.afterIQD||parseUnits(b.stock.purchasePriceUSD??'0','USD')!==parseUnits(l.snapshot.afterUSD,'USD')||JSON.stringify(b.purchase)!==JSON.stringify(l.snapshot.purchase))conflict('تغير المصدر أو كلفة المخزون؛ لا يعكس مستند فوق تغييرات لاحقة');}
        const id=nanoid();
        await tx.insert(D).values({id,storeId:ctx.user.storeId,supplierId:d.supplierId,sourceRef:'reversal:'+d.id,effectiveDate:input.effectiveDate,currency:d.currency,kind:'reverse',reversesId:d.id,actorId:ctx.user.userId,reason:input.reason,payload:JSON.stringify({originalId:d.id,...result})});
        await supplierAdjustment(tx,s,d.currency as Currency,-BigInt(result.supplierDeltaUnits));
        await persist(tx,ctx.user,id,{...result,originalId:d.id},input.effectiveDate,true);
        return {id,reversesId:d.id};
      });
    });
  }),
  settle:writes.input(freightSettlementInput.extend({requestId:operationRequestId})).mutation(async({ctx,input})=>{
    requireV2(ctx.user.storeId,'freight');
    if(input.channel==='bank_transfer')requireV2(ctx.user.storeId,'bank');
    if((input.channel==='bank_transfer')!==Boolean(input.accountId))throw new TRPCError({code:'BAD_REQUEST',message:'السداد البنكي يحتاج حساباً؛ السداد النقدي لا يقبل حساب بنك'});
    return db.transaction(async tx=>{
      await lockStoreFinance(ctx.user.storeId,tx);
      return withOperation(tx,ctx.user,'v2freight.settle',input,async()=>{
        await assertAccountingPeriodOpen({storeId:ctx.user.storeId,effectiveDate:input.effectiveDate,executor:tx});
        await lockFreightPaymentChannel(tx,ctx.user,input.channel);
        const [d]=await tx.select().from(D).where(and(eq(D.storeId,ctx.user.storeId),eq(D.id,input.documentId))).limit(1).for('update');
        if(!d||d.kind!=='post')throw new TRPCError({code:'NOT_FOUND',message:'مستند تكلفة الوصول غير موجود في متجرك'});
        const history=await tx.select().from(D).where(and(eq(D.storeId,ctx.user.storeId),eq(D.currency,d.currency))).for('update');
        const entries=await tx.select().from(L).where(and(eq(L.storeId,ctx.user.storeId),eq(L.currency,d.currency))).for('update');
        buildFreightStatement(ctx.user.storeId,d.currency as Currency,entries,history);
        const {source,party,units}=freightPaymentEligibility(ctx.user.storeId,d.currency as Currency,history,d.id,input.partyId,input.effectiveDate,input.amount);
        if(history.some(p=>p.supplierId===d.supplierId&&p.sourceRef===input.reference))conflict('مرجع السداد مستخدم؛ استرجع إيصال الطلب الأصلي');
        const id=nanoid(),financial=await postFreightPayment(tx,ctx.user,id,{currency:d.currency as Currency,units,partyId:party.partyId,partyName:party.partyName,channel:input.channel,accountId:input.accountId,effectiveDate:input.effectiveDate,reference:input.reference,reason:input.reason});
        const payment:FreightPayment={version:1,currency:d.currency as Currency,originalId:d.id,partyId:party.partyId,partyName:party.partyName,partyKind:party.partyKind,amountUnits:String(units),channel:input.channel,sourceRef:source.sourceRef,reference:input.reference,...financial};
        await tx.insert(D).values({id,storeId:ctx.user.storeId,supplierId:d.supplierId,sourceRef:input.reference,effectiveDate:input.effectiveDate,currency:d.currency,kind:'settlement',actorId:ctx.user.userId,reason:input.reason,payload:JSON.stringify(payment)});
        if(party.partyKind==='supplier')await supplierAdjustment(tx,await supplier(tx,ctx.user.storeId,d.supplierId),d.currency as Currency,-units);
        return {id,...payment};
      });
    });
  }),
  reverseSettlement:writes.input(z.object({optIn:z.literal(true),requestId:operationRequestId,id:ref,effectiveDate:date,reference:z.string().trim().min(3).max(100),reason:z.string().trim().min(5).max(300)}).strict()).mutation(async({ctx,input})=>{
    requireV2(ctx.user.storeId,'freight');
    return db.transaction(async tx=>{
      await lockStoreFinance(ctx.user.storeId,tx);
      return withOperation(tx,ctx.user,'v2freight.reverseSettlement',input,async()=>{
        await assertAccountingPeriodOpen({storeId:ctx.user.storeId,effectiveDate:input.effectiveDate,executor:tx});
        // Read channel before acquiring business-row locks, then reread it under the finance lock.
        const [d]=await tx.select().from(D).where(and(eq(D.storeId,ctx.user.storeId),eq(D.id,input.id))).limit(1);
        if(!d||d.kind!=='settlement')throw new TRPCError({code:'NOT_FOUND',message:'مستند السداد غير موجود في متجرك'});
        const original=paymentPayload(d);await lockFreightPaymentChannel(tx,ctx.user,original.channel);
        const history=await tx.select().from(D).where(and(eq(D.storeId,ctx.user.storeId),eq(D.currency,d.currency))).for('update');
        const entries=await tx.select().from(L).where(and(eq(L.storeId,ctx.user.storeId),eq(L.currency,d.currency))).for('update');
        buildFreightStatement(ctx.user.storeId,d.currency as Currency,entries,history);
        if(history.some(p=>p.reversesId===d.id)||input.effectiveDate<d.effectiveDate)conflict('السداد معكوس سابقاً أو تاريخ العكس يسبق الأصل');
        if(history.some(p=>p.supplierId===d.supplierId&&p.sourceRef===input.reference))conflict('مرجع العكس مستخدم؛ استرجع إيصال الطلب الأصلي');
        const id=nanoid(),financial=await postFreightPayment(tx,ctx.user,id,{currency:d.currency as Currency,units:BigInt(original.amountUnits),partyId:original.partyId,partyName:original.partyName,channel:original.channel,accountId:original.accountId??undefined,effectiveDate:input.effectiveDate,reference:input.reference,reason:input.reason,original,originalSettlementId:d.id});
        const payment:FreightPayment={...original,...financial,reference:input.reference,reversesSettlementId:d.id};
        await tx.insert(D).values({id,storeId:ctx.user.storeId,supplierId:d.supplierId,sourceRef:input.reference,effectiveDate:input.effectiveDate,currency:d.currency,kind:'settle-reverse',reversesId:d.id,actorId:ctx.user.userId,reason:input.reason,payload:JSON.stringify(payment)});
        if(original.partyKind==='supplier')await supplierAdjustment(tx,await supplier(tx,ctx.user.storeId,d.supplierId),d.currency as Currency,BigInt(original.amountUnits));
        return {id,...payment};
      });
    });
  }),
  list:views.input(z.object({optIn:z.literal(true),limit:z.number().int().min(1).max(100).default(50)})).query(async({ctx,input})=>{
    requireV2(ctx.user.storeId,'freight');
    const docs=await db.select().from(D).where(eq(D.storeId,ctx.user.storeId)).orderBy(desc(D.createdAt),desc(D.id)).limit(input.limit);
    const reversed=await db.select({id:D.reversesId}).from(D).where(and(eq(D.storeId,ctx.user.storeId),inArray(D.kind,['reverse','settle-reverse'])));
    return docs.map(d=>({...d,reversed:reversed.some(r=>r.id===d.id),result:readPayload(d.payload),payload:undefined}));
  }),
  liabilities:views.input(z.object({optIn:z.literal(true),partyId:ref.optional(),currency:z.enum(['IQD','USD']),asOf:date.optional()})).query(async({ctx,input})=>{
    requireV2(ctx.user.storeId,'freight');
    return db.transaction(async tx=>{
      await lockStoreFinance(ctx.user.storeId,tx);
      const entries=await tx.select().from(L).where(and(eq(L.storeId,ctx.user.storeId),eq(L.currency,input.currency))).orderBy(L.effectiveDate,L.documentId,L.id);
      const documents=await tx.select().from(D).where(and(eq(D.storeId,ctx.user.storeId),eq(D.currency,input.currency))).orderBy(D.effectiveDate,D.id);
      return buildFreightStatement(ctx.user.storeId,input.currency,entries,documents,{asOf:input.asOf,partyId:input.partyId});
    });
  }),
});
