import { randomUUID } from 'node:crypto';
import { TRPCError } from '@trpc/server';
import { and, eq, gte, lte, lt, or } from 'drizzle-orm';
import { schema as s } from './db';
import { businessDate, businessDayStartUtc, businessDayEndUtcExclusive } from '../shared/businessDate';
import { persistedDeliveryResult } from './maintenanceFinancialRules';
import { hrPayrollCostEvents } from '../drizzle/rem24hr';
import { ledgerConfigs as configs, ledgerAccounts as accounts, ledgerMappings as mappings, ledgerEntries as entries, ledgerLines as lines } from '../drizzle/v2ledger';
import { bankOperations, bankMovements, bankAccounts } from '../drizzle/v2bank';
import { operationFingerprint } from './operationReceipt';
import { assertAccountingPeriodOpen } from './accountingPeriodGuard';
import { ledgerMinorFromDecimal, validateLedgerCandidate, shadowRowsToOffEntry, type LedgerContext, type LedgerEntry } from './rem24LedgerOff';
import { ledgerDocument, ledgerDocumentList } from './v2ledgerDocuments';
import { v4SourceTypes, v4FinancialSource, v4SourceList } from './v4ledgerSources';
import { returnPostings } from '../drizzle/rem24return';
import { assertReportRows } from './v4ledgerPeriods';
import { bindLedgerBankIdentity } from './v4ledgerBankIdentity';
import { v5SourceTypes, v5FinancialSource, v5SourceList, ledgerPolicyHold, exactReversal, canonicalPartyAlias, canonicalReturnReceipt } from './v5ledgerSources';
import { partyAccountPolicies } from './v5ledgerCoverage';
import { loadSaleEvidence, projectSaleBasis } from './v6ESaleEvidence';
import { v2Enabled } from './v2Gate';

