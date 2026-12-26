import React, { useState, useRef, useEffect } from 'react';
import { trpc } from '@/lib/trpc';

export default function StockPanel({initialIdentity=''}:{initialIdentity?:string} = {}) {
  const [optIn,setOptIn]=useState(false);
  return <section dir="rtl" className="space-y-4 rounded border p-4"><h2 className="text-lg font-bold">دفتر المخزون التجريبي — افتتاح معتمد وحركات فعلية</h2><p>لا يغيّر الدفتر القاصة أو القيود المحاسبية. التفعيل هنا لا يمنح صلاحية ولا يفعّل المتجر على الخادم. الشطب المخزني يتطلب مراجعة محاسبية مستقلة.</p><label className="flex gap-2"><input type="checkbox" checked={optIn} onChange={e=>setOptIn(e.target.checked)} />أوافق صراحة على استخدام قدرة المخزون التجريبية المفعلة لمتجري</label>{optIn&&<EnabledStock initialIdentity={initialIdentity} />}</section>;
}
function EnabledStock({initialIdentity}:{initialIdentity:string}) {
  const [identity,setIdentity]=useState(initialIdentity);
  const [reason,setReason]=useState('');
  const [businessDate,setDate]=useState(new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Baghdad'}));
  const [confirmed,setConfirmed]=useState(false);
  const [legacyId,setLegacyId]=useState('');
  const [mode,setMode]=useState<'move_to_unified'|'already_in_unified'>('move_to_unified');
  const [targetInventoryId,setTarget]=useState('');
  const [quantity,setQuantity]=useState(1);
  const [writeOffId,setWriteOff]=useState('');
  const [kind,setKind]=useState<'loss'|'permanent_damage'>('loss');
  const [result,setResult]=useState<any>(null);
  const [documentId,setDocumentId]=useState('');
  const [error,setError]=useState('');
  const utils=trpc.useUtils();
  const [submitting,setSubmitting]=useState(false);
  const inFlight=useRef(false);
  const pendingRequest=useRef<{kind:string,payload:any}|null>(null);
  useEffect(()=>{if(!inFlight.current&&!pendingRequest.current){setIdentity(initialIdentity);setConfirmed(false);}},[initialIdentity]);
  const list=trpc.v2stock.list.useQuery({limit:100});
  const historical=!!list.data?.historicalIdentities?.some(i=>i.identity===identity);
  const preview=trpc.v2stock.previewOpening.useQuery({identity},{enabled:!!identity&&!historical,retry:false});
  const reconcile=trpc.v2stock.reconcile.useQuery({identity},{enabled:!!identity&&!!list.data?.openings.some(o=>o.identity===identity),retry:false});
  const document=trpc.v2stock.writeOffDocument.useQuery({writeOffId:documentId},{enabled:!!documentId,retry:false});
  const opening=trpc.v2stock.approveOpening.useMutation();
  const rebuild=trpc.v2stock.rebuild.useMutation();
  const link=trpc.v2stock.linkLegacy.useMutation();
  const writeoff=trpc.v2stock.writeOff.useMutation();
  const reverse=trpc.v2stock.reverseWriteOff.useMutation();
  const busy=submitting||opening.isPending||rebuild.isPending||link.isPending||writeoff.isPending||reverse.isPending;
  const base={businessDate,reason};
  async function submit(kindName:string,payload:any,mutate:(p:any)=>Promise<any>){
    if(inFlight.current)return;
    setError('');
    // A failed response freezes the request and payload. Recovery never silently sends a new key.
    const request=pendingRequest.current||{kind:kindName,payload:{...payload,requestId:crypto.randomUUID()}};
    if(request.kind!==kindName){setError('أعد محاولة العملية المعلّقة قبل بدء عملية أخرى؛ لا تُهمل نتيجة غير مؤكدة.');return;}
    pendingRequest.current=request;
    inFlight.current=true;setSubmitting(true);
    try{
      const value=await mutate(request.payload);setResult(value);pendingRequest.current=null;setConfirmed(false);
      if(kindName==='writeoff')setDocumentId(value.id);
      if(kindName==='reverse')setDocumentId(value.writeOffId);
      try{await Promise.all([utils.v2stock.invalidate(),utils.inventory.invalidate(),utils.inventoryMovements.invalidate(),utils.accessories.invalidate(),utils.reports.invalidate(),utils.accounting.invalidate(),list.refetch(),...(!historical&&identity?[preview.refetch()]:[]),...(reconcile.data?[reconcile.refetch()]:[])]);}catch{setError('حُفظت العملية، لكن تحديث العرض تعذر. لا تعِد الترحيل.');}
    }catch(e:any){setError((e.message||'تعذر تأكيد العملية')+' — إعادة المحاولة تستخدم نفس المرجع والبيانات.');}finally{inFlight.current=false;setSubmitting(false);}
  }
  const ready=confirmed&&reason.trim().length>=5&&!busy;
  const inputClass='rounded border p-2';
  return <div className="space-y-4">
    <p className="text-sm">الدفتر يثبت الافتتاح كما هو ولا يضيف كمية. الحركات غير المدعومة أو الأدلة المتغيرة تظهر فجوات؛ التطابق الرقمي وحده ليس اكتمالاً تاريخياً.</p>
    {(list.error||preview.error||reconcile.error||document.error)&&<p role="alert">{list.error?.message||preview.error?.message||reconcile.error?.message||document.error?.message}</p>}
    <div className="flex flex-wrap gap-3"><label>الهوية <select aria-label="هوية المخزون" className={inputClass} value={identity} onChange={e=>{setIdentity(e.target.value);setConfirmed(false);}} disabled={busy||!!pendingRequest.current}><option value="">اختر هوية</option>{list.data?.inventory.map(i=><option key={i.id} value={'inventory:'+i.id}>{i.name} — {i.imei||i.id} ({i.status})</option>)}{list.data?.legacy.map(i=><option key={i.id} value={'legacy_accessory:'+i.id}>قديم: {i.name} — {i.id} ({i.status})</option>)}{list.data?.historicalIdentities?.map(i=><option key={i.identity} value={i.identity}>تاريخي: {i.identity} — افتتاح {i.businessDate}</option>)}</select></label><label>تاريخ الأعمال <input aria-label="تاريخ الأعمال" type="date" className={inputClass} value={businessDate} onChange={e=>setDate(e.target.value)} disabled={busy||!!pendingRequest.current}/></label></div>
    <label className="block">سبب الاعتماد <input aria-label="سبب الاعتماد" className={inputClass+' w-full'} value={reason} onChange={e=>setReason(e.target.value)} disabled={busy||!!pendingRequest.current}/></label>
    <label className="flex gap-2"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} disabled={busy}/>أؤكد الجرد والهوية وأعتمد العملية المختارة؛ التلف القابل للإصلاح لا يُشطب</label>
    {preview.data&&<p>الافتتاح المعاين: ملكية {preview.data.state.owned}، بالموقع {preview.data.state.physical}، محجوز {preview.data.state.reserved}، قيمة {preview.data.state.value} د.ع، رسملة {preview.data.state.maintenance} د.ع، مصادر {preview.data.sourceCount}</p>}
    <div className="flex flex-wrap gap-2"><button className={inputClass} disabled={!ready||!preview.data||!!list.data?.openings.some(o=>o.identity===identity)} onClick={()=>submit('opening',{...base,identity,approvalToken:preview.data!.approvalToken,confirmCount:true},p=>opening.mutateAsync(p))}>اعتماد افتتاح دون إضافة كمية</button><button className={inputClass} disabled={!ready||!identity} onClick={()=>submit('rebuild',{...base,identity},p=>rebuild.mutateAsync(p))}>ترحيل المصادر وإعادة البناء</button><button className={inputClass} disabled={busy||!identity} onClick={()=>reconcile.refetch()}>تحديث المصالحة دون ترحيل</button></div>
    {reconcile.data&&<div><p>{reconcile.data.historicalVerified?'إغلاق تاريخي موثق؛ السجل التشغيلي محذوف ولا يوجد رصيد حالي قابل للجرد':reconcile.data.verified?'مطابق من الافتتاح المعتمد والمصادر الموثقة':'غير مكتمل — لا يعتمد كدفتر تاريخي كامل'}؛ مصادر غير مرحّلة {reconcile.data.unposted}؛ تغطية الهوية والموقع: {reconcile.data.metadataCoverage}</p><pre className="max-h-64 overflow-auto whitespace-pre-wrap text-xs">{JSON.stringify({reconstructed:reconcile.data.reconstructed,actual:reconcile.data.actual,differences:reconcile.data.differences,gaps:reconcile.data.gaps},null,2)}</pre><button className={inputClass} onClick={()=>{const blob=new Blob([JSON.stringify(reconcile.data,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=window.document.createElement('a');a.href=url;a.download='stock-reconciliation.json';a.click();URL.revokeObjectURL(url);}}>تصدير الدفتر وسندات المصادر</button></div>}
    {reconcile.data&&<section aria-label="الرصيد التشغيلي والهوية المرتبطة" className="space-y-2 rounded border p-3"><h3>الرصيد التشغيلي — كل وحدة مرة واحدة</h3><p>ما قبل الافتتاح غير معاد البناء؛ الاعتماد ليس إثباتاً لتاريخ شراء مفقود. موقع الصيانة حيازة فقط ولا ينقل الملكية. الربط لا يعكس تلقائياً بعد البيع أو الإرجاع.</p><div className="overflow-auto"><table className="w-full text-sm"><thead><tr>{['الرصيد','مملوك','في المخزن','محجوز','متاح','القيمة د.ع','الموقع'].map(t=><th key={t} className="p-2 text-right">{t}</th>)}</tr></thead><tbody>{[['معاد البناء',reconcile.data.reconstructed],['التشغيلي',reconcile.data.actual]].map(([label,state]:any)=><tr key={label}>{state?<><th className="p-2 text-right">{label}</th>{['owned','physical','reserved','available','value','location'].map(k=><td key={k} className="p-2">{String(state[k]??'—')}</td>)}</>:<td colSpan={7}>هوية تاريخية؛ لا رصيد تشغيلي قابل للجرد</td>}</tr>)}</tbody></table></div>{reconcile.data.counterparts?.map((c:any)=><p key={c.id}>مرجع التسوية {c.id} — {c.mode} — كمية الربط {c.quantity} <button className={inputClass} disabled={busy||!!pendingRequest.current} onClick={()=>{setIdentity(identity===c.legacyIdentity?c.inventoryIdentity:c.legacyIdentity);setConfirmed(false);}}>فتح الهوية المقابلة {identity===c.legacyIdentity?c.inventoryIdentity:c.legacyIdentity}</button></p>)}</section>}
    {identity.startsWith('legacy_accessory:')&&reconcile.data?.events?.some((e:any)=>{try{return JSON.parse(e.evidence).source?.eventType==='stock_count';}catch{return false;}})&&<LegacyCountReversal key={identity} events={reconcile.data.events} ready={ready} busy={busy} frozen={!!pendingRequest.current} base={base} submit={submit} />}
    <fieldset className="space-y-2 rounded border p-3"><legend>ربط الإكسسوارات القديمة — لا دمج بالاسم</legend><input aria-label="معرف الإكسسوار القديم" placeholder="معرف السجل القديم" className={inputClass} value={legacyId} onChange={e=>setLegacyId(e.target.value)} disabled={busy||!!pendingRequest.current}/><select aria-label="نوع الربط" className={inputClass} value={mode} onChange={e=>setMode(e.target.value as typeof mode)} disabled={busy||!!pendingRequest.current}><option value="move_to_unified">نقل كمية موجودة إلى هوية جديدة</option><option value="already_in_unified">الكمية نفسها موجودة بالفعل في الموحد — لا تضفها</option></select>{mode==='already_in_unified'&&<input aria-label="معرف الهوية الموحدة" className={inputClass} value={targetInventoryId} onChange={e=>setTarget(e.target.value)} disabled={busy||!!pendingRequest.current}/>}<input aria-label="الكمية المتوقعة" type="number" min={1} className={inputClass} value={quantity} onChange={e=>setQuantity(Number(e.target.value))} disabled={busy||!!pendingRequest.current}/><button className={inputClass} disabled={!ready||!legacyId||(mode==='already_in_unified'&&!targetInventoryId)} onClick={()=>submit('link',{...base,legacyId,mode,targetInventoryId:mode==='already_in_unified'?targetInventoryId:undefined,expectedQuantity:quantity,confirmPhysicalIdentity:true},p=>link.mutateAsync(p))}>اعتماد الربط مع حفظ السجل القديم</button></fieldset>
    <fieldset className="space-y-2 rounded border p-3"><legend>الشطب الدائم والعكس المستقل</legend><select aria-label="سبب الشطب الدائم" className={inputClass} value={kind} onChange={e=>setKind(e.target.value as typeof kind)} disabled={busy||!!pendingRequest.current}><option value="loss">فقد نهائي</option><option value="permanent_damage">تلف نهائي غير قابل للإصلاح</option></select><button className={inputClass} disabled={!ready||!identity.startsWith('inventory:')} onClick={()=>submit('writeoff',{...base,inventoryId:identity.slice(10),kind,confirmPermanent:true,financialTreatment:'stock_only_pending_accounting_review'},p=>writeoff.mutateAsync(p))}>اعتماد شطب مخزني واحد</button><select aria-label="سند الشطب للعكس" className={inputClass} value={writeOffId} onChange={e=>setWriteOff(e.target.value)} disabled={busy||!!pendingRequest.current}><option value="">اختر سند شطب</option>{list.data?.writeoffs.filter(w=>!w.reversalId).map(w=><option key={w.id} value={w.id}>{w.inventoryId} — {w.businessDate} — {w.reason}</option>)}</select><button className={inputClass} disabled={!ready||!writeOffId} onClick={()=>submit('reverse',{...base,writeOffId,confirmRecovered:true},p=>reverse.mutateAsync(p))}>عكس بعد إثبات استعادة الجهاز</button></fieldset>
    <label>سند الشطب للطباعة <select aria-label="سند الشطب للطباعة" className={inputClass} value={documentId} onChange={e=>setDocumentId(e.target.value)} disabled={busy}><option value="">اختر سنداً مؤكداً</option>{list.data?.writeoffs.map(w=><option key={w.id} value={w.id}>{w.id} — {w.reversalId?'معكوس':'مشطوب'}</option>)}</select></label>
    <button className={inputClass} disabled={!document.data||document.isFetching||!!document.error||document.data.id!==documentId} onClick={()=>window.print()}>طباعة سند الشطب المؤكد</button>
    {document.data&&!document.error&&document.data.id===documentId&&<article className="stock-writeoff-print rounded border p-4" dir="rtl" aria-label="سند الشطب المؤكد"><h3>سند شطب مخزني — {document.data.id}</h3><p>المتجر: {document.data.storeId} — التاريخ: {document.data.businessDate} — المعتمد: {document.data.actorId}</p><p>الجهاز: {document.data.name} — الهوية: {document.data.inventoryId} — IMEI: {document.data.imei||'غير مسجل'}</p><p>السبب: {document.data.reason} — الحالة: {document.data.status}</p><p>الكمية الخارجة: {document.data.quantityRemoved} — الكلفة: {document.data.costDinar} د.ع — الرسملة: {document.data.maintenanceDinar} د.ع — أثر القيمة: {document.data.valuationDeltaDinar} د.ع</p><p>حركة المصدر: {document.data.movementId}</p>{document.data.reversalId&&<p>عكس مستقل: {document.data.reversalId} — {document.data.reversalDate} — {document.data.reversalReason}</p>}<p>بانتظار مراجعة محاسبية مستقلة — لم يُعترف بمصروف أو دفع نقدي. {document.data.financialTreatment}</p><p>توقيع الاعتماد: __________________</p></article>}
    <style>{'@media print { body * { visibility:hidden; } .stock-writeoff-print,.stock-writeoff-print * { visibility:visible; } .stock-writeoff-print { position:absolute; inset:0 auto auto 0; width:100%; background:white; color:black; border:0; } }'}</style>
    {error&&<p role="alert">{error}</p>}{result&&<div><p>نتيجة عملية مؤكدة من الخادم</p><pre className="max-h-48 overflow-auto whitespace-pre-wrap text-xs">{JSON.stringify(result,null,2)}</pre></div>}
  </div>;
}
function LegacyCountReversal({events,ready,busy,frozen,base,submit}:{events:any[];ready:boolean;busy:boolean;frozen:boolean;base:any;submit:(kind:string,payload:any,mutate:(p:any)=>Promise<any>)=>Promise<void>}) {
  const reverse=trpc.v2stock.reverseLegacyCount.useMutation();
  const [postingId,setPosting]=useState('');
  const rows=events.map(e=>{try{return JSON.parse(e.evidence).source;}catch{return null;}}).filter(Boolean);
  const reversed=new Set(rows.map(r=>r.reversalOf).filter(Boolean));
  return <fieldset className="space-y-2 rounded border p-3"><legend>عكس جرد الإكسسوارات القديم بسند مستقل</legend><p>يتطلب المالك ونفس الكلفة وآخر حركة موثقة؛ لا يُسمح بعكس تاريخ مجهول أو إعادة وحدات سبق نقلها.</p><select aria-label="سند الجرد القديم للعكس" value={postingId} onChange={e=>setPosting(e.target.value)} disabled={busy||frozen||reverse.isPending}><option value="">اختر سند الجرد</option>{rows.filter(r=>r.eventType==='stock_count'&&!reversed.has(r.postingId)).map(r=><option key={r.postingId} value={r.postingId}>{r.postingId} — {r.quantityBefore} ← {r.quantityAfter}</option>)}</select><button disabled={!ready||!postingId||reverse.isPending} onClick={()=>submit('reverseLegacyCount',{...base,postingId,confirmCount:true},p=>reverse.mutateAsync(p))}>عكس الجرد بعد تأكيد الكمية</button></fieldset>;
}
