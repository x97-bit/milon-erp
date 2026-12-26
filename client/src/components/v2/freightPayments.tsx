import React, {useRef, useState} from 'react';
import {trpc} from '@/lib/trpc';
import type {FreightAccess} from './freight';

type Document={id:string;kind:string;currency:string;sourceRef:string;reversed?:boolean;result:any};
export default function FreightPayments({access,currency,documents,onComplete,blocked=false}:{access:FreightAccess;currency:'IQD'|'USD';documents:Document[];onComplete:()=>Promise<void>;blocked?:boolean}) {
  const [documentId,setDocumentId]=useState(''),[partyId,setPartyId]=useState(''),[amount,setAmount]=useState(''),[channel,setChannel]=useState<'cash'|'bank_transfer'>('cash'),[accountId,setAccountId]=useState(''),[date,setDate]=useState(''),[reference,setReference]=useState(''),[reason,setReason]=useState(''),[message,setMessage]=useState(''),[pending,setPending]=useState(false);
  const request=useRef<{kind:'settle'|'reverse';payload:any}|null>(null),inFlight=useRef(false);
  const settle=trpc.v2freight.settle.useMutation(),reverse=trpc.v2freight.reverseSettlement.useMutation();
  const busy=blocked||pending||settle.isPending||reverse.isPending;
  const source=documents.find(d=>d.id===documentId&&d.kind==='post'&&!d.reversed&&d.currency===currency);
  const parties=source?.result?.liabilities?.filter((p:any)=>BigInt(p.amountUnits)>0n)??[];
  async function execute(kind:'settle'|'reverse',id?:string){
    if(!access.canView||!access.canManage||blocked||inFlight.current)return;
    if(request.current&&(request.current.kind!==kind||(kind==='reverse'&&request.current.payload.id!==id)))return;
    if(!request.current){
      if(!date||!reference||reason.trim().length<5){setMessage('أدخل التاريخ ومرجعاً فريداً وسبباً موثقاً');return;}
      if(kind==='settle'&&(!source||!parties.some((p:any)=>p.partyId===partyId)||!amount||(channel==='bank_transfer'&&!accountId))){setMessage('اختر المستند والطرف والمبلغ وحساب السداد البنكي عند الحاجة');return;}
      request.current={kind,payload:{optIn:true,requestId:crypto.randomUUID(),effectiveDate:date,reference,reason,...(kind==='settle'?{documentId,partyId,amount,channel,...(channel==='bank_transfer'?{accountId}:{})}:{id})}};
      setPending(true);
    }
    inFlight.current=true;setMessage('');
    try{
      const r=request.current.kind==='settle'?await settle.mutateAsync(request.current.payload):await reverse.mutateAsync(request.current.payload);
      request.current=null;setPending(false);setMessage(`تم اعتماد ${kind==='settle'?'السداد':'عكس السداد'} ${r.id}`);
      try{await onComplete();}catch{setMessage(`تم اعتماد المستند ${r.id}. فشل تحديث العرض؛ لا تعد السداد.`);}
    }catch(e:any){setMessage(`${e.message} — احتُفظ بنفس هوية الطلب والبيانات؛ أعد المحاولة فقط.`);}finally{inFlight.current=false;}
  }
  if(!access.canView||!access.canManage)return <p role="status">يلزم تفويض إدارة المشتريات والمحاسبة لسداد المطالبة.</p>;
  return <section aria-label="سداد تكلفة الوصول" className="space-y-3 rounded border p-3" dir="rtl">
    <p>لا يدفع هذا الإجراء سعر البضاعة أو خصماً سالباً؛ يسدد فقط المكون الموثق بهذا المستند، دون إنشاء مصروف أو تعديل تكلفة المخزون. كل حساب غير نقدي يجب أن يكون مفعلاً وموثقاً بعملة المطالبة.</p>
    <fieldset disabled={busy} className="grid gap-2 sm:grid-cols-2">
      <label>مستند المطالبة<select value={documentId} onChange={e=>{setDocumentId(e.target.value);setPartyId('');}}><option value="">اختر مستنداً فعالاً</option>{documents.filter(d=>d.kind==='post'&&!d.reversed&&d.currency===currency).map(d=><option key={d.id} value={d.id}>{d.sourceRef} ({d.id})</option>)}</select></label>
      <label>الطرف صاحب المطالبة<select value={partyId} onChange={e=>setPartyId(e.target.value)}><option value="">اختر الطرف</option>{parties.map((p:any)=><option key={p.partyId} value={p.partyId}>{p.partyName} ({p.partyId})</option>)}</select></label>
      <label>مبلغ السداد ({currency})<input value={amount} onChange={e=>setAmount(e.target.value)} /></label>
      <label>قناة السداد<select value={channel} onChange={e=>setChannel(e.target.value as typeof channel)}><option value="cash">نقد من القاصة</option><option value="bank_transfer">حساب بنك/بطاقة/محفظة موثق (غير نقدي)</option></select></label>
      {channel==='bank_transfer'&&<label>مرجع الحساب الموثق<input value={accountId} onChange={e=>setAccountId(e.target.value)} /></label>}
      <label>تاريخ السداد أو عكسه<input type="date" value={date} onChange={e=>setDate(e.target.value)} /></label>
      <label>مرجع السداد أو العكس (فريد)<input value={reference} onChange={e=>setReference(e.target.value)} /></label>
      <label>سبب السداد أو عكسه<input value={reason} onChange={e=>setReason(e.target.value)} /></label>
    </fieldset>
    <button type="button" className="rounded border p-2" disabled={blocked||settle.isPending||reverse.isPending||(pending&&request.current?.kind!=='settle')} onClick={()=>execute('settle')}>{pending&&request.current?.kind==='settle'?'إعادة محاولة السداد بنفس الهوية':'اعتماد سداد المطالبة'}</button>
    <h4>السداد وعكسه من المصدر الأصلي</h4>
    {documents.filter(d=>d.kind==='settlement'&&d.currency===currency).map(d=><div key={d.id} className="flex gap-2"><span>{d.sourceRef} — {d.result?.partyName} — {d.reversed?'معكوس':'سداد فعال'}</span>{!d.reversed&&<button type="button" disabled={blocked||settle.isPending||reverse.isPending||(pending&&(request.current?.kind!=='reverse'||request.current.payload.id!==d.id))} onClick={()=>execute('reverse',d.id)}>{pending&&request.current?.payload.id===d.id?'إعادة محاولة عكس السداد بنفس الهوية':'عكس السداد '+d.id}</button>}</div>)}
    <p>اعكس السداد أولاً قبل عكس تكلفة الوصول. لا تُحذف حركة النقد أو الحساب ولا تسوَّى ذمة الطرف بمستند آخر.</p>
    {message&&<p role="status">{message}</p>}
  </section>;
}