export const sourceTypes = ['sale','purchase','supplier_payment','expense','debt_payment','installment_payment','delivery_settlement','return','maintenance','journal_event','technician_obligation','payroll_cost','inventory_adjustment','purchase_correction','purchase_return',...v4SourceTypes,...v5SourceTypes] as const;
export type SourceType = typeof sourceTypes[number];
export const journalTypes = ['deposit','withdrawal','payroll_payment','advance_disbursement','advance_repayment','maintenance_technician_payment','maintenance_deposit','maintenance_deposit_refund','maintenance_part_deposit','maintenance_part_deposit_refund'] as const;
export const categories = ['asset','liability','equity','revenue','expense','cogs'] as const;
export const supportedEventKeys=new Set([
 ...['cash','noncash','receivable','delivery','cogs','upfront.cash','upfront.noncash'].map(k=>'sale.'+k),
 ...['cash','noncash','receivable','delivery','cogs'].map(k=>'return.'+k),
 'purchase.obligation',...['supplier_payment','expense','debt_payment','installment_payment'].flatMap(t=>['cash','noncash'].map(k=>t+'.'+k)),
 'debt_payment.payable.cash','debt_payment.payable.noncash',
 'delivery_settlement.cash','delivery_settlement.fee',...['cash','noncash','receivable','deposit_applied','parts'].map(k=>'maintenance.'+k),
 'technician.obligation','payroll.cost.cash','payroll.cost.noncash','payroll.advance_setoff',
 ...['increase','decrease'].flatMap(k=>['inventory_adjustment.'+k,'purchase_correction.'+k]),
 ...['payable','cash','noncash','supplier_credit','inventory_cost'].map(k=>'purchase_return.'+k),
 ...journalTypes.flatMap(t=>['debit','credit'].map(k=>'journal.'+t+'.'+k)),
 'customer_advance.cash','supplier_advance.cash','supplier_advance.allocated','bank_transfer.internal','exchange.cash_in','exchange.cash_out','delivery_settlement.noncash',
 ...Object.keys(partyAccountPolicies),
]);
export const defaultChart = [
 ['cash','النقد','asset'],['bank','البنك','asset'],['wallet','المحفظة الإلكترونية','asset'],['receivable','ذمم العملاء','asset'],['payable','ذمم الموردين','liability'],['delivery','ذمم التوصيل','asset'],['inventory','المخزون','asset'],['employee_advance','سلف الموظفين','asset'],['technician_payable','ذمم الفنيين','liability'],['customer_advance','مقدمات العملاء','liability'],['supplier_advance','مقدمات الموردين','asset'],['sales','إيراد المبيعات','revenue'],['returns','مردودات المبيعات','revenue'],['maintenance','إيراد الصيانة','revenue'],['payroll','مصروف الرواتب','expense'],['technician','مصروف الفنيين','expense'],['delivery_expense','مصروف التوصيل','expense'],['operating','المصروف التشغيلي','expense'],['cogs','تكلفة البضاعة المباعة','cogs'],['adjustment','تسويات المخزون','expense'],['fx','فروق الصرف','expense'],['opening_equity','حقوق الملكية الافتتاحية','equity'],
] as const;
export function fail(message:string):never { throw new TRPCError({code:'CONFLICT',message}); }
export const uid=(storeId:string)=>storeId+'-'+randomUUID();
export const scoped=(table:any,storeId:string,id?:string)=>and(eq(table.storeId,storeId),id===undefined?undefined:eq(table.id,id));
export async function config(tx:any,storeId:string){
 const [c]=await tx.select().from(configs).where(eq(configs.storeId,storeId));
 if(!c||c.mode!=='SHADOW') fail('اعتمد سياسة دفتر الظل وتاريخ القطع أولاً؛ لا ترحيل تاريخي تلقائي.');
 return c;
}
export function minor(value:any,currency:'IQD'|'USD'):bigint {
 // Legacy DECIMAL IQD values are accepted only if their fractional part is all zero.
 const text=String(value??0),normalized=currency==='IQD'?text.replace(/\.0+$/,''):text;
 const n=ledgerMinorFromDecimal(normalized,currency);
 if(n<0n||n>999999999999999999999999999999n) fail('مبلغ مصدر سالب أو خارج سعة الدفتر.');
 return n;
}
export type Leg={eventKey:string;currency:'IQD'|'USD';amountMinor:string;sourceRowRef:string;debitCode?:string;creditCode?:string;journalRef?:string};
export type FinancialSource={type:SourceType;id:string;date:string;kind:'recognition'|'payment'|'collection'|'settlement';legs:Leg[];evidence:any;reversal?:{entryId:string;lines:any[]}};
export async function financialSource(tx:any,storeId:string,type:SourceType,id:string):Promise<FinancialSource>{
 if(v5SourceTypes.some(t=>t===type)){const d=await v5FinancialSource(tx,storeId,type as typeof v5SourceTypes[number],id);return {type,id,...d};}
 if(v4SourceTypes.some(t=>t===type)){const d=await v4FinancialSource(tx,storeId,type as typeof v4SourceTypes[number],id);if(!d.legs.length)fail('لا يوجد مبلغ مصدر موجب قابل للترحيل');return {type,id,...d};}
 const one=async(table:any)=>{const [r]=await tx.select().from(table).where(scoped(table,storeId,id)).limit(1);if(!r)throw new TRPCError({code:'NOT_FOUND',message:'المصدر غير موجود في المتجر'});return r;};
 const legs:Leg[]=[];
 const leg=(eventKey:string,value:any,currency:'IQD'|'USD',sourceRowRef=id)=>{const n=minor(value,currency);if(n>0n)legs.push({eventKey,currency,amountMinor:String(n),sourceRowRef});};
 let date='',kind:FinancialSource['kind']='recognition',evidence:any;
 if(type==='sale'){
  const r=await one(s.sales),basis=v2Enabled(storeId,'ledger')?await loadSaleEvidence(tx,storeId,id):null;
  if(basis){if(!['posted','voided'].includes(r.status)||basis.storeId!==storeId||basis.saleId!==id)fail('هوية أصل البيع غير متطابقة');return bindLedgerBankIdentity(tx,storeId,{type,id,...projectSaleBasis(basis)});}
  if(r.status!=='posted')fail('البيع غير مرحل؛ العكس يتم بقيد مستقل.');date=r.saleDate;
  const exchanges=await tx.select().from(s.exchanges).where(and(eq(s.exchanges.storeId,storeId),eq(s.exchanges.saleId,id),eq(s.exchanges.status,'completed')));
  const originals=await tx.select().from(s.journalEntries).where(and(eq(s.journalEntries.storeId,storeId),eq(s.journalEntries.referenceType,'sale'),eq(s.journalEntries.referenceId,id),eq(s.journalEntries.entryType,'sale')));
  if(originals.length>1||exchanges.length&&originals.length!==1)fail('البيع المعدل يحتاج يومية أصل واحدة؛ لا ترحل مجموعاً يتضمن الاستبدال ثانية');
  if(exchanges.length&&r.saleType==='partial')ledgerPolicyHold('partial_sale_exchange','البيع الجزئي بعد الاستبدال يحتاج لقطة مقدم أصلي لا تخلط تحصيل فرق الاستبدال');
  const originalTotal=originals.length?originals[0].debitAmountIQD:r.totalPriceDinar;
  if(originals.length&&(originals[0].entryDate!==date||minor(originals[0].creditAmountIQD,'IQD')!==0n))fail('يومية أصل البيع غير متطابقة');
  const cash=r.saleType==='cash',destination=cash?(r.paymentMethod==='cash'?'cash':'noncash'):r.saleType==='delivery'?'delivery':'receivable';
  leg('sale.'+destination,originalTotal,'IQD');
  const upfront=await tx.select().from(s.journalEntries).where(and(eq(s.journalEntries.storeId,storeId),eq(s.journalEntries.referenceType,'sale'),eq(s.journalEntries.referenceId,id),eq(s.journalEntries.entryType,'sale_down_payment')));
  if(upfront.some((p:any)=>p.entryDate!==date||minor(p.creditAmountIQD,'IQD')!==0n)||upfront.length&&(cash||r.saleType==='delivery'))fail('دليل مقدم البيع لا يطابق أصل الذمة وتاريخها');
  if(upfront.reduce((total:bigint,p:any)=>total+minor(p.debitAmountIQD,'IQD'),0n)>minor(originalTotal,'IQD'))fail('مقدم البيع يتجاوز مبلغ أصل الفاتورة');
  for(const p of upfront)leg('sale.upfront.'+(r.paymentMethod==='cash'?'cash':'noncash'),p.debitAmountIQD,'IQD',p.id);
  // totalPriceUSD is an informational conversion, never a second recognition.
  const items=await tx.select().from(s.saleItems).where(and(eq(s.saleItems.storeId,storeId),eq(s.saleItems.saleId,id)));
  const originalItems=items.filter((i:any)=>!exchanges.some((e:any)=>e.newItemId===i.id)).sort((a:any,b:any)=>a.id.localeCompare(b.id));
  let cost=0n;for(const i of originalItems){if(!Number.isSafeInteger(i.quantity)||i.quantity<=0||i.purchaseCostDinar==null)fail('كمية أو تكلفة أصل البيع غير موثقة');cost+=minor(i.purchaseCostDinar,'IQD')*BigInt(i.quantity);}
  if(cost>0n)legs.push({eventKey:'sale.cogs',currency:'IQD',amountMinor:String(cost),sourceRowRef:id});
  evidence={totalPriceDinar:originalTotal,saleType:r.saleType,paymentMethod:r.paymentMethod,items:originalItems.map((i:any)=>({id:i.id,quantity:i.quantity,purchaseCostDinar:i.purchaseCostDinar})),upfront:upfront.map((p:any)=>({id:p.id,amount:p.debitAmountIQD})).sort((a:any,b:any)=>a.id.localeCompare(b.id)),destination};
 }else if(type==='purchase'){
  const r=await one(s.supplierPurchases);date=r.purchaseDate;const c=r.purchaseCurrency;if(c!=='IQD'&&c!=='USD')fail('عملة مصدر غير مدعومة');
  if(!Number.isSafeInteger(r.quantity)||r.quantity<=0)fail('كمية أصل الشراء غير موثقة');
  const n=minor(r.priceOriginal,c)*BigInt(r.quantity);if(n>0n)legs.push({eventKey:'purchase.obligation',currency:c,amountMinor:String(n),sourceRowRef:id});
  evidence={supplierId:r.supplierId,quantity:r.quantity,priceOriginal:r.priceOriginal,purchaseCurrency:c,exchangeRateAtPurchase:r.exchangeRateAtPurchase};
 }else if(type==='supplier_payment'){
  const r=await one(s.supplierPayments);date=r.paymentDate;kind='payment';const c=r.paymentCurrency;if(c!=='IQD'&&c!=='USD')fail('عملة مصدر غير مدعومة');
  if(r.paymentMethod==='party_allocation')fail('تخصيص السلفة لا يصرف بنكاً أو نقداً؛ استخدم supplier_advance_allocation الأصلي');
  leg('supplier_payment.'+(r.paymentMethod==='cash'?'cash':'noncash'),r.amountOriginal,c);evidence={supplierId:r.supplierId,amountOriginal:r.amountOriginal,paymentCurrency:c,paymentMethod:r.paymentMethod,exchangeRateAtPayment:r.exchangeRateAtPayment};
  if(r.journalEntryId)evidence.journalEntryId=r.journalEntryId;
 }else if(type==='expense'){
  const r=await one(s.expenses);date=r.expenseDate;kind='payment';for(const c of ['IQD','USD'] as const)leg('expense.'+(r.paymentMethod==='cash'?'cash':'noncash'),c==='IQD'?r.amountDinar:r.amountUSD,c);
  evidence={category:r.category,amountDinar:r.amountDinar,amountUSD:r.amountUSD,paymentMethod:r.paymentMethod};
 }else if(type==='debt_payment'||type==='installment_payment'){
  const child=type==='debt_payment'?s.debtPayments:s.installmentPayments,parent=type==='debt_payment'?s.debts:s.installments,foreign=type==='debt_payment'?s.debtPayments.debtId:s.installmentPayments.installmentId;
  const [r]=await tx.select({payment:child,parent}).from(child).innerJoin(parent,eq(parent.id,foreign)).where(and(eq(child.id,id),eq(parent.storeId,storeId))).limit(1);
  if(!r)throw new TRPCError({code:'NOT_FOUND',message:'دفعة غير موجودة في المتجر'});date=r.payment.paymentDate;kind='collection';
  if(r.payment.paymentMethod==='party_allocation')fail('تخصيص الطرف لا ينشئ تحصيلاً نقدياً أو بنكياً؛ يحتاج إسقاط تسوية مستقل');
  if(String(r.payment.notes??'').startsWith('عكس مرتجع ')&&await canonicalReturnReceipt(tx,storeId,r.payment,type))fail('إيصال مستعاد تابع لعكس المرتجع؛ لا تحصيل ثان');
  const c=r.parent.currency;if(c!=='IQD'&&c!=='USD')fail('عملة الذمة غير مدعومة');
  const direction=type==='debt_payment'?(r.parent.direction??'receivable'):'receivable';if(!['receivable','payable'].includes(direction))fail('اتجاه الذمة غير موثق');
  const channel=r.payment.paymentMethod==='cash'?'cash':'noncash';leg(type+(direction==='payable'?'.payable':'')+'.'+channel,r.payment.amount,c);
  evidence={parentId:r.parent.id,amount:r.payment.amount,currency:c,paymentMethod:r.payment.paymentMethod};
  if(direction==='payable'){
   kind='payment';evidence.direction=direction;
   if(channel==='noncash'){
    // Payable repayments have the opposite direction of legacy collections.
    // Read only their original operation; never reinterpret a deposit as repayment.
    const journals=await tx.select().from(s.journalEntries).where(and(eq(s.journalEntries.storeId,storeId),eq(s.journalEntries.referenceType,'debt_payment'),eq(s.journalEntries.referenceId,id),eq(s.journalEntries.entryType,'debt_repayment'))).limit(2);
    if(journals.length!==1||journals[0].entryDate!==date||minor(c==='IQD'?journals[0].creditAmountIQD:journals[0].creditAmountUSD,c)!==minor(r.payment.amount,c)||minor(journals[0].debitAmountIQD,'IQD')!==0n||minor(journals[0].debitAmountUSD,'USD')!==0n||minor(c==='IQD'?journals[0].creditAmountUSD:journals[0].creditAmountIQD,c==='IQD'?'USD':'IQD')!==0n)fail('سداد الذمة الإلكترونية يحتاج يومية صرف أصلية متطابقة');
    evidence.journalEntryId=journals[0].id;
    const operations=await tx.select().from(bankOperations).where(and(eq(bankOperations.storeId,storeId),eq(bankOperations.sourceType,type),eq(bankOperations.sourceId,id))).limit(2);
    if(operations.length){
     if(operations.length!==1)fail('سداد الذمة يحتاج حركة حساب أصلية واحدة');const op=operations[0];
     if(op.reversalOf||op.currency!==c||op.journalEntryId!==journals[0].id||op.effectiveDate!==date||minor(op.amount,c)!==minor(r.payment.amount,c))fail('حركة بنك سداد الذمة لا تطابق المصدر');
     const movements=await tx.select().from(bankMovements).where(and(eq(bankMovements.storeId,storeId),eq(bankMovements.operationId,op.id))).limit(2);
     if(movements.length!==1||movements[0].effectiveDate!==date||!String(movements[0].signedAmount).startsWith('-')||minor(String(movements[0].signedAmount).slice(1),c)!==minor(r.payment.amount,c))fail('اتجاه حركة الحساب لا يطابق صرف سداد الذمة');const movement=movements[0];
     const [a]=await tx.select().from(bankAccounts).where(and(eq(bankAccounts.storeId,storeId),eq(bankAccounts.id,movement.accountId))).limit(1);
     if(!a||a.currency!==c||!['bank','wallet'].includes(a.kind)||a.openingDate>date)fail('حساب سداد الذمة لا يطابق المتجر والعملة والتاريخ');const code='financial_account:'+a.id;
     if(code.length>64)fail('هوية الحساب المالي تتجاوز سعة رمز الأستاذ');legs[0].creditCode=code;
     evidence.financialAccounts=[{eventKey:legs[0].eventKey,sourceRowRef:id,operationId:op.id,movementId:movement.id,accountId:a.id,accountKind:a.kind,currency:c,amountMinor:legs[0].amountMinor}];
    }
    return {type,id,date,kind,legs,evidence};
   }
  }
 }else if(type==='delivery_settlement'){
  const r=await one(s.deliveryTransactions);if(r.transactionType!=='settlement')fail('البيع بالتوصيل يرحل من فاتورته لا من حركة الناقل');date=r.transactionDate;kind='settlement';
  const [journal]=await tx.select().from(s.journalEntries).where(scoped(s.journalEntries,storeId,r.journalEntryId)).limit(1);
  if(!journal||journal.entryType!=='delivery_settlement'||journal.referenceId!==r.id||journal.entryDate!==date||minor(journal.debitAmountIQD,'IQD')!==minor(r.amountDinar,'IQD'))fail('تسوية التوصيل تحتاج يومية قبض موثقة');
  let channel='noncash';if(r.cashTransactionId){const [cash]=await tx.select().from(s.cashRegisterTransactions).where(scoped(s.cashRegisterTransactions,storeId,r.cashTransactionId)).limit(1);if(!cash||cash.referenceId!==r.id||cash.direction!=='in'||minor(cash.amountIQD,'IQD')!==minor(r.amountDinar,'IQD'))fail('دليل النقد لتسوية التوصيل غير متطابق');channel='cash';}
  leg('delivery_settlement.'+channel,r.amountDinar,'IQD');leg('delivery_settlement.fee',r.deliveryFee,'IQD');evidence={deliveryCompanyId:r.deliveryCompanyId,amountDinar:r.amountDinar,deliveryFee:r.deliveryFee,journalEntryId:journal.id,cashTransactionId:r.cashTransactionId??null};
 }else if(type==='return'){
  const r=await one(s.returns);date=r.returnDate;
  const [posting]=await tx.select().from(returnPostings).where(and(eq(returnPostings.storeId,storeId),eq(returnPostings.returnId,id))).limit(1);
  if(r.status!=='completed'&&!(r.status==='reversed'&&posting?.reversalId))fail('المرتجع غير مكتمل');
  if(!Number.isSafeInteger(r.quantity)||r.quantity<=0)fail('كمية المرتجع غير موثقة');
  const [sale]=await tx.select().from(s.sales).where(scoped(s.sales,storeId,r.saleId));const [item]=await tx.select().from(s.saleItems).where(scoped(s.saleItems,storeId,r.saleItemId));
  if(!sale||!item||item.saleId!==sale.id)fail('مصدر مرتجع غير مكتمل');
  if(item.purchaseCostDinar==null||r.quantity>item.quantity)fail('كمية أو تكلفة أصل المرتجع غير موثقة');
  const destination=sale.saleType==='cash'?(sale.paymentMethod==='cash'?'cash':'noncash'):sale.saleType==='delivery'?'delivery':'receivable';
  let split:any=null;
  if(destination==='receivable'){
   if(!posting)ledgerPolicyHold('historical_return_split','مرتجع الذمة التاريخي بلا دليل توزيع القبض والتخفيض؛ لا تخمين');let p:any;try{p=JSON.parse(posting.postingJson);}catch{fail('دليل توزيع المرتجع غير صالح');}
   const total=minor(r.refundAmountDinar,'IQD');if(p.version!==1||p.saleType!==sale.saleType||minor(p.amount,'IQD')!==total||p.quantity!==r.quantity||!p.before?.account||!p.after?.account||p.before.account.id!==p.after.account.id)fail('هوية دليل المرتجع غير متطابقة');
   const before=minor(p.before.account.remainingAmount,'IQD'),after=minor(p.after.account.remainingAmount,'IQD');if(after>before||p.effects?.cashRefund==null)fail('تخفيض ذمة المرتجع غير متطابق');const receivable=before-after,cash=minor(p.effects.cashRefund,'IQD');if(receivable+cash>total)fail('توزيع المرتجع يتجاوز أصله');const noncash=total-receivable-cash;
   const installment=sale.saleType==='installment',oldTotal=minor(installment?p.before.account.totalPrice:p.before.account.totalAmount,'IQD'),newTotal=minor(installment?p.after.account.totalPrice:p.after.account.totalAmount,'IQD'),oldPaid=minor(p.before.account.paidAmount,'IQD'),newPaid=minor(p.after.account.paidAmount,'IQD');
   const partial=sale.saleType==='partial',linked=installment?sale.linkedInstallmentId:sale.linkedDebtId;
   if(linked&&p.before.account.id!==linked||oldTotal<newTotal||oldPaid<newPaid||oldTotal-oldPaid!==before||newTotal-newPaid!==after||oldTotal-newTotal!==receivable+oldPaid-newPaid||(!partial&&(oldTotal-newTotal!==total||oldPaid-newPaid!==cash+noncash))||(partial&&(oldTotal-newTotal>total||oldPaid-newPaid>cash+noncash)))fail('توزيع رد القبض وتخفيض الذمة لا يطابق لقطة المرتجع');
   for(const [key,n] of [['receivable',receivable],['cash',cash],['noncash',noncash]] as const)if(n>0n)legs.push({eventKey:'return.'+key,currency:'IQD',amountMinor:String(n),sourceRowRef:r.id});split={receivable:String(receivable),cash:String(cash),noncash:String(noncash),postingId:posting.id};
  }else leg('return.'+destination,r.refundAmountDinar,'IQD');
  const cost=minor(item.purchaseCostDinar,'IQD')*BigInt(r.quantity);if(cost>0n)legs.push({eventKey:'return.cogs',currency:'IQD',amountMinor:String(cost),sourceRowRef:r.saleItemId});
  evidence={saleId:r.saleId,saleItemId:r.saleItemId,quantity:r.quantity,refundAmountDinar:r.refundAmountDinar,purchaseCostDinar:item.purchaseCostDinar,destination,split};
 }else if(type==='maintenance'){
  const r=await one(s.externalMaintenance);if(r.status!=='delivered'||!r.deliveredAt)fail('الصيانة تحتاج دليل تسليم مالي');date=businessDate(new Date(r.deliveredAt));
  const [event]=await tx.select().from(s.maintenanceEvents).where(and(eq(s.maintenanceEvents.storeId,storeId),eq(s.maintenanceEvents.maintenanceId,id),eq(s.maintenanceEvents.maintenanceType,'external'),eq(s.maintenanceEvents.eventType,'delivered'))).limit(1);
  const delivery=persistedDeliveryResult(r,event);
  const paid=delivery.allocations??(delivery.amountCollected>0?[{amountIqd:delivery.amountCollected,paymentMethod:r.paymentMethod}]:[]);
  for(const p of paid)leg('maintenance.'+(p.paymentMethod==='cash'?'cash':'noncash'),p.amountIqd,'IQD');
  leg('maintenance.deposit_applied',delivery.depositApplied,'IQD');
  leg('maintenance.receivable',delivery.creditAmount??(Number(r.chargeAmount)-delivery.amountCollected-delivery.depositApplied),'IQD');
  leg('maintenance.parts',r.partsCost,'IQD');evidence={chargeAmount:r.chargeAmount,partsCost:r.partsCost,paymentMethod:r.paymentMethod,deliveredAt:String(r.deliveredAt),delivery};
 }else if(type==='technician_obligation'){
  const r=await one(s.maintenanceEvents);if(r.eventType!=='technician_obligation')fail('المصدر ليس استحقاق فني');let m:any;try{m=JSON.parse(r.metadata);}catch{fail('استحقاق الفني غير موثق');}
  if(m.costTreatment!=='independent'||m.sourceCostRecognized!==true)fail('أجر الفني المشمول بالراتب لا يثبت مصروفاً مستقلاً');date=m.effectiveDate;
  leg('technician.obligation',m.amountIqd,'IQD');evidence={maintenanceType:r.maintenanceType,maintenanceId:r.maintenanceId,metadata:m};
 }else if(type==='payroll_cost'){
  const r=await one(hrPayrollCostEvents);if(r.kind!=='payment')fail('تصحيح تكلفة الراتب بقيد عكس مستقل');date=r.effectiveDate;const c=r.currency;if(c!=='IQD'&&c!=='USD')fail('عملة راتب غير مدعومة');
  const [journal]=await tx.select().from(s.journalEntries).where(scoped(s.journalEntries,storeId,r.journalEntryId)).limit(1);
  const [payroll]=await tx.select().from(s.hrPayroll).where(scoped(s.hrPayroll,storeId,r.payrollId)).limit(1);
  if(!journal||journal.id!==r.journalEntryId||journal.entryType!=='payroll_payment'||journal.referenceId!==r.payrollId||!payroll||payroll.id!==r.payrollId||payroll.journalEntryId!==journal.id||!['cash','bank_transfer'].includes(payroll.paymentMethod))fail('تكلفة الراتب تحتاج قيد صرف وقناة دفع موثقين');
  const gross=minor(r.amount,c),setoff=minor(r.advancesDeducted,c),paid=minor(c==='IQD'?journal.creditAmountIQD:journal.creditAmountUSD,c);
  if(gross!==paid+setoff)fail('تكلفة الراتب لا تطابق الصرف وتسوية السلفة');
  leg('payroll.cost.'+(payroll.paymentMethod==='cash'?'cash':'noncash'),c==='IQD'?journal.creditAmountIQD:journal.creditAmountUSD,c,journal.id);
  leg('payroll.advance_setoff',r.advancesDeducted,c,r.id);
  evidence={payrollId:r.payrollId,paymentEventId:r.paymentEventId,amount:r.amount,currency:c,advancesDeducted:r.advancesDeducted,journalEntryId:r.journalEntryId,paymentMethod:payroll.paymentMethod};
 }else if(type==='inventory_adjustment'||type==='purchase_correction'||type==='purchase_return'){
  const document=await ledgerDocument(tx,storeId,type,id);date=document.date;legs.push(...document.legs);evidence=document.evidence;
 }else{
  const r=await one(s.journalEntries);if(!journalTypes.some(t=>t===r.entryType))fail('مصدر اليومية غير مدعوم: استخدم المستند الأصلي لمنع ازدواج الإيراد أو التحصيل');date=r.entryDate;kind='payment';
  if(r.referenceType==='v2_bank')ledgerPolicyHold('standalone_bank_counterpart','يومية الحساب المستقلة لا تحدد الحساب المقابل؛ لا تفترض نقداً أو إيراداً');
  if(r.entryType==='payroll_payment'){
   const canonical=await tx.select().from(hrPayrollCostEvents).where(and(eq(hrPayrollCostEvents.storeId,storeId),eq(hrPayrollCostEvents.journalEntryId,id),eq(hrPayrollCostEvents.kind,'payment'))).limit(1);
   if(canonical.length)fail('استخدم مصدر payroll_cost الموثق؛ اليومية ليست تكلفة راتب ثانية');
  }
  const incoming=['deposit','advance_repayment','maintenance_deposit','maintenance_part_deposit'].includes(r.entryType);
  for(const c of ['IQD','USD'] as const){const debit=c==='IQD'?r.debitAmountIQD:r.debitAmountUSD,credit=c==='IQD'?r.creditAmountIQD:r.creditAmountUSD;if(minor(incoming?credit:debit,c)!==0n)fail('اتجاه اليومية لا يطابق مستند القبض أو الصرف');leg('journal.'+r.entryType+(incoming?'.debit':'.credit'),incoming?debit:credit,c);}
  evidence={entryType:r.entryType,referenceType:r.referenceType,referenceId:r.referenceId,debitAmountIQD:r.debitAmountIQD,creditAmountIQD:r.creditAmountIQD,debitAmountUSD:r.debitAmountUSD,creditAmountUSD:r.creditAmountUSD};
 }
 if(!legs.length)fail('لا يوجد مبلغ مصدر موجب قابل للترحيل');
 // Later reversal facts are separate sources; never change an original source fingerprint.
 return bindLedgerBankIdentity(tx,storeId,{type,id,date,kind,legs,evidence});
}
export async function ledgerContext(tx:any,storeId:string):Promise<LedgerContext>{
 const chart=await tx.select().from(accounts).where(eq(accounts.storeId,storeId));const periods=await tx.select().from(s.accountingPeriods).where(eq(s.accountingPeriods.storeId,storeId));
 return {storeId,accounts:chart.map((a:any)=>({storeId,id:a.id,currency:a.currency,mappingRef:a.approvalRef,approvalRef:a.approvalRef})),periods:periods.map((p:any)=>({storeId,id:p.id,start:p.periodStart,end:p.periodEnd,status:p.status}))};
}
export async function periodFor(tx:any,storeId:string,date:string){
 await assertAccountingPeriodOpen({storeId,effectiveDate:date,executor:tx});
 const periods=await tx.select().from(s.accountingPeriods).where(and(eq(s.accountingPeriods.storeId,storeId),lte(s.accountingPeriods.periodStart,date),gte(s.accountingPeriods.periodEnd,date)));
 if(periods.length!==1||periods[0].status!=='open')fail('تحتاج فترة واحدة مفتوحة غير متداخلة');return periods[0];
}
/** Posting always uses the current approved mapping. Comparison alone can use
 * a verified, stored bank side when a later mapping points to another account.
 * The counterpart, source amounts and both approved chart rows are rechecked. */
