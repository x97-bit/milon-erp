import { and, eq, asc, inArray } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { TRPCError } from '@trpc/server';
import { schema } from './db';
import { rem24InventoryLedger } from '../drizzle/rem24inventory';
import { returnPostings } from '../drizzle/rem24return';
import { stockOpenings, stockEvents } from '../drizzle/v2stock';
import { requireV2 } from './v2Gate';
import { stockHash, stockState, movementEffect, replayStock, assertStockEvent, sameStockEvent } from './v2stockReplay';
import { reservationEvidence, reservationEvents, maintenanceCapitalization } from './v2stockDocuments';
import { ledgerStockEvent } from './rem24inventoryPostingV2';
import { historicalStockItem } from './v5stockIdentity';
import { legacyRepresentation } from './v6DlegacyEvidence';

export async function getStockItem(tx:any,storeId:string,identity:string,history?:{opening:any;ledger:any[]}) {
  if (!/^(inventory|legacy_accessory):[a-zA-Z0-9_-]{1,64}$/.test(identity)) throw new TRPCError({code:'BAD_REQUEST',message:'هوية مخزون غير صالحة'});
  const legacy=identity.startsWith('legacy_accessory:');
  const table=legacy?schema.accessoriesInventory:schema.inventory;
  const id=identity.slice(identity.indexOf(':')+1);
  const [item]=await tx.select().from(table).where(and(eq(table.storeId,storeId),eq(table.id,id))).limit(1).for('update');
  if(!item){
    if(history)return historicalStockItem(storeId,identity,history.opening,history.ledger);
    throw new TRPCError({code:'NOT_FOUND',message:'هوية المخزون غير موجودة في متجرك'});
  }
  return legacy?{...item,productType:'accessory',totalCostDinar:item.purchasePriceDinar}:item;
}
export async function stockSources(tx:any,storeId:string,identity:string) {
  const ledger=await tx.select().from(rem24InventoryLedger).where(and(eq(rem24InventoryLedger.storeId,storeId),eq(rem24InventoryLedger.inventoryIdentity,identity))).orderBy(asc(rem24InventoryLedger.createdAt),asc(rem24InventoryLedger.id));
  const movements=identity.startsWith('inventory:')?await tx.select().from(schema.inventoryMovements).where(and(eq(schema.inventoryMovements.storeId,storeId),eq(schema.inventoryMovements.inventoryItemId,identity.slice(10)))).orderBy(asc(schema.inventoryMovements.createdAt),asc(schema.inventoryMovements.id)):[];
  const requests=identity.startsWith('inventory:')?await tx.select().from(schema.maintenancePartRequests).where(and(eq(schema.maintenancePartRequests.storeId,storeId),eq(schema.maintenancePartRequests.inventoryId,identity.slice(10)))):[];
  // Historical metadata is application JSON, so retain the conservative identity check.
  const maintenance=identity.startsWith('inventory:')?(await tx.select().from(schema.maintenanceEvents).where(and(eq(schema.maintenanceEvents.storeId,storeId),eq(schema.maintenanceEvents.maintenanceType,'internal'),eq(schema.maintenanceEvents.eventType,'completed')))).filter((e:any)=>{try{return 'inventory:'+JSON.parse(e.metadata||'{}').inventoryId===identity;}catch{return false;}}):[];
  const legacySales=identity.startsWith('legacy_accessory:')?await tx.select().from(schema.accessoriesSales).where(and(eq(schema.accessoriesSales.storeId,storeId),eq(schema.accessoriesSales.inventoryItemId,identity.slice(17)))):[];
  return {ledger,movements,requests,maintenance,legacySales};
}
export function sourceBaseline(sources:any) {
  return Object.fromEntries([...sources.ledger.map((r:any)=>['ledger:'+r.id,stockHash(r)]),...sources.movements.map((r:any)=>['movement:'+r.id,stockHash(r)]),...sources.maintenance.map((r:any)=>['maintenance_cost:'+r.id,stockHash(r)]),...(sources.legacySales??[]).map((r:any)=>['legacy_sale:'+r.id,stockHash(r)]),...sources.requests.map((r:any)=>['request:'+r.id,{hash:stockHash(reservationEvidence(r)),status:r.status,quantity:r.quantity}])]);
}
export async function openingFor(tx:any,storeId:string,identity:string) {
  const [opening]=await tx.select().from(stockOpenings).where(and(eq(stockOpenings.storeId,storeId),eq(stockOpenings.identity,identity))).limit(1);
  if(!opening)throw new TRPCError({code:'PRECONDITION_FAILED',message:'اعتمد افتتاح الهوية قبل إعادة البناء'});
  return opening;
}
/** Called inside a caller-owned store/period/receipt transaction; not a public adjustment API. */
export async function recordV2StockEvent(tx:any, actor:{storeId:string;userId:string}, event:any) {
  requireV2(actor.storeId,'stock');
  assertStockEvent(event);
  if (event.storeId !== undefined && event.storeId !== actor.storeId) throw new TRPCError({code:'FORBIDDEN',message:'المصدر خارج نطاق المتجر'});
  const [prior]=await tx.select().from(stockEvents).where(and(eq(stockEvents.storeId,actor.storeId),eq(stockEvents.sourceKey,event.sourceKey))).limit(1);
  if(prior){
    if(!sameStockEvent(prior,event))throw new TRPCError({code:'CONFLICT',message:'تغير دليل مصدر مرحل؛ يلزم عكس مستقل'});
    return prior.id;
  }
  const id=randomUUID();
  await tx.insert(stockEvents).values({...event,id,storeId:actor.storeId});
  return id;
}

