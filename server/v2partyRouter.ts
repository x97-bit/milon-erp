import { randomUUID, createHash } from 'node:crypto';
import { z } from 'zod';
import { TRPCError } from '@trpc/server';
import { and, eq, desc, inArray, sql } from 'drizzle-orm';
import { db, schema } from './db';
import { protectedProcedure, router, type TRPCContext } from './trpc';
import { requirePermission, userHasPermission } from './permissionMiddleware';
import { requireV2, v2Enabled } from './v2Gate';
import { advancesExposureInTx } from './v2advancesService';
import { lockStoreFinance } from './storeFinanceLock';
import { assertAccountingPeriodOpen, isCanonicalBusinessDate } from './accountingPeriodGuard';
import { operationRequestId, withOperation, readOperation } from './operationReceipt';
import { parseVoucherAmount, formatMinor, ledgerMinor, postPartyVoucher, checkVoucherEvidence } from './partyVouchers';
import { partyObligations } from '../drizzle/rem24party';
import { xmPartyEvents } from '../drizzle/partyDirectory';
import { v2PartyAdvances as advances, v2PartySettlements as settlements, v2PartyLegs as legs, v2PartyVouchers as vouchers } from '../drizzle/v2party';
import { financialParty, sourcePermission, query, loadClaim, planAllocation, planSetoff, compareClaimKeys, currencyClaimTotals, applyClaim, advanceRow, settlementLegs, verifyOriginal, deny, type Source, type Currency } from './v2partyService';
import { claims } from './unifiedclaims';
import { sup } from './unifiedsup';
import { courier } from './unifiedcourier';
import { businessDate } from '../shared/businessDate';
import { partyStatementScope } from './v4partyStatement';
import { v6APartyStatementSQL, partyEconomicPosition } from './v6ApartyStatement';
import { planPartyOffset } from './v5partyDocuments';
import { xmParties, xmPartyLinks } from '../drizzle/partyDirectory';
import { storeCustomers } from '../drizzle/customerDirectorySchema';
import { customerNameKey, customerPhoneKey, normalizeNewCustomerPhone } from '../shared/customerDirectory';
const id=z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),currency=z.enum(['IQD','USD']),date=z.string().refine(isCanonicalBusinessDate);
const source=z.enum(['debt','supplier','installment','delivery','technician_internal','technician_external']);
const selected=z.object({partyId:id,optedIn:z.literal(true)}).strict();
const base=selected.extend({requestId:operationRequestId,effectiveDate:date,reason:z.string().trim().min(3).max(500),approved:z.literal(true)}).strict();
export const v2PartyTarget=z.object({sourceType:source,sourceId:id,currency,expectedRemaining:z.string().max(24),amount:z.string().max(24),purchaseId:id.optional()}).strict().refine(t=>!t.purchaseId||t.sourceType==='supplier','مرجع الشراء مخصص لذمة المورد');
const view=protectedProcedure.use(requirePermission('accountingView'));
const write=view.use(requirePermission('accountingManage'));
const path=(name:string)=>`v2party.${name}`;
async function guard(tx:any,ctx:TRPCContext,partyId:string,writing=true){
  requireV2(ctx.user!.storeId,'party');
  if(writing)await lockStoreFinance(ctx.user!.storeId,tx);
  return financialParty(tx,ctx,partyId,writing);
}
async function command(tx:any,ctx:TRPCContext,input:any,name:string,run:(party:any)=>Promise<any>){
  const party=await guard(tx,ctx,input.partyId);
  const targets=input.targets??(input.receivable?[input.receivable,input.payable]:[]);
  for(const t of targets)await sourcePermission(ctx,t.sourceType);
  if(name==='createObligation'||name==='linkObligation')await sourcePermission(ctx,'debt');
  if(name==='createCustomerRole'&&!await userHasPermission(ctx.user,'salesAdd'))throw new TRPCError({code:'FORBIDDEN'});
  if(name==='reverseAllocation')await settlementLegs(tx,ctx,input.partyId,input.settlementId);
  return withOperation(tx,ctx.user!,`${path(name)}:${input.partyId}`,input,async()=>{await assertAccountingPeriodOpen({storeId:ctx.user!.storeId,effectiveDate:input.effectiveDate,executor:tx});return run(party);});
}
async function voucherProof(tx:any,storeId:string,v:any){
  const c=await tx.select().from(schema.cashRegisterTransactions).where(and(eq(schema.cashRegisterTransactions.storeId,storeId),eq(schema.cashRegisterTransactions.id,v.cashTransactionId))).for('update');
  const j=await tx.select().from(schema.journalEntries).where(and(eq(schema.journalEntries.storeId,storeId),eq(schema.journalEntries.id,v.journalEntryId))).for('update');
  if(checkVoucherEvidence(v,c,j).length)return deny('أدلة نقد ويومية المقدم غير متوافقة');
}
export const v2partyRouter=router({
  capabilities:view.input(z.object({optedIn:z.literal(true)}).strict()).query(async({ctx})=>{
    requireV2(ctx.user.storeId,'party');
    return {enabled:true,canWrite:await userHasPermission(ctx.user,'accountingManage'),today:businessDate(),noAutomaticOffset:true,supplierInvoiceAdvances:'advances' as const,recoveryScope:`${ctx.user.storeId}:${ctx.user.userId}`,settlementHistory:true,receiptStatus:true,statement:true,documents:true,multipleOffsets:true,statementExport:true,refundReversal:true,canCreateCustomerRole:await userHasPermission(ctx.user,'salesAdd')};
  }),
  createCustomerRole:write.input(base).mutation(({ctx,input})=>db.transaction(tx=>command(tx,ctx,input,'createCustomerRole',async()=>{
    if(!await userHasPermission(ctx.user,'salesAdd'))throw new TRPCError({code:'FORBIDDEN'});
    const [party]=await tx.select().from(xmParties).where(and(eq(xmParties.storeId,ctx.user.storeId),eq(xmParties.id,input.partyId))).limit(1).for('update');
    if(!party||party.archived)return deny('الطرف غير متاح');
    const existing=await query(tx,sql`SELECT source_key FROM xm_party_links WHERE store_id=${ctx.user.storeId} AND party_id=${input.partyId} AND role='customer' FOR UPDATE`);
    if(existing.length)return deny('للطرف ملف عميل بالفعل؛ افتح الملف المرتبط');
    const phone=party.phone?normalizeNewCustomerPhone(party.phone):null;
    if(party.phone&&!phone)return deny('راجع رقم الطرف قبل إنشاء صفته');
    const nameKey=customerNameKey(party.name),phoneKey=phone?customerPhoneKey(phone):null;
    const duplicates=await query(tx,sql`SELECT id FROM store_customers WHERE store_id=${ctx.user.storeId} AND (BINARY name_key=BINARY ${nameKey} ${phoneKey?sql`OR BINARY phone_key=BINARY ${phoneKey}`:sql``} OR id=${party.id}) LIMIT 1 FOR UPDATE`);
    if(duplicates.length)return deny('يوجد ملف عميل محتمل؛ تحقق من الهوية واربط الموجود بدلاً من تكراره');
    const hash=(s:string)=>createHash('sha256').update(s).digest('hex'),customerId=party.id;
    await tx.insert(storeCustomers).values({id:customerId,storeId:ctx.user.storeId,name:party.name,nameKey,phone,phoneKey,note:party.note,publicCode:`C-${randomUUID()}`,requestKeyHash:hash(`party-role:${ctx.user.storeId}:${party.id}`),payloadHash:hash(JSON.stringify({name:party.name,phone,note:party.note}))});
    await tx.insert(xmPartyLinks).values({id:randomUUID(),storeId:ctx.user.storeId,partyId:party.id,sourceKey:`customer:${customerId}`,role:'customer',userId:ctx.user.userId});
    await tx.update(xmParties).set({version:party.version+1}).where(and(eq(xmParties.storeId,ctx.user.storeId),eq(xmParties.id,party.id)));
    await tx.insert(xmPartyEvents).values({id:randomUUID(),storeId:ctx.user.storeId,partyKey:`party:${party.id}`,action:'link',details:JSON.stringify({sourceKey:`customer:${customerId}`,reason:input.reason}),userId:ctx.user.userId});
    return {id:customerId,state:'committed' as const,cashEffect:'0'};
  }))),
  document:view.input(selected.extend({kind:z.enum(['sale','maintenance','debt','installment']),sourceId:id,currency}).strict()).query(({ctx,input})=>db.transaction(async tx=>{
    await guard(tx,ctx,input.partyId,false);
    if(input.kind==='debt'||input.kind==='installment'){
      const c=await loadClaim(tx,ctx,input.partyId,{...input,sourceType:input.kind,expectedRemaining:'0',amount:'1'},false,false);
      return {kind:input.kind,id:c.sourceId,currency:c.currency,side:c.side,remaining:formatMinor(c.remaining,c.currency),customerProfileId:c.row.customerProfileId??null};
    }
    const permission=input.kind==='sale'?'salesView':'maintenanceView';
    if(!await userHasPermission(ctx.user,permission))throw new TRPCError({code:'FORBIDDEN'});
    if(input.kind==='maintenance'&&(!await userHasPermission(ctx.user,'maintenancePrice')||input.currency!=='IQD'))throw new TRPCError({code:'FORBIDDEN'});
    const table=input.kind==='sale'?schema.sales:schema.externalMaintenance;
    const [row]=await tx.select().from(table).where(and(eq(table.storeId,ctx.user.storeId),eq(table.id,input.sourceId))).limit(1);
    if(!row?.customerProfileId)return deny('المستند غير متاح للطرف');
    const owners=await query(tx,sql`SELECT l.party_id FROM xm_party_links l INNER JOIN store_customers c ON c.store_id=l.store_id AND BINARY c.id=BINARY ${row.customerProfileId} WHERE l.store_id=${ctx.user.storeId} AND l.role='customer' AND BINARY l.source_key=BINARY ${`customer:${row.customerProfileId}`}`);
    if(owners.length!==1||owners[0].party_id!==input.partyId)return deny('المستند لا يخص الطرف حصراً');
    return {kind:input.kind==='sale'?'invoice' as const:'repair' as const,id:row.id,currency:input.currency,side:null,remaining:null,customerProfileId:row.customerProfileId};
  })),
  source:view.input(selected.extend({sourceType:source,sourceId:id,currency}).strict()).query(({ctx,input})=>db.transaction(async tx=>{
    await guard(tx,ctx,input.partyId,false);
    const c=await loadClaim(tx,ctx,input.partyId,{...input,expectedRemaining:'0',amount:'1'},false,false);
    // Return only the authorized ledger snapshot, never customer phone, audit
    // actors, maintenance diagnosis or unrelated source metadata.
    return {sourceType:c.sourceType,sourceId:c.sourceId,currency:c.currency,side:c.side,total:formatMinor(c.total,c.currency),paid:formatMinor(c.paid,c.currency),remaining:formatMinor(c.remaining,c.currency),customerProfileId:c.sourceType==='debt'?c.row.customerProfileId??null:null,noCashWrite:true};
  })),
  sellerDocument:view.input(selected.extend({documentId:id,currency}).strict()).query(({ctx,input})=>db.transaction(async tx=>{
    await guard(tx,ctx,input.partyId,false);
    if(!await userHasPermission(ctx.user,'purchasesView'))throw new TRPCError({code:'FORBIDDEN'});
    await sourcePermission(ctx,'debt',false);
    const storeId=ctx.user.storeId;
    const rows=await query(tx,sql`SELECT cp.id,cp.purchase_id purchaseId,cp.debt_id debtId,cp.debt_transaction_id debtTransactionId,cp.currency
      FROM customer_purchases cp INNER JOIN supplier_purchases p ON p.store_id=cp.store_id AND BINARY p.id=BINARY cp.purchase_id
      INNER JOIN debts d ON d.store_id=cp.store_id AND BINARY d.id=BINARY cp.debt_id
      INNER JOIN debt_transactions t ON BINARY t.id=BINARY cp.debt_transaction_id AND BINARY t.debt_id=BINARY d.id
      WHERE cp.store_id=${storeId} AND BINARY cp.id=BINARY ${input.documentId} AND cp.id LIKE 'cpur-%'
        AND cp.currency=${input.currency} AND d.currency=cp.currency AND d.direction='payable'
        AND BINARY d.notes=BINARY CONCAT('شراء من زبون ',cp.id) AND BINARY t.notes=BINARY CONCAT('شراء من زبون ',cp.id)
        AND t.type='purchase' AND t.amount>0 AND t.sale_id IS NULL AND t.external_maintenance_id IS NULL
        AND ((cp.settlement='payable' AND t.amount=cp.amount) OR (cp.settlement='partial' AND t.amount<cp.amount))
        AND NOT EXISTS(SELECT 1 FROM xm_party_obligations foreign_owner WHERE foreign_owner.store_id=${storeId} AND BINARY foreign_owner.debt_id=BINARY d.id AND BINARY foreign_owner.party_id<>BINARY ${input.partyId})
        AND ((NULLIF(d.customer_profile_id,'') IS NULL AND (SELECT COUNT(*) FROM xm_party_obligations own WHERE own.store_id=${storeId} AND BINARY own.debt_id=BINARY d.id AND BINARY own.party_id=BINARY ${input.partyId})=1)
          OR (NULLIF(d.customer_profile_id,'') IS NOT NULL AND (SELECT COUNT(*) FROM xm_party_links own INNER JOIN store_customers c ON c.store_id=own.store_id AND BINARY c.id=BINARY d.customer_profile_id WHERE own.store_id=${storeId} AND own.role='customer' AND BINARY own.source_key=BINARY CONCAT('customer:',d.customer_profile_id))=1
            AND EXISTS(SELECT 1 FROM xm_party_links own WHERE own.store_id=${storeId} AND own.role='customer' AND BINARY own.source_key=BINARY CONCAT('customer:',d.customer_profile_id) AND BINARY own.party_id=BINARY ${input.partyId})))`);
    if(rows.length!==1)return deny('مستند شراء الجهاز أو ملكيته أو حركته الأصلية غير متطابق');
    return {...rows[0],noCashWrite:true as const};
  })),
  statement:view.input(selected.extend({role:z.enum(['all','customer','supplier','delivery','technician','party']).default('all'),currency:currency.optional(),offset:z.number().int().min(0).max(100000).default(0),fullExport:z.boolean().optional()}).strict()).query(({ctx,input})=>db.transaction(async tx=>{
    const party=await guard(tx,ctx,input.partyId,false);
    const storeId=ctx.user.storeId,links=await query(tx,sql`SELECT role,source_key FROM xm_party_links WHERE store_id=${storeId} AND party_id=${input.partyId} UNION ALL SELECT DISTINCT relationship role,NULL source_key FROM xm_party_obligations WHERE store_id=${storeId} AND party_id=${input.partyId}`);
    const can=async(s:Source)=>{try{await sourcePermission(ctx,s,false);return true;}catch(e){if(e instanceof Error && 'code' in e && e.code==='FORBIDDEN')return false;throw e;}};
    const rights={debt:await can('debt'),installment:await can('installment'),supplier:await can('supplier'),delivery:await can('delivery'),sale:await userHasPermission(ctx.user,'salesView'),maintenance:await can('technician_external'),voucher:true};
    if(input.role==='customer'&&!rights.debt&&!rights.installment&&!rights.sale&&!rights.maintenance||input.role==='supplier'&&!rights.supplier||input.role==='delivery'&&!rights.delivery||input.role==='technician'&&!rights.maintenance)throw new TRPCError({code:'FORBIDDEN',message:'لا تملك صلاحية كشف هذه الصفة'});
    // A retained settlement is sensitive even after its source role is unlinked.
    const retained=await query(tx,sql`SELECT DISTINCT l.source_type sourceType FROM xm_v2_party_legs l INNER JOIN xm_v2_party_settlements s ON s.store_id=l.store_id AND s.id=l.settlement_id WHERE s.store_id=${storeId} AND s.party_id=${input.partyId}`);
    for(const l of retained)await sourcePermission(ctx,l.sourceType as Source,false);
    const scope=partyStatementScope(storeId,input.partyId,links,rights),technicians=[];
    if(rights.maintenance&&(input.role==='all'||input.role==='technician')){
      const events=await query(tx,sql`SELECT id,maintenance_type maintenanceType,maintenance_id maintenanceId,JSON_UNQUOTE(JSON_EXTRACT(CASE WHEN JSON_VALID(metadata) THEN metadata ELSE '{}' END,'$.effectiveDate')) effectiveDate FROM maintenance_events WHERE store_id=${storeId} AND event_type='technician_obligation' AND JSON_UNQUOTE(JSON_EXTRACT(CASE WHEN JSON_VALID(metadata) THEN metadata ELSE '{}' END,'$.beneficiaryId')) IN (${input.partyId},${scope.employee??''}) ORDER BY id LIMIT 201`);
      if(events.length>200)return deny('استحقاقات الفني تتجاوز حد الكشف؛ يلزم تقسيم موثق قبل اعتماد الإجمالي');
      for(const e of events){
        if(!['internal','external'].includes(e.maintenanceType)||!isCanonicalBusinessDate(e.effectiveDate))return deny('مصدر أو تاريخ استحقاق الفني غير صالح');
        const sourceType=e.maintenanceType==='internal'?'technician_internal':'technician_external';
        const claim=await loadClaim(tx,ctx,input.partyId,{sourceType,sourceId:e.maintenanceId,currency:'IQD',expectedRemaining:'0',amount:'1'},false,false);
        technicians.push(sql`SELECT ${`technician:${sourceType}:${e.maintenanceId}`} eventKey,'technician' section,${e.maintenanceId} sourceId,${e.id} ref,${e.effectiveDate} eventDate,${sourceType} label,'IQD' currency,${claim.total.toString()} amount,${claim.remaining.toString()} remaining,'payable' side,NULL due,${claim.paid.toString()} paid,NULL method,NULL reversalOf,0 incomplete`);
      }
    }
    const q=v6APartyStatementSQL(scope,input,technicians,await userHasPermission(ctx.user,'purchasesView'));
    const totals=await query(tx,q.totals),lines=await query(tx,q.lines);
    if(lines.some(l=>Number(l.copies)!==1))return deny('مصادر الكشف مكررة؛ راجع العلاقات');
    const restricted=Object.values(rights).some(v=>!v),incomplete=totals.some(t=>Number(t.incomplete)!==0)||lines.some(l=>Number(l.incomplete)!==0);
    // The supplier fund is independent of supplier.balance and of unadopted party vouchers.
    // Exposure verifies that every adopted source now has a zero party remainder.
    let supplierFunds:Record<'IQD'|'USD',string>|undefined;
    let supplierReturnCredits:Record<'IQD'|'USD',string>|undefined;
    let supplierSources:Awaited<ReturnType<typeof advancesExposureInTx>>['items'][number]['sources']=[];
    if(scope.supplier && rights.supplier && ['all','supplier'].includes(input.role) && v2Enabled(storeId,'advances') &&
      await userHasPermission(ctx.user,'suppliersView') && await userHasPermission(ctx.user,'purchasesView') && await userHasPermission(ctx.user,'accountingView')){
      const exposure=await advancesExposureInTx(tx,ctx.user,{supplierIds:[scope.supplier]});
      if(exposure.items.length!==1||exposure.items[0].supplierId!==scope.supplier)return deny('تعذّر توثيق رصيد مقدم المورد');
      supplierFunds=exposure.items[0].available;
      if(exposure.items[0].returnCreditsAvailable)supplierReturnCredits={IQD:exposure.items[0].returnCredits.IQD.current,USD:exposure.items[0].returnCredits.USD.current};
      supplierSources=exposure.items[0].sources.filter(s=>!input.currency||s.currency===input.currency);
    }
    // Merge native and independent source histories BEFORE paging; adding assets
    // to a native page would omit or duplicate records on subsequent pages.
    const nativeLines=supplierSources.length&&!input.fullExport?await query(tx,v6APartyStatementSQL(scope,{...input,offset:0,fullExport:true},technicians,await userHasPermission(ctx.user,'purchasesView')).lines):lines;
    const combined=!supplierSources.length?nativeLines:[...nativeLines,...supplierSources].sort((a,b)=>String(b.eventDate??'').localeCompare(String(a.eventDate??''))||String(b.eventKey).localeCompare(String(a.eventKey)));
    if(combined.some(l=>Number(l.copies)!==1)||new Set(combined.map(l=>l.eventKey)).size!==combined.length)return deny('مصادر الكشف مكررة؛ راجع العلاقات');
    const overflow=nativeLines.length>10000;
    const position=partyEconomicPosition(totals,{role:input.role,currency:input.currency,restricted,incomplete:incomplete||overflow||combined.some(l=>Number(l.incomplete)!==0),supplierLinked:!!scope.supplier,supplierFunds,supplierReturnCredits,requireSupplierReturnCredits:true});
    if(input.fullExport&&(restricted||combined.length>10000||incomplete||position.missingSources.some(s=>['supplier_advances','supplier_return_credits'].includes(s))))return deny('الكشف غير مكتمل أو مقيد أو يتجاوز حد التصدير؛ مصادر المورد غير المتاحة لا تعد صفراً');
    const visible=supplierSources.length&&!input.fullExport?combined.slice(input.offset,input.offset+50):input.fullExport?combined:combined.slice(0,50);
    const roles=[...new Set([...links.map(l=>l.role),...(technicians.length?['technician']:[])])];
    return {items:visible,hasMore:!input.fullExport&&(supplierSources.length?combined.length>input.offset+50:lines.length>50),...position,party:{id:input.partyId,name:party.name,roles},role:input.role,restricted,incomplete:incomplete||position.missingSources.includes('supplier_advances')||position.missingSources.includes('supplier_return_credits')||overflow,noAutomaticOffset:true,fullExport:input.fullExport===true,asOf:businessDate(),balanceBasis:'current' as const};
  })),
  balances:view.input(selected).query(({ctx,input})=>db.transaction(async tx=>{
    requireV2(ctx.user.storeId,'party');await guard(tx,ctx,input.partyId,false);
    const a=await tx.select().from(advances).where(and(eq(advances.storeId,ctx.user.storeId),eq(advances.partyId,input.partyId))).orderBy(desc(advances.createdAt)).limit(201);
    const s=await tx.select().from(settlements).where(and(eq(settlements.storeId,ctx.user.storeId),eq(settlements.partyId,input.partyId))).orderBy(desc(settlements.createdAt)).limit(201);
    const v=await tx.select().from(vouchers).where(and(eq(vouchers.storeId,ctx.user.storeId),eq(vouchers.partyKey,`party:${input.partyId}`))).orderBy(desc(vouchers.createdAt)).limit(201);
    // Page limits must never truncate an authoritative available balance.
    const totals=await query(tx,sql`SELECT currency,direction,CAST(SUM(remaining) AS CHAR) remaining,SUM(CASE WHEN remaining<0 OR remaining>amount OR currency NOT IN ('IQD','USD') OR direction NOT IN ('in','out') THEN 1 ELSE 0 END) invalid FROM xm_v2_party_advances WHERE store_id=${ctx.user.storeId} AND party_id=${input.partyId} GROUP BY currency,direction`);
    if(totals.some(x=>Number(x.invalid)>0))return deny('أرصدة المقدمات غير متصالحة');
    // History is sensitive even when the underlying role is no longer linked.
    const historyLegs=s.length?await tx.select().from(legs).where(and(eq(legs.storeId,ctx.user.storeId),inArray(legs.settlementId,s.map(x=>x.id)))):[];
    for(const l of historyLegs)await sourcePermission(ctx,l.sourceType as Source,false);
    return {advances:a.slice(0,200),settlements:s.slice(0,200),vouchers:v.slice(0,200),hasMore:a.length>200||s.length>200||v.length>200,currencyBalances: (['IQD','USD'] as const).map(c=>({currency:c,in:formatMinor(ledgerMinor(totals.find(x=>x.currency===c&&x.direction==='in')?.remaining,c),c),out:formatMinor(ledgerMinor(totals.find(x=>x.currency===c&&x.direction==='out')?.remaining,c),c)}))};
  })),
  settlementHistory:view.input(selected.extend({offset:z.number().int().min(0).max(100000).default(0)}).strict()).query(({ctx,input})=>db.transaction(async tx=>{
    await guard(tx,ctx,input.partyId,false);
    const items=await tx.select().from(settlements).where(and(eq(settlements.storeId,ctx.user.storeId),eq(settlements.partyId,input.partyId))).orderBy(desc(settlements.createdAt),desc(settlements.id)).limit(51).offset(input.offset);
    const visible=items.slice(0,50),details=visible.length?await tx.select().from(legs).where(and(eq(legs.storeId,ctx.user.storeId),inArray(legs.settlementId,visible.map(x=>x.id)))):[];
    for(const l of details)await sourcePermission(ctx,l.sourceType as Source,false);
    const reversals=visible.length?await tx.select({id:settlements.id,reversalOf:settlements.reversalOf}).from(settlements).where(and(eq(settlements.storeId,ctx.user.storeId),eq(settlements.partyId,input.partyId),inArray(settlements.reversalOf,visible.map(x=>x.id)))):[];
    return {items:visible.map(s=>({...s,legs:details.filter(l=>l.settlementId===s.id).sort(compareClaimKeys),reversedBy:reversals.find(r=>r.reversalOf===s.id)?.id??null})),hasMore:items.length>50};
  })),
  claims:view.input(selected).query(({ctx,input})=>db.transaction(async tx=>{
    requireV2(ctx.user.storeId,'party');await guard(tx,ctx,input.partyId,false);
    const storeId=ctx.user.storeId,links=await query(tx,sql`SELECT role,source_key FROM xm_party_links WHERE store_id=${storeId} AND party_id=${input.partyId}`);
    const can=async(s:Source)=>{try{await sourcePermission(ctx,s,false);return true;}catch{return false;}};
    const customer=links.find(l=>l.role==='customer')?.source_key.slice(9),supplier=links.find(l=>l.role==='supplier')?.source_key.slice(9),delivery=links.find(l=>l.role==='delivery')?.source_key.slice(9);
    const c:any={storeId,partyId:input.partyId,customer,supplier,delivery,can:{debt:await can('debt'),installment:await can('installment'),supplier:await can('supplier'),delivery:await can('delivery'),sale:false,maintenance:false,voucher:false}};
    const branches=[...claims({...c,can:{debt:c.can.debt}},true).slice(0,1),...claims({...c,can:{installment:c.can.installment}},true).slice(0,1),...sup(c).slice(-1),...courier(c).filter((_,i)=>i===2||i===5)];
    const normalized=branches.map(branch=>sql`SELECT ${sql.join(['section','sourceId','side','currency','ref'].map(name=>sql`CONVERT(x.${sql.identifier(name)} USING utf8mb4) COLLATE utf8mb4_bin AS ${sql.identifier(name)}`),sql`, `)},CAST(x.remaining AS DECIMAL(30,2)) remaining,x.incomplete FROM (${branch}) x`);
    let items:any[]=branches.length?await query(tx,sql`SELECT e.section sourceType,e.sourceId,e.side,e.currency,CAST(e.remaining AS CHAR) remaining,e.ref FROM (${sql.join(normalized,sql` UNION ALL `)}) e WHERE e.side IN ('receivable','payable') AND e.remaining>0 AND e.incomplete=0 ORDER BY e.section,e.sourceId,e.currency LIMIT 201`):[];
    let technicianPageFull=false;
    if(await can('technician_external')){
      const employee=links.find(l=>l.role==='employee')?.source_key.slice(9);
      const events=await query(tx,sql`SELECT id,metadata,maintenance_id maintenanceId,maintenance_type maintenanceType FROM maintenance_events WHERE store_id=${storeId} AND event_type='technician_obligation' AND JSON_UNQUOTE(JSON_EXTRACT(CASE WHEN JSON_VALID(metadata) THEN metadata ELSE '{}' END,'$.beneficiaryId')) IN (${input.partyId},${employee??''}) ORDER BY id LIMIT 201`);
      technicianPageFull=events.length>200;
      for(const event of events){let m:any;try{m=JSON.parse(event.metadata??'{}');}catch{continue;}
        if(m.beneficiaryId!==(m.technicianKind==='internal'?employee:input.partyId))continue;
        const t:any={sourceType:event.maintenanceType==='internal'?'technician_internal':'technician_external',sourceId:event.maintenanceId,currency:'IQD',expectedRemaining:'0',amount:'1'};
        try{const claim=await loadClaim(tx,ctx,input.partyId,t,false,false);if(claim.remaining>0n&&!items.some(x=>x.sourceType===t.sourceType&&x.sourceId===t.sourceId&&x.currency===t.currency))items.push({...t,side:claim.side,remaining:claim.remaining.toString(),ref:event.id});}catch{/* invalid/unauthorized sources are not offered */}
      }
    }
    const hasMore=items.length>200||technicianPageFull;
    return {items:items.slice(0,200) as {sourceType:Source;sourceId:string;currency:Currency;side:'receivable'|'payable';remaining:string;ref:string}[],hasMore,totals:currencyClaimTotals(items.slice(0,200)),totalsComplete:!hasMore};
  })),
  createObligation:write.input(base.extend({direction:z.enum(['receivable','payable']),currency,amount:z.string().max(24),relationship:z.enum(['creditor','debtor','service_provider']),sourceReference:z.string().trim().min(1).max(128),dueDate:date.optional()}).strict()).mutation(({ctx,input})=>db.transaction(tx=>{
    requireV2(ctx.user.storeId,'party');return command(tx,ctx,input,'createObligation',async party=>{
      const amount=parseVoucherAmount(input.amount,input.currency).canonical,id=randomUUID();
      const links=await query(tx,sql`SELECT source_key FROM xm_party_links WHERE store_id=${ctx.user.storeId} AND party_id=${input.partyId} AND role='customer' FOR UPDATE`);
      if(links.length>1)return deny('ملكية ملف العميل ملتبسة');
      // Independent obligations belong to Party, not the checkout's reusable
      // customer receivable account. Linking a role never transfers ownership.
      await tx.insert(schema.debts).values({id,storeId:ctx.user.storeId,userId:ctx.user.userId,customerName:party.name,customerProfileId:null,direction:input.direction,currency:input.currency,totalAmount:amount,paidAmount:'0',remainingAmount:amount,dueDate:input.dueDate??null,status:'active',description:input.reason});
      await tx.insert(schema.debtTransactions).values({id:randomUUID(),debtId:id,type:'purchase',amount,transactionDate:input.effectiveDate,description:input.reason});
      await tx.insert(partyObligations).values({id:randomUUID(),storeId:ctx.user.storeId,partyId:input.partyId,debtId:id,relationship:input.relationship,sourceReference:input.sourceReference,reason:input.reason,userId:ctx.user.userId});
      await tx.insert(xmPartyEvents).values({id:randomUUID(),storeId:ctx.user.storeId,partyKey:`party:${input.partyId}`,action:'obligation_link',details:JSON.stringify({debtId:id,relationship:input.relationship,sourceReference:input.sourceReference}),userId:ctx.user.userId});
      return {id,state:'committed' as const,cashEffect:'0'};
    });
  })),
  linkObligation:write.input(base.extend({debtId:id,expectedCustomerProfileId:id.nullable(),relationship:z.enum(['creditor','debtor','service_provider']),sourceReference:z.string().trim().min(1).max(128)}).strict()).mutation(({ctx,input})=>db.transaction(tx=>{
    requireV2(ctx.user.storeId,'party');return command(tx,ctx,input,'linkObligation',async()=>{
      const [d]=await tx.select().from(schema.debts).where(and(eq(schema.debts.storeId,ctx.user.storeId),eq(schema.debts.id,input.debtId))).limit(1).for('update');
      if(!d||(d.customerProfileId||null)!==input.expectedCustomerProfileId)return deny('تغيرت ملكية الدين');
      if(d.customerProfileId){const owners=await query(tx,sql`SELECT party_id FROM xm_party_links WHERE store_id=${ctx.user.storeId} AND BINARY source_key=BINARY ${`customer:${d.customerProfileId}`} FOR UPDATE`);if(owners.length!==1||owners[0].party_id!==input.partyId)return deny('ملف العميل لا يخص الطرف حصراً');}
      const prior=await tx.select().from(partyObligations).where(and(eq(partyObligations.storeId,ctx.user.storeId),eq(partyObligations.debtId,d.id))).for('update');
      if(prior.length)return deny('الدين مرتبط مسبقاً؛ لا تنقل تاريخ الملكية');
      const id=randomUUID();await tx.insert(partyObligations).values({id,storeId:ctx.user.storeId,partyId:input.partyId,debtId:d.id,relationship:input.relationship,sourceReference:input.sourceReference,reason:input.reason,userId:ctx.user.userId});return {id,state:'committed' as const,cashEffect:'0'};
    });
  })),
  createAdvance:write.input(base.extend({direction:z.enum(['in','out']),currency,amount:z.string().max(24)}).strict()).mutation(({ctx,input})=>db.transaction(tx=>{
    requireV2(ctx.user.storeId,'party');return command(tx,ctx,input,'createAdvance',async party=>{
      if(input.direction==='out'){const supplier=await query(tx,sql`SELECT id FROM xm_party_links WHERE store_id=${ctx.user.storeId} AND party_id=${input.partyId} AND role='supplier' FOR UPDATE`);if(supplier.length)return deny('مقدم المورد وفواتير الشراء من وحدة مقدم المشتريات فقط');}
      const amount=parseVoucherAmount(input.amount,input.currency).canonical;
      const v=await postPartyVoucher(tx,ctx,{partyKey:`party:${input.partyId}`,partyName:party.name,idempotencyKey:randomUUID(),requestHash:input.requestId,direction:input.direction,currency:input.currency,amount,effectiveDate:input.effectiveDate,description:input.reason,purpose:'advance'},vouchers);
      const id=randomUUID();await tx.insert(advances).values({id,storeId:ctx.user.storeId,partyId:input.partyId,direction:input.direction,currency:input.currency,amount,remaining:amount,voucherId:v.id,effectiveDate:input.effectiveDate,userId:ctx.user.userId});return {id,voucherId:v.id,amount,remaining:amount,state:'committed' as const};
    });
  })),
  allocateAdvance:write.input(base.extend({advanceId:id,targets:z.array(v2PartyTarget).min(1).max(50)}).strict()).mutation(({ctx,input})=>db.transaction(tx=>{
    requireV2(ctx.user.storeId,'party');return command(tx,ctx,input,'allocateAdvance',async()=>{
      const a=await advanceRow(tx,ctx,input.partyId,input.advanceId);const [v]=await tx.select().from(vouchers).where(and(eq(vouchers.storeId,ctx.user.storeId),eq(vouchers.id,a.voucherId))).limit(1).for('update');await voucherProof(tx,ctx.user.storeId,v);
      if(input.effectiveDate<a.effectiveDate)return deny('تاريخ التخصيص يسبق أصل المقدم');
      const resolved=[];for(const t of [...input.targets].sort(compareClaimKeys))resolved.push({claim:await loadClaim(tx,ctx,input.partyId,t),amount:parseVoucherAmount(t.amount,t.currency).minor});
      const amount=planAllocation({...a,currency:a.currency as Currency,remaining:ledgerMinor(a.remaining,a.currency as Currency)},resolved),id=randomUUID(),remaining=formatMinor(ledgerMinor(a.remaining,a.currency as Currency)-amount,a.currency as Currency);
      await tx.insert(settlements).values({id,storeId:ctx.user.storeId,partyId:input.partyId,kind:'advance_allocation',advanceId:a.id,currency:a.currency,amount:formatMinor(amount,a.currency as Currency),effectiveDate:input.effectiveDate,reason:input.reason,userId:ctx.user.userId});
      for(const {claim,amount} of resolved){const paymentId=await applyClaim(tx,ctx,claim,amount,id,input.effectiveDate);await tx.insert(legs).values({id:randomUUID(),storeId:ctx.user.storeId,settlementId:id,sourceType:claim.sourceType,sourceId:claim.sourceId,currency:claim.currency,side:claim.side,amount:formatMinor(amount,claim.currency),paymentId});}
      await tx.update(advances).set({remaining}).where(and(eq(advances.storeId,ctx.user.storeId),eq(advances.id,a.id)));return {id,state:'committed' as const,remaining,cashEffect:'0'};
    });
  })),
  setoff:write.input(base.extend({receivable:v2PartyTarget,payable:v2PartyTarget}).strict()).mutation(({ctx,input})=>db.transaction(tx=>{
    requireV2(ctx.user.storeId,'party');return command(tx,ctx,input,'setoff',async()=>{
      const targets=[input.receivable,input.payable].sort(compareClaimKeys),resolved=[];
      for(const t of targets)resolved.push(await loadClaim(tx,ctx,input.partyId,t));
      const r=resolved[targets.indexOf(input.receivable)],p=resolved[targets.indexOf(input.payable)],amount=planSetoff(r,p,parseVoucherAmount(input.receivable.amount,r.currency).minor,parseVoucherAmount(input.payable.amount,p.currency).minor);
      const id=randomUUID();await tx.insert(settlements).values({id,storeId:ctx.user.storeId,partyId:input.partyId,kind:'setoff',currency:r.currency,amount:formatMinor(amount,r.currency),effectiveDate:input.effectiveDate,reason:input.reason,userId:ctx.user.userId});
      for(const c of [r,p]){const paymentId=await applyClaim(tx,ctx,c,amount,id,input.effectiveDate);await tx.insert(legs).values({id:randomUUID(),storeId:ctx.user.storeId,settlementId:id,sourceType:c.sourceType,sourceId:c.sourceId,currency:c.currency,side:c.side,amount:formatMinor(amount,c.currency),paymentId});}return {id,state:'committed' as const,cashEffect:'0'};
    });
  })),
  setoffDocuments:write.input(base.extend({targets:z.array(v2PartyTarget).min(2).max(50)}).strict()).mutation(({ctx,input})=>db.transaction(tx=>command(tx,ctx,input,'setoffDocuments',async()=>{
    const resolved=[];
    for(const t of [...input.targets].sort(compareClaimKeys))resolved.push({claim:await loadClaim(tx,ctx,input.partyId,t),amount:parseVoucherAmount(t.amount,t.currency).minor});
    const amount=planPartyOffset(resolved),currency=resolved[0].claim.currency,id=randomUUID();
    await tx.insert(settlements).values({id,storeId:ctx.user.storeId,partyId:input.partyId,kind:'setoff',currency,amount:formatMinor(amount,currency),effectiveDate:input.effectiveDate,reason:input.reason,userId:ctx.user.userId});
    for(const {claim,amount} of resolved){const paymentId=await applyClaim(tx,ctx,claim,amount,id,input.effectiveDate);await tx.insert(legs).values({id:randomUUID(),storeId:ctx.user.storeId,settlementId:id,sourceType:claim.sourceType,sourceId:claim.sourceId,currency,side:claim.side,amount:formatMinor(amount,currency),paymentId});}
    return {id,state:'committed' as const,cashEffect:'0'};
  }))),
  reverseAllocation:write.input(base.extend({settlementId:id}).strict()).mutation(({ctx,input})=>db.transaction(tx=>{
    requireV2(ctx.user.storeId,'party');return command(tx,ctx,input,'reverseAllocation',async()=>{
      const {source,legs:originalRows}=await settlementLegs(tx,ctx,input.partyId,input.settlementId);
      const original: (typeof legs.$inferSelect)[] = originalRows;
      if(source.reversalOf||!['advance_allocation','setoff'].includes(source.kind)||input.effectiveDate<source.effectiveDate)return deny('أصل التخصيص غير قابل للعكس أو تاريخ العكس يسبقه');
      const prior=await tx.select().from(settlements).where(and(eq(settlements.storeId,ctx.user.storeId),eq(settlements.reversalOf,source.id))).limit(1).for('update');if(prior.length)return deny('سبق عكس التخصيص');
      const amount=ledgerMinor(source.amount,source.currency as Currency),sum=(side:string)=>original.filter(l=>l.side===side).reduce((s,l)=>s+ledgerMinor(l.amount,source.currency as Currency),0n);
      if(!original.length||amount<=0n||(source.kind==='setoff'?sum('receivable')!==amount||sum('payable')!==amount:sum('receivable')+sum('payable')!==amount))return deny('تفاصيل التخصيص لا تطابق الأصل');
      const seen=new Set<string>();for(const l of original){const k=`${l.sourceType}:${l.sourceId}:${l.currency}`;if(seen.has(k)||ledgerMinor(l.amount,l.currency as Currency)<=0n||!['receivable','payable'].includes(l.side))return deny('تفاصيل أصل التخصيص مكررة أو غير صالحة');seen.add(k);}
      if((source.kind==='advance_allocation')!==!!source.advanceId)return deny('رابط أصل المقدم غير صالح');
      if(source.advanceId){const a=await advanceRow(tx,ctx,input.partyId,source.advanceId),restored=ledgerMinor(a.remaining,source.currency as Currency)+amount;
        const [v]=await tx.select().from(vouchers).where(and(eq(vouchers.storeId,ctx.user.storeId),eq(vouchers.id,a.voucherId))).limit(1).for('update');await voucherProof(tx,ctx.user.storeId,v);
        if(a.currency!==source.currency||original.some(l=>l.side!==(a.direction==='in'?'receivable':'payable'))||restored>ledgerMinor(a.amount,source.currency as Currency))return deny('العكس يتجاوز أصل المقدم أو لا يطابق اتجاهه وعملته');await tx.update(advances).set({remaining:formatMinor(restored,source.currency as Currency)}).where(and(eq(advances.storeId,ctx.user.storeId),eq(advances.id,a.id)));}
      const resolved=[];for(const l of [...original].sort(compareClaimKeys)){if(l.currency!==source.currency)return deny('عملة تفاصيل التخصيص تغيرت');await verifyOriginal(tx,ctx,l,source);const c=await loadClaim(tx,ctx,input.partyId,{sourceType:l.sourceType as Source,sourceId:l.sourceId,currency:l.currency as Currency,expectedRemaining:'0',amount:l.amount},false);if(c.sourceType==='delivery'&&c.remaining===0n)c.side=l.side as any;if(c.side!==l.side)return deny('تغير اتجاه المطالبة');resolved.push({claim:c,leg:l});}
      const id=randomUUID();await tx.insert(settlements).values({id,storeId:ctx.user.storeId,partyId:input.partyId,kind:'allocation_reversal',advanceId:source.advanceId,reversalOf:source.id,currency:source.currency,amount:source.amount,effectiveDate:input.effectiveDate,reason:input.reason,userId:ctx.user.userId});
      for(const {claim:c,leg:l} of resolved){const negative=-ledgerMinor(l.amount,l.currency as Currency),paymentId=await applyClaim(tx,ctx,c,negative,id,input.effectiveDate,l);await tx.insert(legs).values({id:randomUUID(),storeId:ctx.user.storeId,settlementId:id,sourceType:c.sourceType,sourceId:c.sourceId,currency:c.currency,side:c.side,amount:formatMinor(negative,c.currency),paymentId});}return {id,state:'committed' as const,reversalOf:source.id,cashEffect:'0'};
    });
  })),
  refundAdvance:write.input(base.extend({advanceId:id,amount:z.string().max(24)}).strict()).mutation(({ctx,input})=>db.transaction(tx=>{
    requireV2(ctx.user.storeId,'party');return command(tx,ctx,input,'refundAdvance',async party=>{
      const a=await advanceRow(tx,ctx,input.partyId,input.advanceId),parsed=parseVoucherAmount(input.amount,a.currency as Currency),available=ledgerMinor(a.remaining,a.currency as Currency);
      if(parsed.minor>available||input.effectiveDate<a.effectiveDate)return deny('الرد يتجاوز المقدم المتاح أو يسبق أصله');
      const storeId=ctx.user.storeId;
      const [v]=await tx.select().from(vouchers).where(and(eq(vouchers.storeId,storeId),eq(vouchers.id,a.voucherId))).limit(1).for('update');
      const reversed=await tx.select().from(vouchers).where(and(eq(vouchers.storeId,storeId),eq(vouchers.reversalOf,a.voucherId))).limit(1).for('update');
      if(!v || v.reversalOf || reversed.length || v.effectiveDate!==a.effectiveDate || !v.cashTransactionId || !v.journalEntryId) return deny('لا يمكن رد مقدم بلا سند نقدي أصلي سليم');
      await voucherProof(tx,storeId,v);
      const history=await tx.select().from(settlements).where(and(eq(settlements.storeId,storeId),eq(settlements.advanceId,a.id))).for('update');
      let balance=ledgerMinor(a.amount,a.currency as Currency);
      const restored=new Set<string>();
      for(const row of history){
        const value=ledgerMinor(row.amount,a.currency as Currency);
        if(row.currency!==a.currency || row.partyId!==input.partyId || value<=0n || row.effectiveDate<a.effectiveDate || row.effectiveDate>input.effectiveDate) return deny('تسلسل تسويات المقدم غير متوافق');
        if(row.kind==='allocation_reversal' || row.kind==='refund_reversal'){
          const source=history.find((r:any)=>r.id===row.reversalOf);
          if(!source || restored.has(source.id) || source.kind!==(row.kind==='refund_reversal'?'advance_refund':'advance_allocation') || source.effectiveDate>row.effectiveDate || ledgerMinor(source.amount,a.currency as Currency)!==value)return deny('عكس تسوية المقدم غير مطابق');
          restored.add(source.id);balance+=value;
        } else {
          if(row.reversalOf || !['advance_allocation','advance_refund','supplier_transfer'].includes(row.kind))return deny('مصدر تسوية المقدم غير معروف');
          balance-=value;
        }
      }
      if(balance!==available)return deny('الرصيد المتبقي لا يطابق تسويات المقدم');
      const posted=await postPartyVoucher(tx,ctx,{partyKey:`party:${input.partyId}`,partyName:party.name,idempotencyKey:randomUUID(),requestHash:input.requestId,direction:a.direction==='in'?'out':'in',currency:a.currency as Currency,amount:parsed.canonical,effectiveDate:input.effectiveDate,description:input.reason,purpose:'advance_refund'},vouchers);
      const id=randomUUID(),remaining=formatMinor(available-parsed.minor,a.currency as Currency);await tx.update(advances).set({remaining}).where(and(eq(advances.storeId,ctx.user.storeId),eq(advances.id,a.id)));await tx.insert(settlements).values({id,storeId:ctx.user.storeId,partyId:input.partyId,kind:'advance_refund',advanceId:a.id,voucherId:posted.id,currency:a.currency,amount:parsed.canonical,effectiveDate:input.effectiveDate,reason:input.reason,userId:ctx.user.userId});return {id,voucherId:posted.id,state:'committed' as const,remaining};
    });
  })),
  reverseRefundAdvance:write.input(base.extend({settlementId:id}).strict()).mutation(({ctx,input})=>db.transaction(tx=>command(tx,ctx,input,'reverseRefundAdvance',async party=>{
    const storeId=ctx.user.storeId;
    const [original]=await tx.select().from(settlements).where(and(eq(settlements.storeId,storeId),eq(settlements.partyId,input.partyId),eq(settlements.id,input.settlementId))).limit(1).for('update');
    if(!original||original.kind!=='advance_refund'||original.reversalOf||!original.advanceId||!original.voucherId||input.effectiveDate<original.effectiveDate)return deny('أصل رد المقدم غير موجود أو غير قابل للعكس');
    const prior=await tx.select().from(settlements).where(and(eq(settlements.storeId,storeId),eq(settlements.reversalOf,original.id))).limit(1).for('update');
    const reversed=await tx.select().from(vouchers).where(and(eq(vouchers.storeId,storeId),eq(vouchers.reversalOf,original.voucherId))).limit(1).for('update');
    if(prior.length||reversed.length)return deny('سبق عكس رد المقدم');
    const a=await advanceRow(tx,ctx,input.partyId,original.advanceId),currency=a.currency as Currency,amount=ledgerMinor(original.amount,currency),remaining=ledgerMinor(a.remaining,currency)+amount;
    if(original.currency!==currency||amount<=0n||remaining>ledgerMinor(a.amount,currency)||original.effectiveDate<a.effectiveDate)return deny('عكس الرد لا يطابق عملة المقدم أو يتجاوز أصله');
    const [sourceVoucher]=await tx.select().from(vouchers).where(and(eq(vouchers.storeId,storeId),eq(vouchers.id,a.voucherId))).limit(1).for('update');
    const [refundVoucher]=await tx.select().from(vouchers).where(and(eq(vouchers.storeId,storeId),eq(vouchers.id,original.voucherId))).limit(1).for('update');
    const reversedSource=await tx.select().from(vouchers).where(and(eq(vouchers.storeId,storeId),eq(vouchers.reversalOf,a.voucherId))).limit(1).for('update');
    if(!sourceVoucher||sourceVoucher.reversalOf||reversedSource.length)return deny('سند أصل المقدم غير متاح أو معكوس؛ لا استعادة تلقائية');
    if(!refundVoucher||refundVoucher.partyKey!==`party:${input.partyId}`||refundVoucher.kind!=='advance_refund'||refundVoucher.reversalOf||refundVoucher.currency!==currency||refundVoucher.direction!==(a.direction==='in'?'out':'in')||refundVoucher.effectiveDate!==original.effectiveDate||ledgerMinor(refundVoucher.amount,currency)!==amount)return deny('سند رد المقدم لا يطابق التسوية الأصلية');
    await voucherProof(tx,storeId,sourceVoucher);await voucherProof(tx,storeId,refundVoucher);
    const posted=await postPartyVoucher(tx,ctx,{partyKey:`party:${input.partyId}`,partyName:party.name,idempotencyKey:randomUUID(),requestHash:input.requestId,direction:refundVoucher.direction==='in'?'out':'in',currency,amount:formatMinor(amount,currency),effectiveDate:input.effectiveDate,description:input.reason,reversalOf:refundVoucher.id},vouchers);
    const id=randomUUID();await tx.insert(settlements).values({id,storeId,partyId:input.partyId,kind:'refund_reversal',advanceId:a.id,voucherId:posted.id,reversalOf:original.id,currency,amount:formatMinor(amount,currency),effectiveDate:input.effectiveDate,reason:input.reason,userId:ctx.user.userId});
    await tx.update(advances).set({remaining:formatMinor(remaining,currency)}).where(and(eq(advances.storeId,storeId),eq(advances.id,a.id)));
    return {id,voucherId:posted.id,reversalOf:original.id,state:'committed' as const,remaining:formatMinor(remaining,currency)};
  }))),
  status:view.input(selected.extend({requestId:operationRequestId,operation:z.enum(['createCustomerRole','createObligation','linkObligation','createAdvance','allocateAdvance','setoff','setoffDocuments','reverseAllocation','refundAdvance','reverseRefundAdvance'])}).strict()).query(({ctx,input})=>db.transaction(async tx=>{
    requireV2(ctx.user.storeId,'party');await guard(tx,ctx,input.partyId,false);
    // Replays must not disclose a source ledger after permissions are revoked.
    if(input.operation==='createCustomerRole'&&!await userHasPermission(ctx.user,'salesAdd'))throw new TRPCError({code:'FORBIDDEN'});
    if(['createObligation','linkObligation'].includes(input.operation))await sourcePermission(ctx,'debt',false);
    const receipt=await readOperation(tx,ctx.user,`${path(input.operation)}:${input.partyId}`,input.requestId);
    if(receipt.state==='committed'&&['allocateAdvance','setoff','setoffDocuments','reverseAllocation'].includes(input.operation)){
      const result=receipt.result as {id?:string};if(!result?.id)return deny('إيصال تخصيص غير صالح');
      await settlementLegs(tx,ctx,input.partyId,result.id,false);
    }
    return receipt;
  })),
});