export async function mappedLines(tx:any,storeId:string,source:FinancialSource,entryId:string,verifiedHistory?:readonly {mappingSnapshot:string;sourceRowRef:string}[]){
 const result:any[]=[];
 if(source.reversal){
  const original={id:source.reversal.entryId,storeId,kind:'recognition',effectiveDate:source.date,sourceSnapshot:JSON.stringify(source.evidence.originalSnapshot??{}),sourceType:source.evidence.originalSourceType,sourceId:source.evidence.originalSourceId};
  exactReversal({id:source.id,storeId,effectiveDate:source.date,reason:source.evidence.reason},original,source.reversal.lines.map(({reversesLineId,...l})=>({...l,debitMinor:l.creditMinor,creditMinor:l.debitMinor})));
  return source.reversal.lines.map(l=>({...l,id:uid(storeId),storeId,entryId}));
 }
 for(const leg of source.legs){let m:any;
 if(leg.eventKey==='bank_transfer.internal'){
  if(!leg.debitCode||!leg.creditCode||leg.debitCode.length>64||leg.creditCode.length>64)fail('هوية حسابي التحويل غير موثقة أو تتجاوز سعة رمز الحساب المعتمد');const selected=[];
  for(const code of [leg.debitCode,leg.creditCode]){const found=await tx.select().from(accounts).where(and(eq(accounts.storeId,storeId),eq(accounts.code,code),eq(accounts.currency,leg.currency)));if(found.length!==1||!found[0].approvalRef||found[0].category!=='asset')fail('اعتمد حساب الأستاذ برمز financial_account: ومعرف الحساب المالي الأصلي');selected.push(found[0]);}
  m={eventKey:leg.eventKey,currency:leg.currency,debitAccountId:selected[0].id,creditAccountId:selected[1].id,approvalRef:selected.map(a=>a.approvalRef).join(' / '),debitCode:leg.debitCode,creditCode:leg.creditCode};
 }else{[m]=await tx.select().from(mappings).where(and(eq(mappings.storeId,storeId),eq(mappings.eventKey,leg.eventKey),eq(mappings.currency,leg.currency)));}
 if(!m)fail('اعتمد ربط الحسابات للمصدر '+leg.eventKey+' '+leg.currency);
 if(entryId==='compare' && verifiedHistory && leg.eventKey!=='bank_transfer.internal' &&
    (leg.debitCode?.startsWith('financial_account:') || leg.creditCode?.startsWith('financial_account:'))){
   const pair=verifiedHistory.filter(l=>l.sourceRowRef===leg.sourceRowRef).map(l=>JSON.parse(l.mappingSnapshot))
     .filter(s=>s.eventKey===leg.eventKey&&s.currency===leg.currency);
   const old=pair[0];
   if(pair.length!==2||!old.approvalRef||!m.approvalRef||!old.debitCode||!old.creditCode||
      (!leg.debitCode&&m.debitAccountId!==old.debitAccountId)||(!leg.creditCode&&m.creditAccountId!==old.creditAccountId))
     fail('ربط الحساب المقابل أو اعتماد القيد التاريخي غير متطابق');
   m=old;
 }
 const selected=[];for(const accountId of [m.debitAccountId,m.creditAccountId]){const [a]=await tx.select().from(accounts).where(scoped(accounts,storeId,accountId)).limit(1);if(!a||a.currency!==leg.currency||!a.approvalRef||!m.approvalRef)fail('ربط المصدر يحتاج حساباً معتمداً في المتجر والعملة نفسيهما');selected.push(a);}
  if(verifiedHistory&&entryId==='compare'&&((m.debitCode&&m.debitCode!==selected[0].code)||(m.creditCode&&m.creditCode!==selected[1].code)))fail('رمز الحساب المحفوظ لا يطابق دليل الحسابات');
  if(leg.debitCode&&selected[0].code!==leg.debitCode||leg.creditCode&&selected[1].code!==leg.creditCode)fail('حساب الأستاذ لا يطابق هوية البنك أو المحفظة الأصلية؛ لا تنقل مصدر الدفع إلى حساب آخر');
  if(m.debitAccountId===m.creditAccountId)fail('حسابا القيد يجب أن يكونا مختلفين');assertMappingPolicy(leg.eventKey,selected[0],selected[1]);
  for(const [accountId,debitMinor,creditMinor] of [[m.debitAccountId,leg.amountMinor,'0'],[m.creditAccountId,'0',leg.amountMinor]])result.push({id:uid(storeId),storeId,entryId,accountId,currency:leg.currency,debitMinor,creditMinor,sourceRowRef:leg.sourceRowRef,mappingSnapshot:JSON.stringify({...m,debitCode:selected[0].code,creditCode:selected[1].code})});
 }
 return result;
}
export function assertMappingPolicy(eventKey:string,debit:any,credit:any){
 if(!supportedEventKeys.has(eventKey))fail('مفتاح مصدر غير مدعوم؛ لا يعتمد ربط لا يمكن إسقاطه من مستند');
 const partyPolicy=partyAccountPolicies[eventKey];
 if(partyPolicy){if(debit.control!==partyPolicy.debit||credit.control!==partyPolicy.credit||['cash','bank','wallet'].includes(debit.control)||['cash','bank','wallet'].includes(credit.control)||['revenue','expense','cogs'].includes(debit.category)||['revenue','expense','cogs'].includes(credit.category))fail('تخصيص الطرف والمقاصة يسويان الأصل والالتزام بلا نقد أو إيراد أو مصروف ثان');return;}
 const payment=/^(debt_payment|installment_payment|supplier_payment|delivery_settlement)\./.test(eventKey)||eventKey.startsWith('sale.upfront.')||eventKey.startsWith('journal.');
 if(payment&&(debit.category==='revenue'||credit.category==='revenue'))fail('التحصيل أو التسديد لا يعيد إثبات الإيراد؛ اربط حساب الذمة لا الإيراد');
 const payableDebt=eventKey.startsWith('debt_payment.payable.');
 if(eventKey.endsWith('.cash')||eventKey.startsWith('sale.upfront.cash')){
  if(debit.control!=='cash'&&credit.control!=='cash')fail('القناة النقدية تحتاج حساب نقد صريح');
  const cashOut=payableDebt||eventKey.startsWith('supplier_payment.')||eventKey==='supplier_advance.cash'||eventKey.startsWith('expense.')||eventKey.startsWith('return.')||eventKey.startsWith('payroll.cost.');
  if(cashOut?credit.control!=='cash':debit.control!=='cash')fail('اتجاه النقد لا يطابق قبض أو صرف المصدر');
 }
 if(eventKey.endsWith('.noncash')){
  if(debit.control==='cash'||credit.control==='cash')fail('القناة غير النقدية لا تستخدم حساب القاصة');
  if(!['bank','wallet'].includes(debit.control)&&!['bank','wallet'].includes(credit.control))fail('اختر حساب بنك أو محفظة محدداً للقناة غير النقدية');
  const outgoing=payableDebt||/^(supplier_payment|expense|return|payroll\.cost)\./.test(eventKey);
  if(!['bank','wallet'].includes(outgoing?credit.control:debit.control))fail('اتجاه حساب البنك أو المحفظة لا يطابق قبض أو صرف المصدر');
 }
 if(eventKey==='sale.receivable'&&!(debit.control==='receivable'&&credit.category==='revenue'))fail('بيع الذمة يثبت الذمة مديناً والإيراد دائناً');
 if(payableDebt&&debit.control!=='party_payable')fail('سداد الذمة علينا يخفض التزام الطرف مديناً');
 if(!payableDebt&&/^(debt_payment|installment_payment)\./.test(eventKey)&&credit.control!=='receivable')fail('التحصيل يخفض ذمة العميل ولا يثبت إيراداً');
 if(eventKey==='purchase.obligation'&&!(debit.control==='inventory'&&credit.control==='payable'))fail('الشراء يثبت المخزون وذمة المورد؛ التسديد حدث منفصل');
 const must=(ok:boolean,message:string)=>{if(!ok)fail(message);};
 if(/^sale\.(cash|noncash|delivery)$/.test(eventKey))must(credit.category==='revenue'&&(eventKey!=='sale.delivery'||debit.control==='delivery'),'البيع يثبت إيراداً دائناً وحساب قبض أو توصيل مديناً');
 if(eventKey.startsWith('sale.upfront.'))must(credit.control==='receivable','مقدم البيع يسوي ذمة العميل ولا يعيد الإيراد');
 if(eventKey==='sale.cogs')must(debit.category==='cogs'&&credit.control==='inventory','تكلفة البيع تخفض المخزون التاريخي');
 if(eventKey==='return.cogs')must(debit.control==='inventory'&&credit.category==='cogs','رد تكلفة البيع يعيد المخزون ويخفض التكلفة');
 if(/^return\.(cash|noncash|receivable|delivery)$/.test(eventKey))must(debit.control==='returns'&&(eventKey!=='return.receivable'||credit.control==='receivable')&&(eventKey!=='return.delivery'||credit.control==='delivery'),'مرتجع البيع يخفض الإيراد وذمة أو قناة الفاتورة الأصلية');
 if(eventKey.startsWith('supplier_payment.'))must(debit.control==='payable','تسديد المورد يخفض ذمته مديناً');
 if(eventKey.startsWith('expense.'))must(debit.category==='expense','المصروف مدين وليس أصلاً أو إيراداً');
 if(eventKey==='delivery_settlement.cash')must(debit.control==='cash'&&credit.control==='delivery','قبض الناقل يخفض ذمة التوصيل');
 if(eventKey==='delivery_settlement.fee')must(debit.control==='delivery_expense'&&credit.control==='delivery','رسوم التوصيل تخفض ذمة الناقل ولا الإيراد');
 if(/^maintenance\.(cash|noncash|receivable|deposit_applied)$/.test(eventKey))must(credit.control==='maintenance'&&(eventKey!=='maintenance.receivable'||debit.control==='receivable')&&(eventKey!=='maintenance.deposit_applied'||debit.control==='customer_advance'),'الصيانة تثبت إيراداً واحداً وتخفض العربون عند التطبيق');
 if(eventKey==='maintenance.parts')must(debit.category==='cogs'&&credit.control==='inventory','قطع الصيانة تستهلك المخزون مقابل التكلفة');
 if(eventKey==='technician.obligation')must(debit.control==='technician'&&credit.control==='technician_payable','استحقاق الفني مصروف مستقل مقابل ذمة الفني');
 if(eventKey.startsWith('payroll.cost.'))must(debit.control==='payroll'&&['cash','bank','wallet'].includes(credit.control),'تكلفة الراتب مقابل قناة الصرف المثبتة');
 if(eventKey==='payroll.advance_setoff')must(debit.control==='payroll'&&credit.control==='employee_advance','استقطاع السلفة جزء من تكلفة الراتب وليس صرفاً نقدياً');
 if(eventKey==='inventory_adjustment.increase')must(debit.control==='inventory'&&credit.control==='adjustment','زيادة المخزون مقابل تسوية موثقة');
 if(eventKey==='inventory_adjustment.decrease')must(debit.control==='adjustment'&&credit.control==='inventory','نقص المخزون مصروف تسوية مقابل المخزون');
 if(eventKey==='purchase_correction.increase')must(debit.control==='adjustment'&&credit.control==='payable','تصحيح الشراء يزيد ذمة المورد مقابل تسوية معتمدة لا تكلفة بيع معاد كتابتها');
 if(eventKey==='purchase_correction.decrease')must(debit.control==='payable'&&credit.control==='adjustment','تخفيض الشراء يخفض ذمة المورد مقابل تسوية معتمدة');
 if(/^purchase_return\.(payable|cash|noncash|supplier_credit)$/.test(eventKey))must(credit.control==='purchase_return_clearing'&&debit.control===(eventKey==='purchase_return.payable'?'payable':eventKey==='purchase_return.supplier_credit'?'supplier_advance':eventKey==='purchase_return.cash'?'cash':debit.control)&&debit.category!=='revenue','مرتجع الشراء يسوي ذمة أو استرداد المورد مقابل حساب تسوية مستقل معتمد');
 if(eventKey==='purchase_return.cash')must(debit.control==='cash','استرداد المورد النقدي يزيد القاصة مديناً');
 if(eventKey==='purchase_return.inventory_cost')must(debit.control==='purchase_return_clearing'&&credit.control==='inventory','رد التكلفة التاريخية للمخزون مقابل تسوية المرتجع؛ لا تحويل بين العملات');
 if(eventKey==='journal.deposit.debit')must(debit.control==='cash'&&credit.control!=='cash','الإيداع يزيد النقد مقابل حساب غير نقدي معتمد');
 if(eventKey==='journal.withdrawal.credit')must(credit.control==='cash'&&debit.control!=='cash','السحب يخفض النقد مقابل حساب غير نقدي معتمد');
 if(eventKey==='journal.payroll_payment.credit')must(debit.control==='payroll'&&['cash','bank','wallet'].includes(credit.control),'يومية الراتب التاريخية تثبت تكلفة الاستحقاق مقابل قناة الصرف فقط');
 if(eventKey==='journal.advance_disbursement.credit')must(debit.control==='employee_advance'&&['cash','bank','wallet'].includes(credit.control),'صرف السلفة أصل موظف مقابل قناة صرف');
 if(eventKey==='journal.advance_repayment.debit')must(credit.control==='employee_advance'&&['cash','bank','wallet'].includes(debit.control),'استرداد السلفة يخفض أصل الموظف');
 if(eventKey==='journal.maintenance_technician_payment.credit')must(debit.control==='technician_payable'&&['cash','bank','wallet'].includes(credit.control),'دفع الفني يسوي الذمة ولا يكرر المصروف');
 if(eventKey==='journal.maintenance_deposit.debit')must(credit.control==='customer_advance'&&['cash','bank','wallet'].includes(debit.control),'عربون الصيانة التزام لا إيراد');
 if(eventKey==='journal.maintenance_deposit_refund.credit')must(debit.control==='customer_advance'&&['cash','bank','wallet'].includes(credit.control),'رد العربون يخفض الالتزام');
 if(eventKey==='journal.maintenance_part_deposit.debit')must(['cash','bank','wallet'].includes(debit.control)&&credit.control==='customer_advance','وديعة القطعة تحفظ التزام العميل ولا الإيراد');
 if(eventKey==='journal.maintenance_part_deposit_refund.credit')must(debit.control==='customer_advance'&&['cash','bank','wallet'].includes(credit.control),'رد وديعة القطعة يخفض الالتزام والنقد');
 if(eventKey==='customer_advance.cash')must(debit.control==='cash'&&credit.control==='customer_advance','مقدم العميل التزام لا إيراد');
 if(eventKey==='supplier_advance.cash')must(debit.control==='supplier_advance'&&credit.control==='cash','مقدم المورد أصل لا مصروف ولا تسديد فاتورة');
 if(eventKey==='supplier_advance.allocated')must(debit.control==='payable'&&credit.control==='supplier_advance','تخصيص المورد يخفض السلفة والذمة بلا صرف ثان');
 if(eventKey==='bank_transfer.internal')must(['bank','wallet'].includes(debit.control)&&['bank','wallet'].includes(credit.control),'التحويل الداخلي لا يمس القاصة أو الإيراد أو المصروف');
 if(eventKey==='exchange.cash_in')must(debit.control==='cash'&&credit.control==='sales','فرق الاستبدال المقبوض يزيد النقد والإيراد فقط');
 if(eventKey==='exchange.cash_out')must(debit.control==='returns'&&credit.control==='cash','فرق الاستبدال المردود يخفض الإيراد والنقد');
 if(eventKey==='delivery_settlement.noncash')must(['bank','wallet'].includes(debit.control)&&credit.control==='delivery','قبض الناقل غير النقدي يخفض ذمة التوصيل دون القاصة');
}
export async function saveEntry(tx:any,user:any,params:{id:string;sourceType:string;sourceId:string;date:string;kind:string;source:any;approvalRef:string;reversalOf?:string},newLines:any[]){
 const c=await config(tx,user.storeId);if(params.date<c.cutoverDate)fail('تاريخ المصدر سابق لتاريخ القطع؛ يلزم افتتاح موثق لا ترحيل تلقائي');const period=await periodFor(tx,user.storeId,params.date);
 const candidate=shadowRowsToOffEntry({id:params.id,storeId:user.storeId,kind:(params.kind==='reversal'?'adjustment':params.kind) as LedgerEntry['kind'],effectiveDate:params.date,periodId:period.id,sourceType:params.sourceType,sourceId:params.sourceId,approvalRef:params.approvalRef,basisRef:params.source.basisRef,lines:newLines.map(l=>({id:l.id,accountId:l.accountId,currency:l.currency,debitMinor:l.debitMinor,creditMinor:l.creditMinor,sourceRowRef:l.sourceRowRef}))});
 try{validateLedgerCandidate(candidate,await ledgerContext(tx,user.storeId));}catch(e:any){fail(e.message);}
 await tx.insert(entries).values({id:params.id,storeId:user.storeId,sourceType:params.sourceType,sourceId:params.sourceId,sourceFingerprint:operationFingerprint(params.source),effectiveDate:params.date,periodId:period.id,kind:params.kind,sourceSnapshot:JSON.stringify(params.source),approvalRef:params.approvalRef,postedBy:user.userId,reversalOf:params.reversalOf});
 await tx.insert(lines).values(newLines);return {id:params.id,mode:'SHADOW' as const,effectiveDate:params.date,lineCount:newLines.length};
}
export function trial(rows:any[],chart:any[],from:string,through:string){
 assertReportRows(rows,chart);
 const totals=new Map<string,{currency:string;debitMinor:bigint;creditMinor:bigint}>();
 const result=chart.map(a=>{let opening=0n,debit=0n,credit=0n;for(const l of rows.filter(l=>l.accountId===a.id)){const d=BigInt(l.debitMinor),c=BigInt(l.creditMinor);if(l.effectiveDate<from)opening+=d-c;else if(l.effectiveDate<=through){debit+=d;credit+=c;}}
  const closing=opening+debit-credit;const t=totals.get(a.currency)??{currency:a.currency,debitMinor:0n,creditMinor:0n};t.debitMinor+=closing>0n?closing:0n;t.creditMinor+=closing<0n?-closing:0n;totals.set(a.currency,t);
  return {accountId:a.id,code:a.code,name:a.name,category:a.category,control:a.control,currency:a.currency,openingMinor:String(opening),debitMinor:String(debit),creditMinor:String(credit),closingMinor:String(closing)};
 });
 return {mode:'SHADOW' as const,from,through,rows:result,totals:[...totals.values()].map(t=>({...t,debitMinor:String(t.debitMinor),creditMinor:String(t.creditMinor),differenceMinor:String(t.debitMinor-t.creditMinor)}))};
}
export async function reportRows(tx:any,storeId:string,through:string){
 return tx.select({id:lines.id,entryId:lines.entryId,accountId:lines.accountId,currency:lines.currency,debitMinor:lines.debitMinor,creditMinor:lines.creditMinor,effectiveDate:entries.effectiveDate,sourceType:entries.sourceType,sourceId:entries.sourceId,kind:entries.kind,reversalOf:entries.reversalOf}).from(lines).innerJoin(entries,and(eq(lines.entryId,entries.id),eq(lines.storeId,entries.storeId))).where(and(eq(lines.storeId,storeId),lte(entries.effectiveDate,through))).orderBy(entries.effectiveDate,entries.id,lines.id);
}
export async function sourceList(tx:any,storeId:string,from:string,through:string,type:SourceType):Promise<Array<{id:string;date:string}>>{
 let table:any,dateCol:any,extra:any;
 if(v5SourceTypes.some(t=>t===type))return v5SourceList(tx,storeId,from,through,type as typeof v5SourceTypes[number]);
 if(v4SourceTypes.some(t=>t===type))return v4SourceList(tx,storeId,from,through,type as typeof v4SourceTypes[number]);
 if(type==='inventory_adjustment'||type==='purchase_correction'||type==='purchase_return')return ledgerDocumentList(tx,storeId,from,through,type);
 if(type==='technician_obligation'){
  const candidates=await tx.select().from(s.maintenanceEvents).where(and(eq(s.maintenanceEvents.storeId,storeId),eq(s.maintenanceEvents.eventType,'technician_obligation'))).limit(501);if(candidates.length>500)fail('استحقاقات الفني تحتاج نطاقاً أصغر أو قارئاً مرقماً قبل المقارنة');
  return candidates.map((r:any)=>{let m:any;try{m=JSON.parse(r.metadata);}catch{fail('بيانات استحقاق غير صالحة');}return {id:r.id,date:m.effectiveDate,costTreatment:m.costTreatment};}).filter((r:any)=>r.costTreatment==='independent'&&r.date>=from&&r.date<=through);
 }
 if(type==='payroll_cost')return tx.select({id:hrPayrollCostEvents.id,date:hrPayrollCostEvents.effectiveDate}).from(hrPayrollCostEvents).where(and(eq(hrPayrollCostEvents.storeId,storeId),eq(hrPayrollCostEvents.kind,'payment'),gte(hrPayrollCostEvents.effectiveDate,from),lte(hrPayrollCostEvents.effectiveDate,through))).limit(501);
 if(type==='debt_payment'||type==='installment_payment'){
  table=type==='debt_payment'?s.debtPayments:s.installmentPayments;const parent=type==='debt_payment'?s.debts:s.installments,foreign=type==='debt_payment'?table.debtId:table.installmentId;
  const payments=await tx.select({id:table.id,date:table.paymentDate,paymentMethod:table.paymentMethod,notes:table.notes,amount:table.amount,...(type==='debt_payment'?{debtId:s.debtPayments.debtId}:{installmentId:s.installmentPayments.installmentId})}).from(table).innerJoin(parent,eq(parent.id,foreign)).where(and(eq(parent.storeId,storeId),gte(table.paymentDate,from),lte(table.paymentDate,through))).limit(501);
  if(payments.length>500)fail('ضيّق نطاق المصادر؛ لا اقتطاع للمصالحة');const result=[];for(const p of payments){if(String(p.notes??'').startsWith('عكس مرتجع ')&&await canonicalReturnReceipt(tx,storeId,p,type))continue;if(p.paymentMethod!=='party_allocation'||!await canonicalPartyAlias(tx,storeId,p.id,p.date,type==='debt_payment'?'debt':'installment'))result.push({id:p.id,date:p.date});}return result;
 }
 const spec:any={sale:[s.sales,s.sales.saleDate,eq(s.sales.status,'posted')],purchase:[s.supplierPurchases,s.supplierPurchases.purchaseDate],supplier_payment:[s.supplierPayments,s.supplierPayments.paymentDate],expense:[s.expenses,s.expenses.expenseDate],delivery_settlement:[s.deliveryTransactions,s.deliveryTransactions.transactionDate,eq(s.deliveryTransactions.transactionType,'settlement')],return:[s.returns,s.returns.returnDate,eq(s.returns.status,'completed')],maintenance:[s.externalMaintenance,s.externalMaintenance.deliveredAt,eq(s.externalMaintenance.status,'delivered')],journal_event:[s.journalEntries,s.journalEntries.entryDate]};
 // A void never erases its original recognition from a dated reconciliation.
 // Historical voided sources without immutable basis remain explicit review.
 if(type==='sale')spec.sale=[s.sales,s.sales.saleDate];
 if(type==='return')spec.return=[s.returns,s.returns.returnDate,or(eq(s.returns.status,'completed'),eq(s.returns.status,'reversed'))];
 [table,dateCol,extra]=spec[type];const window=type==='maintenance'?and(gte(dateCol,businessDayStartUtc(from)),lt(dateCol,businessDayEndUtcExclusive(through))):and(gte(dateCol,from),lte(dateCol,through));
 const all=await tx.select().from(table).where(and(eq(table.storeId,storeId),window,extra)).orderBy(dateCol,table.id).limit(501);
 if(all.length>500)fail('ضيّق نطاق المصادر؛ لا يجوز اقتطاع نتائج المصالحة');
 const canonical=type==='journal_event'?await tx.select().from(hrPayrollCostEvents).where(and(eq(hrPayrollCostEvents.storeId,storeId),eq(hrPayrollCostEvents.kind,'payment'),gte(hrPayrollCostEvents.effectiveDate,from),lte(hrPayrollCostEvents.effectiveDate,through))).limit(501):[];
 if(canonical.length>500)fail('ضيّق نطاق الرواتب؛ لا اقتطاع للمصالحة');
 const aliases=new Set<string>();for(const r of all){if(type==='supplier_payment'&&r.paymentMethod==='party_allocation'&&await canonicalPartyAlias(tx,storeId,r.id,r.paymentDate,'supplier')||type==='delivery_settlement'&&!r.journalEntryId&&r.reference&&await canonicalPartyAlias(tx,storeId,r.id,r.transactionDate,'delivery'))aliases.add(r.id);}
 return all.filter((r:any)=>!aliases.has(r.id)&&(type!=='journal_event'||r.referenceType!=='v2_bank'&&journalTypes.some(t=>t===r.entryType)&&!(r.entryType==='payroll_payment'&&canonical.some((p:any)=>p.journalEntryId===r.id)))).map((r:any)=>({id:r.id,date:type==='maintenance'?businessDate(new Date(r.deliveredAt)):r[dateCol===table.saleDate?'saleDate':dateCol===table.purchaseDate?'purchaseDate':dateCol===table.expenseDate?'expenseDate':dateCol===table.returnDate?'returnDate':dateCol===table.entryDate?'entryDate':dateCol===table.transactionDate?'transactionDate':'paymentDate']}));
}
