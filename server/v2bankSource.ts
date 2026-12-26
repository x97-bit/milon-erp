import { TRPCError } from '@trpc/server';
import { and, eq } from 'drizzle-orm';
import { cashMinor } from '../shared/cashMoney';
import { formatUnits, type Currency } from '../shared/operationMoney';
import { preturnDocuments } from '../drizzle/v2preturn';
import { isBankPaymentMethod } from '../shared/v4bankSelection';
import { loadEmployeeBankEvidence } from './v4bankSourceEvidence';

export type BankSourceProof = { signed: bigint; permission: 'purchasesManage'|'debtsManage'|'installmentsManage'|'salesAdd'|'returnsManage'|'maintenanceFinancialDelivery'|'maintenancePrice'|'hrPayrollManage'|'hrAdvancesManage'|'accountingManage'; sourceType:string; sourceId:string; originalJournalEntryId?:string };
const fail = (message:string):never => { throw new TRPCError({code:'CONFLICT',message}); };
export function bankSourceAmount(j:any,currency:Currency):bigint {
 const debit=cashMinor(currency==='IQD'?j.debitAmountIQD:j.debitAmountUSD,currency);
 const credit=cashMinor(currency==='IQD'?j.creditAmountIQD:j.creditAmountUSD,currency);
 const other=currency==='IQD'?'USD':'IQD';
 if(cashMinor(currency==='IQD'?j.debitAmountUSD:j.debitAmountIQD,other)!==0n||cashMinor(currency==='IQD'?j.creditAmountUSD:j.creditAmountIQD,other)!==0n||debit<0n||credit<0n||((debit>0n)===(credit>0n)))fail('اليومية ليست حركة غير نقدية أحادية العملة والاتجاه');
 return debit-credit;
}
export function assertBankSourceAmount(actual:bigint,expected:string|number,currency:Currency,direction:1|-1) {
 if(actual!==cashMinor(expected,currency)*BigInt(direction)||actual===0n)fail('مبلغ اليومية لا يطابق مستند المصدر');
}
/** Read-only provenance: never changes a source document or generates another journal/payment. */
export async function loadBankSourceProof(tx:any,S:any,storeId:string,j:any,currency:Currency):Promise<BankSourceProof> {
 if(!j||j.storeId!==storeId||!j.referenceType||!j.referenceId)fail('اليومية أو مصدرها غير موجود في المتجر');
 const type=j.referenceType,id=j.referenceId;
 const owned=async(table:any,key=id)=>{const [row]=await tx.select().from(table).where(and(eq(table.storeId,storeId),eq(table.id,key))).limit(1);if(!row)fail('مستند المصدر غير موجود في المتجر');return row;};
 const noncash=(method:any,cashId?:any)=>{if(!isBankPaymentMethod(method)||cashId)fail('مصدر نقدي أو قناة دفع غير مدعومة');};
 const signed=type==='preturn'?0n:bankSourceAmount(j,currency);
 let permission:BankSourceProof['permission']='accountingManage';
 let originalJournalEntryId:string|undefined;
 if(type==='supplier_payment'&&j.entryType==='supplier_payment'){
  const p=await owned(S.supplierPayments);noncash(p.paymentMethod,p.cashTransactionId);if(p.paymentCurrency!==currency||p.journalEntryId!==j.id||p.paymentDate!==j.entryDate)fail('دليل دفع المورد غير مطابق');assertBankSourceAmount(signed,p.amountOriginal,currency,-1);permission='purchasesManage';
 }else if(type==='expense'&&j.entryType==='expense'){
  const p=await owned(S.expenses);noncash(p.paymentMethod);if(p.expenseDate!==j.entryDate)fail('تاريخ المصروف غير مطابق');assertBankSourceAmount(signed,currency==='IQD'?p.amountDinar:p.amountUSD,currency,-1);
 }else if(type==='debt_payment'&&['debt_collection','debt_repayment','sale_refund'].includes(j.entryType)){
  const [p]=await tx.select().from(S.debtPayments).where(eq(S.debtPayments.id,id)).limit(1);if(!p)fail('إيصال الدين غير موجود');const d=await owned(S.debts,p.debtId);noncash(p.paymentMethod);if(d.currency!==currency||!['receivable','payable'].includes(d.direction)||p.paymentDate!==j.entryDate)fail('هوية الدين أو العملة أو التاريخ غير مطابق');assertBankSourceAmount(signed,p.amount,currency,j.entryType==='debt_repayment'?-1:1);if(j.entryType==='debt_repayment'&&(d.direction!=='payable'||signed>=0n)||j.entryType==='debt_collection'&&d.direction!=='receivable')fail('اتجاه الدين لا يطابق السداد');if(j.entryType==='debt_collection'&&signed<0n||j.entryType==='sale_refund'&&signed>0n)fail('اتجاه إيصال الدين غير مطابق');permission='debtsManage';
 }else if(type==='installment_payment'&&['installment_collection','sale_refund'].includes(j.entryType)){
  const [p]=await tx.select().from(S.installmentPayments).where(eq(S.installmentPayments.id,id)).limit(1);if(!p)fail('إيصال القسط غير موجود');const d=await owned(S.installments,p.installmentId);noncash(p.paymentMethod);if(d.currency!==currency||p.paymentDate!==j.entryDate)fail('عملة القسط أو تاريخه غير مطابق');assertBankSourceAmount(signed,p.amount,currency,1);if(j.entryType==='installment_collection'&&signed<0n||j.entryType==='sale_refund'&&signed>0n)fail('اتجاه إيصال القسط غير مطابق');permission='installmentsManage';
 }else if(type==='sale'&&['sale_refund','sale_down_payment','sale'].includes(j.entryType)){
  const p=await owned(S.sales);noncash(p.paymentMethod);if(currency!=='IQD'||!['cash','partial'].includes(p.saleType)||p.saleType==='partial'&&j.entryType==='sale')fail('يومية الإيراد الآجل ليست إيصال دفع؛ اختر إيصال الدفعة الفعلية');if(j.entryType==='sale_refund'?signed>=0n:signed<=0n)fail('اتجاه حركة البيع غير مطابق');
  if(j.entryType==='sale'){assertBankSourceAmount(signed,p.totalPriceDinar,currency,1);if(j.entryDate!==p.saleDate)fail('تاريخ البيع غير مطابق');}
  if(j.entryType==='sale_down_payment'){
   if(p.saleType!=='partial'||!p.linkedDebtId||j.entryDate!==p.saleDate)fail('هوية الدفعة المقدمة غير مطابقة');
   const d=await owned(S.debts,p.linkedDebtId);if(d.currency!==currency||d.direction!=='receivable'||(p.customerProfileId??null)!==(d.customerProfileId??null))fail('حساب البيع الجزئي غير مطابق');
   const charges=await tx.select().from(S.debtTransactions).where(and(eq(S.debtTransactions.debtId,d.id),eq(S.debtTransactions.saleId,p.id),eq(S.debtTransactions.type,'purchase'),eq(S.debtTransactions.transactionDate,p.saleDate)));
   const financed=charges.reduce((n:bigint,r:any)=>n+cashMinor(r.amount,currency),0n);if(!charges.length||financed<0n||signed!==cashMinor(p.totalPriceDinar,currency)-financed)fail('الدفعة لا تطابق أصل الزيادة الممولة للفاتورة');
  }
  permission=j.entryType==='sale_refund'?'returnsManage':'salesAdd';
 }else if(type==='external_maintenance'&&j.entryType==='maintenance'){
  const p=await owned(S.externalMaintenance);noncash(p.paymentMethod,p.cashTransactionId);if(currency!=='IQD'||p.journalEntryId!==j.id||p.status!=='delivered'||signed<=0n)fail('إيصال تسليم الصيانة غير مطابق');permission='maintenanceFinancialDelivery';
 }else if(type==='maintenance_part_request'&&['maintenance_part_deposit','maintenance_part_deposit_refund'].includes(j.entryType)){
  const p=await owned(S.maintenancePartRequests),refund=j.entryType.endsWith('_refund');noncash(refund?p.depositRefundPaymentMethod:p.depositPaymentMethod,refund?p.depositRefundCashTransactionId:p.depositCashTransactionId);if(currency!=='IQD'||(refund?p.depositRefundJournalEntryId:p.depositJournalEntryId)!==j.id)fail('إيصال وديعة الصيانة غير مطابق');assertBankSourceAmount(signed,refund?p.depositRefundAmount:p.depositAmount,currency,refund?-1:1);permission='maintenanceFinancialDelivery';
 }else if(['maintenance_payment','maintenance_customer_receipt'].includes(type)){
  const event=await owned(S.maintenanceEvents);let p:any;try{p=JSON.parse(event.metadata);}catch{fail('دليل حدث الصيانة غير قابل للقراءة');}noncash(p.paymentMethod,p.cashTransactionId);if(currency!=='IQD'||p.journalEntryId!==j.id||!['maintenance_deposit','maintenance_deposit_refund','maintenance_technician_payment','maintenance_technician_reversal','maintenance','debt_collection'].includes(j.entryType))fail('دليل إيصال الصيانة غير مطابق');if(p.amountIqd===undefined&&p.totalIqd===undefined)fail('مبلغ إيصال الصيانة غير موجود');if(type==='maintenance_customer_receipt'&&(event.eventType!=='customer_account_receipt'||p.receiptId!==event.id||p.schema!=='maintenance_customer_receipt'))fail('هوية إيصال العميل غير مطابقة');assertBankSourceAmount(signed,p.amountIqd??p.totalIqd,currency,['maintenance_deposit_refund','maintenance_technician_payment'].includes(j.entryType)?-1:1);permission='maintenanceFinancialDelivery';
  if(type==='maintenance_payment'){
   const events:Record<string,string>={maintenance_deposit:'service_deposit',maintenance_deposit_refund:'service_deposit_refund',maintenance_technician_payment:'technician_payment',maintenance_technician_reversal:'technician_payment_reversal',maintenance:'delivered'};
   if(events[j.entryType]!==event.eventType||p.effectiveDate!==j.entryDate)fail('هوية حدث الصيانة أو تاريخه غير مطابق');
   if(j.entryType.startsWith('maintenance_technician_'))permission='maintenancePrice';
   if(j.entryType==='maintenance_technician_reversal'){
    const original=await owned(S.maintenanceEvents,p.paymentEventId);let m:any;try{m=JSON.parse(original.metadata);}catch{fail('دليل الفني الأصلي غير قابل للقراءة');}
    if(original.eventType!=='technician_payment'||original.maintenanceId!==event.maintenanceId||original.maintenanceType!==event.maintenanceType||m.paymentMethod!==p.paymentMethod||cashMinor(m.amountIqd,currency)!==signed||!m.journalEntryId)fail('عكس الفني لا يطابق دفعته الأصلية');originalJournalEntryId=m.journalEntryId;
   }
  }
 }else if(type==='delivery_settlement'&&j.entryType==='delivery_settlement'){
  const p=await owned(S.deliveryTransactions);if(currency!=='IQD'||p.transactionType!=='settlement'||p.cashTransactionId||p.journalEntryId!==j.id||p.transactionDate!==j.entryDate||cashMinor(p.amountUSD,'USD')!==0n)fail('تسوية التوصيل غير النقدية غير مطابقة');if(signed!==cashMinor(p.amountDinar,currency)||signed===0n)fail('مبلغ تسوية التوصيل لا يطابق الأصل');await owned(S.deliveryCompanies,p.deliveryCompanyId);
 }else if(type==='payroll'||type==='hr_advance'){
  permission=(await loadEmployeeBankEvidence(tx,S,storeId,j,currency,signed))??fail('نوع دفع الموظف غير مدعوم');
 }else if(type==='preturn'&&j.entryType==='supplier_return'){
  const p=await owned(preturnDocuments);if(p.currency!==currency||p.journalId!==j.id||p.cashId||p.status!=='posted'||p.effectiveDate!==j.entryDate)fail('استرداد الشراء غير النقدي غير مطابق');const n=BigInt(p.refundUnits);if(n<=0n)fail('لا يوجد استرداد غير نقدي');const total=BigInt(p.supplierUnits);if(cashMinor(currency==='IQD'?j.debitAmountIQD:j.debitAmountUSD,currency)!==total||cashMinor(currency==='IQD'?j.creditAmountIQD:j.creditAmountUSD,currency)!==total||cashMinor(currency==='IQD'?j.debitAmountUSD:j.debitAmountIQD,currency==='IQD'?'USD':'IQD')!==0n||cashMinor(currency==='IQD'?j.creditAmountUSD:j.creditAmountIQD,currency==='IQD'?'USD':'IQD')!==0n)fail('يومية مرتجع المورد غير مطابقة');const cash=await tx.select({id:S.cashRegisterTransactions.id}).from(S.cashRegisterTransactions).where(and(eq(S.cashRegisterTransactions.storeId,storeId),eq(S.cashRegisterTransactions.referenceType,type),eq(S.cashRegisterTransactions.referenceId,id))).limit(1);if(cash.length)fail('المرتجع مرتبط بالقاصة');return {signed:n,permission:'purchasesManage',sourceType:type,sourceId:id};
 }else fail('هذا المصدر يحتاج تكاملاً صريحاً؛ لا يجوز تخمين حركة الحساب');
 const cash=await tx.select({id:S.cashRegisterTransactions.id}).from(S.cashRegisterTransactions).where(and(eq(S.cashRegisterTransactions.storeId,storeId),eq(S.cashRegisterTransactions.referenceType,type),eq(S.cashRegisterTransactions.referenceId,id))).limit(1);
 if(cash.length)fail('المصدر مرتبط بالقاصة؛ يمنع احتسابه مرة ثانية في البنك');
 return {signed,permission,sourceType:type,sourceId:id,...(originalJournalEntryId?{originalJournalEntryId}:{})};
}
export function bankSourceDto(j:any,proof:BankSourceProof,currency:Currency){return {journalEntryId:j.id,entryType:j.entryType,sourceType:proof.sourceType,sourceId:proof.sourceId,effectiveDate:j.entryDate,currency,signedAmount:formatUnits(proof.signed,currency),description:j.description};}
