import {z} from 'zod';
import {TRPCError} from '@trpc/server';
import {operationFingerprint} from './operationReceipt';
const mode=z.enum(['unknown','expense','eligible','already_expensed']);
export const capitalInput=z.object({optIn:z.literal(true),eventId:z.string().trim().min(1).max(128),parts:mode,labor:mode}).strict();
const amount=z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const details=z.object({inventoryId:z.string().min(1),partsCostDinar:amount,laborCostDinar:amount,totalMaintenanceCostDinar:amount});
/** No posting path. The classification is a proposed scenario, never a claim
 * that the corresponding expense has in fact been cleared or approved. */
export function capitalPreview(storeId:string,event:any,proposal:z.infer<typeof capitalInput>){
 const invalid=()=>new TRPCError({code:'PRECONDITION_FAILED',message:'يلزم حدث إنجاز داخلي مطابق ومفصل. لا تقدير من سعر اليوم.'});
 if(!event||event.storeId!==storeId||event.id!==proposal.eventId||event.maintenanceType!=='internal'||event.eventType!=='completed'||!event.maintenanceId)throw invalid();
 let d:z.infer<typeof details>;try{d=details.parse(JSON.parse(event.metadata));}catch{throw invalid();}
 if(d.partsCostDinar+d.laborCostDinar!==d.totalMaintenanceCostDinar)throw invalid();
 const buckets={unknown:0,expense:0,eligible:0,already_expensed:0};
 buckets[proposal.parts]+=d.partsCostDinar;buckets[proposal.labor]+=d.laborCostDinar;
 return {mode:'DEVELOPMENT_PREVIEW' as const,currency:'IQD' as const,posting:'POLICY_HOLD' as const,
  basis:operationFingerprint({id:event.id,storeId,document:event.maintenanceId,createdAt:event.createdAt,d,proposal}),
  parts:d.partsCostDinar,labor:d.laborCostDinar,total:d.totalMaintenanceCostDinar,...buckets,
  proposedIncrement:buckets.unknown?null:buckets.eligible,
  excluded:['acquisition','freight','stock_adjustment','historical_sale_cost'],historicalSaleCostChanged:false};
}
