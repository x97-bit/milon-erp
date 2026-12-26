import React, { useRef, useState } from 'react';
import { trpc } from '@/lib/trpc';
import { businessDate } from '@shared/businessDate';
import BankSourcePanel from './bankSource';

type Pending = {kind:'createAccount'|'post'|'reverse'|'reconcile'; payload:any};
export default function BankPanel() {
 const [optIn,setOptIn]=useState(false),[accountId,setAccountId]=useState(''),[from,setFrom]=useState(businessDate()),[to,setTo]=useState(businessDate());
 const [name,setName]=useState(''),[kind,setKind]=useState<'bank'|'wallet'|'other'>('bank'),[currency,setCurrency]=useState<'IQD'|'USD'>('IQD'),[opening,setOpening]=useState('0'),[openingReference,setOpeningReference]=useState(''),[policy,setPolicy]=useState<'forbid'|'allow'>('forbid');
 const [opKind,setOpKind]=useState<'deposit'|'withdrawal'|'transfer'|'supplier_payment'|'customer_collection'|'expense'|'refund'>('deposit'),[amount,setAmount]=useState(''),[reference,setReference]=useState(''),[reason,setReason]=useState(''),[effectiveDate,setEffectiveDate]=useState(businessDate()),[target,setTarget]=useState(''),[supplierId,setSupplierId]=useState(''),[debtId,setDebtId]=useState(''),[category,setCategory]=useState('other');
 const [customerProfileId,setCustomerProfileId]=useState('');
 const [statementReference,setStatementReference]=useState(''),[statementOpening,setStatementOpening]=useState('0'),[statementClosing,setStatementClosing]=useState('0'),[lines,setLines]=useState('[]');
 const [confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[result,setResult]=useState<any>(null),[pending,setPending]=useState<Pending|null>(null);
 const [showSources,setShowSources]=useState(false);
 const [sourceLocked,setSourceLocked]=useState(false);
 const inFlight=useRef(false);
 const accounts=trpc.v2bank.list.useQuery(undefined,{enabled:optIn,retry:false});
 const statement=trpc.v2bank.statement.useQuery({accountId,from,to},{enabled:optIn&&!!accountId&&from<=to,retry:false});
 const reviews=trpc.v2bank.reviews.useQuery({accountId},{enabled:optIn&&!!accountId,retry:false});
 const create=trpc.v2bank.createAccount.useMutation(),post=trpc.v2bank.post.useMutation(),reverse=trpc.v2bank.reverse.useMutation(),reconcile=trpc.v2bank.reconcile.useMutation();
 const locked=busy||!!pending||sourceLocked;
 async function send(command:Pending) {
  if(!optIn||inFlight.current)return;
  inFlight.current=true;setBusy(true);setError('');setPending(command);
  try {
   const mutations={createAccount:create,post,reverse,reconcile};
   const value=await mutations[command.kind].mutateAsync(command.payload);
   setResult(value);setPending(null);setConfirmed(false);
   if(command.kind==='createAccount')setAccountId(value.id);
   try{await accounts.refetch();if(accountId&&command.kind!=='createAccount'){await statement.refetch();await reviews.refetch();}}catch{setError('تم حفظ العملية؛ تعذر تحديث العرض فقط. حدّث الكشف ولا تعِد الترحيل.');}
  }catch(e){
   setError(e instanceof Error?e.message:'تعذر تأكيد الإيصال؛ أعد محاولة الطلب المحفوظ نفسه.');
   const code=(e as {data?:{code?:string}})?.data?.code;
   if(code&&['BAD_REQUEST','FORBIDDEN','NOT_FOUND'].includes(code)){setPending(null);setConfirmed(false);}
  }
  finally{inFlight.current=false;setBusy(false);}
 }
 function command(kind:Pending['kind'],payload:any){if(!confirmed||locked||!optIn)return;void send({kind,payload:{...payload,requestId:crypto.randomUUID(),confirmed:true}});}
 function reconcileNow(){try{const parsed=JSON.parse(lines);if(!Array.isArray(parsed))throw Error('يجب أن تكون السطور مصفوفة JSON');command('reconcile',{accountId,from,to,statementReference,openingAmount:statementOpening,closingAmount:statementClosing,lines:parsed});}catch(e){setError(e instanceof Error?e.message:'الكشف غير صالح');}}
 const control='rounded border p-2 bg-background text-foreground w-full';
 return <section dir="rtl" className="space-y-4 rounded border p-4" aria-label="حسابات البنك والمحافظ الداخلية">
  <h2 className="text-xl font-semibold">حسابات البنك والمحافظ — دفتر داخلي تجريبي</h2>
  <p>لا ينفذ هذا القسم تحويلات حقيقية أو اتصالاً بمصرف. الافتتاح رصيد معتمد بمرجع، والحركات غير النقدية لا تغير القاصة. الإيداع والسحب والرد حركات مقابل طرف خارجي غير نقدي؛ لا تستخدمها لنقل نقد القاصة أو لتكرار مصروف أو تحصيل.</p>
  <label className="flex gap-2"><input type="checkbox" checked={optIn} disabled={locked} onChange={e=>setOptIn(e.target.checked)}/>أوافق على استخدام الحسابات المالية الداخلية التجريبية لهذا المتجر</label>
  {!optIn?<p>متوقف: لا تُطلب بيانات ولا تُرسل حركات حتى الموافقة. يتطلب الخادم تفعيلاً مستقلاً لهذا المتجر.</p>:<>
   {accounts.error&&<p role="alert">{accounts.error.message}</p>}
   {pending&&<div role="status" className="border p-3"><p>طلب محفوظ بمرجع {pending.payload.requestId}. لا تنشئ طلباً جديداً عند انقطاع الرد؛ إعادة المحاولة تستخدم المحتوى نفسه.</p><button disabled={busy} className="rounded border p-2" onClick={()=>void send(pending)}>إعادة محاولة الطلب نفسه</button></div>}
   {error&&<p role="alert" className="text-red-700">{error}</p>}
   <fieldset disabled={locked} className="space-y-3"><legend>إنشاء حساب بافتتاح معتمد — اعتماد المالك</legend>
    <div className="grid gap-2 md:grid-cols-3"><label>اسم الحساب<input className={control} value={name} onChange={e=>setName(e.target.value)}/></label><label>نوع الحساب<select className={control} value={kind} onChange={e=>setKind(e.target.value as typeof kind)}><option value="bank">بنك</option><option value="wallet">محفظة إلكترونية</option><option value="other">حساب غير نقدي آخر</option></select></label><label>العملة<select className={control} value={currency} onChange={e=>setCurrency(e.target.value as typeof currency)}><option>IQD</option><option>USD</option></select></label><label>رصيد الافتتاح<input className={control} value={opening} onChange={e=>setOpening(e.target.value)}/></label><label>مرجع اعتماد الافتتاح<input className={control} value={openingReference} onChange={e=>setOpeningReference(e.target.value)}/></label><label>سياسة الرصيد<select className={control} value={policy} onChange={e=>setPolicy(e.target.value as typeof policy)}><option value="forbid">منع الرصيد السالب في كل تاريخ</option><option value="allow">السماح الصريح بالسحب المكشوف</option></select></label></div>
    <button className="rounded border p-2" disabled={locked||!confirmed} onClick={()=>command('createAccount',{name,kind,currency,openingAmount:opening,openingDate:effectiveDate,openingReference,overdraftPolicy:policy})}>اعتماد الحساب</button>
   </fieldset>
   <fieldset disabled={locked} className="space-y-3"><legend>الحساب والحركة</legend>
   <label>الحساب<select className={control} value={accountId} onChange={e=>setAccountId(e.target.value)}><option value="">اختر حساباً</option>{accounts.data?.map(a=><option key={a.id} value={a.id}>{a.name} — {a.balance} {a.currency}</option>)}</select></label>
    <div className="grid gap-2 md:grid-cols-3"><label>نوع الحركة<select className={control} value={opKind} onChange={e=>setOpKind(e.target.value as typeof opKind)}><option value="deposit">إيداع غير نقدي</option><option value="withdrawal">سحب غير نقدي</option><option value="transfer">تحويل بين حسابين بنفس العملة</option><option value="supplier_payment">دفع مستحق مورد فعلي</option><option value="customer_collection">تحصيل دين عميل فعلي</option><option value="expense">مصروف جديد غير نقدي</option><option value="refund">رد مستقل لطرف خارجي</option></select></label><label>المبلغ بعملة الحساب<input className={control} value={amount} onChange={e=>setAmount(e.target.value)}/></label><label>التاريخ الفعال / افتتاح الحساب<input type="date" className={control} value={effectiveDate} onChange={e=>setEffectiveDate(e.target.value)}/></label><label>مرجع فريد<input className={control} value={reference} onChange={e=>setReference(e.target.value)}/></label><label>سبب موثق<input className={control} value={reason} onChange={e=>setReason(e.target.value)}/></label>
     {opKind==='transfer'&&<label>الحساب المستقبل<select className={control} value={target} onChange={e=>setTarget(e.target.value)}><option value="">اختر</option>{accounts.data?.filter(a=>a.id!==accountId&&a.currency===accounts.data?.find(x=>x.id===accountId)?.currency).map(a=><option key={a.id} value={a.id}>{a.name} — {a.currency}</option>)}</select></label>}
     {opKind==='supplier_payment'&&<label>معرف المورد من المستند<input className={control} value={supplierId} onChange={e=>setSupplierId(e.target.value)}/></label>}
     {opKind==='customer_collection'&&<label>معرف حساب دين العميل<input className={control} value={debtId} onChange={e=>setDebtId(e.target.value)}/></label>}
     <label>معرف ملف العميل للتحصيل أو عكسه — فارغ للحساب القديم<input className={control} value={customerProfileId} onChange={e=>setCustomerProfileId(e.target.value)}/></label>
     {opKind==='expense'&&<label>فئة المصروف<input className={control} value={category} onChange={e=>setCategory(e.target.value)}/></label>}
    </div><button className="rounded border p-2" disabled={locked||!confirmed||!accountId} onClick={()=>command('post',{accountId,kind:opKind,amount,effectiveDate,reference,reason,...(opKind==='transfer'?{toAccountId:target}:{}),...(opKind==='supplier_payment'?{supplierId}:{}),...(opKind==='customer_collection'?{debtId,customerProfileId:customerProfileId||null}:{}),...(opKind==='expense'?{category}:{})})}>ترحيل الحركة الداخلية</button>
   </fieldset>
   <fieldset disabled={locked}><legend>كشف الحساب</legend><div className="flex gap-2"><label>من<input type="date" className={control} value={from} onChange={e=>setFrom(e.target.value)}/></label><label>إلى<input type="date" className={control} value={to} onChange={e=>setTo(e.target.value)}/></label></div></fieldset>
   <label className="flex gap-2"><input type="checkbox" checked={showSources} disabled={locked} onChange={e=>setShowSources(e.target.checked)}/>عرض ربط المستندات الفعلية بالحساب</label>
   {showSources&&<BankSourcePanel accountId={accountId} from={from} to={to} onLockChange={setSourceLocked} onLinked={async()=>{await accounts.refetch();await statement.refetch();await reviews.refetch();}}/>}
   {statement.error&&<p role="alert">{statement.error.message}</p>}
   {statement.data&&<><p>الافتتاح: {statement.data.opening} — الإقفال الدفتري: {statement.data.closing} {statement.data.account.currency}</p><div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr><th>التاريخ</th><th>الحركة / المنشأ / المرجع</th><th>المبلغ</th><th>دليل اليومية</th><th>العكس</th></tr></thead><tbody>{statement.data.history.map(e=><tr key={e.id}><td>{e.date}</td><td><code>{e.id}</code><br/><code>{e.operationId}</code><br/>{e.reference}<br/>{e.sourceType}: <code>{e.sourceId}</code>{e.reversalOf&&<p>عكس: {e.reversalOf}</p>}</td><td>{e.signedAmount}</td><td>{e.provenanceValid?'مطابق':'يحتاج مراجعة'}<br/><code>{e.journalEntryId}</code></td><td><button disabled={locked||!confirmed||!!e.reversalOf} onClick={()=>command('reverse',{operationId:e.operationId,effectiveDate,reference,reason,customerProfileId:customerProfileId||null})}>عكس مؤرخ</button></td></tr>)}</tbody></table></div></>}
   <fieldset disabled={locked} className="space-y-2"><legend>مطابقة مع كشف مستقل موثق</legend><p>أدخل سطور الكشف المستقل، ولا تنسخ الكشف الدفتري على أنه دليل خارجي. لكل سطر: lineId، movementId، date، signedAmount. تطابق الإقفال وحده لا يثبت المطابقة. نتيجة المطابقة لقطة مؤرخة، وليست موافقة على حركات لاحقة.</p><div className="grid gap-2 md:grid-cols-3"><label>مرجع الكشف<input className={control} value={statementReference} onChange={e=>setStatementReference(e.target.value)}/></label><label>افتتاح الكشف المستقل<input className={control} value={statementOpening} onChange={e=>setStatementOpening(e.target.value)}/></label><label>إقفال الكشف المستقل<input className={control} value={statementClosing} onChange={e=>setStatementClosing(e.target.value)}/></label></div><label>سطور JSON<textarea dir="ltr" rows={5} className={control} value={lines} onChange={e=>setLines(e.target.value)}/></label><button className="rounded border p-2" disabled={!confirmed||!accountId} onClick={reconcileNow}>حفظ نتيجة المطابقة</button></fieldset>
   <label className="flex gap-2"><input type="checkbox" checked={confirmed} disabled={locked} onChange={e=>setConfirmed(e.target.checked)}/>أؤكد المستند والمرجع والمبلغ والتاريخ للعملية التالية؛ لا إرسال خارجي ولا حركة قاصة</label>
   {result&&<pre dir="ltr" className="overflow-auto rounded border p-2" aria-label="إيصال العملية">{JSON.stringify(result,null,2)}</pre>}
   <h3>المطابقات المحفوظة</h3>{reviews.error&&<p role="alert">{reviews.error.message}</p>}{reviews.data?.map(r=><details key={r.id}><summary>{r.statementReference} — {r.dateFrom} إلى {r.dateTo}</summary><pre dir="ltr" className="overflow-auto">{r.result}</pre></details>)}
  </>}
 </section>;
}
