import React, { useRef, useState } from 'react';
import { trpc } from '@/lib/trpc';
import { formatUnits } from '@shared/operationMoney';
import FreightPayments from './freightPayments';

type Component = {id:string;kind:'shipping'|'handling'|'transportation'|'other-eligible'|'third-party-expense'|'supplier-discount';amount:string;discountPercent?:string;treatment:'capitalize'|'expense';payeeKind:'supplier'|'third-party';partyId:string;partyName:string;evidenceRef:string;basis:'value'|'quantity'|'weight'|'manual';manual:string};
const emptyComponent=():Component=>({id:crypto.randomUUID(),kind:'shipping',amount:'0',treatment:'capitalize',payeeKind:'third-party',partyId:'',partyName:'',evidenceRef:'',basis:'value',manual:''});
const money=(u:string,currency:string)=>formatUnits(BigInt(u),currency==='USD'?'USD':'IQD');
export type FreightAccess = {canView:boolean;canManage:boolean};
export type FreightPurchaseChoice = {id:string; supplierId:string; name:string; purchaseCurrency:string; status:string; quantity:number; supplierName?:string};

export default function FreightPanel({access,purchases=[]}:{access?:FreightAccess;purchases?:FreightPurchaseChoice[]}={}){
  const canView=access?.canView===true,canManage=canView&&access?.canManage===true;
  const selectedPurchase=purchases.length===1&&purchases[0].status==='in_stock'&&!purchases[0].supplierId.startsWith('__')&&['IQD','USD'].includes(purchases[0].purchaseCurrency)?purchases[0]:null;
  const [optIn,setOptIn]=useState(false),[supplierId,setSupplierId]=useState(selectedPurchase?.supplierId??''),[sourceRef,setSourceRef]=useState(''),[effectiveDate,setEffectiveDate]=useState(''),[currency,setCurrency]=useState<'IQD'|'USD'>(selectedPurchase?.purchaseCurrency==='USD'?'USD':'IQD'),[reason,setReason]=useState(''),[linesText,setLinesText]=useState(selectedPurchase?.id??''),[components,setComponents]=useState<Component[]>([emptyComponent()]),[message,setMessage]=useState(''),[preview,setPreview]=useState<any>(null),[pending,setPending]=useState(false);
  const request=useRef<{requestId:string;payload:any}|null>(null),reversal=useRef<any>(null);
  const inFlight=useRef(false);
  const [reversePending,setReversePending]=useState(false),[asOf,setAsOf]=useState('');
  const [reverseDate,setReverseDate]=useState(''),[reverseReason,setReverseReason]=useState('');
  const [paymentsOpen,setPaymentsOpen]=useState(false);
  const utils=trpc.useUtils();
  const docs=trpc.v2freight.list.useQuery({optIn:true,limit:50},{enabled:optIn&&canView,retry:false});
  const liabilities=trpc.v2freight.liabilities.useQuery({optIn:true,currency,...(asOf?{asOf}:{})},{enabled:optIn&&canView,retry:false});
  const calculate=trpc.v2freight.preview.useMutation(),post=trpc.v2freight.post.useMutation(),reverse=trpc.v2freight.reverse.useMutation();
  const busy=calculate.isPending||post.isPending||reverse.isPending;
  function payload(){
    const lines=linesText.split('\n').filter(l=>l.trim()).map(l=>{const [purchaseId,weight,weightEvidenceRef]=l.split('|').map(s=>s.trim());return {purchaseId,...(weight?{weight,weightEvidenceRef}:{} )};});
    return {optIn:true as const,supplierId,sourceRef,effectiveDate,currency,reason,lines,components:components.map(({manual,...c})=>({...c,...(c.basis==='manual'?{weights:manual.split('\n').filter(l=>l.trim()).map(l=>{const [purchaseId,weight]=l.split('|').map(s=>s.trim());return {purchaseId,weight};})}:{} )}))};
  }
  async function refresh(){
    try {await Promise.all([utils.v2freight.invalidate(),utils.inventory.invalidate(),utils.supplierPurchases.invalidate(),utils.suppliers.invalidate(),utils.accounting.invalidate(),utils.reports.invalidate(),utils.sales.invalidate()]);}
    catch {setMessage('تم اعتماد المستند. فشل تحديث بعض العروض؛ لا تعد الترحيل.');}
  }
  async function previewCost(){if(!optIn||!canView||inFlight.current||pending||reversePending)return;inFlight.current=true;setMessage('');setPreview(null);try{setPreview(await calculate.mutateAsync(payload()));}catch(e:any){setMessage(e.message);}finally{inFlight.current=false;}}
  async function submit(){
    if(!optIn||!canManage||inFlight.current||reversePending)return;
    if(!request.current){if(!preview?.snapshot){setMessage('أعد المعاينة قبل الاعتماد');return;}request.current={requestId:crypto.randomUUID(),payload:{...payload(),expectedSnapshot:preview.snapshot}};setPending(true);}
    inFlight.current=true;
    try{const result=await post.mutateAsync({...request.current.payload,requestId:request.current.requestId});setMessage(`تم اعتماد المستند ${result.id}`);request.current=null;setPending(false);setPreview(null);await refresh();}
    catch(e:any){setMessage(`${e.message} — احتُفظ بهوية الطلب. استخدم إعادة المحاولة بنفس الطلب فقط.`);}
    finally{inFlight.current=false;}
  }
  async function reverseDocument(id:string){
    if(!optIn||!canManage||inFlight.current||pending||!reverseDate||reverseReason.trim().length<3)return;
    if(reversal.current&&reversal.current.id!==id){setMessage('يوجد طلب عكس معلق؛ أعد محاولته أولاً.');return;}
    reversal.current??={optIn:true as const,id,effectiveDate:reverseDate,reason:reverseReason,requestId:crypto.randomUUID()};
    inFlight.current=true;setReversePending(true);
    try{const r=await reverse.mutateAsync(reversal.current);setMessage(`تم اعتماد العكس ${r.id}`);reversal.current=null;setReversePending(false);setPreview(null);await refresh();}catch(e:any){setMessage(`${e.message} — أعد محاولة المستند نفسه بنفس الهوية.`);}finally{inFlight.current=false;}
  }
  function changeComponent(index:number,change:Partial<Component>){setPreview(null);setComponents(current=>current.map((c,i)=>i===index?{...c,...change,...(change.kind&&change.kind!=='supplier-discount'?{discountPercent:undefined}:{})}:c));}
  function choosePurchase(id:string){
    const p=purchases.find(p=>p.id===id);if(!p||busy||pending||reversePending)return;
    setSupplierId(p.supplierId);setCurrency(p.purchaseCurrency as 'IQD'|'USD');setLinesText(p.id);setPreview(null);
    setComponents(current=>current.map(c=>c.payeeKind==='supplier'?{...c,partyId:p.supplierId,partyName:p.supplierName??c.partyName}:c));
  }
  return <section dir="rtl" className="space-y-4 rounded-xl border p-4" aria-label="تكلفة الوصول">
    <h2 className="text-xl font-semibold">تكلفة الوصول ومطالبات الناقل — تطوير اختياري</h2>
    <p>الافتراضي: توزيع الشحن والتحميل على صافي قيمة الشراء. الأصل لا يتغير، والرسملة ليست مصروفاً تشغيلياً، والاستحقاق لا يحرك القاصة. سداد المطالبة إجراء مستقل مرتبط بالمستند، وليس مصروفاً جديداً.</p>
    <label className="flex gap-2"><input type="checkbox" checked={optIn} disabled={!canView||busy||pending||reversePending} onChange={e=>setOptIn(e.target.checked)} /> أوافق صراحة على استخدام تكلفة الوصول لهذا المتجر بعد تفعيل الخادم</label>
    {!canView&&<p role="status">يلزم تفويض عرض المشتريات والمحاسبة؛ لا تُقرأ الذمم دون التفويض.</p>}
    {!optIn||!canView?<p role="status">متوقف. لم تُرسل قراءة أو عملية مالية من هذه اللوحة.</p>:<>
      {!canManage&&<p role="status">للقراءة والمعاينة فقط؛ يلزم تفويض إدارة المشتريات والمحاسبة للاعتماد أو العكس.</p>}
      <p className="text-sm">يقبل المخزون الحالي تكلفة وحدة دقيقة فقط. يُرفض الصنف المباع أو المحجوز أو المصحح، والبواقي التي لا يمكن تمثيلها في تكلفة الوحدة؛ لا يعاد حساب ربح مبيعات سابقة.</p>
      <fieldset disabled={busy||pending||reversePending} className="grid gap-3 sm:grid-cols-2">
        {purchases.length>0&&<label className="sm:col-span-2">اختيار شراء من القائمة الحالية<select className="block w-full rounded border p-2" value={purchases.some(p=>p.id===linesText)?linesText:''} onChange={e=>choosePurchase(e.target.value)}><option value="">اختر شراءً ثم راجع مكونات التكلفة</option>{purchases.filter(p=>p.status==='in_stock'&&!p.supplierId.startsWith('__')&&['IQD','USD'].includes(p.purchaseCurrency)).map(p=><option key={p.id} value={p.id}>{p.name} — {p.supplierName??p.supplierId} — {p.quantity} — {p.purchaseCurrency}</option>)}</select></label>}
        <label>مرجع المورد<input className="block w-full rounded border p-2" value={supplierId} onChange={e=>{setSupplierId(e.target.value);setPreview(null);}} /></label>
        <label>مرجع مستند التكلفة (فريد)<input className="block w-full rounded border p-2" value={sourceRef} onChange={e=>{setSourceRef(e.target.value);setPreview(null);}} /></label>
        <label>تاريخ الاعتراف<input className="block w-full rounded border p-2" type="date" value={effectiveDate} onChange={e=>{setEffectiveDate(e.target.value);setPreview(null);}} /></label>
        <label>العملة<select className="block w-full rounded border p-2" value={currency} onChange={e=>{setCurrency(e.target.value as 'IQD'|'USD');setPreview(null);}}><option>IQD</option><option>USD</option></select></label>
        <label className="sm:col-span-2">سبب مستندي<input className="block w-full rounded border p-2" value={reason} onChange={e=>{setReason(e.target.value);setPreview(null);}} /></label>
        <label className="sm:col-span-2">بنود الشراء: مرجع شراء في كل سطر؛ للأوزان: مرجع الشراء | الوزن | مرجع إثبات الوزن<textarea dir="ltr" className="block w-full rounded border p-2" rows={3} value={linesText} onChange={e=>{setLinesText(e.target.value);setPreview(null);}} /></label>
      </fieldset>
      {components.map((c,i)=><fieldset key={c.id} disabled={busy||pending||reversePending} className="grid gap-2 rounded border p-3 sm:grid-cols-3">
        <legend>مكون تكلفة {i+1}</legend>
        <label>نوع المكون<select className="block w-full rounded border p-2" value={c.kind} onChange={e=>{const kind=e.target.value as Component['kind'];changeComponent(i,{kind,...(kind==='supplier-discount'?{payeeKind:'supplier',partyId:supplierId,treatment:'capitalize'}:kind==='third-party-expense'?{payeeKind:'third-party',treatment:'expense'}:{})});}}>{[['shipping','شحن'],['handling','تحميل'],['transportation','نقل'],['other-eligible','تكلفة مؤهلة أخرى'],['third-party-expense','مصروف طرف ثالث'],['supplier-discount','خصم المورد']].map(([v,n])=><option key={v} value={v}>{n}</option>)}</select></label>
        <label>المبلغ (دينار صحيح/دولار بسنتين)<input className="block w-full rounded border p-2" value={c.amount} onChange={e=>changeComponent(i,{amount:e.target.value})} /></label>
        {c.kind==='supplier-discount'&&<label>نسبة خصم اختيارية (المبلغ صفر)<input className="block w-full rounded border p-2" value={c.discountPercent??''} onChange={e=>changeComponent(i,{discountPercent:e.target.value||undefined})} /></label>}
        <label>المعالجة<select className="block w-full rounded border p-2" value={c.treatment} onChange={e=>changeComponent(i,{treatment:e.target.value as Component['treatment']})}><option value="capitalize">رسملة في المخزون</option><option value="expense">مصروف غير مرسمل</option></select></label>
        <label>صاحب المطالبة<select className="block w-full rounded border p-2" value={c.payeeKind} onChange={e=>changeComponent(i,{payeeKind:e.target.value as Component['payeeKind'],partyId:e.target.value==='supplier'?supplierId:''})}><option value="supplier">المورد</option><option value="third-party">ناقل/طرف ثالث مستقل</option></select></label>
        <label>مرجع الطرف<input className="block w-full rounded border p-2" value={c.partyId} onChange={e=>changeComponent(i,{partyId:e.target.value})} /></label>
        <label>اسم الطرف المستندي<input className="block w-full rounded border p-2" value={c.partyName} onChange={e=>changeComponent(i,{partyName:e.target.value})} /></label>
        <label>مرجع فاتورة/إثبات المكون<input className="block w-full rounded border p-2" value={c.evidenceRef} onChange={e=>changeComponent(i,{evidenceRef:e.target.value})} /></label>
        <label>أساس التوزيع<select className="block w-full rounded border p-2" value={c.basis} onChange={e=>changeComponent(i,{basis:e.target.value as Component['basis']})}><option value="value">صافي القيمة</option><option value="quantity">الكمية</option><option value="weight">وزن مستندي</option><option value="manual">توزيع يدوي صريح</option></select></label>
        {c.basis==='manual'&&<label className="sm:col-span-3">مرجع الشراء | التخصيص بالوحدة الصغرى (دينار/سنت)، لكل بند مرة واحدة<textarea dir="ltr" className="block w-full rounded border p-2" value={c.manual} onChange={e=>changeComponent(i,{manual:e.target.value})} /></label>}
        <button type="button" disabled={components.length===1} onClick={()=>{setPreview(null);setComponents(x=>x.filter((_,n)=>n!==i));}}>إزالة المكون من المسودة</button>
      </fieldset>)}
      <div className="flex flex-wrap gap-3">
        <button className="rounded border px-3 py-2" disabled={busy||pending||reversePending||components.length>=30} onClick={()=>{setComponents(x=>[...x,emptyComponent()]);setPreview(null);}}>إضافة مكون</button>
        <button className="rounded border px-3 py-2" disabled={busy||pending||reversePending} onClick={previewCost}>معاينة دون ترحيل</button>
        {canManage&&<button className="rounded bg-primary px-3 py-2 text-primary-foreground" disabled={busy||reversePending||(!preview&&!pending)} onClick={submit}>{pending?'إعادة المحاولة بنفس هوية الطلب':'اعتماد تكلفة الوصول والمطالبات'}</button>}
      </div>
      {preview&&<div className="overflow-x-auto"><p>رسملة: {money(preview.capitalizedUnits,currency)} {currency}؛ مصروف: {money(preview.expenseUnits,currency)}؛ تغير ذمة المورد: {money(preview.supplierDeltaUnits,currency)}؛ مطالبات الأطراف الثالثة: {money(preview.thirdPartyUnits,currency)}</p><table className="w-full"><thead><tr><th>مرجع الشراء</th><th>تكلفة أصلية</th><th>رسملة/خصم</th><th>كلفة اقتناء</th></tr></thead><tbody>{preview.lines.map((l:any)=><tr key={l.purchaseId}><td>{l.purchaseId}</td><td>{money(l.productUnits,currency)}</td><td>{money(l.capitalizedUnits,currency)}</td><td>{money(l.acquisitionUnits,currency)}</td></tr>)}</tbody></table></div>}
      <h3 className="font-semibold">المستندات والعكس المؤرخ</h3>
      {canManage&&<div className="flex flex-wrap gap-3"><label>تاريخ العكس<input type="date" disabled={busy||pending||reversePending} value={reverseDate} onChange={e=>setReverseDate(e.target.value)} /></label><label>سبب العكس<input disabled={busy||pending||reversePending} value={reverseReason} onChange={e=>setReverseReason(e.target.value)} /></label></div>}
      {docs.error&&<p role="alert">{docs.error.message}</p>}
      {docs.data?.map(d=><div key={d.id} className="flex flex-wrap items-center justify-between gap-2 border-b py-2"><span>{d.sourceRef} — {d.effectiveDate} — {d.kind==='reverse'?'عكس تكلفة':d.kind==='settlement'?(d.reversed?'سداد معكوس':'سداد'):d.kind==='settle-reverse'?'عكس سداد':d.reversed?'معكوس':'فعال'}</span>{canManage&&d.kind==='post'&&!d.reversed&&<button className="rounded border p-2" disabled={busy||pending||(reversePending&&reversal.current?.id!==d.id)||!reverseDate||reverseReason.trim().length<3} onClick={()=>reverseDocument(d.id)}>{reversePending&&reversal.current?.id===d.id?'إعادة محاولة العكس بنفس الهوية':'عكس '+d.id}</button>}</div>)}
      <h3 className="font-semibold">الذمم المستندية — تكلفة الوصول فقط ({currency})</h3>
      <p className="text-sm">لا يمثل تغير ذمة المورد هنا رصيده الكامل. لا مقاصة آلية؛ السداد النقدي يحتاج قاصة حالية ورصيداً كافياً، وغير النقدي حساباً موثقاً بعملة المطالبة.</p>
      <label>الكشف حتى تاريخ<input type="date" value={asOf} onChange={e=>setAsOf(e.target.value)} /></label>
      {liabilities.isLoading&&<p role="status">جارٍ تحميل أدلة الذمم؛ لم يُفترض رصيد صفري.</p>}
      {liabilities.error&&<p role="alert">{liabilities.error.message}</p>}
      {liabilities.data&&!liabilities.error&&<><p>أثر القاصة لهذه المستندات: {money(liabilities.data.cashUnits??'0',currency)} {currency}؛ أثر الحساب غير النقدي: {money(liabilities.data.bankUnits??'0',currency)}. الاستحقاق وحده لا يحرك النقد.</p>{liabilities.data.balances.map(b=><p key={b.partyId}>{b.partyId}: {b.amount} {currency}</p>)}
      <div className="overflow-x-auto"><table className="w-full"><thead><tr><th>التاريخ/المستند</th><th>الطرف</th><th>النوع</th><th>المبلغ</th><th>الرسملة</th><th>المصروف</th><th>الرصيد المتتابع</th><th>الإثبات الكامل</th></tr></thead><tbody>{liabilities.data.entries.map(e=><tr key={e.id}><td>{e.effectiveDate} — {e.sourceRef} — {e.documentKind==='reverse'?'عكس '+e.reversesId:e.documentKind==='settlement'?'سداد مرتبط':e.documentKind==='settle-reverse'?'عكس سداد '+e.reversesId:'استحقاق'}</td><td>{e.partyName} ({e.partyId})</td><td>{e.partyKind==='supplier'?'تغير المورد':'مطالبة طرف ثالث'}</td><td>{money(e.amountUnits,currency)}</td><td>{money(e.capitalizedUnits,currency)}</td><td>{money(e.expenseUnits,currency)}</td><td>{money(e.runningBalanceUnits,currency)}</td><td>{e.components.map((c:{id:string;kind:string;evidenceRef:string})=><div key={c.id}>{c.kind}: {c.evidenceRef}</div>)}</td></tr>)}</tbody></table></div></>}
      {canManage&&<details onToggle={e=>{if(e.currentTarget.open)setPaymentsOpen(true);}}><summary>سداد مطالبة تكلفة الوصول وعكس السداد</summary>{paymentsOpen&&<FreightPayments access={{canView,canManage}} currency={currency} documents={docs.error?[]:docs.data??[]} onComplete={refresh} blocked={busy||pending||reversePending} />}</details>}
      <p className="text-sm">مرتجع شراء بتكلفة وصول فعالة يحتاج اختيار سياسة proportional-nonrecoverable-freight-v1 في عملية مرتجع الفاتورة وإعدادًا مستقلًا على خادم التطوير. تُرفض المصادر غير المؤهلة؛ لا تُرد أجرة الناقل أو تُخفّض مطالبته تلقائيًا. يبقى الحارس الأصلي فعالًا دون سياسة صالحة.</p>
    </>}
    {message&&<p role="status">{message}</p>}
  </section>;
}
