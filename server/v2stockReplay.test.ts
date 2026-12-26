import { describe, it, expect, afterEach } from 'vitest';
import { stockState, stockHash, movementEffect, replayStock } from './v2stockReplay';
import { requireV2 } from './v2Gate';
import { reservationEvents, maintenanceCapitalization } from './v2stockDocuments';
const item={id:'device',productType:'phone',imei:'123',quantity:1,reservedQuantity:0,status:'in_stock',purchasePriceDinar:200000,totalCostDinar:220000,maintenanceCostDinar:20000};
const opening={snapshot:JSON.stringify({item,state:stockState(item)})};
afterEach(()=>{delete process.env.XM_V2_DEVELOPMENT_GRANTS;});
describe('XM-06-10/11/12 approved stock replay',()=>{
 it('OFF denies by default; explicit store grants cannot leak to another tenant',()=>{
  expect(()=>requireV2('storeA','stock')).toThrow();process.env.XM_V2_DEVELOPMENT_GRANTS=JSON.stringify({storeA:['stock']});expect(()=>requireV2('storeA','stock')).not.toThrow();expect(()=>requireV2('storeB','stock')).toThrow();
 });
 it('serialized raw identity quantity remains one after sale but owned and physical become zero',()=>{expect(stockState({...item,status:'sold'})).toMatchObject({owned:0,physical:0,value:'0'});});
 it('device departure and return transfer physical stock only, not ownership or value',()=>{
  const out=movementEffect({movementType:'out',quantity:1,referenceType:'maintenance'},item,220000)!;
  const back=movementEffect({movementType:'in',quantity:1,referenceType:'maintenance'},item,220000)!;
  expect(out).toMatchObject({ownedDelta:0,physicalDelta:-1,valueDelta:'0'});
  expect(replayStock(opening,[{...out,sourceKey:'out'},{...back,sourceKey:'in'}])).toMatchObject({valid:true,state:{owned:1,physical:1,value:'220000'}});
 });
 it('spare consumption for repair exits physical quantity, ownership and historical value',()=>{expect(movementEffect({movementType:'out',quantity:2,referenceType:'maintenance'},{productType:'spare_part'},5000)).toMatchObject({ownedDelta:-2,physicalDelta:-2,valueDelta:'-10000'});});
 it('writeoff and later reversal preserve cost, identity and reconstruct zero then one',()=>{
  const out={sourceKey:'writeoff',ownedDelta:-1,physicalDelta:-1,reservedDelta:0,valueDelta:'-220000',maintenanceDelta:'-20000'};
  expect(replayStock(opening,[out])).toMatchObject({valid:true,state:{owned:0,physical:0,value:'0',maintenance:'0',imei:'123'}});
  expect(replayStock(opening,[out,{...out,sourceKey:'reverse',ownedDelta:1,physicalDelta:1,valueDelta:'220000',maintenanceDelta:'20000'}])).toMatchObject({valid:true,state:{owned:1,physical:1,value:'220000',maintenance:'20000'}});
 });
 it('reservations are independent of physical/owned/value and exceeding owned stock invalidates proof',()=>{expect(replayStock(opening,[{sourceKey:'reserve',ownedDelta:0,physicalDelta:0,reservedDelta:1,valueDelta:'0'}])).toMatchObject({valid:true,state:{owned:1,physical:1,reserved:1,value:'220000'}});expect(replayStock(opening,[{sourceKey:'bad',ownedDelta:0,physicalDelta:0,reservedDelta:2,valueDelta:'0'}]).valid).toBe(false);});
 it('rejects repeated source keys, negative result and multi-unit serial opening',()=>{
  const e={sourceKey:'duplicate',ownedDelta:0,physicalDelta:0,reservedDelta:0,valueDelta:'0'};
  expect(()=>replayStock(opening,[e,e])).toThrow();expect(()=>stockState({...item,quantity:2})).toThrow();expect(replayStock(opening,[{...e,ownedDelta:-2,physicalDelta:-2}]).valid).toBe(false);
 });
 it('unsupported or fractional movement cannot fabricate a balancing entry',()=>{expect(movementEffect({movementType:'transfer',quantity:1},item,220000)).toBeNull();expect(movementEffect({movementType:'out',quantity:0.5},item,220000)).toBeNull();});
 it('canonical hash preserves source facts irrespective of object key insertion order',()=>{expect(stockHash({b:2,a:{d:4,c:3}})).toBe(stockHash({a:{c:3,d:4},b:2}));expect(stockHash({a:1})).not.toBe(stockHash({a:2}));});
 it('a later balancing entry cannot hide negative intermediate stock or serial duplication',()=>{
  const out={sourceKey:'oversell',ownedDelta:-2,physicalDelta:-2,reservedDelta:0,valueDelta:'-440000',maintenanceDelta:'-40000'};
  const back={...out,sourceKey:'balance',ownedDelta:2,physicalDelta:2,valueDelta:'440000',maintenanceDelta:'40000'};
  expect(replayStock(opening,[out,back])).toMatchObject({valid:false,state:{owned:1},violations:[{sourceKey:'oversell',reason:'invalid_intermediate_position'}]});
  expect(replayStock(opening,[{...back,sourceKey:'duplicate_serial'},{...out,sourceKey:'balance_serial'}]).valid).toBe(false);
 });
 it('invalid opening is not rescued by subsequent entries and zero book cost is not replaced by purchase cost',()=>{
  expect(stockState({...item,totalCostDinar:0,maintenanceCostDinar:0})).toMatchObject({unitCost:0,value:'0'});
  const bad={snapshot:{item,state:{...stockState(item),owned:-1,physical:-1,value:'-220000',maintenance:'-20000'}}};
  expect(replayStock(bad,[{sourceKey:'rescue',ownedDelta:2,physicalDelta:2,reservedDelta:0,valueDelta:'440000',maintenanceDelta:'40000'}])).toMatchObject({valid:false,violations:[{reason:'invalid_opening_position'}]});
 });
 it('dated events cannot precede opening and linked reversal must preserve the original cost effect',()=>{
  const dated={...opening,businessDate:'2026-12-24'};
  const out={sourceKey:'out',identity:'inventory:device',businessDate:'2026-12-24',ownedDelta:-1,physicalDelta:-1,reservedDelta:0,valueDelta:'-220000',maintenanceDelta:'-20000',evidence:JSON.stringify({source:{postingId:'movement'}})};
  const back={...out,sourceKey:'back',reversalOf:'movement',ownedDelta:1,physicalDelta:1,valueDelta:'220000',maintenanceDelta:'20000',evidence:'{}'};
  expect(replayStock(dated,[out,back]).valid).toBe(true);
  expect(replayStock(dated,[{...out,businessDate:'2026-12-23'},back]).valid).toBe(false);
  expect(replayStock(dated,[out,{...back,valueDelta:'230000'}])).toMatchObject({valid:false,violations:[{reason:'reversal_effect_differs_from_original',sourceKey:'back'}]});
  expect(replayStock(dated,[out,back,{...back,sourceKey:'duplicate'}]).valid).toBe(false);
 });
 it('request lifecycle preserves the same reservation evidence when released and produces no physical quantity',()=>{
  const request={id:'r1',inventoryId:'device',quantity:1,requestType:'inventory',externalMaintenanceId:'repair',createdAt:new Date('2026-12-24T08:00:00Z'),status:'reserved'};
  const reserved=reservationEvents(request,null,'inventory:device','2026-12-24');expect(reserved).toHaveLength(1);expect(reserved[0]).toMatchObject({reservedDelta:1,ownedDelta:0,physicalDelta:0,valueDelta:'0'});
  const released=reservationEvents({...request,status:'cancelled',cancelledAt:new Date('2026-12-24T09:00:00Z')},null,'inventory:device','2026-12-24');expect(released).toHaveLength(2);expect(released[0].evidence).toEqual(reserved[0].evidence);expect(released[1].reservedDelta).toBe(-1);
  expect(replayStock(opening,released)).toMatchObject({valid:true,state:{reserved:0,owned:1,physical:1}});
 });
 it('capitalization uses one matching completed internal source without adding units',()=>{
  const event={id:'cost',maintenanceId:'repair',maintenanceType:'internal',eventType:'completed',createdAt:new Date('2026-12-24T08:00:00Z'),metadata:JSON.stringify({inventoryId:'device',totalMaintenanceCostDinar:35000})};
  expect(maintenanceCapitalization(event,'inventory:device')).toMatchObject({ownedDelta:0,physicalDelta:0,valueDelta:'35000',maintenanceDelta:'35000'});expect(maintenanceCapitalization(event,'inventory:foreign')).toBeNull();
 });
});
