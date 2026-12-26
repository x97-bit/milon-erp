import { v2Enabled, requireV2 } from "./v2Gate";
import { TRPCError } from '@trpc/server';
import { and, eq } from 'drizzle-orm';
import { bankAccounts } from '../drizzle/v2bank';
import { bankSelectionProblem, isBankPaymentMethod, type BankDocumentSelection } from '../shared/v4bankSelection';
import { createBankDocumentPoster, type BankDocumentInput } from './v4bankDocument';
import { loadV6CNetBankSource } from './v6CAccount';

export type BankSourceSelection = { paymentMethod: string; currency: 'IQD'|'USD'; bank?: BankDocumentSelection; requestId?: string };
/** Active noncash sources require explicit attribution and replay identity. Cash/offsets cannot carry it. */
export function assertV5BankSelection(input: BankSourceSelection) {
  const problem = bankSelectionProblem(input.paymentMethod,input.currency,input.bank,true);
  if (problem) throw new TRPCError({code:'BAD_REQUEST',message:problem});
  // Match operationRequestId: UUID clients and supported legacy stable keys
  // share the same durable source receipt; never infer replay from an amount.
  if (input.bank && !/^[a-zA-Z0-9][a-zA-Z0-9:_-]{7,127}$/.test(input.requestId ?? ''))
    throw new TRPCError({code:'BAD_REQUEST',message:'الدفع غير النقدي يحتاج هوية طلب ثابتة لمنع التكرار'});
}
type Dependencies = Parameters<typeof createBankDocumentPoster>[0];
/** Validate before source writes, using the SAME executor and locked store. No external provider/till writes. */
export function createV5BankPreparation(deps: Dependencies) {
  return async (tx:any,user:any,input:BankSourceSelection) => {
    assertV5BankSelection(input);
    if (!input.bank) return;
    deps.requireV2(user.storeId,'bank');
    if (!await deps.userHasPermission(user,'accountingManage')) throw new TRPCError({code:'FORBIDDEN',message:'صلاحية الحسابات غير متاحة'});
    const [a] = await tx.select().from(bankAccounts).where(and(eq(bankAccounts.storeId,user.storeId),eq(bankAccounts.id,input.bank.accountId))).limit(1).for('update');
    if (!a || a.storeId !== user.storeId) throw new TRPCError({code:'NOT_FOUND',message:'الحساب المالي غير موجود في متجرك'});
    if (a.currency !== input.currency) throw new TRPCError({code:'BAD_REQUEST',message:'عملة الحساب لا تطابق المستند'});
  };
}
export async function prepareV5BankDocument(tx:any,user:any,input:BankSourceSelection) {
  if (!v2Enabled(user.storeId,"bank")) { if(input.bank) requireV2(user.storeId,"bank"); return; }
  assertV5BankSelection(input);
  if (!input.bank) return;
  const [database,gate,permissions,period] = await Promise.all([import('./db'),import('./v2Gate'),import('./permissionMiddleware'),import('./accountingPeriodGuard')]);
  return createV5BankPreparation({...database,...gate,...permissions,...period})(tx,user,input);
}
/** Store finance is acquired BEFORE the receipt, business rows, till or counters for active sources. */
export async function withV5BankOperation<T>(tx:any,user:any,kind:string,input:object & {requestId?:string;partRequestId?:string},execute:()=>Promise<T>):Promise<T> {
  const {withOperation} = await import("./operationReceipt");
  if(v2Enabled(user.storeId,"bank")) { const {lockStoreFinance} = await import("./storeFinanceLock"); await lockStoreFinance(user.storeId,tx); }
  return withOperation(tx,user,kind,input,execute);
}
export async function postV5BankDocument(tx:any,user:any,input:BankDocumentInput & {requestId?:string}) {
  if (!v2Enabled(user.storeId,"bank")) { if(input.bank) requireV2(user.storeId,"bank"); return null; }
  assertV5BankSelection(input);
  if (!input.bank) return null;
  const {postBankDocumentInTransaction} = await import('./v4bankDocument');
  return postBankDocumentInTransaction(tx,user,input);
}
/** Native reversals restore immutable attribution; no replacement selector or standalone deposit. */
export async function reverseV5BankDocument(tx:any,user:any,input:{originalJournalEntryId:string;reversalJournalEntryId:string;reason:string;reference:string}) {
  if (!v2Enabled(user.storeId,"bank")) return null;
  const {postBankDocumentReversalInTransaction} = await import('./v4bankDocument');
  return postBankDocumentReversalInTransaction(tx,user,{...input,reason:input.reason.trim().length>=5?input.reason:'عكس موثق: '+input.reason,confirmed:true});
}
/** Verify an electronic service refund against that repair's original account, not just its channel. */
export async function assertV5MaintenanceRefundAccount(tx:any,user:any,bank:BankDocumentSelection,events:any[],amount:bigint) {
  if (!v2Enabled(user.storeId,"bank")) { requireV2(user.storeId,"bank"); return; }
  let available=0n;
  const seen=new Set<string>();
  for (const event of events) {
    if (!['service_deposit','service_deposit_refund'].includes(event.eventType) || event.storeId!==user.storeId || event.maintenanceType!=='external') throw new TRPCError({code:'CONFLICT',message:'مصدر الوديعة لا يطابق المتجر أو الخدمة'});
    let m:any; try { m=JSON.parse(event.metadata); } catch { throw new TRPCError({code:'CONFLICT',message:'دليل الوديعة غير قابل للقراءة'}); }
    if (!isBankPaymentMethod(m.paymentMethod)) continue;
    if (!m.journalEntryId || seen.has(m.journalEntryId) || m.cashTransactionId || !Number.isSafeInteger(m.amountIqd) || m.amountIqd<=0) throw new TRPCError({code:'CONFLICT',message:'وديعة إلكترونية قديمة بلا حساب موثق؛ راجع الأصل قبل الرد'});
    seen.add(m.journalEntryId);
    const source=await loadV6CNetBankSource(tx,user,m.journalEntryId,'IQD',BigInt(m.amountIqd)*(event.eventType==='service_deposit'?1n:-1n));
    if (source.accountId===bank.accountId) available+=source.netSigned;
  }
  if(bank.currency!=='IQD' || amount<=0n || amount>available) throw new TRPCError({code:'CONFLICT',message:'رد الوديعة يجب أن يعيد حساب القبض الأصلي ولا يتجاوز رصيده'});
}
