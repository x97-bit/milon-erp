import React from 'react';
import { Button } from '@/components/ui/button';
import { BankDocumentControl } from './bankDocument';
import { BANK_PAYMENT_METHODS } from '@shared/v4bankSelection';
import { refundAllocations, type RefundAllocations } from '@shared/refundAllocation';

export type RefundDraft = (RefundAllocations[number] & {key:string})[];
export const allocationPayload = (draft: RefundDraft) => draft.map(({key, ...part})=>part);
export function allocationInvalid(draft: RefundDraft, expected?:number) {
  return draft.length>0 && (!refundAllocations.safeParse(allocationPayload(draft)).success ||
    (expected!==undefined && draft.reduce((sum,r)=>sum+r.amountIQD,0)!==expected));
}
const names = {cash:'نقداً',transfer:'تحويل',bank_transfer:'تحويل مصرفي',card:'بطاقة',electronic:'إلكتروني',zain_cash:'زين كاش',fastpay:'فاست باي',asia_hawala:'آسيا حوالة'};
export function RefundDistribution({value,onChange,disabled,expected}:{value:RefundDraft;onChange:(rows:RefundDraft)=>void; disabled:boolean; expected?:number}) {
  const change=(key:string,patch:Partial<RefundDraft[number]>)=>onChange(value.map(row=>row.key===key?{...row,...patch}:row));
  if(expected===0 && !value.length) return null;
  return <fieldset disabled={disabled} className="space-y-2 rounded border p-3 text-sm" dir="rtl">
    <legend>توزيع فائض إيصالات الدين أو القسط</legend>
    {expected!==undefined && <p>المبلغ المطلوب توزيعه: <bdi>{expected.toLocaleString('en-US')}</bdi> د.ع</p>}
    {!!value.length && <p>لا تشمل دفعة البيع الأولى. إذا لزم ردّها إلكترونياً، اختر حسابها في الحقل المستقل أعلاه.</p>}
    {value.map((row,i)=><div key={row.key} className="space-y-2 border-t pt-2">
      <label>القناة الأصلية {i+1}<select className="w-full rounded border p-2" value={row.method} onChange={e=>change(row.key,{method:e.target.value as typeof row.method,bank:undefined})}>
        {(['cash',...BANK_PAYMENT_METHODS] as const).map(method=><option key={method} value={method}>{names[method]}</option>)}
      </select></label>
      <label>المبلغ بالدينار<input className="w-full rounded border p-2" inputMode="numeric" dir="ltr" value={row.amountIQD || ''} onChange={e=>{if(/^\d{0,10}$/.test(e.target.value))change(row.key,{amountIQD:Number(e.target.value),bank:undefined});}}/></label>
      {row.method!=='cash' && <BankDocumentControl key={row.method} paymentMethod={row.method} currency="IQD" value={row.bank} onChange={bank=>change(row.key,{bank})} disabled={disabled} enabled required/>}
      <Button type="button" variant="ghost" onClick={()=>onChange(value.filter(r=>r.key!==row.key))}>إزالة الجزء {i+1}</Button>
    </div>)}
    <Button type="button" variant="outline" disabled={disabled || value.length>=16} onClick={()=>onChange([...value,{key:crypto.randomUUID(),method:'cash',amountIQD:0}])}>{value.length?'إضافة جزء':'تحديد توزيع الرد'}</Button>
    {allocationInvalid(value,expected) && <p role="alert">راجع المجموع والحسابات وتأكيد كل قناة دون تكرار.</p>}
  </fieldset>;
}
