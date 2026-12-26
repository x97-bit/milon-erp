import React, { useEffect, useRef, useState } from 'react';
import { trpc } from '@/lib/trpc';
import { businessDate } from '@shared/businessDate';
import { PartyDocumentAction, PartySellerDocumentAction, PartyStatementExport, partyStatementOriginal, partyFinancialSource, partyNet, partyEconomicNet } from './v5partyDocuments';

type Claim = {sourceType:'debt'|'supplier'|'installment'|'delivery'|'technician_internal'|'technician_external';sourceId:string;currency:'IQD'|'USD';side:'receivable'|'payable';remaining:string;ref?:string};
type Pending = {kind:'customerRole'|'advance'|'obligation'|'allocate'|'setoff'|'offsetDocuments'|'reverse'|'refund'|'reverseRefund';input:any};
const claimKey=(c:Claim)=>`${c.sourceType}:${c.sourceId}:${c.currency}`;
const sourceLabels:Record<Claim['sourceType'],string>={debt:'ذمة موثقة',supplier:'حساب مورد',installment:'عقد أقساط',delivery:'حساب توصيل',technician_internal:'استحقاق فني داخلي',technician_external:'استحقاق فني خارجي'};
export function partyInputMinor(value:string,currency:'IQD'|'USD'){
  if(!(currency==='IQD'?/^(0|[1-9]\d*)$/:/^(0|[1-9]\d*)(\.\d{1,2})?$/).test(value)||value.length>24)return null;
  const [whole,fraction='']=value.split('.'),n=currency==='IQD'?BigInt(whole):BigInt(whole)*100n+BigInt(fraction.padEnd(2,'0'));
  return n>0n&&n<=(currency==='IQD'?2147483647n:999999999999n)?n:null;
}
function remainingMinor(value:string,currency:'IQD'|'USD'){
  if(!/^\d+(\.\d{1,2})?$/.test(value))return null;
  const [whole,fraction='']=value.split('.');
  if(currency==='IQD'&&BigInt(fraction||'0')!==0n)return null;
  return currency==='IQD'?BigInt(whole):BigInt(whole)*100n+BigInt(fraction.padEnd(2,'0'));
}
export function partyRecoveryKey(scope:string|undefined,partyId:string){return scope?`xm-v3-party-request:${scope}:${partyId}`:null;}
export function readPartyPending(storage:Pick<Storage,'getItem'>,key:string,partyId:string):Pending|null{
  try{const value=JSON.parse(storage.getItem(key)??'null');
    if(value&&['customerRole','advance','obligation','allocate','setoff','offsetDocuments','reverse','refund','reverseRefund'].includes(value.kind)&&value.input?.partyId===partyId&&value.input?.optedIn===true&&value.input?.approved===true&&/^[a-zA-Z0-9][a-zA-Z0-9:_-]{7,127}$/.test(value.input?.requestId??''))return value;
  }catch{/* Invalid drafts are never submitted. */}
  return null;
}
export default function PartyPanel({partyId:accountId,partyName,onCommitted,onUnresolved,normal=false}:{partyId?:string;partyName?:string;onCommitted?:()=>void;onUnresolved?:(v:boolean)=>void;normal?:boolean}={}){
  const [optedIn,setOptedIn]=useState(false),[draft,setDraft]=useState(''),[partyId,setPartyId]=useState(''),[unresolved,setUnresolved]=useState(false);
  const selectedId=accountId??partyId;
  const pendingChanged=React.useCallback((v:boolean)=>{setUnresolved(v);onUnresolved?.(v);},[onUnresolved]);
  return <section dir="rtl" className="space-y-4 rounded border p-4" aria-label="تمويل الأطراف التجريبي">
    <h2 className="text-xl font-semibold">{normal?'كشف الطرف ودورة التعاملات':'تمويل الطرف — تفعيل اختياري'}</h2>
    {accountId&&<p>الحساب المحفوظ: {partyName} <bdi>{accountId}</bdi></p>}
    <p>التخصيص لا ينشئ نقداً جديداً. لا مقاصة تلقائية ولا جمع بين العملات. مقدم فواتير المورد من وحدة مقدم المشتريات فقط.</p>
    {!normal&&<label><input type="checkbox" checked={optedIn} disabled={unresolved} onChange={e=>{setOptedIn(e.target.checked);setPartyId('');}}/> أختار تشغيل دورة الأطراف المالية لهذا العرض</label>}
    {(optedIn||normal&&!!accountId)&&<>{!accountId&&<><label className="block">معرّف الطرف المحفوظ <input className="border p-2" value={draft} disabled={unresolved} onChange={e=>setDraft(e.target.value)} maxLength={64}/></label><button type="button" className="rounded border px-3 py-2" disabled={unresolved||!/^[A-Za-z0-9_-]{1,64}$/.test(draft)} onClick={()=>setPartyId(draft)}>فتح الطرف</button></>}<PartyFinance key={selectedId||'empty'} partyId={selectedId} onUnresolved={pendingChanged} onCommitted={onCommitted}/></>}
  </section>;
}
function PartyFinance({partyId,onUnresolved,onCommitted}:{partyId:string;onUnresolved:(value:boolean)=>void;onCommitted?:()=>void}){
  const enabled=!!partyId,selected={partyId,optedIn:true as const};
  const capabilities=trpc.v2party.capabilities.useQuery({optedIn:true},{retry:false});
  const active=enabled&&capabilities.data?.enabled===true;
  const balances=trpc.v2party.balances.useQuery(selected,{enabled:active,retry:false});
  const claims=trpc.v2party.claims.useQuery(selected,{enabled:active,retry:false});
  const createAdvance=trpc.v2party.createAdvance.useMutation({retry:false});
  const createObligation=trpc.v2party.createObligation.useMutation({retry:false});
  const allocate=trpc.v2party.allocateAdvance.useMutation({retry:false});
  const setoff=trpc.v2party.setoff.useMutation({retry:false});
  const reverse=trpc.v2party.reverseAllocation.useMutation({retry:false});
  const refund=trpc.v2party.refundAdvance.useMutation({retry:false});
  const reverseRefund=trpc.v2party.reverseRefundAdvance?.useMutation({retry:false});
  const multiOffset=capabilities.data?.multipleOffsets===true;
  const [offsetAmounts,setOffsetAmounts]=useState<Record<string,string>>({});
  const offsetMutation=trpc.v2party.setoffDocuments?.useMutation({retry:false});
  const customerRole=trpc.v2party.createCustomerRole?.useMutation({retry:false});
  const [reason,setReason]=useState(''),[approved,setApproved]=useState(false),[amount,setAmount]=useState(''),[currency,setCurrency]=useState<'IQD'|'USD'>('IQD'),[direction,setDirection]=useState<'in'|'out'>('in');
  const [obligationDirection,setObligationDirection]=useState<'receivable'|'payable'>('payable'),[relationship,setRelationship]=useState<'creditor'|'debtor'|'service_provider'>('creditor'),[sourceReference,setSourceReference]=useState('');
  const [advanceId,setAdvanceId]=useState(''),[receivable,setReceivable]=useState(''),[payable,setPayable]=useState(''),[amounts,setAmounts]=useState<Record<string,string>>({});
  const [message,setMessage]=useState(''),[pending,setPending]=useState<Pending|null>(null),[busy,setBusy]=useState(false);const lock=useRef(false),loaded=useRef('');
  const [revision,setRevision]=useState(0),[stale,setStale]=useState(false);
  const recoveryKey=partyRecoveryKey(capabilities.data?.recoveryScope,partyId);
  useEffect(()=>{
    if(!enabled||!recoveryKey||loaded.current===recoveryKey)return;loaded.current=recoveryKey;
    try{const saved=readPartyPending(sessionStorage,recoveryKey,partyId);if(saved){setPending(saved);setMessage('يوجد طلب لم تتأكد نتيجته. أعد الطلب ذاته قبل أي عملية جديدة.');}}catch{/* Storage may be unavailable; the in-memory receipt remains stable. */}
  },[enabled,recoveryKey,partyId]);
  useEffect(()=>{onUnresolved(busy||!!pending);},[busy,pending,onUnresolved]);
  const [purchaseRefs,setPurchaseRefs]=useState<Record<string,string>>({});
  const invoiceKey=(c:Claim)=>`${recoveryKey}:${claimKey(c)}`;
  const target=(c:Claim,amount:string)=>({sourceType:c.sourceType,sourceId:c.sourceId,currency:c.currency,amount,expectedRemaining:c.remaining,
    ...(c.sourceType==='supplier'&&purchaseRefs[invoiceKey(c)]?.trim()?{purchaseId:purchaseRefs[invoiceKey(c)].trim()}:{})});
  const items=claims.data?.items??[],a=balances.data?.advances.find(x=>x.id===advanceId);
  const common=()=>({...selected,requestId:crypto.randomUUID(),effectiveDate:capabilities.data?.today??businessDate(),reason:reason.trim(),approved:true as const});
  const disabled=busy||!!pending||stale||!active||!approved||reason.trim().length<3||!capabilities.data?.canWrite||!!balances.error||!!claims.error||balances.isLoading||claims.isLoading;
  async function refreshCommitted(){
    setStale(true);setRevision(v=>v+1);onCommitted?.();
    const results=await Promise.all([balances.refetch(),claims.refetch()]);
    if(results.some(r=>r.error))throw Error('تعذر تحديث المصادر');
    setStale(false);
  }
  function savePending(value:Pending|null){
    setPending(value);
    if(recoveryKey)try{if(value)sessionStorage.setItem(recoveryKey,JSON.stringify(value));else sessionStorage.removeItem(recoveryKey);}catch{if(value)setMessage('تعذر حفظ الطلب لهذه الجلسة. لا تغلق اللوحة قبل التحقق من الإيصال.');}
  }
  async function execute(kind:Pending['kind'],input:any){
    if(lock.current||!capabilities.data?.canWrite)return;lock.current=true;setBusy(true);setMessage('');savePending({kind,input});
    try{
      const result=kind==='customerRole'?await customerRole!.mutateAsync(input):kind==='advance'?await createAdvance.mutateAsync(input):kind==='obligation'?await createObligation.mutateAsync(input):kind==='allocate'?await allocate.mutateAsync(input):kind==='setoff'?await setoff.mutateAsync(input):kind==='offsetDocuments'?await offsetMutation!.mutateAsync(input):kind==='reverse'?await reverse.mutateAsync(input):kind==='reverseRefund'?await reverseRefund!.mutateAsync(input):await refund.mutateAsync(input);
      savePending(null);setApproved(false);setAmounts({});setOffsetAmounts({});setMessage(`تم اعتماد العملية: ${result.id}`);
      // A refresh failure cannot turn a committed receipt into a failed save.
      try{await refreshCommitted();}catch{setMessage(`تم اعتماد ${result.id}؛ تعذر تحديث العرض. لا تكرر العملية.`);}
    }catch(e:any){
      const code=e.data?.code;
      if(code==='BAD_REQUEST'){savePending(null);setApproved(false);setMessage(`رفض الخادم العملية: ${e.message}`);}
      else setMessage(`لم تتأكد النتيجة: ${e.message}. أعد نفس الطلب فقط؛ لا تغيّر هويته.`);
    }finally{lock.current=false;setBusy(false);}
  }
  if(capabilities.error)return <p role="alert">غير مفعّل لهذا المتجر أو لا توجد صلاحية: {capabilities.error.message}</p>;
  if(!enabled)return null;
  const r=items.find(c=>claimKey(c)===receivable),p=items.find(c=>claimKey(c)===payable),parsed=partyInputMinor(amount,currency);
  const allocationItems=items.filter(c=>amounts[claimKey(c)]&&a&&c.sourceType!=='supplier'&&c.currency===a.currency&&c.side===(a.direction==='in'?'receivable':'payable'));
  const allocationTotal=allocationItems.reduce((sum,c)=>sum+(partyInputMinor(amounts[claimKey(c)],c.currency)??0n),0n);
  const allocationValid=!!a&&allocationItems.length>0&&allocationItems.length<=50&&allocationItems.every(c=>{const n=partyInputMinor(amounts[claimKey(c)],c.currency),remaining=remainingMinor(c.remaining,c.currency);return n!==null&&remaining!==null&&n<=remaining;})&&allocationTotal<=(remainingMinor(a.remaining,a.currency as 'IQD'|'USD')??0n);
  const offsetAmount=r?partyInputMinor(amount,r.currency):null;
  const offsetValid=!!r&&!!p&&r.currency===p.currency&&offsetAmount!==null&&offsetAmount<=(remainingMinor(r.remaining,r.currency)??0n)&&offsetAmount<=(remainingMinor(p.remaining,p.currency)??0n);
  const offsetItems=items.filter(c=>offsetAmounts[claimKey(c)]?.trim()),offsetCurrencies=new Set(offsetItems.map(c=>c.currency));
  const sumOffset=(side:string)=>offsetItems.filter(c=>c.side===side).reduce((sum,c)=>sum+(partyInputMinor(offsetAmounts[claimKey(c)],c.currency)??0n),0n);
  const multiValid=offsetItems.length>=2&&offsetItems.length<=50&&offsetCurrencies.size===1&&sumOffset('receivable')>0n&&sumOffset('receivable')===sumOffset('payable')&&offsetItems.every(c=>{const n=partyInputMinor(offsetAmounts[claimKey(c)],c.currency);return n!==null&&n<=(remainingMinor(c.remaining,c.currency)??0n);});
  return <div className="space-y-4">
    {capabilities.data?.statement&&<PartyFinancialStatement key={`statement:${revision}`} partyId={partyId} documents={capabilities.data.documents===true} exportable={capabilities.data.statementExport===true} onSourceClosed={()=>void refreshCommitted().catch(()=>setMessage('تعذر تحديث المصادر بعد إغلاق المستند؛ حدّث الأرصدة قبل عملية جديدة.'))}/>}
    {(balances.error||claims.error)&&<p role="alert">{balances.error?.message||claims.error?.message}</p>}
    {items.filter(c=>c.sourceType==='supplier').map(c=><label key={invoiceKey(c)} className="block">مرجع فاتورة المورد {c.ref||c.sourceId} ({c.currency}) عند تعدد الفواتير
      <input dir="ltr" maxLength={64} className="border p-2" disabled={busy||!!pending} value={purchaseRefs[invoiceKey(c)]??''} onChange={e=>setPurchaseRefs({...purchaseRefs,[invoiceKey(c)]:e.target.value})}/></label>)}
    <label className="block">سبب موثق <input className="border p-2" value={reason} onChange={e=>setReason(e.target.value)} maxLength={500}/></label>
    <label><input type="checkbox" checked={approved} onChange={e=>setApproved(e.target.checked)}/> أوافق صراحةً على العملية المحددة بعد مراجعة المصدر والمبلغ والعملة</label>
    {capabilities.data?.canCreateCustomerRole&&<details><summary>استخدام الطرف نفسه للبيع والصيانة</summary><p>إذا لم يكن لديه ملف عميل، أنشئ صفته على معرف الطرف نفسه. عند وجود ملف محتمل يرفض الخادم التكرار؛ اربط الموجود بعد التحقق. البيع والصيانة يبقيان في مساراتهما الأصلية.</p><button type="button" disabled={disabled} onClick={()=>execute('customerRole',common())}>إنشاء صفة العميل للطرف نفسه</button><a href="/new-sale">فتح البيع الأصلي</a> — <a href="/maintenance">فتح الصيانة الأصلية</a></details>}
    <div className="flex flex-wrap gap-2"><input aria-label="المبلغ" className="border p-2" value={amount} onChange={e=>setAmount(e.target.value)} placeholder="المبلغ"/><select aria-label="العملة" value={currency} onChange={e=>setCurrency(e.target.value as 'IQD'|'USD')}><option>IQD</option><option>USD</option></select><select aria-label="اتجاه المقدم" value={direction} onChange={e=>setDirection(e.target.value as 'in'|'out')}><option value="in">مقبوض من الطرف</option><option value="out">مدفوع للطرف</option></select><button type="button" disabled={disabled||parsed===null} onClick={()=>execute('advance',{...common(),direction,currency,amount})}>تسجيل مقدم نقدي</button></div>
    <h3 className="font-semibold">ذمة مستقلة موثقة المصدر</h3>
    <div className="flex flex-wrap gap-2"><select aria-label="اتجاه الالتزام" value={obligationDirection} onChange={e=>{const d=e.target.value as 'receivable'|'payable';setObligationDirection(d);setRelationship(d==='receivable'?'debtor':'creditor');}}><option value="payable">التزام علينا</option><option value="receivable">التزام لنا</option></select><select aria-label="صفة الالتزام" value={relationship} onChange={e=>setRelationship(e.target.value as typeof relationship)}><option value="creditor">دائن</option><option value="debtor">مدين</option><option value="service_provider">مقدم خدمة</option></select><input aria-label="مرجع مصدر الالتزام" className="border p-2" maxLength={128} value={sourceReference} onChange={e=>setSourceReference(e.target.value)} placeholder="مرجع المستند الأصلي"/><button type="button" disabled={disabled||parsed===null||!sourceReference.trim()} onClick={()=>execute('obligation',{...common(),direction:obligationDirection,currency,amount,relationship,sourceReference:sourceReference.trim()})}>{obligationDirection==='payable'?'تسجيل التزام علينا':'تسجيل التزام لنا'}</button></div>
    <p>لا تستخدم الذمة المستقلة لإنشاء نسخة ثانية من بيع أو صيانة أو عقد يملك ذمة أصلية. المرجع نص موثق، لا يغيّر ملكية مستند قائم.</p>
    <h3 className="font-semibold">المقدمات والأرصدة المستقلة</h3>
    <p>{balances.data?.currencyBalances.map(c=>`${c.currency}: مقبوض متاح ${c.in}، مدفوع متاح ${c.out}`).join(' | ')}</p>
    <p>{claims.data?.totals?.map(c=>`${c.currency}: مطالبات مؤهلة لنا ${c.receivable}، علينا ${c.payable}، صافي معلوماتي ${c.net} (موجب لنا، سالب علينا؛ بلا مقاصة)`).join(' | ')}{claims.data?.totalsComplete===false&&' — إجمالي الصفحة فقط، ليس كشفاً كاملاً'}</p>
    <select aria-label="اختيار المقدم" className="border p-2" value={advanceId} onChange={e=>setAdvanceId(e.target.value)}><option value="">اختر مقدماً</option>{balances.data?.advances.map(x=><option key={x.id} value={x.id}>{x.id} — {x.direction} — {x.remaining} {x.currency}</option>)}</select>
    <table className="w-full text-right"><thead><tr><th>دفتر المصدر ومرجعه</th><th>الاتجاه</th><th>المتبقي</th><th>مبلغ التخصيص</th></tr></thead><tbody>{items.map(c=><tr key={claimKey(c)}><td>{sourceLabels[c.sourceType]}: <bdi>{c.sourceId}</bdi>{c.ref&&<small> — المرجع: {c.ref}</small>}</td><td>{c.side==='receivable'?'لنا':'علينا'}</td><td>{c.remaining} {c.currency}</td><td><input aria-label={`تخصيص ${c.sourceId}`} className="border p-1" value={amounts[claimKey(c)]??''} disabled={!a||c.sourceType==='supplier'||c.currency!==a.currency||c.side!==(a.direction==='in'?'receivable':'payable')} onChange={e=>setAmounts({...amounts,[claimKey(c)]:e.target.value})}/></td></tr>)}</tbody></table>
    <button type="button" disabled={disabled||!allocationValid} onClick={()=>execute('allocate',{...common(),advanceId,targets:allocationItems.map(c=>target(c,amounts[claimKey(c)]))})}>اعتماد التخصيص المحدد بلا نقد</button>
    <button type="button" disabled={disabled||!a||partyInputMinor(amount,a.currency as 'IQD'|'USD')===null||(partyInputMinor(amount,a.currency as 'IQD'|'USD')??0n)>(remainingMinor(a.remaining,a.currency as 'IQD'|'USD')??0n)} onClick={()=>execute('refund',{...common(),advanceId,amount})}>رد المتاح غير المخصص نقداً</button>
    <h3 className="font-semibold">مقاصة معتمدة فقط</h3>
    <select aria-label="مطالبة لنا" value={receivable} onChange={e=>setReceivable(e.target.value)}><option value="">مطالبة لنا</option>{items.filter(c=>c.side==='receivable').map(c=><option key={claimKey(c)} value={claimKey(c)}>{sourceLabels[c.sourceType]}: {c.sourceId} — {c.remaining} {c.currency}</option>)}</select>
    <select aria-label="مطالبة علينا" value={payable} onChange={e=>setPayable(e.target.value)}><option value="">مطالبة علينا</option>{items.filter(c=>c.side==='payable'&&(!r||c.currency===r.currency)).map(c=><option key={claimKey(c)} value={claimKey(c)}>{sourceLabels[c.sourceType]}: {c.sourceId} — {c.remaining} {c.currency}</option>)}</select>
    <button type="button" disabled={disabled||!offsetValid} onClick={()=>r&&p&&execute('setoff',{...common(),receivable:target(r,amount),payable:target(p,amount)})}>اعتماد المقاصة المحددة بلا نقد</button>
    {multiOffset&&<details><summary>مقاصة عدة مستندات في عملية واحدة</summary><p>حدد تخفيض كل مصدر؛ مجموع الذمم لنا يساوي مجموع الذمم علينا في عملة واحدة. لا حركة نقدية.</p>{items.map(c=><label className="block" key={claimKey(c)}>{sourceLabels[c.sourceType]}: {c.sourceId} — {c.side==='receivable'?'لنا':'علينا'} — {c.remaining} {c.currency}<input aria-label={`مقاصة ${c.sourceId}`} value={offsetAmounts[claimKey(c)]??''} onChange={e=>setOffsetAmounts({...offsetAmounts,[claimKey(c)]:e.target.value})}/></label>)}<button type="button" disabled={disabled||!multiValid} onClick={()=>execute('offsetDocuments',{...common(),targets:offsetItems.map(c=>target(c,offsetAmounts[claimKey(c)]))})}>اعتماد مقاصة المستندات بلا نقد</button></details>}
    <h3 className="font-semibold">عمليات التخصيص والعكس</h3>
    {balances.data?.settlements.map(s=><div key={s.id} className="flex gap-3"><span>{s.id} — {s.kind} — {s.amount} {s.currency} — {s.effectiveDate} — {s.reason}{s.reversalOf&&<> — عكس: {s.reversalOf}</>}</span>{['advance_allocation','setoff'].includes(s.kind)&&<button type="button" disabled={disabled||balances.data?.settlements.some(x=>x.reversalOf===s.id)} onClick={()=>execute('reverse',{...common(),settlementId:s.id})}>عكس التخصيص</button>}</div>)}
    {capabilities.data?.refundReversal&&balances.data?.settlements.filter(s=>s.kind==='advance_refund').map(s=><button key={`refund-reversal:${s.id}`} type="button" disabled={disabled||balances.data?.settlements.some(x=>x.reversalOf===s.id)} onClick={()=>execute('reverseRefund',{...common(),settlementId:s.id})}>عكس رد المقدم الموثق {s.id}</button>)}
    {capabilities.data?.settlementHistory&&<PartySettlementHistory key={`history:${revision}`} partyId={partyId} disabled={disabled} reverse={settlementId=>execute('reverse',{...common(),settlementId})}/>}
    {(balances.data?.hasMore||claims.data?.hasMore)&&<p role="alert">عرض السجلات محدود إلى 200 صف، وقد توجد مطالبات أو عمليات إضافية. إجمالي المقدم المتاح يشمل كل السجلات ولا يشمل صافي الذمم.</p>}
    <p role="status">{message}</p>
    {stale&&<button type="button" disabled={busy||!!pending} onClick={()=>void refreshCommitted().catch(()=>setMessage('تعذر تحديث المصادر؛ تبقى الكتابة مقفلة حتى قراءة الأرصدة الحالية.'))}>تحديث الأرصدة المعتمدة قبل عملية جديدة</button>}
    {pending&&<><button type="button" disabled={busy||!capabilities.data?.canWrite} onClick={()=>execute(pending.kind,pending.input)}>إعادة الطلب ذاته للتحقق من الإيصال</button>{capabilities.data?.receiptStatus&&<PartyReceiptStatus pending={pending} busy={busy} setBusy={setBusy} report={setMessage} committed={async()=>{savePending(null);setApproved(false);await refreshCommitted();}}/>}</>}
  </div>;
}
function PartyReceiptStatus({pending,busy,setBusy,report,committed}:{pending:Pending;busy:boolean;setBusy:(v:boolean)=>void;report:(v:string)=>void;committed:()=>Promise<void>}){
  const names={customerRole:'createCustomerRole',advance:'createAdvance',obligation:'createObligation',allocate:'allocateAdvance',setoff:'setoff',offsetDocuments:'setoffDocuments',reverse:'reverseAllocation',refund:'refundAdvance',reverseRefund:'reverseRefundAdvance'} as const;
  const status=trpc.v2party.status.useQuery({partyId:pending.input.partyId,optedIn:true,requestId:pending.input.requestId,operation:names[pending.kind]},{enabled:false,retry:false}),lock=useRef(false);
  async function verify(){
    if(busy||lock.current)return;lock.current=true;setBusy(true);
    try{const result=await status.refetch();if(result.error)throw result.error;
      if(result.data?.state==='committed'){try{await committed();report('تم التحقق من إيصال العملية المعتمدة دون إعادة كتابة وتحديث المصادر.');}catch{report('تم التحقق من الإيصال دون إعادة كتابة؛ تعذر تحديث المصادر، لا تكرر العملية.');}}
      else report('لم يعثر الخادم على إيصال معتمد لهذه الهوية. احتفظ بالطلب ذاته؛ لا تنشئ هوية جديدة.');
    }catch(e:any){report(`تعذر التحقق من الإيصال: ${e.message}. احتفظ بهوية الطلب الأصلية.`);}finally{lock.current=false;setBusy(false);}
  }
  return <button type="button" disabled={busy} onClick={()=>void verify()}>التحقق من حالة الطلب دون كتابة</button>;
}
function PartySettlementHistory({partyId,disabled,reverse}:{partyId:string;disabled:boolean;reverse:(id:string)=>void}){
  const [offset,setOffset]=useState(0);
  const history=trpc.v2party.settlementHistory.useQuery({partyId,optedIn:true,offset},{retry:false});
  return <details><summary>سجل التخصيص ومراجع المستندات</summary>
    {history.error&&<p role="alert">{history.error.message}</p>}
    {history.data?.items.map(s=><div key={s.id} className="rounded border p-2"><p>{s.id} — {s.kind} — {s.amount} {s.currency} — {s.effectiveDate} — {s.reason}{s.reversalOf&&<> — الأصل: {s.reversalOf}</>}{s.reversedBy&&<> — معكوس بواسطة: {s.reversedBy}</>}</p><ul>{s.legs.map(l=><li key={l.id}>{l.sourceType}: {l.sourceId} — {l.side} — {l.amount} {l.currency} — مرجع الدفعة: {l.paymentId}</li>)}</ul>{['advance_allocation','setoff'].includes(s.kind)&&!s.reversedBy&&<button type="button" disabled={disabled||history.isFetching||!!history.error} onClick={()=>reverse(s.id)}>عكس العملية الموثقة</button>}</div>)}
    <button type="button" disabled={!offset||history.isFetching} onClick={()=>setOffset(offset-50)}>السابق في السجل</button><button type="button" disabled={!history.data?.hasMore||history.isFetching} onClick={()=>setOffset(offset+50)}>التالي في السجل</button><button type="button" disabled={history.isFetching} onClick={()=>void history.refetch()}>تحديث سجل المصادر</button>
  </details>;
}