/** Cost-only immutable facts; returnedQuantity/status may legitimately change after the movement. */
function saleCostEvidence(line:any) {
  return {id:line.id,saleId:line.saleId,inventoryId:line.inventoryId,quantity:line.quantity,purchaseCostDinar:line.purchaseCostDinar};
}
export async function rebuildStock(tx:any,actor:any,identity:string,persist:boolean) {
  requireV2(actor.storeId,'stock');
  const opening=await openingFor(tx,actor.storeId,identity),snapshot=JSON.parse(opening.snapshot),baseline=JSON.parse(opening.baseline);
  if (!snapshot?.item || snapshot.item.id !== identity.slice(identity.indexOf(':')+1) ||
      (snapshot.item.storeId !== undefined && snapshot.item.storeId !== actor.storeId) ||
      stockHash(stockState(snapshot.item)) !== stockHash(snapshot.state)) {
    throw new TRPCError({code:'PRECONDITION_FAILED',message:'دليل الافتتاح لا يطابق هوية المتجر وكلفتها؛ لا تستنتج رصيداً بديلاً'});
  }
  const sources=await stockSources(tx,actor.storeId,identity),item=await getStockItem(tx,actor.storeId,identity,{opening,ledger:sources.ledger}),currentBaseline=sourceBaseline(sources);
  const representation=await legacyRepresentation(tx,actor.storeId,identity),gaps:any[]=[...representation.gaps];
  if(item.historicalOnly&&!item.historicalClosure)gaps.push({reason:'deleted_identity_without_documented_closure'});
  for(const [k,v] of Object.entries(baseline))if(k.startsWith('request:')?(currentBaseline[k]?.hash!==(v as any).hash):currentBaseline[k]!==v)gaps.push({sourceKey:k,reason:'opening_source_changed_or_missing'});
  for(const sale of sources.legacySales)if(!baseline['legacy_sale:'+sale.id])gaps.push({sourceKey:'legacy_sale:'+sale.id,reason:'legacy_sale_without_approved_cost_and_movement'});
  const existing=await tx.select().from(stockEvents).where(and(eq(stockEvents.storeId,actor.storeId),eq(stockEvents.identity,identity))).orderBy(asc(stockEvents.createdAt),asc(stockEvents.id));
  const existingByKey=new Map<string,any>(existing.map((e:any)=>[e.sourceKey,e]));
  const covered=new Set(sources.ledger.map((l:any)=>l.postingId));
  const movementById=new Map<string,any>(sources.movements.map((m:any)=>[m.id,m]));
  const semanticCovered=new Map<string,any>();
  for(const l of sources.ledger)if(!baseline['ledger:'+l.id]){
    try{const key=JSON.parse(l.snapshot).sourceEventKey;if(key){if(semanticCovered.has(key))gaps.push({sourceKey:key,reason:'duplicate_semantic_posting'});else semanticCovered.set(key,l);}}catch{/* Invalid snapshots are reported during conversion below. */}
  }
  const generated:any[]=[];
  for(const event of sources.maintenance){
    if(baseline['maintenance_cost:'+event.id])continue;
    const effect=maintenanceCapitalization(event,identity);
    if(effect&&effect.businessDate>=opening.businessDate)generated.push(effect);
    else gaps.push({sourceKey:'maintenance_cost:'+event.id,reason:'invalid_or_backdated_capitalization'});
  }
  for(const request of sources.requests){
    try { generated.push(...reservationEvents(request,baseline['request:'+request.id],identity,opening.businessDate)); }
    catch { gaps.push({sourceKey:'request:'+request.id,reason:'invalid_or_backdated_reservation_lifecycle'}); }
  }
  for(const l of sources.ledger){
    const sourceKey='ledger:'+l.id;
    if(baseline[sourceKey])continue;
    if(l.businessDate<opening.businessDate){gaps.push({sourceKey,reason:'late_event_before_approved_opening'});continue;}
    try {
      const movement=movementById.get(l.postingId),prior=existingByKey.get(sourceKey);
      // New atomic postings bind the companion legacy movement too. Old V2 evidence is not rewritten.
      const bindMovement=prior?!!JSON.parse(prior.evidence).movementHash:!!movement;
      if(bindMovement&&!movement){gaps.push({sourceKey,reason:'posted_companion_movement_missing'});continue;}
      generated.push(ledgerStockEvent(l,bindMovement?movement:undefined));
    } catch { gaps.push({sourceKey,reason:'invalid_cost_snapshot_or_currency'}); }
  }
  const saleLines=identity.startsWith('inventory:')?await tx.select().from(schema.saleItems).where(and(eq(schema.saleItems.storeId,actor.storeId),eq(schema.saleItems.inventoryId,item.id))):[];
  const returnIds:string[]=sources.movements.filter((m:any)=>['return','return_reversal'].includes(m.referenceType)).map((m:any)=>m.referenceId).filter(Boolean);
  const reversalIds:string[]=sources.movements.filter((m:any)=>m.referenceType==='return_reversal').map((m:any)=>m.referenceId).filter(Boolean);
  const reversalLinks=reversalIds.length?await tx.select().from(returnPostings).where(and(eq(returnPostings.storeId,actor.storeId),inArray(returnPostings.reversalId,[...new Set(reversalIds)]))):[];
  returnIds.push(...reversalLinks.map((r:any)=>r.returnId));
  const exchangeIds:string[]=sources.movements.filter((m:any)=>m.referenceType==='exchange').map((m:any)=>m.referenceId).filter(Boolean);
  const purchaseIds:string[]=sources.movements.filter((m:any)=>m.referenceType==='purchase').map((m:any)=>m.referenceId).filter(Boolean);
  const returns=returnIds.length?await tx.select().from(schema.returns).where(and(eq(schema.returns.storeId,actor.storeId),inArray(schema.returns.id,[...new Set(returnIds)]))):[];
  const exchanges=exchangeIds.length?await tx.select().from(schema.exchanges).where(and(eq(schema.exchanges.storeId,actor.storeId),inArray(schema.exchanges.id,[...new Set(exchangeIds)]))):[];
  const purchases=purchaseIds.length?await tx.select().from(schema.supplierPurchases).where(and(eq(schema.supplierPurchases.storeId,actor.storeId),inArray(schema.supplierPurchases.id,[...new Set(purchaseIds)]))):[];
  for(const m of sources.movements){
    const sourceKey='movement:'+m.id;
    if(baseline[sourceKey]||covered.has(m.id))continue;
    if(m.movementDate<opening.businessDate){gaps.push({sourceKey,reason:'late_event_before_approved_opening'});continue;}
    let candidates:any[]=[],costSource:any;
    if(['sale','sale_void','sale_cancellation'].includes(m.referenceType))candidates=saleLines.filter((l:any)=>l.saleId===m.referenceId);
    if(['return','return_reversal'].includes(m.referenceType)){
      const returnId=m.referenceType==='return_reversal'?reversalLinks.find((r:any)=>r.reversalId===m.referenceId)?.returnId:m.referenceId;
      const doc=returns.find((r:any)=>r.id===returnId);candidates=saleLines.filter((l:any)=>l.id===doc?.saleItemId);
    }
    if(m.referenceType==='exchange'){
      const doc=exchanges.find((e:any)=>e.id===m.referenceId),lineId=m.movementType==='out'?doc?.newItemId:doc?.originalItemId;
      candidates=saleLines.filter((l:any)=>l.id===lineId);
    }
    if(['sale','sale_void','sale_cancellation','return','return_reversal','exchange'].includes(m.referenceType)&&candidates.length!==1){gaps.push({sourceKey,reason:'missing_or_ambiguous_sale_cost_snapshot'});continue;}
    const line=candidates[0];
    let unitCost=Number(line?line.purchaseCostDinar:snapshot.state.unitCost);
    if(line)costSource=saleCostEvidence(line);
    if(m.referenceType==='purchase'){
      const purchase=purchases.find((p:any)=>p.id===m.referenceId);
      if(!purchase){gaps.push({sourceKey,reason:'missing_purchase_cost_snapshot'});continue;}
      unitCost=Number(purchase.priceIQD);costSource={id:purchase.id,quantity:purchase.quantity,priceIQD:purchase.priceIQD,purchaseCurrency:purchase.purchaseCurrency,imei:purchase.imei};
    }
    const effect=movementEffect(m,item,unitCost);
    if(!effect){gaps.push({sourceKey,reason:'unsupported_movement_semantics'});continue;}
    let maintenanceUnit=Number(snapshot.item.maintenanceCostDinar||0);
    for(const e of sources.maintenance)if(!baseline['maintenance_cost:'+e.id]&&new Date(e.createdAt)<=new Date(m.createdAt)){
      const cap=maintenanceCapitalization(e,identity);if(cap)maintenanceUnit+=Number(cap.valueDelta);
    }
    if(!line&&m.referenceType!=='purchase'&&effect.ownedDelta!==0&&maintenanceUnit>0)unitCost=Number(snapshot.state.unitCost)+maintenanceUnit-Number(snapshot.item.maintenanceCostDinar||0);
    if(!Number.isSafeInteger(unitCost)||unitCost<0||!Number.isSafeInteger(maintenanceUnit)){gaps.push({sourceKey,reason:'invalid_historical_unit_cost'});continue;}
    effect.valueDelta=String(BigInt(effect.ownedDelta)*BigInt(unitCost));
    effect.maintenanceDelta=String(BigInt(effect.ownedDelta)*BigInt(maintenanceUnit));
    const prior=existingByKey.get(sourceKey);
    let includeCostSource=!!costSource;
    if(prior){try{includeCostSource=Object.hasOwn(JSON.parse(prior.evidence),'costSource');}catch{gaps.push({sourceKey,reason:'invalid_posted_evidence'});}}
    generated.push({identity,sourceKey,sourceType:m.referenceType||'manual',sourceDocument:m.referenceId||m.id,businessDate:m.movementDate,...effect,evidence:JSON.stringify({hash:stockHash(m),source:m,unitCost,unitCostBasis:line?'sale_snapshot':m.referenceType==='purchase'?'purchase_snapshot':'approved_opening_plus_documented_cost',...(includeCostSource?{costSource}:{})})});
  }
  const coveredDocumentKeys=new Set<string>();
  const applicable=generated.filter(e=>{
    const ledger=semanticCovered.get(e.sourceKey);if(!ledger)return true;
    coveredDocumentKeys.add(e.sourceKey);
    try{const posting=ledgerStockEvent(ledger);if(['ownedDelta','physicalDelta','reservedDelta','valueDelta','maintenanceDelta','businessDate','sourceDocument'].some(k=>String((posting as any)[k])!==String(e[k])))gaps.push({sourceKey:e.sourceKey,reason:'semantic_posting_differs_from_document'});}
    catch{gaps.push({sourceKey:e.sourceKey,reason:'invalid_semantic_posting'});}
    return false;
  });
  for(const key of semanticCovered.keys())if(!coveredDocumentKeys.has(key))gaps.push({sourceKey:key,reason:'semantic_posting_source_missing'});
  const generatedByKey=new Map<string,any>();
  for(const e of applicable){
    if(generatedByKey.has(e.sourceKey)){gaps.push({sourceKey:e.sourceKey,reason:'duplicate_generated_source'});continue;}
    generatedByKey.set(e.sourceKey,e);
    const prior=existingByKey.get(e.sourceKey);
    if(prior){if(!sameStockEvent(prior,e))gaps.push({sourceKey:e.sourceKey,reason:'posted_source_or_effect_changed'});}
    else if(persist) {const id=await recordV2StockEvent(tx,actor,e);const saved={...e,id,storeId:actor.storeId};existing.push(saved);existingByKey.set(e.sourceKey,saved);}
  }
  for(const e of existing)if(!generatedByKey.has(e.sourceKey))gaps.push({sourceKey:e.sourceKey,reason:'posted_source_missing_or_no_longer_supported'});
  const result=replayStock(opening,existing),actual=item.historicalOnly?null:stockState(item);
  const fields=['owned','physical','reserved','available','value','maintenance',...(result.metadataCoverage?['imei','status','location','unitCost']:[])];
  const differences=actual?Object.fromEntries(fields.filter(k=>String((result.state as any)[k])!==String((actual as any)[k])).map(k=>[k,{reconstructed:(result.state as any)[k],actual:(actual as any)[k]}])):{};
  if(item.historicalOnly&&(result.state.owned!==0||result.state.physical!==0||result.state.reserved!==0||result.state.value!=='0'))gaps.push({reason:'deleted_identity_has_open_position'});
  if(item.imei!==snapshot.item.imei || item.productType!==snapshot.item.productType || item.purchaseId!==snapshot.item.purchaseId)gaps.push({reason:'identity_changed_after_opening'});
  if(!result.valid)gaps.push({reason:'invalid_reconstructed_position'});
  const unposted=applicable.filter(e=>!existingByKey.has(e.sourceKey)).length;
  const deferredSources=applicable.filter(e=>!e.sourceKey.startsWith('ledger:')).map(e=>e.sourceKey);
  return {identity,openingId:opening.id,openingDate:opening.businessDate,reconstructed:result.state,actual,events:result.orderedEvents,unposted,gaps,differences,verified:!item.historicalOnly&&result.valid&&unposted===0&&gaps.length===0&&Object.keys(differences).length===0,historicalVerified:!!item.historicalOnly&&result.valid&&unposted===0&&gaps.length===0,identityState:item.historicalOnly?'deleted_historical_only':'live',positionViolations:result.violations,metadataCoverage:result.metadataCoverage?'documented_after_snapshots':'opening_only',coverage:'approved_opening_plus_documented_sources',historicalUncertainty:'preopening_history_not_reconstructed',counterparts:representation.counterparts,atomicCoverage:{mode:'shared_posting_paths_only',deferredSources},financialTreatment:'stock_only_no_cash_or_gl_posting'};
}
