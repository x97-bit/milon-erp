import {it,expect} from 'vitest';
import {capitalPreview,capitalInput} from './v6CapitalPreview';
const metadata={inventoryId:'item',partsCostDinar:20000,laborCostDinar:15000,totalMaintenanceCostDinar:35000};
const e={id:'event',maintenanceId:'repair',storeId:'local',maintenanceType:'internal',eventType:'completed',metadata:JSON.stringify(metadata)};
const f=capitalInput.parse({optIn:true,eventId:e.id,parts:'eligible',labor:'already_expensed'});
it('splits the original components exactly once, never authorizes a posting',()=>{
 expect(capitalPreview('local',e,f)).toMatchObject({proposedIncrement:20000,already_expensed:15000,posting:'POLICY_HOLD',historicalSaleCostChanged:false});
 expect(capitalPreview('local',e,{...f,parts:'expense'}).proposedIncrement).toBe(0);
 expect(capitalPreview('local',e,{...f,labor:'unknown'}).proposedIncrement).toBeNull();
 expect(capitalPreview('local',e,{...f,labor:'eligible'}).basis).not.toBe(capitalPreview('local',e,f).basis);
});
it.each([{storeId:'other'},{id:'other'},{maintenanceType:'external'},{eventType:'cancelled'},{metadata:'{}'},{metadata:JSON.stringify({...metadata,totalMaintenanceCostDinar:36000})}])('rejects mismatched event %j',change=>expect(()=>capitalPreview('local',{...e,...change},f)).toThrow());
it('no free amounts or posting commands',()=>expect(()=>capitalInput.parse({...f,amount:1,post:true})).toThrow());
