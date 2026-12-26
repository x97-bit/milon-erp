import React, { useEffect, useRef, useState } from 'react';
import { trpc } from '@/lib/trpc';
import { businessDate } from '@shared/businessDate';

/** No requests until the form explicitly enables this optional capability. */
export function BankAccountSelect({enabled,value,onChange,currency,disabled=false}:{enabled:boolean;value:string;onChange:(id:string)=>void;currency:'IQD'|'USD';disabled?:boolean}) {
 const accounts=trpc.v2bank.list.useQuery(undefined,{enabled,retry:false});
 const choices=enabled&&!accounts.error?accounts.data?.filter(a=>a.currency===currency)??[]:[];
 const selected=choices.some(a=>a.id===value)?value:'';
 useEffect(()=>{if(enabled&&!disabled&&!accounts.isLoading&&value&&(!selected||accounts.error))onChange('');},[enabled,disabled,accounts.isLoading,accounts.error,value,selected,onChange]);
 return <label>الحساب المالي غير النقدي<select aria-label="الحساب المالي غير النقدي" disabled={!enabled||disabled||accounts.isLoading||!!accounts.error} value={selected} onChange={e=>{if(!enabled||disabled||accounts.error)return;const id=e.target.value;if(!id||choices.some(a=>a.id===id))onChange(id);}} className="w-full rounded border bg-background p-2"><option value="">اختر حساباً بعملة المستند</option>{choices.map(a=><option key={a.id} value={a.id}>{a.name} — {a.balance} {a.currency}</option>)}</select>{accounts.error&&<span role="alert">{accounts.error.message}</span>}</label>;
}

export default function BankSourcePanel({accountId,from=businessDate(),to=businessDate(),onLinked,onLockChange}:{accountId:string;from?:string;to?:string;onLinked?:()=>Promise<unknown>|unknown;onLockChange?:(locked:boolean)=>void}) {
 const [enabled,setEnabled]=useState(false),[journalEntryId,setJournalEntryId]=useState(''),[reference,setReference]=useState(''),[reason,setReason]=useState(''),[confirmed,setConfirmed]=useState(false),[pending,setPending]=useState<any>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[receipt,setReceipt]=useState<any>(null);
 const sending=useRef(false),candidates=trpc.v2bank.sourceCandidates.useQuery({accountId,from,to},{enabled:enabled&&!!accountId&&from<=to,retry:false}),link=trpc.v2bank.linkSource.useMutation();
 const locked=busy||!!pending;
 useEffect(()=>{onLockChange?.(locked);},[locked,onLockChange]);
 async function send(payload:any){
  if(!enabled||sending.current)return;sending.current=true;setBusy(true);setError('');setPending(payload);
  try{const result=await link.mutateAsync(payload);setReceipt(result);setPending(null);setConfirmed(false);try{await candidates.refetch();await onLinked?.();}catch{setError('تم حفظ الربط؛ تعذر تحديث العرض. حدّث الكشف ولا تعِد الترحيل.');}}
  catch(e){const code=(e as {data?:{code?:string}})?.data?.code;setError(e instanceof Error?e.message:'تعذر تأكيد الربط؛ أعد محاولة الطلب نفسه.');if(code&&['BAD_REQUEST','FORBIDDEN','NOT_FOUND'].includes(code)){setPending(null);setConfirmed(false);}}
  finally{sending.current=false;setBusy(false);}
 }
 function submit(){if(!confirmed||locked||!enabled||!accountId||!journalEntryId)return;void send({accountId,journalEntryId,reference,reason,requestId:crypto.randomUUID(),confirmed:true});}
 return <section dir="rtl" aria-label="ربط المستند غير النقدي بالحساب" className="space-y-2 rounded border p-3">
  <h3>ربط مستند فعلي بالحساب المختار</h3><p>يضيف هذا المسار حركة حساب لليومية الأصلية فقط، دون دفع جديد أو يومية ثانية أو مساس بالقاصة. الأفضل أن يحفظ النموذج الأصلي الربط داخل معاملته. لا تستخدم رداً مستقلاً بدلاً من رد فاتورة أو صيانة. عكس المستند يتم من مساره الأصلي ويربط بالحساب الأصلي.</p>
  <label><input type="checkbox" checked={enabled} disabled={locked} onChange={e=>setEnabled(e.target.checked)}/>تفعيل اختيار اليومية غير النقدية لهذا الربط</label>
  {enabled&&<>{candidates.error&&<p role="alert">{candidates.error.message}</p>}<fieldset disabled={locked} className="space-y-2">
   <label>يومية المستند<select aria-label="يومية المستند" className="w-full rounded border p-2 bg-background" value={journalEntryId} onChange={e=>setJournalEntryId(e.target.value)}><option value="">اختر يومية غير مربوطة</option>{candidates.data?.rows.map(j=><option key={j.journalEntryId} value={j.journalEntryId}>{j.effectiveDate} — {j.entryType} — {j.signedAmount} {j.currency} — {j.sourceId}</option>)}</select></label>
   <p>يعرض آخر {candidates.data?.limit??200} يومية في النطاق فقط. لا يعني غياب مصدر أنه نقدي أو أنه تمت مطابقته.</p>
   <label>معرف اليومية الموثق<input aria-label="معرف اليومية الموثق" className="w-full rounded border p-2" value={journalEntryId} onChange={e=>setJournalEntryId(e.target.value)}/></label>
   <label>مرجع الربط<input aria-label="مرجع الربط" className="w-full rounded border p-2" value={reference} onChange={e=>setReference(e.target.value)}/></label><label>سبب الربط<input aria-label="سبب الربط" className="w-full rounded border p-2" value={reason} onChange={e=>setReason(e.target.value)}/></label>
   <label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>أؤكد الحساب والمستند وعدم تكرار الدفع</label><button type="button" disabled={locked||!confirmed||!accountId||!journalEntryId||reference.trim().length<3||reason.trim().length<5} onClick={submit}>حفظ الربط فقط</button>
  </fieldset>{pending&&<p role="status">طلب الربط محفوظ: {pending.requestId} <button type="button" disabled={busy} onClick={()=>void send(pending)}>إعادة محاولة الربط نفسه</button></p>}{error&&<p role="alert">{error}</p>}{receipt&&<pre dir="ltr" aria-label="إيصال الربط">{JSON.stringify(receipt,null,2)}</pre>}</>}
 </section>;
}
