import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { and, eq, desc, sql, or } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import { router, protectedProcedure } from './trpc';
import { requirePermission } from './permissionMiddleware';
import { requireV2 } from './v2Gate';
import { db, schema } from './db';
import { stockOpenings, stockLinks, stockWriteOffs } from '../drizzle/v2stock';
import { withOperation, operationRequestId } from './operationReceipt';
import { assertAccountingPeriodOpen, isCanonicalBusinessDate } from './accountingPeriodGuard';
import { lockStoreFinance } from './storeFinanceLock';
import { stockState, stockHash, bookCost } from './v2stockReplay';
import { getStockItem, stockSources, sourceBaseline, rebuildStock } from './v2stockService';
import { postInventoryMovement } from './rem24inventoryPosting';
import { normalizeImei, assertImeisAvailable } from './imeiGuard';
import { writeOffStock, verifiedStockWriteOffDocument } from './v5stockWriteOff';
import { linkLegacyStock } from './v6DlegacyLink';
import { reverseLegacyCount } from './v6DlegacyEvidence';
import { assertStockRowChanged } from './rem24inventorySafety';

const identity=z.string().regex(/^(inventory|legacy_accessory):[a-zA-Z0-9_-]{1,64}$/);
const date=z.string().refine(isCanonicalBusinessDate,'تاريخ غير صالح');
const command={requestId:operationRequestId,businessDate:date,reason:z.string().trim().min(5).max(500)};
function owner(user:any){if(!['admin','root','store_admin'].includes(user.role))throw new TRPCError({code:'FORBIDDEN',message:'اعتماد مالك المتجر مطلوب'});}
async function write<T>(ctx:any,input:any,kind:string,run:(tx:any)=>Promise<T>){
  return db.transaction(async tx=>{
    await lockStoreFinance(ctx.user.storeId,tx);
    return withOperation(tx,ctx.user,kind,input,async()=>{
      await assertAccountingPeriodOpen({storeId:ctx.user.storeId,effectiveDate:input.businessDate,executor:tx});
      return run(tx);
    });
  });
}
async function assertNoRepair(tx:any,user:any,item:any){
  const [m]=await tx.select({id:schema.maintenance.id}).from(schema.maintenance).where(and(eq(schema.maintenance.storeId,user.storeId),sql`${schema.maintenance.status} NOT IN ('completed','cancelled')`,or(eq(schema.maintenance.inventoryId,item.id),...(item.purchaseId?[eq(schema.maintenance.purchaseId,item.purchaseId)]:[])))).limit(1).for('update');
  if(m)throw new TRPCError({code:'PRECONDITION_FAILED',message:'هناك صيانة نشطة للهوية؛ الشطب ليس بديلاً للإصلاح'});
}
export const v2stockRouter=router({
  list:protectedProcedure.use(requirePermission('inventoryView')).input(z.object({limit:z.number().int().min(1).max(200).default(100)}).optional()).query(async({ctx,input})=>{
    requireV2(ctx.user.storeId,'stock');
    const [inventory,legacy,links,openings,writeoffs]=await Promise.all([
      db.select().from(schema.inventory).where(eq(schema.inventory.storeId,ctx.user.storeId)).limit(input?.limit||100),
      db.select().from(schema.accessoriesInventory).where(eq(schema.accessoriesInventory.storeId,ctx.user.storeId)).limit(input?.limit||100),
      db.select().from(stockLinks).where(eq(stockLinks.storeId,ctx.user.storeId)),
      db.select().from(stockOpenings).where(eq(stockOpenings.storeId,ctx.user.storeId)),
      db.select().from(stockWriteOffs).where(eq(stockWriteOffs.storeId,ctx.user.storeId)).orderBy(desc(stockWriteOffs.createdAt)).limit(100),
    ]);
    const live=new Set([...inventory.map(i=>'inventory:'+i.id),...legacy.map(i=>'legacy_accessory:'+i.id)]);
    return {inventory,legacy,links,openings:openings.map(o=>({id:o.id,identity:o.identity,businessDate:o.businessDate,reason:o.reason})),historicalIdentities:openings.filter(o=>!live.has(o.identity)).map(o=>({identity:o.identity,businessDate:o.businessDate})),writeoffs};
  }),
  previewOpening:protectedProcedure.use(requirePermission('inventoryView')).input(z.object({identity})).query(async({ctx,input})=>{
    requireV2(ctx.user.storeId,'stock');
    return db.transaction(async tx=>{
      await lockStoreFinance(ctx.user.storeId,tx);
      const item=await getStockItem(tx,ctx.user.storeId,input.identity),sources=await stockSources(tx,ctx.user.storeId,input.identity);
      const snapshot={item,state:stockState(item)},baseline=sourceBaseline(sources);
      if(Buffer.byteLength(JSON.stringify({snapshot,baseline}))>60000)throw new TRPCError({code:'PRECONDITION_FAILED',message:'دليل الافتتاح أكبر من الحد الآمن لهذه الهوية'});
      return {identity:input.identity,state:snapshot.state,approvalToken:stockHash({snapshot,baseline}),sourceCount:Object.keys(baseline).length};
    });
  }),
  approveOpening:protectedProcedure.use(requirePermission('inventoryManage')).input(z.object({...command,identity,approvalToken:z.string().length(64),confirmCount:z.literal(true)})).mutation(async({ctx,input})=>{
    requireV2(ctx.user.storeId,'stock');owner(ctx.user);
    return write(ctx,input,'v2stock.approveOpening',async tx=>{
      const [prior]=await tx.select().from(stockOpenings).where(and(eq(stockOpenings.storeId,ctx.user.storeId),eq(stockOpenings.identity,input.identity))).limit(1);
      if(prior)throw new TRPCError({code:'CONFLICT',message:'افتتاح الهوية معتمد؛ لا تستبدل تاريخها'});
      const item=await getStockItem(tx,ctx.user.storeId,input.identity),sources=await stockSources(tx,ctx.user.storeId,input.identity);
      const snapshot={item,state:stockState(item)},baseline=sourceBaseline(sources);
      if(stockHash({snapshot,baseline})!==input.approvalToken)throw new TRPCError({code:'CONFLICT',message:'تغير المصدر بعد المعاينة؛ راجع الافتتاح ثانية'});
      if(Buffer.byteLength(JSON.stringify({snapshot,baseline}))>60000)throw new TRPCError({code:'PRECONDITION_FAILED',message:'دليل افتتاح أكبر من الحد الآمن'});
      const id=randomUUID();await tx.insert(stockOpenings).values({id,storeId:ctx.user.storeId,identity:input.identity,businessDate:input.businessDate,actorId:ctx.user.userId,reason:input.reason,snapshot:JSON.stringify(snapshot),baseline:JSON.stringify(baseline)});
      return {id,identity:input.identity,state:snapshot.state,inventoryChanged:false};
    });
  }),
  rebuild:protectedProcedure.use(requirePermission('inventoryManage')).input(z.object({...command,identity})).mutation(async({ctx,input})=>{
    requireV2(ctx.user.storeId,'stock');owner(ctx.user);
    return write(ctx,input,'v2stock.rebuild',async tx=>{
      const result=await rebuildStock(tx,ctx.user,input.identity,true);
      // Receipt is deliberately compact; the complete append-only events are read via reconcile.
      return {identity:result.identity,openingId:result.openingId,eventCount:result.events.length,reconstructed:result.reconstructed,actual:result.actual,gaps:result.gaps,differences:result.differences,verified:result.verified};
    });
  }),
  reconcile:protectedProcedure.use(requirePermission('inventoryView')).input(z.object({identity})).query(async({ctx,input})=>{
    requireV2(ctx.user.storeId,'stock');
    return db.transaction(async tx=>{await lockStoreFinance(ctx.user.storeId,tx);return rebuildStock(tx,ctx.user,input.identity,false);});
  }),
  linkLegacy:protectedProcedure.use(requirePermission('inventoryManage','accessoriesManage')).input(z.object({...command,legacyId:z.string().min(1).max(64),mode:z.enum(['move_to_unified','already_in_unified']),targetInventoryId:z.string().max(64).optional(),expectedQuantity:z.number().int().min(1).max(100000),confirmPhysicalIdentity:z.literal(true)}).superRefine((v,c)=>{if(v.mode==='already_in_unified'&&!v.targetInventoryId)c.addIssue({code:'custom',path:['targetInventoryId'],message:'اختر الهوية المقابلة صراحة'});})).mutation(async({ctx,input})=>{
    requireV2(ctx.user.storeId,'stock');owner(ctx.user);
    return write(ctx,input,'v2stock.linkLegacy',tx=>linkLegacyStock(tx,ctx.user,input));
  }),
  reverseLegacyCount:protectedProcedure.use(requirePermission('inventoryManage','accessoriesManage')).input(z.object({...command,postingId:z.string().min(1).max(64),confirmCount:z.literal(true)})).mutation(async({ctx,input})=>{
    requireV2(ctx.user.storeId,'stock');owner(ctx.user);
    return write(ctx,input,'v2stock.reverseLegacyCount',tx=>reverseLegacyCount(tx,ctx.user,input));
  }),
  writeOff:protectedProcedure.use(requirePermission('inventoryManage')).input(z.object({...command,inventoryId:z.string().max(64),kind:z.enum(['loss','permanent_damage']),confirmPermanent:z.literal(true),financialTreatment:z.literal('stock_only_pending_accounting_review')})).mutation(async({ctx,input})=>{
    requireV2(ctx.user.storeId,'stock');owner(ctx.user);
    return write(ctx,input,'v2stock.writeOff',tx=>writeOffStock(tx,ctx.user,input));
  }),
  writeOffDocument:protectedProcedure.use(requirePermission('inventoryView')).input(z.object({writeOffId:z.string().min(1).max(64)})).query(async({ctx,input})=>{
    requireV2(ctx.user.storeId,'stock');
    const [row]=await db.select().from(stockWriteOffs).where(and(eq(stockWriteOffs.storeId,ctx.user.storeId),eq(stockWriteOffs.id,input.writeOffId))).limit(1);
    return verifiedStockWriteOffDocument(db,row,ctx.user.storeId);
  }),
  reverseWriteOff:protectedProcedure.use(requirePermission('inventoryManage')).input(z.object({...command,writeOffId:z.string().max(64),confirmRecovered:z.literal(true)})).mutation(async({ctx,input})=>{
    requireV2(ctx.user.storeId,'stock');owner(ctx.user);
    return write(ctx,input,'v2stock.reverseWriteOff',async tx=>{
      const [w]=await tx.select().from(stockWriteOffs).where(and(eq(stockWriteOffs.storeId,ctx.user.storeId),eq(stockWriteOffs.id,input.writeOffId))).limit(1).for('update');
      if(!w)throw new TRPCError({code:'NOT_FOUND',message:'سند الشطب غير موجود في متجرك'});
      if(w.reversalId)throw new TRPCError({code:'CONFLICT',message:'سند الشطب معكوس مسبقاً'});
      if(input.businessDate<w.businessDate)throw new TRPCError({code:'BAD_REQUEST',message:'تاريخ العكس يسبق الشطب'});
      await verifiedStockWriteOffDocument(tx,w,ctx.user.storeId);
      const original=JSON.parse(w.snapshot),item=await getStockItem(tx,ctx.user.storeId,'inventory:'+w.inventoryId);
      if(item.status!=='written_off'||item.saleId||Number(item.reservedQuantity||0)!==0||item.imei!==original.imei||item.purchaseId!==original.purchaseId||item.productType!==original.productType||item.quantity!==original.quantity||bookCost(item)!==bookCost(original)||Number(item.maintenanceCostDinar||0)!==Number(original.maintenanceCostDinar||0))throw new TRPCError({code:'CONFLICT',message:'تغيرت هوية أو كلفة الجهاز المشطوب'});
      await assertNoRepair(tx,ctx.user,item);
      const imei=normalizeImei(item.imei);if(imei)await assertImeisAvailable(tx,ctx.user.storeId,[imei],{excludeInventoryId:item.id,excludePurchaseId:item.purchaseId||undefined});
      const reversalId=randomUUID();
      assertStockRowChanged(await tx.update(schema.inventory).set({status:'in_stock',itemStatus:original.itemStatus||'ready'}).where(and(eq(schema.inventory.storeId,ctx.user.storeId),eq(schema.inventory.id,item.id),eq(schema.inventory.status,'written_off'))));
      const movementId=await postInventoryMovement(tx,{actor:ctx.user,item:original,after:{...original,status:'in_stock'},movementType:'in',quantityBefore:0,quantityAfter:1,sourceType:'v2_writeoff_reversal',sourceDocument:reversalId,date:input.businessDate,source:'written_off',reversalOf:w.movementId,notes:`عكس ${w.id}: ${input.reason}`});
      assertStockRowChanged(await tx.update(stockWriteOffs).set({reversalId,reversalDate:input.businessDate,reversalReason:input.reason}).where(and(eq(stockWriteOffs.storeId,ctx.user.storeId),eq(stockWriteOffs.id,w.id),sql`${stockWriteOffs.reversalId} IS NULL`)));
      return {id:reversalId,writeOffId:w.id,movementId,costDinar:bookCost(original),financialTreatment:'stock_only_pending_accounting_review'};
    });
  }),
});
