import React, { useEffect, useRef, useState } from 'react';
import { BankAccountSelect } from './bankSource';
import { trpc } from '@/lib/trpc';
import { businessDate, isCanonicalBusinessDate } from '@shared/businessDate';
import { parseUnits, limits, type Currency } from '@shared/operationMoney';
import { preturnPreview } from './preturnPreview';
import type { FreightPurchaseChoice } from './freight';

const proportionalPolicy = 'proportional-nonrecoverable-freight-v1' as const;
type Policy = 'original-cost-v1' | typeof proportionalPolicy;
export type PreturnBatchLine = { quantity:string; mode:'partial'|'full'; reducePayable:string; refund:string; futureCredit:string; bankRefund:string; bankAccountId:string; bankReference:string };
const emptyLine = ():PreturnBatchLine => ({quantity:'1',mode:'partial',reducePayable:'0',refund:'0',futureCredit:'0',bankRefund:'0',bankAccountId:'',bankReference:''});

/** Preview only: no inferred invoice identity, cost allocation or settlement split. */
export function reviewPreturnSelection(selected:Record<string,PreturnBatchLine>, sources:Record<string,any>, date:string, policy:Policy, bankEnabled:boolean):string {
  try {
    const items=Object.entries(selected);
    if(items.length<2||items.length>25)return 'اختر من بندين إلى 25 بنداً.';
    if(!isCanonicalBusinessDate(date)||date>businessDate())return 'تاريخ المرتجع غير صالح.';
    const first=sources[items[0][0]];
    if(!first)return 'انتظر تثبيت مصادر جميع البنود.';
    if(!['IQD','USD'].includes(first.currency)||!first.supplierId)return 'هوية المورد أو العملة غير مثبتة.';
    const currency=first.currency as Currency;
    const units=(value:string)=>parseUnits(value,currency,currency==='IQD'?limits.int:limits.journalUSD);
    const outstanding=units(first.outstanding), inventories=new Set<string>(), references=new Set<string>();
    let reduced=0n;
    for(const [id,line] of items){
      const s=sources[id];
      if(!s)return 'انتظر تثبيت مصادر جميع البنود.';
      if(s.purchaseId!==id||s.supplierId!==first.supplierId||s.currency!==currency||units(s.outstanding)!==outstanding)return 'يلزم المورد والعملة ولقطة الذمة نفسها لجميع البنود.';
      if(!s.inventoryId||inventories.has(s.inventoryId))return 'مصدر مخزون مكرر أو غير مثبت.';
      inventories.add(s.inventoryId);
      if((s.policy||'original-cost-v1')!==policy||(policy===proportionalPolicy&&!s.proportionalPolicyEnabled))return 'سياسة التكلفة غير مثبتة لجميع البنود.';
      if(!s.minimumEffectiveDate||date<s.minimumEffectiveDate)return 'التاريخ يسبق تسوية أحد البنود.';
      const p=preturnPreview(s,line.quantity,line.reducePayable,line.refund,bankEnabled?line.bankRefund:'0',line.futureCredit);
      if(p.error||!p.balanced)return p.error||'أكمل توزيع قيمة كل بند دون فرق تسوية.';
      if(!['full','partial'].includes(line.mode))return 'نوع المرتجع غير صالح.';
      if(line.mode==='full'&&Number(line.quantity)!==s.originalQuantity-s.priorQuantity)return 'المرتجع الكامل يحتاج كل الكمية الأصلية المتبقية غير المباعة.';
      const reduce=units(line.reducePayable),cash=units(line.refund),bank=units(line.bankRefund);
      if(!bankEnabled&&bank>0n)return 'الاسترداد البنكي غير مفعّل.';
      if(s.ambiguousPaymentIds?.length&&(reduce>0n||cash+bank>0n))return 'صالح الدفعات غير المنسوبة قبل خفض الذمة أو الاسترداد.';
      if(bank>0n){
        const ref=line.bankReference.trim();
        if(!line.bankAccountId.trim()||ref.length<3)return 'يلزم حساب ومرجع استرداد بنكي مستقل لكل بند.';
        if(references.has(ref))return 'مرجع استرداد بنكي مكرر بين البنود.';
        references.add(ref);
      }else if(line.bankAccountId||line.bankReference)return 'لا تُرسل بيانات بنك دون مبلغ استرداد.';
      reduced+=reduce;
    }
    return reduced>outstanding?'مجموع خفض الذمة يتجاوز رصيد المورد.':'';
  }catch{return 'تعذرت مطابقة مبالغ أو مصادر البنود؛ صحح المدخلات وأعد المعاينة.';}
}
function SourceLine({choice,value,onChange,onSource,locked,bankEnabled,policy}:{choice:FreightPurchaseChoice;value:PreturnBatchLine;onChange:(value:PreturnBatchLine)=>void;onSource:(id:string,data:any)=>void;locked:boolean;bankEnabled:boolean;policy:Policy}){
  const source=trpc.v2preturn.source.useQuery({optIn:true,purchaseId:choice.id,...(policy!=='original-cost-v1'?{policy}:{})},{retry:false,staleTime:0,gcTime:0,refetchOnWindowFocus:true});
  const fresh=!source.isError&&!source.isFetching&&!source.isPlaceholderData?source.data:null;
  // Older preview DTOs omitted supplierId. The selected real row supplies that
  // display hint only; the server still locks and validates every supplier.
  useEffect(()=>{onSource(choice.id,fresh?{...fresh,supplierId:fresh.supplierId??choice.supplierId}:null);return()=>onSource(choice.id,null);},[choice.id,choice.supplierId,fresh,onSource]);
  const preview=fresh?preturnPreview(fresh,value.quantity,value.reducePayable,value.refund,bankEnabled?value.bankRefund:'0',value.futureCredit):null;
  return <fieldset disabled={locked} className="space-y-2 rounded border p-3">
    <legend>{choice.name} · <bdi>{choice.id}</bdi></legend>
    {source.isError&&<p role="alert">تعذرت معاينة هذا البند: {source.error.message}<button type="button" onClick={()=>void source.refetch()}>إعادة معاينة البند</button></p>}
    {!fresh&&<p role="status">المصدر غير مثبت حالياً؛ الاعتماد متوقف وليس الرصيد صفراً.</p>}
    {fresh&&<p>العملة {fresh.currency}؛ المتاح {fresh.eligibleQuantity}؛ سبق إرجاع {fresh.priorQuantity}؛ متبقي المصدر {fresh.sourceOutstanding}؛ استرداد موثق {fresh.refundable}؛ أقدم تاريخ {fresh.minimumEffectiveDate}. {fresh.ambiguousPaymentIds?.length?'دفعات تاريخية غير منسوبة؛ راجعها من نموذج البند المنفرد قبل خفض الذمة أو الاسترداد.':''}</p>}
    <div className="grid gap-2 sm:grid-cols-2">
      <label>نوع المرتجع {choice.id}<select aria-label={`نوع المرتجع ${choice.id}`} value={value.mode} onChange={e=>onChange({...value,mode:e.target.value as PreturnBatchLine['mode'],...(e.target.value==='full'&&fresh?{quantity:String(fresh.originalQuantity-fresh.priorQuantity)}:{})})}><option value="partial">جزئي</option><option value="full">كل الكمية الأصلية المتبقية</option></select></label>
      <label>كمية {choice.id}<input aria-label={`كمية ${choice.id}`} type="number" min="1" max={fresh?.eligibleQuantity||100000} readOnly={value.mode==='full'} value={value.quantity} onChange={e=>onChange({...value,quantity:e.target.value})}/></label>
      {(['reducePayable','refund','futureCredit'] as const).map((key,i)=><label key={key}>{['خفض الذمة','استرداد نقدي','رصيد مورد مستقبلي'][i]} {choice.id}<input aria-label={`${key} ${choice.id}`} inputMode="decimal" value={value[key]} onChange={e=>onChange({...value,[key]:e.target.value})}/></label>)}
      {bankEnabled&&<><label>استرداد بنكي أو محفظة {choice.id}<input aria-label={`bankRefund ${choice.id}`} value={value.bankRefund} inputMode="decimal" onChange={e=>onChange({...value,bankRefund:e.target.value})}/></label>{fresh && /[1-9]/.test(value.bankRefund) && <BankAccountSelect enabled={bankEnabled} disabled={locked} currency={fresh.currency} value={value.bankAccountId} onChange={id=>onChange({...value,bankAccountId:id})}/>}<label>مرجع تحويل مستقل {choice.id}<input value={value.bankReference} onChange={e=>onChange({...value,bankReference:e.target.value})}/></label></>}
    </div>
    {fresh&&preview&&<p role="status">{preview.error||`قيمة البند ${preview.supplierAmount} ${fresh.currency}؛ أثر كلفة المخزون ${preview.inventoryCostIqd} IQD؛ ${preview.balanced?'التسوية متوازنة':`فرق التسوية ${preview.difference}`}`}</p>}
    {preview&&'calculation' in preview&&preview.calculation&&<p>شحن مستقل غير مسترد {preview.calculation.nonRecoverableFreightIqd} IQD؛ لا تخفيض لمطالبة الناقل. كلفة المبيعات التاريخية المحفوظة {preview.calculation.historicalSoldCostIqd} IQD.</p>}
  </fieldset>;
}
/** Multi-item submission groups existing per-item documents atomically. It does
 * not infer an invoice grouping from names/dates or rewrite purchase receipts. */
