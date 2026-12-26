import { z } from 'zod';
import { router, protectedProcedure } from './trpc';
import { requirePermission } from './permissionMiddleware';
import { requireV2 } from './v2Gate';
import { operationRequestId } from './operationReceipt';
import { isCanonicalBusinessDate } from './accountingPeriodGuard';
import { advancesCommand, advancesStatement, advancesPartySources, advancesExposure } from './v2advancesService';
import { businessDate } from '../shared/businessDate';

const historicalSource=z.object({paymentId:z.string().min(1).max(64),paymentDate:z.string().refine(isCanonicalBusinessDate),currency:z.enum(['IQD','USD']),amount:z.string().min(1).max(24),method:z.string().max(50),reference:z.string().max(100).nullable(),cashTransactionId:z.string().max(64).nullable(),journalEntryId:z.string().max(64).nullable()}).strict();
const id=z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const date=z.string().refine(isCanonicalBusinessDate,'تاريخ تقويمي غير صالح').refine(d=>d<=businessDate(),'لا ترحيل بتاريخ مستقبلي');
const amount=z.string().trim().min(1).max(24);
const base=z.object({supplierId:id,requestId:operationRequestId,effectiveDate:date,reason:z.string().trim().min(3).max(500),approved:z.literal(true)}).strict();
const fund=base.extend({fundId:id});
const write=protectedProcedure.use(requirePermission('accountingView','accountingManage','suppliersManage','purchasesManage'));
const read=protectedProcedure.use(requirePermission('accountingView','purchasesView','suppliersView'));
export const v2advancesRouter=router({
  exposure:read.input(z.object({supplierIds:z.array(id).min(1).max(200),dateFrom:date.optional(),dateTo:date.optional()}).strict().refine(i=>!i.dateFrom||!i.dateTo||i.dateFrom<=i.dateTo,'نهاية الفترة تسبق البداية')).query(({ctx,input})=>advancesExposure(ctx.user,input)),
  create:write.input(base.extend({currency:z.enum(['IQD','USD']),amount,kind:z.enum(['cash_advance','credit']),sourceReference:z.string().trim().min(3).max(128)})).mutation(({ctx,input})=>{
    requireV2(ctx.user.storeId,'advances');return advancesCommand(ctx.user,input,'create');
  }),
  partySources:read.input(z.object({supplierId:id,effectiveDate:date}).strict()).query(({ctx,input})=>advancesPartySources(ctx.user,input)),
  adoptPartyAdvance:write.input(base.extend({partyId:id,partyAdvanceId:id,sourceLedger:z.enum(['legacy','v2']).optional(),expectedRemaining:amount.optional()})).mutation(({ctx,input})=>{
    requireV2(ctx.user.storeId,'advances');return advancesCommand(ctx.user,input,'adoptPartyAdvance');
  }),
  allocate:write.input(fund.extend({targets:z.array(z.object({purchaseId:id,amount,expectedRemaining:amount}).strict()).min(1).max(50)})).mutation(({ctx,input})=>{
    requireV2(ctx.user.storeId,'advances');return advancesCommand(ctx.user,input,'allocate');
  }),
  reverseAllocation:write.input(fund.extend({eventId:id})).mutation(({ctx,input})=>{
    requireV2(ctx.user.storeId,'advances');return advancesCommand(ctx.user,input,'reverseAllocation');
  }),
  refund:write.input(fund.extend({amount})).mutation(({ctx,input})=>{
    requireV2(ctx.user.storeId,'advances');return advancesCommand(ctx.user,input,'refund');
  }),
  reverseRefund:write.input(fund.extend({eventId:id})).mutation(({ctx,input})=>{
    requireV2(ctx.user.storeId,'advances');return advancesCommand(ctx.user,input,'reverseRefund');
  }),
  reverseFund:write.input(fund).mutation(({ctx,input})=>{
    requireV2(ctx.user.storeId,'advances');return advancesCommand(ctx.user,input,'reverseFund');
  }),
  reviewHistoricalPayment:write.input(base.extend({paymentId:id,expectedSource:historicalSource,targets:z.array(z.object({purchaseId:id,amount,expectedRemaining:amount,documentReference:z.string().trim().min(3).max(128)}).strict()).min(1).max(50)})).mutation(({ctx,input})=>advancesCommand(ctx.user,input,'reviewHistoricalPayment')),
  reverseHistoricalReview:write.input(base.extend({paymentId:id,eventId:id})).mutation(({ctx,input})=>advancesCommand(ctx.user,input,'reverseHistoricalReview')),
  statement:read.input(z.object({supplierId:id,dateFrom:date.optional(),dateTo:date.optional()}).strict().refine(i=>!i.dateFrom||!i.dateTo||i.dateFrom<=i.dateTo,'نهاية الفترة تسبق البداية')).query(({ctx,input})=>{
    requireV2(ctx.user.storeId,'advances');return advancesStatement(ctx.user,input);
  }),
});
