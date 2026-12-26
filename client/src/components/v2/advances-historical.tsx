import React, { useEffect, useRef, useState } from 'react';
import { trpc } from '@/lib/trpc';
import { businessDate } from '@shared/businessDate';
import type { inferRouterOutputs } from '@trpc/server';
import type { AppRouter } from '../../../../server/routers';

type Statement=inferRouterOutputs<AppRouter>['v2advances']['statement'];
type Pending={kind:'reviewHistoricalPayment'|'reverseHistoricalReview';input:Record<string,unknown>};
function readPending(key:string):Pending|null {
  try{const raw=localStorage.getItem(key);if(raw===null)return null;const p=JSON.parse(raw);if(!['reviewHistoricalPayment','reverseHistoricalReview'].includes(p?.kind)||typeof p.input?.requestId!=='string'||typeof p.input?.supplierId!=='string'||p.input.approved!==true)throw Error('invalid');return p;}
  catch{return {kind:'reviewHistoricalPayment',input:{invalid:true}};}
}
export default function AdvancesHistorical({data,canWrite,blocked,onPending,onCommitted}:{data:Statement;canWrite:boolean;blocked:boolean;onPending:(pending:boolean)=>void;onCommitted:()=>Promise<unknown>}){
  const scope=JSON.stringify([sessionStorage.getItem('currentStoreId'),sessionStorage.getItem('authOpenId')]);
  const initialScope=useRef(scope),key=`xm-v4-advances-review:${scope}:${data.supplier.id}`;
  const [pending,setPending]=useState<Pending|null>(()=>readPending(key)),pendingRef=useRef(pending),inFlight=useRef(false);
  const [paymentId,setPaymentId]=useState(''),[targets,setTargets]=useState<Record<string,string>>({}),[documents,setDocuments]=useState<Record<string,string>>({});
  const [date,setDate]=useState(businessDate()),[reason,setReason]=useState(''),[approved,setApproved]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
  const review=trpc.v2advances.reviewHistoricalPayment.useMutation(),reverse=trpc.v2advances.reverseHistoricalReview.useMutation();
  useEffect(()=>{onPending(!!pending);},[pending,onPending]);
  const payment=data.unassignedPayments.find(p=>p.id===paymentId);
  async function send(p:Pending){
    if(!canWrite||blocked||busy||inFlight.current||p.input.invalid||initialScope.current!==scope)return;
    inFlight.current=true;setBusy(true);
    try{
      const result=await (p.kind==='reviewHistoricalPayment'?review:reverse).mutateAsync(p.input as never);
      pendingRef.current=null;setPending(null);setApproved(false);setTargets({});setDocuments({});
      setMessage(`اعتمدت مراجعة المصدر ${result.id} بلا نقد أو تغيير الذمة.`);
      try{localStorage.removeItem(key);}catch{setMessage(`اعتمدت مراجعة المصدر ${result.id}؛ تعذر تنظيف الطلب المحلي. احتفظ بالمفتاح نفسه.`);}
      try{await onCommitted();}catch{setMessage(`اعتمدت مراجعة المصدر ${result.id}؛ تعذر تحديث العرض. حدّث الكشف فقط ولا تنشئ طلباً بديلاً.`);}
    }catch(e){setMessage(`المراجعة مرفوضة أو نتيجتها غير محسومة: ${e instanceof Error?e.message:'راجع الدليل'}. احتفظنا بالطلب الأصلي دون إعادة تلقائية.`);}
    finally{inFlight.current=false;setBusy(false);}
  }
  async function save(kind:Pending['kind'],extra:Record<string,unknown>){
    if(!approved||pendingRef.current||inFlight.current||!canWrite||blocked||initialScope.current!==scope)return;
    const p:Pending={kind,input:{supplierId:data.supplier.id,requestId:crypto.randomUUID(),effectiveDate:date,reason,approved:true,...extra}};
    try{localStorage.setItem(key,JSON.stringify(p));pendingRef.current=p;setPending(p);}catch{setMessage('تعذر حفظ هوية المراجعة؛ لم يحدث أي ترحيل.');return;}
    await send(p);
  }
  return <section aria-label="مراجعة الدفعات التاريخية" className="space-y-3 rounded border p-3">
    <h3>مراجعة الدفعات التاريخية غير المنسوبة</h3>
    <p>هذه الدفعة خفضت الذمة مسبقاً؛ المراجعة تربط كامل مبلغها بفواتير مختارة فقط، ولا تنشئ سلفة أو دفعة أو قيداً نقدياً جديداً. لا توزيع تلقائياً بالاسم أو الهاتف أو التاريخ. نقص دليل القاصة أو القيد يبقي الدفعة معلقة. مرجع المستند أدناه إقرار بالمراجعة وليس بديلاً عن دليل المصدر.</p>
    <ul>{data.unassignedPayments.map(p=><li key={p.id}>{p.paymentDate} — دفعة {p.id} — {p.amount} {p.currency} — مرجع {p.source.reference??'غير متوفر'} — قاصة {p.source.cashTransactionId??'لا يوجد'} — قيد {p.source.journalEntryId??'لا يوجد'}</li>)}</ul>
    <h4>سجل المراجعات والعكوس</h4><ul>{data.historicalReviews.map(r=><li key={r.id}>{r.effectiveDate} — مراجعة {r.id} — دفعة أصلية {r.fundId} — {r.amount} {r.currency} — {r.review.reason} {r.reversed?'(مراجعة معكوسة)':''}{r.paymentReversed?' (دفعة أصلية معكوسة)':''}<ul>{r.review.targets.map(t=><li key={t.purchaseId}>فاتورة {t.purchaseId}: {t.amount} — مستند {t.documentReference}</li>)}</ul>{canWrite&&!r.currentReversed&&!r.currentPaymentReversed&&<button type="button" disabled={!approved||!!pending||busy||blocked||reason.trim().length<3} onClick={()=>void save('reverseHistoricalReview',{paymentId:r.fundId,eventId:r.id})}>عكس مراجعة {r.id} فقط</button>}</li>)}</ul>
    {pending&&<aside role="alert"><p>طلب مراجعة محفوظ: {String(pending.input.requestId??'بيانات تخزين غير صالحة')}. لا تعكس الدفعة الأصلية لإعادة المراجعة.</p><button type="button" disabled={!canWrite||busy||blocked||!!pending.input.invalid} onClick={()=>void send(pending)}>إعادة طلب المراجعة الأصلي بنفس المفتاح</button></aside>}
    {canWrite&&<form onSubmit={e=>{e.preventDefault();if(!payment)return;void save('reviewHistoricalPayment',{paymentId:payment.id,expectedSource:payment.source,targets:Object.entries(targets).filter(([,amount])=>amount.trim()).map(([purchaseId,amount])=>({purchaseId,amount,expectedRemaining:data.invoices.find(i=>i.purchaseId===purchaseId)?.remaining,documentReference:documents[purchaseId]??''}))});}}><fieldset disabled={blocked||!!pending||busy}>
      <label>الدفعة الأصلية للمراجعة <select required aria-label="الدفعة التاريخية" value={paymentId} onChange={e=>{setPaymentId(e.target.value);setTargets({});setDocuments({});setApproved(false);}}><option value="">اختر الدفعة الأصلية</option>{data.unassignedPayments.map(p=><option key={p.id} value={p.id}>{p.id} — {p.amount} {p.currency}</option>)}</select></label>
      <label>تاريخ المراجعة <input required aria-label="تاريخ المراجعة" type="date" min={payment?.paymentDate} max={businessDate()} value={date} onChange={e=>{setDate(e.target.value);setApproved(false);}}/></label>
      {payment&&data.invoices.filter(i=>i.currency===payment.currency).map(i=><div key={i.purchaseId}><label>{i.name} — {i.purchaseId} — متبقٍ {i.remaining}: <input aria-label={`مراجعة مبلغ ${i.purchaseId}`} inputMode="decimal" value={targets[i.purchaseId]??''} onChange={e=>{setTargets({...targets,[i.purchaseId]:e.target.value});setApproved(false);}}/></label><label>مرجع المستند الذي تمت مراجعته <input aria-label={`مراجعة مستند ${i.purchaseId}`} required={!!targets[i.purchaseId]?.trim()} minLength={3} maxLength={128} value={documents[i.purchaseId]??''} onChange={e=>{setDocuments({...documents,[i.purchaseId]:e.target.value});setApproved(false);}}/></label></div>)}
      <label>سبب المراجعة أو عكسها <input required aria-label="سبب المراجعة" minLength={3} maxLength={500} value={reason} onChange={e=>{setReason(e.target.value);setApproved(false);}}/></label>
      <label><input type="checkbox" checked={approved} onChange={e=>setApproved(e.target.checked)}/> راجعت المصدر الحقيقي وكامل المبلغ وكل فاتورة؛ لا أعتمد ربطاً بالتخمين</label>
      <button type="submit" disabled={!approved||!payment}>اعتماد ربط الدفعة الأصلية بلا نقد</button>
    </fieldset></form>}
    {message&&<p role="status">{message}</p>}
  </section>;
}
