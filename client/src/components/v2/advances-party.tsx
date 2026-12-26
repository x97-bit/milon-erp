import React from 'react';
import { trpc } from '@/lib/trpc';

export type PartyAdvanceSelection={partyId:string;partyAdvanceId:string;sourceLedger:'legacy'|'v2';expectedRemaining:string;currency:'IQD'|'USD';voucherId:string};
export default function AdvancesPartyPicker({supplierId,effectiveDate,value,onChange}:{supplierId:string;effectiveDate:string;value:PartyAdvanceSelection|null;onChange:(value:PartyAdvanceSelection|null)=>void}){
  const sources=trpc.v2advances.partySources.useQuery({supplierId,effectiveDate},{enabled:!!supplierId});
  const rows=sources.data?.items??[];
  const key=(row:{sourceLedger:string;partyAdvanceId:string})=>`${row.sourceLedger}:${row.partyAdvanceId}`;
  const selected=value?rows.find(row=>key(row)===key(value)):undefined;
  const fresh=!!selected&&selected.remaining===value?.expectedRemaining;
  return <div className="space-y-2" aria-label="مصدر سلفة الطرف">
    <p>ينقل المتبقي المثبت فقط إلى سلف المورد. السند والقاصة والقيد الأصلي باقية؛ لا يُصرف نقد جديد. الرد والتخصيص بعد النقل من هذه الشاشة فقط.</p>
    <button type="button" onClick={()=>{onChange(null);void sources.refetch();}}>تحديث مصادر سلف الطرف</button>
    {sources.error&&<p role="alert">{sources.error.message}</p>}
    <label>سند سلفة الطرف <select required value={value?key(value):''} disabled={sources.isFetching} onChange={e=>{const row=rows.find(row=>key(row)===e.target.value);onChange(row?{partyId:row.partyId,partyAdvanceId:row.partyAdvanceId,sourceLedger:row.sourceLedger,expectedRemaining:row.remaining,currency:row.currency,voucherId:row.voucherId}:null);}}>
      <option value="">اختر سنداً مثبتاً للمورد</option>
      {rows.map(row=><option key={key(row)} value={key(row)}>{row.sourceLedger==='v2'?'طرف V2':'طرف سابق'} — {row.voucherId} — {row.currency} — متاح {row.remaining}</option>)}
    </select></label>
    {!sources.isFetching&&!sources.error&&!rows.length&&<p>لا توجد سلفة طرف مؤهلة للنقل. يجب إثبات رابط المورد وتفعيل مصدر الطرف على الخادم أولاً.</p>}
    {!!sources.data?.ineligibleCount&&<p role="alert">استُبعدت {sources.data.ineligibleCount} سلفة لعدم تطابق الدليل أو نفاد المتبقي؛ لا تعتمدها يدوياً.</p>}
    {sources.data?.hasMore&&<p role="alert">قائمة المصادر محدودة؛ لا تدعي اكتمال جميع السلف.</p>}
    {value&&(!fresh?<p role="alert">تغير المصدر أو المتبقي؛ حدّث المعاينة وأعد الاختيار قبل الاعتماد.</p>:<p>العملة {selected.currency}، المتبقي {selected.remaining}؛ سند {selected.voucherId}؛ حركة أصلية {selected.cashTransactionId}؛ قيد أصلي {selected.journalEntryId}.</p>)}
  </div>;
}
