import React, { useRef, useState } from 'react';
import { trpc } from '@/lib/trpc';
import { usePermissions } from '@/hooks/usePermissions';
import { businessDate } from '@shared/businessDate';
import AdvancesPartyPicker, { type PartyAdvanceSelection } from './advances-party';
import AdvancesHistorical from './advances-historical';

type Command = 'create'|'allocate'|'reverseAllocation'|'refund'|'reverseRefund'|'reverseFund'|'adoptPartyAdvance';
type Pending = {kind:Command;input:Record<string,unknown>};
function savedRequest(value:string|null):Pending|null {
  if(value===null)return null;
  try{
    const p=JSON.parse(value);
    if(!p||typeof p!=='object'||!['create','allocate','reverseAllocation','refund','reverseRefund','reverseFund','adoptPartyAdvance'].includes(p.kind)||!p.input||typeof p.input!=='object'||Array.isArray(p.input)||typeof p.input.requestId!=='string'||typeof p.input.supplierId!=='string'||p.input.approved!==true)throw Error('invalid saved request');
    return p;
  }catch{return {kind:'create',input:{invalid:true}};}
}
export default function AdvancesPanel({access,initialSupplierId='',initialPurchaseId=''}:{access?:{canView:boolean;canManage:boolean};initialSupplierId?:string;initialPurchaseId?:string}={}){
  const {permissions}=usePermissions();
  const canWrite=access?access.canManage:permissions.accountingManage&&permissions.suppliersManage&&permissions.purchasesManage;
  const [enabled,setEnabled]=useState(!!access?.canView),[supplierId,setSupplierId]=useState(initialSupplierId),[currency,setCurrency]=useState<'IQD'|'USD'>('IQD');
  const [kind,setKind]=useState<Command>(initialPurchaseId?'allocate':'create'),[fundId,setFundId]=useState(''),[amount,setAmount]=useState(''),[source,setSource]=useState(''),[credit,setCredit]=useState(false);
  const [reason,setReason]=useState(''),[approved,setApproved]=useState(false),[date,setDate]=useState(businessDate()),[targets,setTargets]=useState<Record<string,string>>({}),[eventId,setEventId]=useState('');
  const [dateFrom,setDateFrom]=useState(''),[dateTo,setDateTo]=useState(''),[partySelection,setPartySelection]=useState<PartyAdvanceSelection|null>(null);
  const scope=JSON.stringify([sessionStorage.getItem('currentStoreId'),sessionStorage.getItem('authOpenId')]);
  const storageKey=`xm-v2-advances:${scope}`;
  const [storageError,setStorageError]=useState('');
  const [pending,setPending]=useState<Pending|null>(()=>{try{return savedRequest(localStorage.getItem(storageKey));}catch{return {kind:'create',input:{invalid:true}};}});
  const [message,setMessage]=useState(''),[busy,setBusy]=useState(false);
  const [historicalPending,setHistoricalPending]=useState(false);
  const inFlight=useRef(false),pendingRef=useRef(pending),initialScope=useRef(scope);
  const utils=trpc.useUtils();
  const statement=trpc.v2advances.statement.useQuery({supplierId,dateFrom:dateFrom||undefined,dateTo:dateTo||undefined},{enabled:enabled&&!!supplierId,retry:false,refetchOnMount:'always'});
  const allocationPreview=trpc.v2advances.statement.useQuery({supplierId,dateTo:date},{enabled:enabled&&!!supplierId&&kind==='allocate'&&date!==businessDate(),retry:false,refetchOnMount:'always'});
  const suppliers=trpc.suppliers.list.useQuery(undefined,{enabled});
  const create=trpc.v2advances.create.useMutation(),allocate=trpc.v2advances.allocate.useMutation(),reverseAllocation=trpc.v2advances.reverseAllocation.useMutation(),refund=trpc.v2advances.refund.useMutation(),reverseRefund=trpc.v2advances.reverseRefund.useMutation(),reverseFund=trpc.v2advances.reverseFund.useMutation(),adopt=trpc.v2advances.adoptPartyAdvance.useMutation();
  async function send(p:Pending){
    if(!enabled||!canWrite||historicalPending||inFlight.current||p.input.invalid||initialScope.current!==scope) return;
    inFlight.current=true;
    setBusy(true);setMessage('جارٍ ترحيل الطلب نفسه…');
    try{
      const mutation={create,allocate,reverseAllocation,refund,reverseRefund,reverseFund,adoptPartyAdvance:adopt}[p.kind];
      const result=await mutation.mutateAsync(p.input as never);
      pendingRef.current=null;
      setMessage(`تم اعتماد العملية ${result.id}. لا تعِد الدفع.`);setPending(null);setApproved(false);
      try{localStorage.removeItem(storageKey);}catch{setStorageError('العملية معتمدة، لكن تعذر تنظيف التخزين؛ إعادة الطلب بنفس المفتاح آمنة.');}
      try{await Promise.all([utils.v2advances.invalidate(),utils.v2party?.invalidate(),utils.partyVouchers?.invalidate(),utils.unified?.invalidate(),utils.supplierPayments.invalidate(),utils.supplierPurchases.invalidate(),utils.suppliers.invalidate(),utils.accounting.invalidate(),utils.cashRegister.invalidate(),utils.v2preturn?.invalidate(),utils.v2freight?.invalidate()]);}
      catch{setMessage(`تم اعتماد العملية ${result.id}؛ تعذر تحديث العرض. حدّث البيانات فقط ولا تعِد الترحيل.`);}
    }catch(e){setMessage(`نتيجة الطلب غير مؤكدة أو مرفوضة: ${e instanceof Error?e.message:'راجع السجل'}. احتُفظ بالطلب الأصلي؛ لا تُنشئ بديلاً قبل التحقق.`);}
    finally{inFlight.current=false;setBusy(false);}
  }
  async function submit(e:React.FormEvent){
    e.preventDefault();if(historicalPending||pendingRef.current||inFlight.current||!enabled||!approved||!canWrite||initialScope.current!==scope||previewUnavailable||statement.isFetching||statement.error||(!statement.data&&!['create','adoptPartyAdvance'].includes(kind)))return;
    const input:Record<string,unknown>={supplierId,requestId:crypto.randomUUID(),effectiveDate:date,reason,approved:true};
    if(kind==='create') Object.assign(input,{currency,amount,kind:credit?'credit':'cash_advance',sourceReference:source});
    else if(kind==='adoptPartyAdvance'){
      if(!partySelection){setMessage('اختر سند سلفة طرف مثبتاً قبل الاعتماد.');return;}
      const {partyId,partyAdvanceId,sourceLedger,expectedRemaining}=partySelection;
      Object.assign(input,{partyId,partyAdvanceId,sourceLedger,expectedRemaining});
    }
    else{
      input.fundId=fundId;
      if(kind==='refund')input.amount=amount;
      if(kind==='reverseAllocation'||kind==='reverseRefund')input.eventId=eventId;
      if(kind==='allocate')input.targets=Object.entries(targets).filter(([,value])=>value.trim()).map(([purchaseId,value])=>({purchaseId,amount:value,expectedRemaining:commandInvoices?.find(i=>i.purchaseId===purchaseId)?.remaining??'0'}));
    }
    const p={kind,input};
    try{localStorage.setItem(storageKey,JSON.stringify(p));pendingRef.current=p;setPending(p);}catch{setStorageError('تعذر حفظ هوية الطلب؛ لم يحدث أي ترحيل.');return;}
    await send(p);
  }
  const data=!statement.error&&!statement.isFetching?statement.data:undefined;
  const historicalCommand=date!==businessDate();
  const commandInvoices=historicalCommand?allocationPreview.data?.invoices:data?.currentInvoices??data?.invoices;
  const commandFunds=data?.currentFunds??data?.funds;
  const commandEvents=data?.currentEvents??data?.events;
  const previewUnavailable=kind==='allocate'&&historicalCommand&&(!allocationPreview.data||allocationPreview.isFetching||!!allocationPreview.error);
  return <section dir="rtl" className="space-y-4 rounded border p-4" aria-label="سلف الموردين">
    <h2 className="text-xl font-bold">سلف الموردين وتخصيصات الفواتير</h2>
    <p>أصل مستقل حسب العملة. التخصيص لا يصرف نقداً مرة ثانية، ولا يغيّر لقطة «المدفوع عند الشراء». الأرصدة القديمة لا تُحوّل تلقائياً.</p>
    {initialPurchaseId&&<p>فاتورة الشراء المحددة: {initialPurchaseId}. اختر سلفة موجودة؛ التخصيص لا ينشئ صرفًا نقديًا جديدًا ولا يحدد المبلغ تلقائيًا.</p>}
    {!access&&<label><input type="checkbox" checked={enabled} onChange={e=>setEnabled(e.target.checked)}/> أوافق على استخدام قدرة السلف التطويرية المفعّلة صراحة لهذا المتجر</label>}
    {!enabled&&<p>القدرة متوقفة؛ لا تُقرأ أو تُرحّل بيانات السلف.</p>}
    {enabled&&<>
      <label>المورد <select aria-label="المورد" value={supplierId} disabled={!!pending||busy||historicalPending} onChange={e=>{setSupplierId(e.target.value);setTargets({});setFundId('');setEventId('');setPartySelection(null);setApproved(false);}}><option value="">اختر المورد</option>{suppliers.data?.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      <label>من <input aria-label="من تاريخ" type="date" value={dateFrom} onChange={e=>setDateFrom(e.target.value)}/></label>
      <label>إلى <input aria-label="إلى تاريخ" type="date" value={dateTo} onChange={e=>setDateTo(e.target.value)}/></label>
      <button type="button" onClick={()=>void statement.refetch()}>تحديث الكشف فقط</button>
      {statement.isFetching&&<p role="status">جارٍ تحديث المصادر؛ الأرصدة السابقة غير معتمدة حتى اكتمال القراءة.</p>}
      {statement.error&&<p role="alert">{statement.error.message}</p>}
      {data&&<>
        <h3>كشف المورد — الذمة والأصل منفصلان</h3>
        <p>رصيد الفترة حتى {data.asOf??dateTo??businessDate()}؛ المتاح الحالي بتاريخ {data.currentAsOf??businessDate()}. حركات الفترة لا تشمل الحركات اللاحقة، ومعاينة التخصيص أدناه مستقلة بتاريخ الأثر المختار.</p>
        {(['IQD','USD'] as const).map(c=><p key={c}>{c}: افتتاحي الذمة {data.payable.totalsByCurrency[c].opening}، ختاميها {data.payable.totalsByCurrency[c].closing}، حالياً {data.payable.totalsByCurrency[c].current}؛ افتتاحي السلف {data.assetByCurrency[c].opening}، ختاميها {data.assetByCurrency[c].closing}، حالياً {data.assetByCurrency[c].current}؛ فرق المطابقة {data.reconciliation[c]}</p>)}
        {data.exposure&&<>{(['IQD','USD'] as const).map(c=><p key={`credit-${c}`}>{c}: ائتمان مرتجعات المورد غير المخصص — {data.exposure.returnCreditsAvailable?`افتتاحي ${data.exposure.returnCredits[c].opening}، ختامي ${data.exposure.returnCredits[c].closing}، حالي ${data.exposure.returnCredits[c].current}`:'غير متاح؛ ليس صفراً'}</p>)}{!data.exposure.complete&&<p role="alert">مصدر ائتمان المرتجعات غير متاح؛ لا يمكن اعتماد إجمالي الأصول أو صافي اقتصادي نهائي.</p>}</>}
        {!!data.unassignedPayments.length&&<p role="alert">توجد دفعات عامة غير منسوبة لفواتير؛ حالة المتبقي ليست مثبتة لتلك العملة والتخصيص موقوف.</p>}
        <div className="overflow-auto"><table><thead><tr><th>الفاتورة</th><th>العملة</th><th>الأصل</th><th>دفع عند الشراء</th><th>مخصص من السلف</th><th>دفعة تاريخية مراجعة</th><th>متبقٍ موثق</th><th>الاستحقاق</th></tr></thead><tbody>{data.invoices.map(i=><tr key={i.purchaseId}><td>{i.name} — {i.purchaseId}</td><td>{i.currency}</td><td>{i.total}</td><td>{i.paidAtPurchase}</td><td>{i.allocated}</td><td>{i.historicalAllocated}</td><td>{i.remaining}{!i.evidenceComplete?' (دليل ناقص)':''}</td><td>{i.dueDate??'غير محدد'}{i.overdue?' — متأخر':''}</td></tr>)}</tbody></table></div>
        <h3>حركات ذمة المورد</h3><ul>{data.payable.entries.map(e=><li key={e.id}>{e.date} {e.description}: مدين {e.debit} / دائن {e.credit} {e.currency} — رصيد {e.runningBalance}</li>)}</ul>
        <h3>أصول السلف وإيصالات المصدر — المتاح الحالي مستقل عن الفترة</h3><ul>{data.funds.map(f=><li key={f.id}>{f.effectiveDate} — {f.id} — {f.amount} {f.currency} — متبقٍ اليوم {f.remaining}{f.periodRemaining!==undefined?` — متبقي نهاية الفترة ${f.periodRemaining}`:''} — مرجع {f.sourceReference}{f.partyId?` — الطرف ${f.partyId}`:''}{f.cashTransactionId?` — حركة أصلية ${f.cashTransactionId}`:''}{f.journalEntryId?` — قيد أصلي ${f.journalEntryId}`:''}</li>)}</ul>
        <h3>دفعات الشراء المخصصة داخل الفترة</h3><ul>{(data.periodAllocations??data.allocations).map(a=><li key={a.id}>فاتورة {a.purchaseId} — {a.amount} {a.currency} — دفعة {a.paymentId} — تخصيص {a.eventId} — أصل {a.fundId} (لا نقد إضافي)</li>)}</ul>
        <h3>حركات السلف والعكوس</h3><ul>{data.events.map(e=><li key={e.id}>{e.effectiveDate} {e.kind} {e.amount} {e.currency} — {e.id}{e.reversalOf?` / عكس ${e.reversalOf}`:''}</li>)}</ul>
        {data.exposure&&<><h3>مصادر أصول المورد وائتمان المرتجعات — سجل الفترة</h3><ul>{data.exposure.sources.map(s=><li key={s.eventKey}>{s.eventDate} — {s.label} — {s.amount} {s.currency} — مصدر {s.sourceId} / مرجع {s.ref}{s.remaining!==null&&` — متبقي نهاية الفترة ${s.remaining} / المتاح اليوم ${s.currentRemaining}`}{s.reversalOf&&` — عكس ${s.reversalOf}`}</li>)}</ul></>}
        <AdvancesHistorical key={data.supplier.id} data={data} canWrite={canWrite} blocked={!!pending||busy} onPending={setHistoricalPending} onCommitted={async()=>{await Promise.all([utils.v2advances.invalidate(),utils.supplierPayments.invalidate(),utils.supplierPurchases.invalidate(),utils.suppliers.invalidate()]);}}/>
      </>}
      {pending&&<aside role="alert"><p>طلب محفوظ لم تُحسم نتيجته محلياً: {pending.kind} / {String(pending.input.requestId??'بيانات تخزين غير صالحة')}. لا إعادة تلقائية ولا هوية بديلة.</p><button type="button" disabled={!canWrite||busy||!!pending.input.invalid} onClick={()=>void send(pending)}>إعادة الطلب الأصلي بنفس المفتاح</button></aside>}
      {canWrite&&<form onSubmit={submit}><fieldset disabled={!!pending||busy||historicalPending||!supplierId||!!statement.error||statement.isFetching} className="space-y-3">
        <label>الإجراء <select value={kind} onChange={e=>{setKind(e.target.value as Command);setApproved(false);}}><option value="create">سلفة نقدية أو رصيد دائن</option><option value="allocate">تخصيص إلى فواتير حقيقية</option><option value="reverseAllocation">عكس تخصيص</option><option value="refund">قبض رد السلفة</option><option value="reverseRefund">عكس الرد النقدي</option><option value="reverseFund">عكس أصل غير مخصص</option><option value="adoptPartyAdvance">نقل سلفة طرف قائمة بلا نقد</option></select></label>
        <label>تاريخ الأثر <input type="date" required value={date} max={businessDate()} onChange={e=>{setDate(e.target.value);setPartySelection(null);setApproved(false);}}/></label>
        {kind==='create'?<><label>العملة <select value={currency} onChange={e=>setCurrency(e.target.value as 'IQD'|'USD')}><option>IQD</option><option>USD</option></select></label><label><input type="checkbox" checked={credit} onChange={e=>setCredit(e.target.checked)}/> رصيد دائن موثق غير نقدي، وليس دفعة شراء ثانية</label><label>مرجع المستند <input required minLength={3} value={source} onChange={e=>setSource(e.target.value)}/></label></>:kind==='adoptPartyAdvance'?<AdvancesPartyPicker key={`${supplierId}:${date}`} supplierId={supplierId} effectiveDate={date} value={partySelection} onChange={value=>{setPartySelection(value);setApproved(false);}}/>:<label>السلفة <select required value={fundId} onChange={e=>{setFundId(e.target.value);setTargets({});setEventId('');setApproved(false);}}><option value="">اختر الأصل</option>{commandFunds?.map(f=><option key={f.id} value={f.id}>{f.id} / {f.currency} / متاح اليوم {f.remaining}</option>)}</select></label>}
        {(kind==='create'||kind==='refund')&&<label>المبلغ <input required inputMode="decimal" value={amount} onChange={e=>setAmount(e.target.value)}/></label>}
        {kind==='allocate'&&commandInvoices?.filter(i=>(!initialPurchaseId||supplierId!==initialSupplierId||i.purchaseId===initialPurchaseId)&&i.currency===commandFunds?.find(f=>f.id===fundId)?.currency).map(i=><label className="block" key={i.purchaseId}>{i.name} — المتبقي بتاريخ {date}: {i.remaining}: <input aria-label={`تخصيص ${i.purchaseId}`} disabled={!i.evidenceComplete||previewUnavailable} inputMode="decimal" value={targets[i.purchaseId]??''} onChange={e=>{setTargets({...targets,[i.purchaseId]:e.target.value});setApproved(false);}}/></label>)}
        {kind==='allocate'&&historicalCommand&&<p>معاينة التخصيص بتاريخ {date} منفصلة عن فترة الكشف وعن المتاح اليوم؛ الخادم يتحقق من الرصيدين قبل الاعتماد.{allocationPreview.error&&` تعذرت المعاينة: ${allocationPreview.error.message}`}</p>}
        {(kind==='reverseAllocation'||kind==='reverseRefund')&&<label>الحركة الأصلية <select required value={eventId} onChange={e=>setEventId(e.target.value)}><option value="">اختر الحركة</option>{commandEvents?.filter(e=>e.fundId===fundId&&e.kind===(kind==='reverseAllocation'?'allocation':'refund')&&!commandEvents.some(r=>r.reversalOf===e.id)).map(e=><option key={e.id} value={e.id}>{e.id} — {e.amount}</option>)}</select></label>}
        <label>السبب <input required minLength={3} maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label>
        <label><input type="checkbox" checked={approved} onChange={e=>setApproved(e.target.checked)}/> راجعت المورد والمستند والعملة وأوافق صراحة على الأثر المالي</label>
        <button type="submit" disabled={!approved||(kind==='adoptPartyAdvance'&&!partySelection)||previewUnavailable||(!data&&!['create','adoptPartyAdvance'].includes(kind))}>اعتماد العملية مرة واحدة</button>
      </fieldset></form>}
    </>}
    {(message||storageError)&&<p role="status">{message} {storageError}</p>}
  </section>;
}
