import { createHash } from 'node:crypto';
import { TRPCError } from '@trpc/server';
import { isCanonicalBusinessDate } from '../shared/businessDate';
import { stockLocation } from './v5stockIdentity';
import { orderStockEvents } from './v5stockOrder';

export function stockHash(value: unknown): string {
  function stable(v: any): any {
    if (v instanceof Date) return v.toISOString();
    if (Array.isArray(v)) return v.map(stable);
    if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().filter(k=>v[k]!==undefined).map(k=>[k,stable(v[k])]));
    return v;
  }
  return createHash('sha256').update(JSON.stringify(stable(value))).digest('hex');
}
export function bookCost(item: any): number {
  const source = item.totalCostDinar ?? item.purchasePriceDinar;
  if (source == null || !['number','string'].includes(typeof source) || (typeof source === 'string' && !source.trim())) throw new TRPCError({code:'PRECONDITION_FAILED',message:'كلفة تاريخية مفقودة؛ يلزم مصدر موثق لا سعر اليوم أو صفر افتراضي'});
  const cost = Number(source);
  if (!Number.isSafeInteger(cost) || cost < 0 || cost > 2_147_483_647) throw new TRPCError({code:'PRECONDITION_FAILED',message:'كلفة مخزنية غير صالحة'});
  return cost;
}
export function assertStockEvent(event: any): void {
  if (!/^(inventory|legacy_accessory):[a-zA-Z0-9_-]{1,64}$/.test(event.identity ?? '') ||
      typeof event.sourceKey !== 'string' || !event.sourceKey || event.sourceKey.length > 160 ||
      typeof event.sourceType !== 'string' || !event.sourceType || event.sourceType.length > 60 ||
      typeof event.sourceDocument !== 'string' || !event.sourceDocument || event.sourceDocument.length > 128 ||
      !isCanonicalBusinessDate(event.businessDate) ||
      ![event.ownedDelta,event.physicalDelta,event.reservedDelta].every(n=>Number.isSafeInteger(n)&&Math.abs(n)<=2_147_483_647) ||
      ![event.valueDelta,event.maintenanceDelta ?? '0'].every(n=>/^-?\d{1,24}$/.test(String(n))) ||
      typeof event.evidence !== 'string' || Buffer.byteLength(event.evidence)>65535) {
    throw new TRPCError({code:'BAD_REQUEST',message:'مصدر أو أثر مخزون غير صالح'});
  }
}
/** Comparison includes cost capitalization, date and reversal, not merely the quantity/evidence pair. */
export function sameStockEvent(a: any, b: any): boolean {
  return ['identity','sourceKey','sourceType','sourceDocument','businessDate','evidence','ownedDelta','physicalDelta','reservedDelta'].every(k=>a[k]===b[k]) &&
    ['valueDelta','maintenanceDelta'].every(k=>String(a[k] ?? '0')===String(b[k] ?? '0')) && (a.reversalOf ?? null)===(b.reversalOf ?? null);
}
export function stockState(item: any) {
  const serialized = item.productType === 'phone' || !!item.imei;
  if (!Number.isSafeInteger(item.quantity) || item.quantity < 0 || item.quantity > 2_147_483_647 ||
      !Number.isSafeInteger(item.reservedQuantity ?? 0) || (item.reservedQuantity ?? 0) < 0 || (item.reservedQuantity ?? 0) > item.quantity) throw new TRPCError({code:'PRECONDITION_FAILED',message:'كمية أو حجز المصدر غير صالح؛ لا تخفِه بحالة الخروج'});
  const exited = ['sold','used','returned','written_off','voided','migrated','archived'].includes(item.status);
  const owned = exited ? 0 : Number(item.quantity || 0);
  const physical = ['in_maintenance'].includes(item.status) ? 0 : owned;
  const reserved = exited ? 0 : Number(item.reservedQuantity || 0);
  const cost = bookCost(item);
  const maintenanceUnit=Number(item.maintenanceCostDinar||0);
  if (![owned,physical,reserved,cost,maintenanceUnit].every(n=>Number.isSafeInteger(n)&&n>=0) || maintenanceUnit>cost || reserved>owned || (serialized&&owned>1)) throw new TRPCError({code:'PRECONDITION_FAILED',message:'رصيد الهوية غير صالح للاعتماد؛ صحح المصدر أولاً'});
  return {owned,physical,reserved,available:Math.max(0,physical-reserved),value:String(BigInt(owned)*BigInt(cost)),maintenance:String(BigInt(owned)*BigInt(maintenanceUnit)),unitCost:cost,serialized,imei:item.imei||null,purchaseId:item.purchaseId||null,productType:item.productType||'accessory',name:item.name,status:item.status,location:stockLocation(item.status)};
}
export function movementEffect(m: any, item: any, unitCost: number) {
  const q = Number(m.quantity);
  if (!Number.isSafeInteger(q) || !Number.isSafeInteger(unitCost) || unitCost<0 || (m.movementType!=='stock_count' && q<0)) return null;
  const sign = m.movementType==='out' ? -1 : ['in','stock_count'].includes(m.movementType) ? 1 : 0;
  if (!sign) return null;
  const delta = sign*q;
  // A repairable device belongs to the store while at the technician. Parts consumption does not.
  const locationOnly = (item.productType==='phone'||!!item.imei) && ['maintenance','maintenance_archived','maintenance_cancellation'].includes(m.referenceType);
  return {ownedDelta:locationOnly?0:delta,physicalDelta:delta,reservedDelta:0,valueDelta:String(BigInt(locationOnly?0:delta)*BigInt(unitCost)),maintenanceDelta:'0'};
}
export function replayStock(opening: any, events: any[]) {
  events=orderStockEvents(opening,events);
  const snapshot = typeof opening.snapshot==='string'?JSON.parse(opening.snapshot):opening.snapshot;
  const state = {...snapshot.state};
  let value = BigInt(state.value), maintenance=BigInt(state.maintenance);
  const seen = new Set<string>();
  const reversed = new Set<string>();
  const byPosting = new Map<string,any>();
  for(const e of events){
    try {const source=JSON.parse(e.evidence??'{}').source;if(source?.postingId)byPosting.set(source.postingId,e);}catch{/* Invalid evidence is reported below. */}
  }
  const violations: any[] = [];
  const positionValid = () => [state.owned,state.physical,state.reserved].every((n:any)=>Number.isSafeInteger(n)&&n>=0)&&state.physical<=state.owned&&state.reserved<=state.owned&&value>=0n&&maintenance>=0n&&maintenance<=value&&(state.owned!==0||value===0n)&&(!state.serialized||state.owned<=1);
  if (!positionValid()) violations.push({reason:'invalid_opening_position'});
  let metadataCoverage = false;
  for (const e of events) {
    if (seen.has(e.sourceKey)) throw new TRPCError({code:'CONFLICT',message:'مصدر حركة مكرر'});
    seen.add(e.sourceKey);
    if (![e.ownedDelta,e.physicalDelta,e.reservedDelta].every(Number.isSafeInteger) || ![e.valueDelta,e.maintenanceDelta ?? '0'].every(n=>/^-?\d{1,24}$/.test(String(n)))) throw new TRPCError({code:'PRECONDITION_FAILED',message:'دفتر مخزون تالف أو غير دقيق'});
    if(e.businessDate&&(!isCanonicalBusinessDate(e.businessDate)||(opening.businessDate&&e.businessDate<opening.businessDate)))violations.push({sourceKey:e.sourceKey,reason:'invalid_or_preopening_event_date'});
    if(e.reversalOf){
      if(reversed.has(e.reversalOf))violations.push({sourceKey:e.sourceKey,reason:'duplicate_reversal'});
      reversed.add(e.reversalOf);
      const original=byPosting.get(e.reversalOf);
      if(original&&(original.identity!==e.identity||original.sourceKey===e.sourceKey||original.businessDate>e.businessDate||['ownedDelta','physicalDelta','reservedDelta'].some(k=>original[k]!==-e[k])||BigInt(original.valueDelta)!==-BigInt(e.valueDelta)||BigInt(original.maintenanceDelta??'0')!==-BigInt(e.maintenanceDelta??'0')))violations.push({sourceKey:e.sourceKey,reason:'reversal_effect_differs_from_original'});
    }
    state.owned += e.ownedDelta; state.physical += e.physicalDelta; state.reserved += e.reservedDelta;
    value += BigInt(e.valueDelta); maintenance += BigInt(e.maintenanceDelta||'0');
    if (!positionValid()) violations.push({sourceKey:e.sourceKey,reason:'invalid_intermediate_position'});
    // Metadata is taken only from the writer's durable post-write snapshot, never from current balance.
    if (e.evidence) {
      try {
        const evidence = JSON.parse(e.evidence);
        const after = evidence.source?.snapshot ? JSON.parse(evidence.source.snapshot).after : undefined;
        if (after) {
          if (after.imei !== (snapshot.item.imei ?? null) || after.productType !== snapshot.item.productType || after.purchaseId !== (snapshot.item.purchaseId ?? null)) violations.push({sourceKey:e.sourceKey,reason:'historical_identity_changed'});
          for (const k of ['status','location','unitCost','imei','purchaseId','productType']) if (after[k] !== undefined) state[k] = after[k];
          metadataCoverage = true;
        }
      } catch { violations.push({sourceKey:e.sourceKey,reason:'invalid_event_metadata'}); }
    }
  }
  state.value=value.toString(); state.maintenance=maintenance.toString();
  state.available=Math.max(0,state.physical-state.reserved);
  const valid=positionValid()&&violations.length===0;
  return {state,valid,eventCount:events.length,violations,metadataCoverage,orderedEvents:events};
}
