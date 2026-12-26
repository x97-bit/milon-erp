import { z } from 'zod';
import { TRPCError } from '@trpc/server';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { protectedProcedure, router } from './trpc';
import { db } from './db';
import { userHasPermission } from './permissionMiddleware';
import { operationRequestId, readOperation } from './operationReceipt';
import { operationReceipts } from '../drizzle/operationReceipts';
import { isReceiptKind, receiptPermissions } from '../shared/receiptKinds';
import { isCanonicalBusinessDate } from '../shared/businessDate';

// Combined purchases persist their own durable command. Status only: do not opt
// into the generic fence or install a second client pending-operation owner.
const invoiceKind='supplierPurchases.createInvoice';
const command=protectedProcedure.input(z.object({kind:z.string().refine(v=>v===invoiceKind||isReceiptKind(v)),requestId:operationRequestId})).use(async ({ctx,input,next,type})=>{
  const deny=()=>new TRPCError({code:'FORBIDDEN'});
  if(input.kind===invoiceKind){
    if(type!=='query')throw deny();
    const {requireV2}=await import('./v2Gate');requireV2(ctx.user.storeId,'freight');
    for(const permission of ['purchasesManage','purchasesView','accountingView','accountingManage','suppliersManage'] as const)
      if(!await userHasPermission(ctx.user,permission))throw deny();
    return next();
  }
  if(!isReceiptKind(input.kind))throw deny();
  const kind=input.kind;
  if (['backup.import','inventory.writeOff','accessories.inventory.reconcile'].includes(kind) && !['admin','root','store_admin'].includes(ctx.user.role)) throw deny();
  if (['warranties.configureCoverage','warranties.createServiceWarranty'].includes(kind) && ctx.user.role!=='store_admin') throw deny();
  if ((kind.startsWith('partyVouchers.') || kind.startsWith('unified.')) && !await userHasPermission(ctx.user,'accountingView')) throw deny();
  const register=kind==='cashRegister.openSession'||kind==='cashRegister.closeSession';
  if(!await userHasPermission(ctx.user,receiptPermissions[kind])&&!(register&&await userHasPermission(ctx.user,'cashRegisterOperate')))throw deny();
  if((kind==='returns.reverse'||kind==='hr.advances.disburse'||kind==='hr.advances.documentOpening'||kind==='hr.advances.voidDisbursement'||receiptPermissions[kind]==='maintenancePrice')&&!await userHasPermission(ctx.user,'accountingManage'))throw deny();
  if(kind==='externalMaintenance.complete'&&(!await userHasPermission(ctx.user,'maintenancePrice')||!await userHasPermission(ctx.user,'maintenanceParts')))throw deny();
  if(kind==='accessories.inventory.reconcile'&&!await userHasPermission(ctx.user,'inventoryManage'))throw deny();
  return next();
});
async function authorizeResult(user:Parameters<typeof userHasPermission>[0],kind:string,receipt:Awaited<ReturnType<typeof readOperation>>){
  const result=receipt.state==='committed'&&receipt.result&&typeof receipt.result==='object' ? receipt.result as Record<string, unknown> : {};
  if(kind==='debts.recordPayment'&&receipt.state==='committed'&&result.direction==='payable'&&!await userHasPermission(user,'accountingManage')) throw new TRPCError({code:'FORBIDDEN'});
  // Never expose cached sensitive business DTOs through a generic status channel.
  // Replay of the original command retains its own authorization and full DTO.
  if(receipt.state!=='committed')return receipt;
  return {state:receipt.state,result:{
    id:typeof result.id==='string'?result.id:undefined,
    cashTransactionId:typeof result.cashTransactionId==='string'?result.cashTransactionId:undefined,
    effectiveDate:typeof result.effectiveDate==='string'&&isCanonicalBusinessDate(result.effectiveDate)?result.effectiveDate:undefined,
    settlementDate:result.settlementDate===null?null:typeof result.settlementDate==='string'&&isCanonicalBusinessDate(result.settlementDate)?result.settlementDate:undefined,
  }};
}
export const operationRouter=router({
  status:command.query(async ({ctx,input})=>authorizeResult(ctx.user,input.kind,await readOperation(db,ctx.user,input.kind,input.requestId))),
  // A status miss alone is not proof of rollback. Reserve a permanent tombstone
  // behind the identical unique index; a delayed command then cannot commit.
  fence:command.mutation(({ctx,input})=>db.transaction(async tx=>{
    await tx.insert(operationReceipts).values({id:randomUUID(),storeId:ctx.user.storeId,actorId:ctx.user.userId,kind:input.kind,requestId:input.requestId,fingerprint:'cancelled',result:JSON.stringify({cancelled:true})}).onDuplicateKeyUpdate({set:{id:sql`id`}});
    return authorizeResult(ctx.user,input.kind,await readOperation(tx,ctx.user,input.kind,input.requestId));
  })),
});
