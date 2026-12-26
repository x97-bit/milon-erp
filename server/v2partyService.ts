import { TRPCError } from '@trpc/server';
import { and, eq, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { schema } from './db';
import { requireParty } from './partyAccess';
import { userHasPermission } from './permissionMiddleware';
import { ledgerMinor, formatMinor } from './partyVouchers';
import { claims } from './unifiedclaims';
import { courier } from './unifiedcourier';
import { technicianBalance, eventMetadata } from './maintenanceFinancialRules';
import { installmentDueDate } from '../shared/installmentDueDate';
import { businessDate } from '../shared/businessDate';
import { v2PartyLegs, v2PartySettlements, v2PartyAdvances, v2PartyVouchers } from '../drizzle/v2party';
import type { TRPCContext } from './trpc';
import { loadSupplierSettlementHistory, supplierSettlementState, selectSupplierInvoice } from './supplierSettlement';
import { PRETURN_PAYMENT_LINK } from './v2preturnEvidence';
import type { UnifiedScope } from '../shared/unified';
export type Source = 'debt'|'supplier'|'installment'|'delivery'|'technician_internal'|'technician_external';
export type Currency = 'IQD'|'USD';
export type Target = {sourceType:Source;sourceId:string;currency:Currency;expectedRemaining:string;amount:string;purchaseId?:string};
export type Claim = {sourceType:Source;sourceId:string;currency:Currency;side:'receivable'|'payable';remaining:bigint;paid:bigint;total:bigint;row:any};
export const deny = (message:string):never=>{throw new TRPCError({code:'CONFLICT',message});};
export function compareClaimKeys(a:{sourceType:string;sourceId:string;currency:string},b:{sourceType:string;sourceId:string;currency:string}){
  const x=`${a.sourceType}:${a.sourceId}:${a.currency}`,y=`${b.sourceType}:${b.sourceId}:${b.currency}`;
  return x<y?-1:x>y?1:0;
}
export function planSetoff(r:Claim,p:Claim,amount:bigint,payableAmount:bigint){
  if(!['IQD','USD'].includes(r.currency)||!['IQD','USD'].includes(p.currency)||r.side!=='receivable'||p.side!=='payable'||r.currency!==p.currency||amount<=0n||amount!==payableAmount||amount>r.remaining||amount>p.remaining||r.sourceType===p.sourceType&&r.sourceId===p.sourceId)return deny('المقاصة تتطلب مطالبتين مستقلتين متقابلتين بالعملة والمبلغ نفسيهما');
  return amount;
}
export function currencyClaimTotals(rows:{currency:string;side:string;remaining:string}[]){
  return (['IQD','USD'] as const).map(currency=>{
    const sum=(side:string)=>rows.filter(r=>r.currency===currency&&r.side===side).reduce((total,r)=>total+ledgerMinor(r.remaining,currency),0n);
    const receivable=sum('receivable'),payable=sum('payable');
    return {currency,receivable:formatMinor(receivable,currency),payable:formatMinor(payable,currency),net:formatMinor(receivable-payable,currency)};
  });
}
export function installmentAllocationState(row:any,paid:bigint,remaining:bigint,currency:Currency,today=businessDate()){
  const monthly=ledgerMinor(row.monthlyPayment,currency),down=ledgerMinor(row.downPayment,currency),months=row.numberOfMonths;
  if(monthly<=0n||!Number.isSafeInteger(months)||months<=0||paid<down)return deny('جدول القسط غير صالح للتخصيص أو العكس');
  const paidMonths=remaining===0n?months:Math.min(months,Number((paid-down)/monthly));
  const nextPaymentDate=remaining===0n?null:installmentDueDate(row.startDate,Math.min(months,paidMonths+1));
  return {paidMonths,nextPaymentDate,status:remaining===0n?'completed':nextPaymentDate!<today?'overdue':'active'};
}
export async function query(tx:any,q:any):Promise<any[]>{const [r]=await tx.execute(q);if(!Array.isArray(r))throw Error('Invalid party query');return r;}
export async function sourcePermission(ctx:TRPCContext,source:Source,write=true){
  const keys:Parameters<typeof userHasPermission>[1][] = source==='debt'?['debtsView',...(write?['debtsManage' as const]:[])]:
    source==='supplier'?['suppliersView','purchasesView',...(write?['suppliersManage' as const]:[])]:
    source==='installment'?['installmentsView',...(write?['installmentsManage' as const]:[])]:
    source==='delivery'?['salesView',...(write?['accountingManage' as const]:[])]:['maintenanceView','maintenancePrice',...(write?['accountingManage' as const]:[])];
  for(const k of keys)if(!await userHasPermission(ctx.user,k))throw new TRPCError({code:'FORBIDDEN',message:'لا تملك صلاحيات دفتر مصدر المطالبة'});
}
export async function financialParty(tx:any,ctx:TRPCContext,partyId:string,write=true){
  const party=await requireParty(tx,ctx,`party:${partyId}`,write);
  const roles=await query(tx,sql`SELECT role,source_key FROM xm_party_links WHERE store_id=${ctx.user!.storeId} AND party_id=${partyId}`);
  for(const role of roles){
    if(role.role==='supplier')await sourcePermission(ctx,'supplier',write);
    if(role.role==='delivery')await sourcePermission(ctx,'delivery',write);
    if(role.role==='employee')await sourcePermission(ctx,'technician_internal',write);
    if(!['customer','supplier','delivery','employee'].includes(role.role)||!new RegExp(`^${role.role}:[A-Za-z0-9_-]{1,64}$`).test(role.source_key??''))return deny('رابط صفة الطرف غير صالح');
    // A historical/orphan link never authorizes a foreign or removed profile.
    await requireParty(tx,ctx,role.source_key,write);
  }
  return party;
}
function scope(storeId:string,partyId:string,extra:any):UnifiedScope{return {storeId,partyId,can:{debt:false,supplier:false,installment:false,delivery:false,sale:false,maintenance:false,voucher:false},...extra};}
async function linked(tx:any,storeId:string,partyId:string,role:string,sourceKey?:string,write=true){
  const r=await query(tx,sql`SELECT party_id,source_key FROM xm_party_links WHERE store_id=${storeId} AND party_id=${partyId} AND role=${role} ${write?sql`FOR UPDATE`:sql``}`);
  if(r.length!==1 || sourceKey && r[0].source_key!==sourceKey)return deny('رابط المصدر لا يطابق الطرف حصراً');
  return r[0].source_key.slice(r[0].source_key.indexOf(':')+1);
}
async function proof(tx:any,branch:any,sourceId:string,currency:Currency,side:string,remaining:bigint){
  if(!branch)return deny('تعذر إثبات المطالبة');
  const r=await query(tx,sql`SELECT e.* FROM (${branch}) e WHERE BINARY e.sourceId=BINARY ${sourceId} AND e.currency=${currency}`);
  if(r.length!==1||Number(r[0].incomplete)!==0||r[0].side!==side||ledgerMinor(r[0].remaining,currency)!==remaining)return deny('رصيد المصدر أو ملكيته لا يطابق كامل الأدلة؛ راجع الدفتر');
}
export async function loadClaim(tx:any,ctx:TRPCContext,partyId:string,t:Target,checkVersion=true,write=true):Promise<Claim>{
  await sourcePermission(ctx,t.sourceType,write);
  const locked=(q:any)=>write?q.for('update'):q;
  const storeId=ctx.user!.storeId;
  let row:any,side:'receivable'|'payable',remaining:bigint,paid=0n,total=0n;
  if(t.sourceType==='debt'){
    [row]=await locked(tx.select().from(schema.debts).where(and(eq(schema.debts.storeId,storeId),eq(schema.debts.id,t.sourceId))).limit(1));
    if(!row||row.currency!==t.currency||!['active','overdue','paid'].includes(row.status)||!['receivable','payable'].includes(row.direction))return deny('الدين غير متاح في المتجر');
    const owners=await query(tx,sql`SELECT party_id FROM xm_party_obligations WHERE store_id=${storeId} AND debt_id=${row.id} ${write?sql`FOR UPDATE`:sql``}`);
    const profiles=row.customerProfileId?await query(tx,sql`SELECT l.party_id FROM xm_party_links l INNER JOIN store_customers c ON c.store_id=l.store_id AND BINARY c.id=BINARY ${row.customerProfileId} WHERE l.store_id=${storeId} AND l.role='customer' AND BINARY l.source_key=BINARY ${`customer:${row.customerProfileId}`} ${write?sql`FOR UPDATE`:sql``}`):[];
    if(owners.length>1||profiles.length>1||row.customerProfileId&&profiles.length!==1||!owners.length&&!profiles.length||[...owners,...profiles].some(o=>o.party_id!==partyId))return deny('ملكية الدين ملتبسة أو تخص طرفاً آخر');
    side=row.direction;remaining=ledgerMinor(row.remainingAmount,t.currency);paid=ledgerMinor(row.paidAmount,t.currency);total=ledgerMinor(row.totalAmount,t.currency);
    await proof(tx,claims(scope(storeId,partyId,{customer:row.customerProfileId||undefined,can:{debt:true}}),true)[0],row.id,t.currency,side,remaining);
  }else if(t.sourceType==='supplier'){
    await linked(tx,storeId,partyId,'supplier',`supplier:${t.sourceId}`,write);
    if(t.sourceId==='__existing_stock__')return deny('المخزون الافتتاحي ليس مطالبة مورد');
    [row]=await locked(tx.select().from(schema.suppliers).where(and(eq(schema.suppliers.storeId,storeId),eq(schema.suppliers.id,t.sourceId))).limit(1));
    if(!row)return deny('المورد غير موجود في المتجر');
    const stored=t.currency==='IQD'?row.balanceIQD:row.balanceUSD;
    if(stored===null||stored===undefined)return deny('رصيد المورد غير متاح؛ لا يعامل صفراً');
    const balance=ledgerMinor(stored,t.currency);
    if(balance<0n)return deny('رصيد المورد السالب يعالج من وحدة مقدم المشتريات');
    side='payable';remaining=balance;total=balance;
    const history=await loadSupplierSettlementHistory(tx,storeId,row.id,write);
    const state=supplierSettlementState(storeId,row.id,t.currency,history);
    if(state.balance!==balance)return deny('رصيد المورد لا يطابق صافي المستندات التجارية');
    // Versioned forward commands must prove the exact invoice before writing.
    // Reversals resolve the immutable original payment, not today's candidate list.
    const invoice=checkVersion?selectSupplierInvoice(state,ledgerMinor(t.amount,t.currency),t.purchaseId):undefined;
    row={...row,supplierSettlementState:state,supplierSettlementLinks:history.links,supplierInvoice:invoice};
  }else if(t.sourceType==='installment'){
    const customer=await linked(tx,storeId,partyId,'customer',undefined,write);
    [row]=await locked(tx.select().from(schema.installments).where(and(eq(schema.installments.storeId,storeId),eq(schema.installments.id,t.sourceId))).limit(1));
    if(!row||row.currency!==t.currency||!['active','overdue','completed'].includes(row.status))return deny('العقد غير متاح في المتجر');
    side='receivable';remaining=ledgerMinor(row.remainingAmount,t.currency);paid=ledgerMinor(row.paidAmount,t.currency);total=ledgerMinor(row.totalPrice,t.currency);
    if(remaining===0n&&row.status==='completed'&&row.nextPaymentDate===null){
      // A completed contract legitimately has no next due date. Preserve the
      // native ownership, overlap and payment proof rather than inventing a date.
      const owners=await query(tx,sql`SELECT profile_id FROM (SELECT customer_profile_id profile_id FROM sales WHERE store_id=${storeId} AND linked_installment_id=${row.id} UNION ALL SELECT customer_profile_id profile_id FROM customer_contract_links WHERE store_id=${storeId} AND installment_id=${row.id}) own`);
      const overlaps=await query(tx,sql`SELECT s.id FROM sales s WHERE s.store_id=${storeId} AND s.linked_installment_id=${row.id} AND (NULLIF(s.linked_debt_id,'') IS NOT NULL OR EXISTS(SELECT 1 FROM debt_transactions dt INNER JOIN debts d ON d.id=dt.debt_id AND d.store_id=${storeId} WHERE dt.sale_id=s.id)) LIMIT 1`);
      const payments=await query(tx,sql`SELECT COALESCE(SUM(amount),0) paid FROM installment_payments WHERE installment_id=${row.id}`);
      if(owners.length!==1||owners[0].profile_id!==customer||overlaps.length||ledgerMinor(payments[0]?.paid,t.currency)!==paid)return deny('أدلة العقد المكتمل غير متصالحة');
      installmentAllocationState(row,paid,remaining,t.currency);
    }else await proof(tx,claims(scope(storeId,partyId,{customer,can:{installment:true}}),true)[0],row.id,t.currency,side,remaining);
  }else if(t.sourceType==='delivery'){
    await linked(tx,storeId,partyId,'delivery',`delivery:${t.sourceId}`,write);
    [row]=await locked(tx.select().from(schema.deliveryCompanies).where(and(eq(schema.deliveryCompanies.storeId,storeId),eq(schema.deliveryCompanies.id,t.sourceId))).limit(1));
    if(!row||!row.isActive)return deny('شركة التوصيل غير متاحة في المتجر');
    const balance=ledgerMinor(t.currency==='IQD'?row.pendingBalanceDinar:row.pendingBalanceUSD,t.currency);
    side=balance<0n?'payable':'receivable';remaining=balance<0n?-balance:balance;total=remaining;
    // The native USD delivery column is integer major units, never cents.
    if(t.currency==='USD'&&ledgerMinor(t.amount,'USD')%100n!==0n)return deny('دفتر التوصيل لا يدعم كسور الدولار');
    const branches=courier(scope(storeId,partyId,{delivery:row.id,can:{delivery:true}}));
    // At zero, preserve the authorized original side during reversal.
    if(remaining>0n)await proof(tx,branches[t.currency==='IQD'?2:5],row.id,t.currency,side,remaining);
    else {const r=await query(tx,sql`SELECT e.* FROM (${branches[t.currency==='IQD'?2:5]}) e`);if(r.length!==1||Number(r[0].incomplete)!==0)return deny('أدلة التوصيل غير مكتملة');}
  }else{
    if(t.currency!=='IQD')return deny('استحقاق الفني مقوّم بالدينار فقط');
    const type=t.sourceType==='technician_internal'?'internal':'external',table=type==='internal'?schema.maintenance:schema.externalMaintenance;
    [row]=await locked(tx.select().from(table).where(and(eq(table.storeId,storeId),eq(table.id,t.sourceId))).limit(1));
    if(!row||!['completed','delivered'].includes(row.status))return deny('دورة الصيانة غير مكتملة في المتجر');
    const events=await locked(tx.select().from(schema.maintenanceEvents).where(and(eq(schema.maintenanceEvents.storeId,storeId),eq(schema.maintenanceEvents.maintenanceType,type),eq(schema.maintenanceEvents.maintenanceId,row.id))));
    const balance=technicianBalance(events);
    if(!balance.obligation||balance.obligation.costTreatment!=='independent')return deny('لا يوجد استحقاق فني مستقل عن الراتب');
    const b=balance.obligation;
    if(b.technicianKind==='internal')await linked(tx,storeId,partyId,'employee',`employee:${b.beneficiaryId}`,write);
    else if(b.beneficiaryId!==partyId)return deny('مستفيد استحقاق الفني الخارجي لا يطابق هوية الطرف');
    for(const e of events.filter((e:any)=>e.eventType==='technician_payment'&&eventMetadata(e).paymentMethod==='party_allocation')){
      const m=eventMetadata(e);const evidence=await locked(tx.select().from(v2PartyLegs).where(and(eq(v2PartyLegs.storeId,storeId),eq(v2PartyLegs.settlementId,m.settlementId),eq(v2PartyLegs.paymentId,e.id))).limit(2));
      if(evidence.length!==1||evidence[0].sourceType!==t.sourceType||evidence[0].sourceId!==row.id||ledgerMinor(evidence[0].amount,'IQD')!==BigInt(m.amountIqd))return deny('أثر تخصيص الفني لا يطابق دليله');
    }
    side='payable';paid=BigInt(balance.paidIqd);remaining=BigInt(balance.outstandingIqd);total=BigInt(b.amountIqd);row={...row,technicianType:type,beneficiaryId:b.beneficiaryId};
  }
  if(remaining<0n||paid<0n||(['debt','installment','technician_internal','technician_external'].includes(t.sourceType)&&paid+remaining!==total))return deny('الأرصدة غير متصالحة');
  if(checkVersion&&ledgerMinor(t.expectedRemaining,t.currency)!==remaining)return deny('تغيرت المطالبة؛ أعد المعاينة');
  return {sourceType:t.sourceType,sourceId:t.sourceId,currency:t.currency,side,remaining,paid,total,row};
}
export function planAllocation(advance:{direction:string;currency:Currency;remaining:bigint},items:{claim:Claim;amount:bigint}[]){
  if(!['in','out'].includes(advance.direction)||!['IQD','USD'].includes(advance.currency)||advance.remaining<0n)return deny('اتجاه أو عملة أصل المقدم غير صالح');
  let total=0n;const seen=new Set<string>();
  for(const {claim,amount} of items){const k=`${claim.sourceType}:${claim.sourceId}:${claim.currency}`;if(seen.has(k))return deny('تكررت المطالبة');seen.add(k);
    if(claim.sourceType==='supplier')return deny('مقدم فواتير المورد وتخصيصه من وحدة مقدم المشتريات فقط');
    if(claim.currency!==advance.currency||claim.side!==(advance.direction==='in'?'receivable':'payable')||amount<=0n||amount>claim.remaining)return deny('اتجاه أو عملة أو مبلغ التخصيص غير متوافق');total+=amount;}
  if(total<=0n||total>advance.remaining)return deny('التخصيص يتجاوز المقدم المتاح');return total;
}
export async function applyClaim(tx:any,ctx:TRPCContext,c:Claim,amount:bigint,settlementId:string,effectiveDate:string,original?:any){
  const storeId=ctx.user!.storeId,paymentId=randomUUID(),paid=c.paid+amount,remaining=c.remaining-amount;
  const notes=JSON.stringify({version:2,kind:amount<0n?'party_allocation_reversal':'party_allocation',settlementId,originalPaymentId:original?.paymentId??null,cashEffect:'0'});
  if(remaining<0n||(['debt','installment'].includes(c.sourceType)&&paid<0n))return deny('العكس أو التخصيص يتجاوز المدفوع المثبت');
  if(c.sourceType==='debt'||c.sourceType==='installment'){
    const debt=c.sourceType==='debt',table=debt?schema.debts:schema.installments,payments=debt?schema.debtPayments:schema.installmentPayments;
    await tx.insert(payments).values({id:paymentId,[debt?'debtId':'installmentId']:c.sourceId,amount:formatMinor(amount,c.currency),paymentDate:effectiveDate,paymentMethod:'party_allocation',notes});
    const schedule=debt?{}:installmentAllocationState(c.row,paid,remaining,c.currency);
    await tx.update(table).set({paidAmount:formatMinor(paid,c.currency),remainingAmount:formatMinor(remaining,c.currency),status:remaining===0n?(debt?'paid':'completed'):(debt?c.row.dueDate:c.row.nextPaymentDate)&& (debt?c.row.dueDate:c.row.nextPaymentDate)<businessDate()?'overdue':'active',...schedule,updatedAt:new Date()}).where(and(eq(table.storeId,storeId),eq(table.id,c.sourceId)));
  }else if(c.sourceType==='supplier'){
    if(remaining>(c.currency==='IQD'?2147483647n:999999999999n))return deny('الرصيد يتجاوز سعة دفتر المورد');
    const state=c.row.supplierSettlementState;
    if(!state||state.balance!==c.remaining||amount===0n)return deny('لقطة فواتير المورد غير متاحة');
    if(amount<0n){
      if(!original?.paymentId||original.sourceId!==c.sourceId||original.currency!==c.currency||ledgerMinor(original.amount,c.currency)!==-amount)return deny('عكس المورد لا يطابق أصل التخصيص');
      const [payment]=await tx.select().from(schema.supplierPayments).where(and(eq(schema.supplierPayments.storeId,storeId),eq(schema.supplierPayments.supplierId,c.sourceId),eq(schema.supplierPayments.id,original.paymentId))).limit(1).for('update');
      let audit:any;try{audit=JSON.parse(payment?.notes??'{}');}catch{return deny('مرجع فاتورة أصل المورد غير صالح');}
      const invoice=state.invoices.find((i:any)=>i.purchaseId===audit.purchaseId);
      const prior=await tx.select().from(schema.financialReversals).where(and(eq(schema.financialReversals.storeId,storeId),eq(schema.financialReversals.sourceType,'supplier_payment'),eq(schema.financialReversals.sourceId,original.paymentId))).limit(1).for('update');
      const links=(c.row.supplierSettlementLinks??[]).filter((l:any)=>l.paymentId===original.paymentId);
      if(links.length!==1||links[0].purchaseId!==audit.purchaseId||links[0].reference!==original.settlementId||links[0].effectiveDate!==payment?.paymentDate||BigInt(links[0].units)!==-amount)return deny('رابط عكس المورد لا يطابق فاتورة دفعة التسوية');
      if(!payment||!invoice||state.ambiguous.length||prior.length||invoice.paid < -amount||effectiveDate<invoice.boundary||payment.paymentDate>effectiveDate||payment.paymentCurrency!==c.currency||payment.paymentMethod!=='party_allocation'||payment.cashTransactionId||payment.journalEntryId||audit.kind!=='party_allocation'||audit.cashEffect!=='0'||audit.settlementId!==original.settlementId||payment.reference!==original.settlementId||ledgerMinor(payment.amountOriginal,c.currency)!==-amount)return deny('دليل عكس فاتورة المورد غير متطابق أو ملتبس');
      await tx.insert(schema.financialReversals).values({id:paymentId,storeId,sourceType:'supplier_payment',sourceId:original.paymentId,reversalDate:effectiveDate,reason:JSON.stringify({...JSON.parse(notes),purchaseId:invoice.purchaseId}),amountIQD:c.currency==='IQD'?Number(-amount):0,amountUSD:c.currency==='USD'?formatMinor(-amount,'USD'):'0.00',reversedBy:ctx.user!.userId});
    }else{
      const invoice=selectSupplierInvoice(state,amount,c.row.supplierInvoice?.purchaseId);
      if(effectiveDate<invoice.boundary)return deny('تاريخ التسوية يسبق مستنداً مؤثراً في الفاتورة');
      const supplierNotes=JSON.stringify({...JSON.parse(notes),purchaseId:invoice.purchaseId});
      await tx.insert(schema.supplierPayments).values({id:paymentId,storeId,supplierId:c.sourceId,paymentDate:effectiveDate,paymentCurrency:c.currency,amountOriginal:formatMinor(amount,c.currency),amountUSD:c.currency==='USD'?formatMinor(amount,'USD'):'0.00',exchangeRateAtPayment:'1',exchangeRateDifference:0,paymentMethod:'party_allocation',reference:settlementId,notes:supplierNotes});
      // Reuse the native, persisted attribution consumed by purchase returns and
      // supplier advance snapshots; it has no cash/journal or payable effect.
      await tx.insert(schema.auditLog).values({id:randomUUID(),storeId,userId:ctx.user!.userId,action:PRETURN_PAYMENT_LINK,resource:'supplier_payments',resourceId:paymentId,details:JSON.stringify({version:1,storeId,supplierId:c.sourceId,purchaseId:invoice.purchaseId,paymentId,currency:c.currency,units:amount.toString(),effectiveDate,reference:settlementId})});
    }
    await tx.update(schema.suppliers).set(c.currency==='IQD'?{balanceIQD:Number(remaining),updatedAt:new Date()}:{balanceUSD:formatMinor(remaining,'USD'),updatedAt:new Date()}).where(and(eq(schema.suppliers.storeId,storeId),eq(schema.suppliers.id,c.sourceId)));
  }else if(c.sourceType==='delivery'){
    const signed=(c.side==='receivable'?1n:-1n)*amount,balance=(c.side==='receivable'?1n:-1n)*remaining;
    if(balance>2147483647n||balance< -2147483647n)return deny('الرصيد يتجاوز سعة دفتر التوصيل');
    await tx.insert(schema.deliveryTransactions).values({id:paymentId,storeId,deliveryCompanyId:c.sourceId,transactionType:'settlement',amountDinar:c.currency==='IQD'?Number(signed):0,amountUSD:c.currency==='USD'?Number(signed/100n):0,transactionDate:effectiveDate,reference:settlementId,notes});
    await tx.update(schema.deliveryCompanies).set(c.currency==='IQD'?{pendingBalanceDinar:Number(balance),updatedAt:new Date()}:{pendingBalanceUSD:Number(balance/100n),updatedAt:new Date()}).where(and(eq(schema.deliveryCompanies.storeId,storeId),eq(schema.deliveryCompanies.id,c.sourceId)));
  }else{
    await tx.insert(schema.maintenanceEvents).values({id:paymentId,storeId,maintenanceType:c.row.technicianType,maintenanceId:c.sourceId,eventType:amount<0n?'technician_payment_reversal':'technician_payment',performedByUserId:ctx.user!.userId,reason:notes,metadata:JSON.stringify({version:2,paymentEventId:original?.paymentId??paymentId,amountIqd:Number(amount<0n?-amount:amount),paymentMethod:'party_allocation',settlementId,cashEffect:'0',effectiveDate,beneficiaryId:c.row.beneficiaryId,cashTransactionId:null,journalEntryId:null,sourceCostRecognized:true})});
  }
  return paymentId;
}
export async function advanceRow(tx:any,ctx:TRPCContext,partyId:string,advanceId:string){
  const storeId=ctx.user!.storeId;
  const [a]=await tx.select().from(v2PartyAdvances).where(and(eq(v2PartyAdvances.storeId,storeId),eq(v2PartyAdvances.partyId,partyId),eq(v2PartyAdvances.id,advanceId))).limit(1).for('update');
  if(!a||!['IQD','USD'].includes(a.currency)||!['in','out'].includes(a.direction))return deny('المقدم غير موجود للطرف في المتجر');
  const [v]=await tx.select().from(v2PartyVouchers).where(and(eq(v2PartyVouchers.storeId,storeId),eq(v2PartyVouchers.id,a.voucherId))).limit(1).for('update');
  if(!v||v.partyKey!==`party:${partyId}`||v.kind!=='advance'||v.currency!==a.currency||v.direction!==a.direction||ledgerMinor(v.amount,a.currency)!==ledgerMinor(a.amount,a.currency)||ledgerMinor(a.remaining,a.currency)<0n||ledgerMinor(a.remaining,a.currency)>ledgerMinor(a.amount,a.currency))return deny('أدلة سند المقدم غير متصالحة');
  return a;
}
export async function verifyOriginal(tx:any,ctx:TRPCContext,leg:any,source:any){
  const storeId=ctx.user!.storeId;
  if(source.storeId!==storeId||leg.storeId!==storeId||leg.settlementId!==source.id||leg.currency!==source.currency||!['IQD','USD'].includes(source.currency)||ledgerMinor(leg.amount,source.currency)<=0n)return deny('ملكية أو عملة أو مبلغ أصل التخصيص غير متطابق');
  let payment:any;
  if(leg.sourceType==='debt'||leg.sourceType==='installment'){
    const debt=leg.sourceType==='debt',table=debt?schema.debtPayments:schema.installmentPayments;
    [payment]=await tx.select().from(table).where(and(eq(table.id,leg.paymentId),eq(debt?schema.debtPayments.debtId:schema.installmentPayments.installmentId,leg.sourceId))).limit(1).for('update');
  }else if(leg.sourceType==='supplier'){
    [payment]=await tx.select().from(schema.supplierPayments).where(and(eq(schema.supplierPayments.storeId,storeId),eq(schema.supplierPayments.id,leg.paymentId),eq(schema.supplierPayments.supplierId,leg.sourceId))).limit(1).for('update');
    const r=await tx.select().from(schema.financialReversals).where(and(eq(schema.financialReversals.storeId,storeId),eq(schema.financialReversals.sourceType,'supplier_payment'),eq(schema.financialReversals.sourceId,leg.paymentId))).limit(1).for('update');if(r.length)return deny('دفعة المورد معكوسة');
  }else if(leg.sourceType==='delivery'){
    [payment]=await tx.select().from(schema.deliveryTransactions).where(and(eq(schema.deliveryTransactions.storeId,storeId),eq(schema.deliveryTransactions.id,leg.paymentId),eq(schema.deliveryTransactions.deliveryCompanyId,leg.sourceId))).limit(1).for('update');
    if(!payment||payment.transactionType!=='settlement'||ledgerMinor(leg.currency==='IQD'?payment.amountDinar:payment.amountUSD,leg.currency)!==(leg.side==='receivable'?1n:-1n)*ledgerMinor(leg.amount,leg.currency))return deny('أصل حركة التوصيل غير متوافق');
  }else{
    [payment]=await tx.select().from(schema.maintenanceEvents).where(and(eq(schema.maintenanceEvents.storeId,storeId),eq(schema.maintenanceEvents.maintenanceId,leg.sourceId),eq(schema.maintenanceEvents.id,leg.paymentId))).limit(1).for('update');
    const r=await tx.select().from(schema.maintenanceEvents).where(and(eq(schema.maintenanceEvents.storeId,storeId),eq(schema.maintenanceEvents.maintenanceId,leg.sourceId),eq(schema.maintenanceEvents.eventType,'technician_payment_reversal'))).for('update');
    if(r.some((e:any)=>eventMetadata(e).paymentEventId===leg.paymentId))return deny('دفعة الفني معكوسة');
    const m=payment?eventMetadata(payment):{};
    if(payment?.eventType!=='technician_payment'||m.settlementId!==source.id||m.cashEffect!=='0'||m.paymentMethod!=='party_allocation'||BigInt(m.amountIqd??0)!==ledgerMinor(leg.amount,'IQD'))return deny('أصل تخصيص الفني غير متوافق');return;
  }
  let audit:any;try{audit=JSON.parse(payment?.notes??'{}');}catch{return deny('بيان أصل التخصيص غير صالح');}
  if(!payment||audit.settlementId!==source.id||audit.kind!=='party_allocation'||audit.cashEffect!=='0'||payment.cashTransactionId||payment.journalEntryId||(leg.sourceType!=='delivery'&&(payment.paymentMethod!=='party_allocation'||ledgerMinor(payment.amount??payment.amountOriginal,leg.currency)!==ledgerMinor(leg.amount,leg.currency))))return deny('دليل أصل التخصيص تغير؛ راجع المصدر');
  if(leg.sourceType==='supplier'){
    if(payment.paymentCurrency!==leg.currency||payment.reference!==source.id||payment.paymentDate!==source.effectiveDate||!audit.purchaseId)return deny('مرجع فاتورة أصل تسوية المورد مفقود أو تغير');
    const history=await loadSupplierSettlementHistory(tx,storeId,leg.sourceId);
    const state=supplierSettlementState(storeId,leg.sourceId,leg.currency,history);
    const links=history.links.filter(l=>l.paymentId===leg.paymentId);
    if(state.ambiguous.length||!state.invoices.some(i=>i.purchaseId===audit.purchaseId)||links.length!==1||links[0].purchaseId!==audit.purchaseId||links[0].reference!==source.id||links[0].effectiveDate!==source.effectiveDate||BigInt(links[0].units)!==ledgerMinor(leg.amount,leg.currency))return deny('دليل ربط تسوية المورد بفاتورتها غير متطابق');
  }
}
export async function settlementLegs(tx:any,ctx:TRPCContext,partyId:string,id:string,write=true){
  const locked=(q:any)=>write?q.for('update'):q;
  const storeId=ctx.user!.storeId;const [source]=await locked(tx.select().from(v2PartySettlements).where(and(eq(v2PartySettlements.storeId,storeId),eq(v2PartySettlements.partyId,partyId),eq(v2PartySettlements.id,id))).limit(1));
  if(!source)return deny('التخصيص غير موجود للطرف في المتجر');
  const legs=await locked(tx.select().from(v2PartyLegs).where(and(eq(v2PartyLegs.storeId,storeId),eq(v2PartyLegs.settlementId,id))));
  for(const l of legs)await sourcePermission(ctx,l.sourceType as Source,write);
  return {source,legs};
}
