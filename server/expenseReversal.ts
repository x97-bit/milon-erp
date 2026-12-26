import { bankDocumentSelection } from "../shared/v4bankSelection";
import { prepareV5BankDocument, postV5BankDocument, reverseV5BankDocument, withV5BankOperation } from "./v5bankDocument";
import { and,eq } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import { nanoid } from 'nanoid';
import { z } from 'zod';
import { businessDate } from '../shared/businessDate';
import { cashMinor,cashDecimal } from '../shared/cashMoney';
import { db,schema } from './db';
import { protectedProcedure } from './trpc';
import { requirePermission } from './permissionMiddleware';
import { operationRequestId,withOperation } from './operationReceipt';
import { assertAccountingPeriodOpen } from './accountingPeriodGuard';
import { addJournalEntry,requireCashTransaction } from './financePostingService';

export const reverseExpense=protectedProcedure.use(requirePermission('accountingManage')).input(z.object({
  id:z.string().min(1).max(64),reason:z.string().trim().min(5).max(500),refundConfirmed:z.literal(true),requestId:operationRequestId.optional(),
})).mutation(({ctx,input})=>db.transaction(tx=>withV5BankOperation(tx,ctx.user,'accounting.expenses.reverse',input,async()=>{
  const {storeId,userId}=ctx.user, date=businessDate();
  await assertAccountingPeriodOpen({storeId,effectiveDate:date,executor:tx});
  const {expenses:e,journalEntries:j,cashRegisterTransactions:c,financialReversals:r}=schema;
  const [source]=await tx.select().from(e).where(and(eq(e.storeId,storeId),eq(e.id,input.id))).limit(1).for('update');
  if(!source)throw new TRPCError({code:'NOT_FOUND',message:'المصروف غير موجود في المتجر'});
  if(source.notes?.includes('[xm-v2-bank:'))throw new TRPCError({code:'CONFLICT',message:'المصروف مرتبط بدفتر حساب غير نقدي؛ اعكس الحركة من لوحة البنك للحفاظ على أثر الرصيد'});
  const conflict=(message:string)=>new TRPCError({code:'CONFLICT',message});
  const iqd=source.amountDinar,usdMinor=cashMinor(source.amountUSD,'USD'),usd=Number(cashDecimal(usdMinor,'USD'));
  if(!['cash','transfer','card'].includes(source.paymentMethod??'')||iqd<0||usdMinor<0n||(!iqd&&!usdMinor)||source.expenseDate>date)throw conflict('لا يمكن عكس هذا السطر هنا. راجع المستند المصدر وتاريخه.');
  const [prior]=await tx.select({id:r.id}).from(r).where(and(eq(r.storeId,storeId),eq(r.sourceType,'expense'),eq(r.sourceId,input.id))).limit(1).for('update');
  if(prior)throw conflict('سُجّل عكس المصروف سابقاً');
  const journal=await tx.select().from(j).where(and(eq(j.storeId,storeId),eq(j.referenceType,'expense'),eq(j.referenceId,input.id))).limit(2).for('update');
  const cash=await tx.select().from(c).where(and(eq(c.storeId,storeId),eq(c.referenceType,'expense'),eq(c.referenceId,input.id))).limit(2).for('update');
  const a=journal[0],b=cash[0],physical=source.paymentMethod==='cash';
  if(journal.length!==1||a.entryType!=='expense'||a.entryDate!==source.expenseDate||a.creditAmountIQD!==iqd||cashMinor(a.creditAmountUSD,'USD')!==usdMinor||a.debitAmountIQD||cashMinor(a.debitAmountUSD,'USD')!==0n||cash.length!==(physical?1:0)||(physical&&(b.direction!=='out'||b.transactionType!=='expense'||b.amountIQD!==iqd||cashMinor(b.amountUSD,'USD')!==usdMinor))) throw conflict('القيد وقناة السداد لا يطابقان المصروف. يلزم تدقيق المستند الأصلي.');
  const id=nanoid(),description=`عكس مصروف ${source.id}: ${input.reason}`;
  const common={storeId,userId,referenceType:'financial_reversal',referenceId:id,description,executor:tx};
  const payment=physical?await requireCashTransaction({...common,transactionType:'expense_reversal',direction:'in',amountIQD:iqd,amountUSD:usd,closedMessage:'افتح قاصة اليوم لتوثيق رد المصروف النقدي'}):null;
  const offset=await addJournalEntry({...common,entryType:'expense_reversal',entryDate:date,debitAmountIQD:iqd,debitAmountUSD:usd});
  await tx.insert(e).values({id,userId,storeId,category:source.category,expenseDate:date,amountDinar:-iqd,amountUSD:cashDecimal(-usdMinor,'USD'),paymentMethod:source.paymentMethod,description,reference:`reversal:${source.id}`,isRecurring:false,notes:input.reason});
  await tx.insert(r).values({id,storeId,sourceType:'expense',sourceId:source.id,reversalDate:date,reason:input.reason,amountIQD:iqd,amountUSD:cashDecimal(usdMinor,'USD'),sourceCashTransactionId:b?.id??null,sourceJournalEntryId:a.id,reversalCashTransactionId:payment?.id??null,reversalJournalEntryId:offset.id,reversedBy:userId});
  const bankPosting = !physical ? await reverseV5BankDocument(tx,ctx.user,{originalJournalEntryId:a.id,reversalJournalEntryId:offset.id,reference:"reverse:"+offset.id,reason:input.reason}) : null;
  return {id,bankPosting,sourceId:source.id,cashTransactionId:payment?.id??null,journalEntryId:offset.id};
})));
