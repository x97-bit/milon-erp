import { TRPCError } from '@trpc/server';
import { and, eq } from 'drizzle-orm';
import { hrAdvanceFunding, hrPayrollCostEvents } from '../drizzle/rem24hr';
import { cashMinor } from '../shared/cashMoney';
import { businessDate } from '../shared/businessDate';
import { payrollPaymentReversalSourceId } from './hrPayrollPaymentIdentity';
import type { Currency } from '../shared/operationMoney';
const fail = ():never => { throw new TRPCError({code:'CONFLICT',message:'دليل دفع الموظف أو القسط غير مطابق للمصدر الأصلي'}); };
/** Payroll and advance reversal source IDs are payment-event IDs, NOT the document IDs. */
export async function bankReversalSourceMatches(tx:any,S:any,storeId:string,r:any,j:any):Promise<boolean> {
  // Distinct partial returns share a sale ID, not a refund journal ID.
  if(r.sourceType==='sale_refund') return r.storeId===storeId && j.storeId===storeId &&
    j.referenceType==='sale' && j.entryType==='sale_refund' && r.sourceId===j.id && r.sourceJournalEntryId===j.id;
  if(r.sourceType===j.referenceType&&r.sourceId===j.referenceId) return true;
  if(j.referenceType==='payroll'&&r.sourceType==='payroll_payment')
    return r.sourceId===payrollPaymentReversalSourceId({id:j.referenceId,journalEntryId:j.id});
  if(j.referenceType==='hr_advance'&&r.sourceType==='hr_advance_disbursement') {
    const [f]=await tx.select().from(hrAdvanceFunding).where(and(eq(hrAdvanceFunding.storeId,storeId),eq(hrAdvanceFunding.advanceId,j.referenceId),eq(hrAdvanceFunding.journalEntryId,j.id))).limit(1);
    return !!f&&r.sourceId===f.id;
  }
  return false;
}
export async function loadEmployeeBankEvidence(tx:any,S:any,storeId:string,j:any,currency:Currency,signed:bigint) {
  if(j.referenceType==='hr_advance'&&j.entryType==='advance_disbursement') {
    const [a]=await tx.select().from(S.hrAdvances).where(and(eq(S.hrAdvances.storeId,storeId),eq(S.hrAdvances.id,j.referenceId))).limit(1);
    const [f]=await tx.select().from(hrAdvanceFunding).where(and(eq(hrAdvanceFunding.storeId,storeId),eq(hrAdvanceFunding.advanceId,j.referenceId),eq(hrAdvanceFunding.journalEntryId,j.id))).limit(1);
    if(!a||!f||f.kind!=='bank_transfer'||f.cashTransactionId||f.currency!==currency||a.currency!==currency||f.effectiveDate!==j.entryDate||cashMinor(f.amount,currency)!==cashMinor(a.amount,currency)||signed!==-cashMinor(f.amount,currency)) fail();
    return 'hrAdvancesManage' as const;
  }
  if(j.referenceType==='payroll'&&j.entryType==='payroll_payment') {
    const [p]=await tx.select().from(S.hrPayroll).where(and(eq(S.hrPayroll.storeId,storeId),eq(S.hrPayroll.id,j.referenceId))).limit(1);
    if(!p||p.currency!==currency||signed>=0n) fail();
    if(p.status==='paid'&&p.journalEntryId===j.id) {
      if(p.paymentMethod!=='bank_transfer'||p.cashTransactionId||!p.paidAt||businessDate(new Date(p.paidAt))!==j.entryDate||signed!==-cashMinor(p.netSalary,currency)) fail();
    } else {
      // Mutable payroll is reopened on reversal. Validate the immutable payment event,
      // not the next salary amount or its later payment method.
      const [e]=await tx.select().from(hrPayrollCostEvents).where(and(eq(hrPayrollCostEvents.storeId,storeId),eq(hrPayrollCostEvents.payrollId,p.id),eq(hrPayrollCostEvents.journalEntryId,j.id),eq(hrPayrollCostEvents.kind,'payment'))).limit(1);
      const [r]=await tx.select().from(S.financialReversals).where(and(eq(S.financialReversals.storeId,storeId),eq(S.financialReversals.sourceJournalEntryId,j.id))).limit(1);
      if(!e||e.currency!==currency||e.effectiveDate!==j.entryDate||signed!==-(cashMinor(e.amount,currency)-cashMinor(e.advancesDeducted,currency))||!r||r.sourceCashTransactionId||r.reversalCashTransactionId||!await bankReversalSourceMatches(tx,S,storeId,r,j)) fail();
    }
    return 'hrPayrollManage' as const;
  }
  return null;
}
