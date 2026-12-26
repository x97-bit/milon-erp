import { businessDate } from '../shared/businessDate';
import { stockHash } from './v2stockReplay';
import { TRPCError } from '@trpc/server';

export function reservationEvidence(request:any) {
  return {id:request.id,inventoryId:request.inventoryId,quantity:request.quantity,requestType:request.requestType,externalMaintenanceId:request.externalMaintenanceId,createdAt:request.createdAt,receivedAt:request.receivedAt};
}
export function requestHeld(request:any) {return ['reserved','received'].includes(request.status)?Number(request.quantity):0;}
/** A one-shot request lifecycle supplies separate reservation and release events; no delta comes from inventory.reservedQuantity. */
export function reservationEvents(request:any,baseline:any,identity:string,openingDate:string) {
  const events:any[]=[];
  if (!Number.isSafeInteger(Number(request.quantity)) || Number(request.quantity)<1 || !['requested','reserved','ordered','received','cancelled','returned','issued'].includes(request.status)) throw new TRPCError({code:'PRECONDITION_FAILED',message:'دورة حجز غير صالحة'});
  if(baseline&&['cancelled','returned','issued'].includes(baseline.status)){
    if(requestHeld(request)>0)throw new TRPCError({code:'PRECONDITION_FAILED',message:'لا تعاد دورة حجز مغلقة؛ أنشئ طلباً مستقلاً'});
    return events;
  }
  const heldBefore=baseline?requestHeld(baseline):0;
  const heldNow=requestHeld(request);
  const evidence=reservationEvidence(request);
  const timestamp=request.requestType==='inventory'?request.createdAt:request.receivedAt;
  const historicallyHeld=heldNow>0||!!request.issuedAt||(!!request.cancelledAt&&!!timestamp);
  if(!baseline&&historicallyHeld&&!timestamp)throw new TRPCError({code:'PRECONDITION_FAILED',message:'تاريخ بدء الحجز مفقود'});
  if(!baseline&&historicallyHeld&&timestamp){
    const date=businessDate(new Date(timestamp));
    if(date<openingDate)throw new TRPCError({code:'PRECONDITION_FAILED',message:'حجز متأخر يسبق الافتتاح المعتمد'});
    events.push({identity,sourceKey:'reservation:'+request.id,sourceType:'maintenance_reservation',sourceDocument:request.externalMaintenanceId,businessDate:date,ownedDelta:0,physicalDelta:0,reservedDelta:Number(request.quantity),valueDelta:'0',maintenanceDelta:'0',evidence:JSON.stringify({hash:stockHash(evidence),source:evidence})});
  }
  if((heldBefore>0||(!baseline&&historicallyHeld))&&heldNow===0){
    const released=request.issuedAt||request.cancelledAt;
    if(!released||businessDate(new Date(released))<openingDate||(timestamp&&new Date(released)<new Date(timestamp)))throw new TRPCError({code:'PRECONDITION_FAILED',message:'تاريخ تحرير الحجز مفقود أو يسبق الاعتماد'});
    events.push({identity,sourceKey:'reservation_release:'+request.id,sourceType:'maintenance_reservation_release',sourceDocument:request.externalMaintenanceId,businessDate:businessDate(new Date(released)),ownedDelta:0,physicalDelta:0,reservedDelta:-Number(request.quantity),valueDelta:'0',maintenanceDelta:'0',evidence:JSON.stringify({source:evidence,releasedAt:released,releaseType:request.issuedAt?'issued':'cancelled'})});
  }
  return events;
}
export function maintenanceCapitalization(event:any,identity:string) {
  if(event.maintenanceType!=='internal'||event.eventType!=='completed')return null;
  let meta:any;try{meta=JSON.parse(event.metadata||'{}');}catch{return null;}
  if('inventory:'+meta.inventoryId!==identity)return null;
  const value=Number(meta.totalMaintenanceCostDinar);
  if(!Number.isSafeInteger(value)||value<0)return null;
  return {identity,sourceKey:'maintenance_cost:'+event.id,sourceType:'maintenance_capitalization',sourceDocument:event.maintenanceId,businessDate:businessDate(new Date(event.createdAt)),ownedDelta:0,physicalDelta:0,reservedDelta:0,valueDelta:String(value),maintenanceDelta:String(value),evidence:JSON.stringify({hash:stockHash(event),source:event})};
}
