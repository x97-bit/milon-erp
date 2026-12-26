import { TRPCError } from '@trpc/server';
import { and, eq } from 'drizzle-orm';
import { bankMovements, bankOperations } from '../drizzle/v2bank';
import { bankDocumentSelection, bankSelectionProblem, type BankDocumentSelection } from '../shared/v4bankSelection';
import { createBankSourceLinker } from './v2bankPosting';

export type BankDocumentInput = { paymentMethod: string; currency: 'IQD'|'USD'; bank?: BankDocumentSelection; journalEntryId?: string; reason: string };
/** Run before source writes. Legacy callers remain unchanged unless the parent explicitly requires selection. */
export function assertBankDocumentSelection(input: Pick<BankDocumentInput,'paymentMethod'|'currency'|'bank'>, required = false) {
  const problem = bankSelectionProblem(input.paymentMethod, input.currency, input.bank, required);
  if (problem) throw new TRPCError({code:'BAD_REQUEST',message:problem});
}
/** INSIDE the source withOperation + transaction, AFTER source evidence/journal has been persisted.
 * The parent must lock store finance FIRST and keep all original document checks and permissions.
 * Do not call the public linkSource mutation as a second transaction.
 */
export function createBankDocumentPoster(deps: Parameters<typeof createBankSourceLinker>[0]) {
  const link = createBankSourceLinker(deps);
  return async (tx: any, user: any, input: BankDocumentInput) => {
    assertBankDocumentSelection(input);
    if (!input.bank) return null;
    const bank = bankDocumentSelection.parse(input.bank);
    if (!input.journalEntryId) throw new TRPCError({code:'CONFLICT',message:'الدفع المختار بلا يومية أصلية؛ لا يجوز حفظ حساب دون دليل'});
    return link(tx,user,{...bank,journalEntryId:input.journalEntryId,reason:input.reason});
  };
}
/** A reversal NEVER offers a different account. Missing historical attribution is a review blocker,
 * not permission to create a new deposit or an external transfer. */
export function createBankDocumentReversalPoster(deps: Parameters<typeof createBankSourceLinker>[0]) {
  const link = createBankSourceLinker(deps);
  return async (tx:any,user:any,input:{originalJournalEntryId:string;reversalJournalEntryId:string;reference:string;reason:string;confirmed:true}) => {
    deps.requireV2(user.storeId,'bank');
    if(input.confirmed!==true) throw new TRPCError({code:'BAD_REQUEST',message:'أكد عكس المستند الأصلي'});
    if(!await deps.userHasPermission(user,'accountingManage')) throw new TRPCError({code:'FORBIDDEN',message:'صلاحية الحسابات غير متاحة'});
    const [original] = await tx.select().from(bankOperations).where(and(eq(bankOperations.storeId,user.storeId),eq(bankOperations.sourceType,'bank_source'),eq(bankOperations.journalEntryId,input.originalJournalEntryId))).limit(1).for('update');
    if(!original||original.reversalOf) throw new TRPCError({code:'CONFLICT',message:'الأصل بلا اختيار حساب موثق؛ راجعه قبل العكس'});
    const legs = await tx.select().from(bankMovements).where(and(eq(bankMovements.storeId,user.storeId),eq(bankMovements.operationId,original.id)));
    if(legs.length!==1) throw new TRPCError({code:'CONFLICT',message:'حركة الحساب الأصلي غير مكتملة'});
    return link(tx,user,{accountId:legs[0].accountId,journalEntryId:input.reversalJournalEntryId,reference:input.reference,reason:input.reason,confirmed:true});
  };
}
/** Lazy imports: importing the reusable factories never initializes a database/provider. */
export async function postBankDocumentInTransaction(tx:any,user:any,input:BankDocumentInput) {
  assertBankDocumentSelection(input);
  if(!input.bank) return null;
  const [database,gate,permissions,period] = await Promise.all([import('./db'),import('./v2Gate'),import('./permissionMiddleware'),import('./accountingPeriodGuard')]);
  return createBankDocumentPoster({...database,...gate,...permissions,...period})(tx,user,input);
}
export async function postBankDocumentReversalInTransaction(tx:any,user:any,input:Parameters<ReturnType<typeof createBankDocumentReversalPoster>>[2]) {
  const [database,gate,permissions,period] = await Promise.all([import('./db'),import('./v2Gate'),import('./permissionMiddleware'),import('./accountingPeriodGuard')]);
  return createBankDocumentReversalPoster({...database,...gate,...permissions,...period})(tx,user,input);
}