function PartyFinancialStatement({partyId,documents=false,exportable=false,onSourceClosed}:{partyId:string;documents?:boolean;exportable?:boolean;onSourceClosed?:()=>void}){
  const [role,setRole]=useState<'all'|'customer'|'supplier'|'delivery'|'technician'|'party'>('all'),[currency,setCurrency]=useState<''|'IQD'|'USD'>(''),[offset,setOffset]=useState(0);
  const [source,setSource]=useState<{sourceType:Claim['sourceType'];sourceId:string;currency:'IQD'|'USD'}|null>(null);
  const statement=trpc.v2party.statement.useQuery({partyId,optedIn:true,role,currency:currency||undefined,offset},{retry:false,refetchOnMount:'always'});
  const roles={all:'كشف موحد',customer:'صفة العميل',supplier:'صفة المورد',delivery:'صفة التوصيل',technician:'صفة الفني',party:'ذمم الطرف المستقلة والمقدمات'};
  const original=partyFinancialSource;
  return <details open><summary>كشف مالي فعلي — مصادر وتخصيصات وعكس</summary>
    <label>صفة الكشف <select aria-label="صفة الكشف" value={role} onChange={e=>{setRole(e.target.value as typeof role);setOffset(0);setSource(null);}}>{Object.entries(roles).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
    <label>عملة الكشف <select aria-label="عملة الكشف" value={currency} onChange={e=>{setCurrency(e.target.value as typeof currency);setOffset(0);setSource(null);}}><option value="">العملتان مستقلتان</option><option>IQD</option><option>USD</option></select></label>
    {statement.error?<p role="alert">تعذر إثبات كشف هذه الصفة: {statement.error.message}</p>:statement.isFetching?<p role="status">جارٍ قراءة المصادر الحالية…</p>:<>
      <p>{statement.data?.totals.filter(t=>t.currency==='IQD'||t.currency==='USD').map(t=>`${t.currency}: لنا ${t.receivable} — علينا ${t.payable}`).join(' | ')}</p>
      {statement.data?.party&&<p>الطرف: {statement.data.party.name} — الصفات الفعالة: {statement.data.party.roles.join(' / ')}</p>}
      <p>هذا الكشف يبين الأرصدة الحالية بتاريخ {statement.data?.asOf??businessDate()}، وليس رصيد فترة تاريخية. رصيد الفترة وحركاته من كشف مقدمات المورد الأصلي.</p>
      <p>{statement.data?.totals.filter(t=>t.currency==='IQD'||t.currency==='USD').map(t=>`الصافي المعلوماتي: ${partyNet(t.receivable,t.payable,t.currency)} — مقدم مقبوض غير مخصص ${t.unallocatedIn??'0'}، مدفوع غير مخصص ${t.unallocatedOut??'0'}`).join(' | ')}</p>
      <p>الصافي المعلوماتي أعلاه هو صافي المطالبات فقط، وليس الموقف الاقتصادي شاملاً المقدمات.</p>
      <p>{statement.data?.totals.filter(t=>t.currency==='IQD'||t.currency==='USD').map(t=>`الموقف الاقتصادي شاملاً المقدمات: ${t.positionComplete===false?'غير مكتمل — صافي المصادر المعروضة فقط: ':''}${partyEconomicNet(t,t.currency)}`).join(' | ')}</p>
      {statement.data?.supplierAdvancesAvailable&&<p>من المدفوع غير المخصص، رصيد المورد المتاح (محتسب مرة واحدة): {statement.data.totals.map(t=>`${t.currency} ${t.supplierPaid}`).join(' | ')}</p>}
      {statement.data?.supplierReturnCreditsAvailable&&<p>ائتمان مرتجعات المورد غير المخصص، ضمن الأصل الاقتصادي مرة واحدة وليس ذمة ثانية: {statement.data.totals.map(t=>`${t.currency} ${t.supplierReturnCredit}`).join(' | ')}</p>}
      {statement.data?.missingSources?.includes('supplier_advances')&&<p role="alert">الموقف الاقتصادي غير مكتمل: مقدمات المورد وأرصدة المورد الدائنة غير المخصصة غير متاحة في هذا الكشف؛ لم تعتبر صفراً ولم تجمع مرتين.</p>}
      {statement.data?.missingSources?.includes('supplier_return_credits')&&<p role="alert">الموقف الاقتصادي غير مكتمل: مصدر ائتمان مرتجعات المورد غير متاح؛ لا تعتمد صافياً نهائياً ولا تعتبره صفراً.</p>}
      {exportable&&<PartyStatementExport partyId={partyId} role={role} currency={currency||undefined}/>}
      {(statement.data?.incomplete||statement.data?.restricted)&&<p role="alert">الكشف غير مكتمل أو مقيد بالصلاحيات؛ لا تعتمد إجماليه كتسوية أو إثبات لكل المصادر.</p>}
      <p>المقدم المقبوض غير المخصص التزام قابل للرد، والمدفوع أصل مستقل. لا تضف رصيد المقدم مرة ثانية كائتمان غير مخصص. الفواتير والصيانة مراجع فقط؛ المطالبات في ذممها أو عقودها الأصلية. التخصيص والمقاصة والعكس أدلة منفصلة بلا نقد جديد أو ذمة ثانية.</p>
      <table className="w-full text-right"><thead><tr><th>المصدر</th><th>المستند أو الدفعة</th><th>التاريخ</th><th>المبلغ</th><th>المتبقي</th><th>أصل العكس</th></tr></thead><tbody>{statement.data?.items.map(l=>{const doc=partyStatementOriginal(l);return <tr key={l.eventKey} id={`party-source-${l.eventKey}`}><td>{l.section}: <bdi>{l.sourceId}</bdi><small>{l.label}</small>{original(l)&&<button type="button" onClick={()=>setSource(original(l))}>فتح المصدر المالي الأصلي</button>}{documents&&l.sellerDocumentId&&['IQD','USD'].includes(l.currency)&&<>مرجع شراء الجهاز: <bdi>{l.sellerDocumentId}</bdi><PartySellerDocumentAction partyId={partyId} documentId={l.sellerDocumentId} currency={l.currency}/></>}{documents&&doc&&['IQD','USD'].includes(l.currency)&&<><PartyDocumentAction partyId={partyId} kind={doc.kind} id={doc.id} currency={l.currency} onClosed={onSourceClosed??(()=>void statement.refetch())}/>{['debt','installment'].includes(doc.kind)&&Number(l.remaining)>0&&<PartyDocumentAction partyId={partyId} kind={doc.kind} id={doc.id} currency={l.currency} payment onClosed={onSourceClosed??(()=>void statement.refetch())}/>}</>}</td><td><bdi>{l.ref}</bdi></td><td>{l.eventDate}</td><td>{l.amount} {l.currency}</td><td>{l.remaining} {l.side==='receivable'?'لنا':l.side==='payable'?'علينا':''}</td><td>{l.reversalOf&&<bdi>{l.reversalOf}</bdi>}{Number(l.incomplete)!==0&&' — أدلة غير مكتملة'}</td></tr>;})}</tbody></table>
      {source&&<PartyFinancialOriginal key={`${source.sourceType}:${source.sourceId}:${source.currency}`} partyId={partyId} source={source} close={()=>setSource(null)}/>}
    </>}
    <button type="button" disabled={!offset||statement.isFetching} onClick={()=>setOffset(offset-50)}>صفحة الكشف السابقة</button><button type="button" disabled={!statement.data?.hasMore||statement.isFetching} onClick={()=>setOffset(offset+50)}>صفحة الكشف التالية</button><button type="button" disabled={statement.isFetching} onClick={()=>void statement.refetch()}>تحديث الكشف الفعلي</button>
  </details>;
}
function PartyFinancialOriginal({partyId,source,close}:{partyId:string;source:{sourceType:Claim['sourceType'];sourceId:string;currency:'IQD'|'USD'};close:()=>void}){
  const q=trpc.v2party.source.useQuery({partyId,optedIn:true,...source},{retry:false,refetchOnMount:'always'});
  return <section aria-label="المصدر المالي الأصلي"><button type="button" onClick={close}>إغلاق المصدر</button>{q.error?<p role="alert">تعذر إثبات المصدر: {q.error.message}</p>:q.isFetching?<p role="status">جارٍ التحقق…</p>:q.data&&<><p>{sourceLabels[q.data.sourceType]}: {q.data.sourceId} — {q.data.side==='receivable'?'لنا':'علينا'} — الأصل {q.data.total}، المدفوع {q.data.paid}، المتبقي {q.data.remaining} {q.data.currency}</p>{q.data.sourceType==='supplier'&&<a href={`/purchases/account-statement?supplierId=${encodeURIComponent(q.data.sourceId)}`}>فتح كشف المورد الأصلي</a>}</>}</section>;
}