export default function V6BPurchaseReturns({choices,canManage,bankEnabled}:{choices:FreightPurchaseChoice[];canManage:boolean;bankEnabled:boolean}){
  const [selected,setSelected]=useState<Record<string,PreturnBatchLine>>({});
  const [sources,setSources]=useState<Record<string,any>>({});
  const sourcesRef=useRef(sources);sourcesRef.current=sources;
  const [policy,setPolicy]=useState<Policy>('original-cost-v1'),[policyAcknowledged,setPolicyAcknowledged]=useState(false);
  const [date,setDate]=useState(businessDate()),[reason,setReason]=useState(''),[reference,setReference]=useState(''),[approved,setApproved]=useState(false);
  const sourceCallback=useRef((id:string,data:any)=>{setApproved(false);setSources(previous=>previous[id]===data?previous:{...previous,[id]:data});}).current;
  const scope=JSON.stringify([sessionStorage.getItem('currentStoreId'),sessionStorage.getItem('authOpenId')]);
  const initialScope=useRef(scope),key=`xm-v6B-preturn:${scope}`;
  const [pending,setPending]=useState<any>(()=>{try{const raw=localStorage.getItem(key);if(!raw)return null;const saved=JSON.parse(raw);return saved?.optIn===true&&typeof saved.requestId==='string'&&Array.isArray(saved.items)?saved:{invalid:true};}catch{return {invalid:true};}});
  const pendingRef=useRef(pending);pendingRef.current=pending;
  const [message,setMessage]=useState(''),[busy,setBusy]=useState(false),[refreshFailed,setRefreshFailed]=useState(false);
  const inFlight=useRef(false),utils=trpc.useUtils(),create=trpc.v2preturn.createMany.useMutation();
  const refresh=async()=>{
    const results=await Promise.allSettled([utils.v2preturn.invalidate(),utils.supplierPurchases.invalidate(),utils.suppliers.invalidate(),utils.supplierPayments.invalidate(),utils.inventory.invalidate(),utils.cashRegister.invalidate(),utils.v2bank?.invalidate(),utils.v2advances?.invalidate(),utils.v2freight?.invalidate(),utils.accounting.invalidate(),utils.reports?.invalidate(),utils.unified?.invalidate()]);
    setRefreshFailed(results.some(r=>r.status==='rejected'));
  };
  async function send(input:any){
    if(!canManage||input.invalid||inFlight.current||scope!==initialScope.current)return;
    inFlight.current=true;setBusy(true);
    try{
      const result=await create.mutateAsync(input);
      setMessage(`اعتمدت جميع البنود بإيصال ${result.id}. مستندات العكس المستقلة: ${result.documents.map(d=>d.id).join('، ')}. لا تُعد الدفع.`);
      pendingRef.current=null;setPending(null);setSelected({});setApproved(false);
      try{localStorage.removeItem(key);}catch{setMessage(`الإيصال ${result.id} معتمد؛ تعذر تنظيف التخزين. إعادة المفتاح الأصلي لا تُكرر الترحيل.`);}
      await refresh();
    }catch(error){setMessage(`النتيجة مرفوضة أو غير مؤكدة: ${error instanceof Error?error.message:'راجع الإيصال'}. احتُفظ بكل البنود والمفتاح الأصلي؛ لا تنشئ طلباً بديلاً.`);}
    finally{inFlight.current=false;setBusy(false);}
  }
  const selectionError=reviewPreturnSelection(selected,sources,date,policy,bankEnabled);
  const ready=!selectionError&&(policy==='original-cost-v1'||policyAcknowledged)&&Object.keys(selected).every(id=>choices.some(c=>c.id===id));
  async function submit(e:React.FormEvent){
    e.preventDefault();if(!canManage||!approved||!ready||inFlight.current||pendingRef.current||scope!==initialScope.current||reviewPreturnSelection(selected,sourcesRef.current,date,policy,bankEnabled))return;
    const input={optIn:true as const,policy,requestId:crypto.randomUUID(),effectiveDate:date,reason,supplierReference:reference,
      items:Object.entries(selected).map(([purchaseId,line])=>({purchaseId,inventoryId:sourcesRef.current[purchaseId].inventoryId,expectedSnapshot:sourcesRef.current[purchaseId].snapshot,quantity:Number(line.quantity),mode:line.mode,reducePayable:line.reducePayable,refund:line.refund,futureCredit:line.futureCredit,...(bankEnabled&&/[1-9]/.test(line.bankRefund)?{bankRefund:line.bankRefund,bankAccountId:line.bankAccountId,bankReference:line.bankReference}:{})}))};
    try{localStorage.setItem(key,JSON.stringify(input));}catch{setMessage('تعذر حفظ هوية الطلب؛ لم يحدث ترحيل.');return;}
    pendingRef.current=input;setPending(input);await send(input);
  }
  const locked=busy||!!pending||!canManage;
  return <section className="space-y-3" aria-label="مرتجع متعدد البنود">
    <p>اختر أجهزة مسلسلة وإكسسوارات وقطع غيار فعلية من المورد والعملة نفسيهما. تُعتمد جميعها في معاملة واحدة أو لا يُعتمد أي منها. تُحفظ مستندات الأصل والعكس لكل بند؛ لا ادعاء بأنها فاتورة تاريخية واحدة. لا توزيع تلقائي للخصم أو الشحن أو الدفعات؛ تستخدم كلفة المصدر المثبتة والسياسة المعتمدة فقط.</p>
    <form onSubmit={submit}>
      <fieldset disabled={locked} className="space-y-3">
        {choices.map(choice=><label key={choice.id} className="block"><input type="checkbox" checked={!!selected[choice.id]} onChange={e=>{setApproved(false);setSelected(previous=>{const next={...previous};if(e.target.checked)next[choice.id]=emptyLine();else delete next[choice.id];return next;});}}/>{choice.name} · <bdi>{choice.id}</bdi></label>)}
        <label>سياسة تكلفة جميع البنود<select aria-label="سياسة تكلفة جميع البنود" value={policy} onChange={e=>{setPolicy(e.target.value as Policy);setPolicyAcknowledged(false);setApproved(false);setSources({});sourcesRef.current={};}}><option value="original-cost-v1">الكلفة الأصلية — رفض تكلفة الوصول الفعالة</option><option value={proportionalPolicy}>التوزيع النسبي المثبت — الشحن المستقل غير مسترد (IQD)</option></select></label>
        {policy===proportionalPolicy&&<label><input type="checkbox" checked={policyAcknowledged} onChange={e=>{setPolicyAcknowledged(e.target.checked);setApproved(false);}}/>راجعت سياسة كل مصدر: شحن الطرف الثالث غير مسترد ولا تتغير مطالبة الناقل أو كلفة المبيعات التاريخية؛ يلزم اعتماد الخادم ودليل توزيع الوحدة الدقيق.</label>}
        <label>تاريخ المرتجع المتعدد<input type="date" max={businessDate()} required value={date} onChange={e=>{setDate(e.target.value);setApproved(false);}}/></label>
        <label>مرجع إشعار المورد<input required minLength={3} maxLength={120} value={reference} onChange={e=>{setReference(e.target.value);setApproved(false);}}/></label>
        <label>سبب المرتجع المتعدد<input required minLength={3} maxLength={500} value={reason} onChange={e=>{setReason(e.target.value);setApproved(false);}}/></label>
      </fieldset>
      {choices.filter(c=>selected[c.id]).map(choice=><SourceLine key={`${choice.id}:${policy}`} choice={choice} policy={policy} value={selected[choice.id]} locked={locked} bankEnabled={bankEnabled} onSource={sourceCallback} onChange={line=>{setSelected(previous=>({...previous,[choice.id]:line}));setApproved(false);}}/>)}
      {selectionError&&Object.keys(selected).length>=2&&<p role="alert">{selectionError}</p>}
      <label><input type="checkbox" checked={approved} disabled={locked} onChange={e=>setApproved(e.target.checked)}/>راجعت كل البنود والتسويات وأعتمدها معاً دون إعادة صرف السلف</label>
      <button type="submit" disabled={locked||!approved||!ready}>اعتماد المرتجع المتعدد مرة واحدة</button>
    </form>
    {pending&&<aside role="alert"><p>طلب محفوظ: {pending.requestId||'تخزين غير صالح'}. لا يُحذف طلب غير محسوم ولا تُنشأ هوية بديلة.</p><button type="button" disabled={busy||!canManage||!!pending.invalid} onClick={()=>void send(pending)}>إعادة جميع البنود بنفس المفتاح</button></aside>}
    {message&&<p role="status">{message}</p>}
    {refreshFailed&&<p role="alert">الإيصال ثابت، لكن تعذر تحديث العرض. <button type="button" onClick={()=>void refresh()}>تحديث القراءات فقط</button></p>}
    <p>العكس من سجل المرتجعات بالمستند المستقل لكل بند بعد إعادة تخصيص أي رصيد مستخدم؛ تبقى مراجعة الهوية والمخزون والتمويل مطلوبة.</p>
  </section>;
}
