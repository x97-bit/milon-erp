import React, { useState } from 'react';
import { BankAccountSelect } from './bankSource';
import { trpc } from '@/lib/trpc';
import { usePermissions } from '@/hooks/usePermissions';
import { businessDate } from '@shared/businessDate';
import PreturnPaymentReconciliation from './preturnPayment';
import { preturnPreview } from './preturnPreview';
import V6BPurchaseReturns from './v6BPurchaseReturns';
import type { FreightPurchaseChoice } from './freight';

/** Parent passes enabled only after the store's server-side V2 capability check. */
export default function PreturnPanel({ enabled = false, bankEnabled = false, initialPurchaseId = '', purchaseChoices = [] }: { enabled?: boolean; bankEnabled?: boolean; initialPurchaseId?: string; purchaseChoices?: FreightPurchaseChoice[] }) {
  const [optIn, setOptIn] = useState(false);
  const [multiple,setMultiple] = useState(false);
  const { permissions, isAdmin } = usePermissions();
  if (!enabled) return <section dir="rtl"><h3>مرتجع المورد — تطوير</h3><p>الميزة غير مفعلة لهذا المتجر؛ مسارات الشراء الحالية لم تتغير.</p></section>;
  if (!isAdmin && (!permissions.purchasesView || !permissions.accountingView)) return <p dir="rtl">ليس لديك صلاحية عرض مرتجعات المورد.</p>;
  return <section dir="rtl" className="space-y-4 rounded border p-4" aria-label="مرتجع المورد التطويري">
    <h3 className="font-semibold">مرتجع المورد — سياسة تطوير اختيارية</h3>
    <p>سعر الشراء الأصلي؛ لا تعديل للفاتورة أو تكلفة المبيعات السابقة. الاسترداد النقدي في قاصة اليوم؛ الاسترداد البنكي يحتاج حسابًا من المتجر والعملة نفسيهما وتفعيل البنك. الكلفة المصححة تُقبل بعد التصالح دون إعادة كتابة أصل الشراء. الرصيد المستقبلي مستقل عن الذمة حتى تخصيصه.</p>
    <label className="flex gap-2"><input type="checkbox" checked={optIn} onChange={e => setOptIn(e.target.checked)} />أوافق صراحة على معاينة سياسة المرتجع لهذا المتجر؛ الافتراضي original-cost-v1</label>
    {optIn && purchaseChoices.length>1 && <label><input type="checkbox" checked={multiple} onChange={e=>setMultiple(e.target.checked)}/>مرتجع جزئي أو كامل متعدد البنود من المشتريات الظاهرة بسياسة التكلفة المثبتة؛ التبديل يحفظ النموذج الآخر ولا يلغي طلبه</label>}
    {optIn && <div hidden={multiple}><ActivePreturn key={initialPurchaseId} canManage={Boolean(isAdmin || (permissions.purchasesManage && permissions.inventoryManage && permissions.accountingManage))} bankEnabled={bankEnabled} initialPurchaseId={initialPurchaseId} /></div>}
    {optIn && purchaseChoices.length>1 && <div hidden={!multiple}><V6BPurchaseReturns choices={purchaseChoices} canManage={Boolean(isAdmin || (permissions.purchasesManage && permissions.inventoryManage && permissions.accountingManage))} bankEnabled={bankEnabled}/></div>}
  </section>;
}
function ActivePreturn({ canManage, bankEnabled, initialPurchaseId }: { canManage: boolean; bankEnabled: boolean; initialPurchaseId: string }) {
  const [purchaseId, setPurchaseId] = useState(initialPurchaseId), [lookup, setLookup] = useState('');
  const [quantity, setQuantity] = useState('1'), [mode, setMode] = useState<'full'|'partial'>('partial');
  const [effectiveDate, setDate] = useState(businessDate()), [reducePayable, setReduce] = useState('0'), [refund, setRefund] = useState('0'), [futureCredit, setFuture] = useState('0');
  const [bankRefund,setBankRefund] = useState('0'), [bankAccountId,setBankAccount] = useState(''), [bankReference,setBankReference] = useState(''), [showReconciliation,setShowReconciliation] = useState(false);
  const [supplierReference, setReference] = useState(''), [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false), [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [frozen, setFrozen] = useState<any>(null), [outcome, setOutcome] = useState('');
  const [creditId, setCreditId] = useState(''), [targetPurchase, setTarget] = useState(''), [creditAmount, setCreditAmount] = useState('0');
  const [reverseId, setReverseId] = useState(''), [reverseReason, setReverseReason] = useState(''), [received, setReceived] = useState(false), [allocationId, setAllocationId] = useState('');
  const [aux, setAux] = useState<{ kind: 'allocate'|'reverse'|'reverseAllocation'; input: any } | null>(null);
  const [selectedPolicy,setPolicy] = useState<'original-cost-v1'|'proportional-nonrecoverable-freight-v1'>('original-cost-v1');
  const [policyAcknowledged,setPolicyAcknowledged] = useState(false);
  const utils = trpc.useUtils();
  const source = trpc.v2preturn.source.useQuery({ optIn: true, purchaseId: lookup, ...(selectedPolicy !== 'original-cost-v1' ? {policy:selectedPolicy} : {}) }, { enabled: Boolean(lookup), retry: false, staleTime: 0, gcTime: 0 });
  const history = trpc.v2preturn.list.useQuery({ optIn: true }, { retry: false, staleTime: 0, gcTime: 0 });
  const [refreshFailed, setRefreshFailed] = useState(false);
  const refresh = async () => {
    const results = await Promise.allSettled([utils.v2preturn.invalidate(), utils.supplierPurchases?.invalidate(), utils.suppliers?.invalidate(), utils.inventory?.invalidate(), utils.cashRegister?.invalidate(), utils.v2bank?.invalidate(), utils.accounting?.invalidate(), utils.v2freight?.invalidate(), utils.v2advances?.invalidate(), utils.reports?.invalidate()]);
    setRefreshFailed(results.some(r => r.status === 'rejected'));
  };
  const create = trpc.v2preturn.create.useMutation({ onSuccess: async data => { setOutcome(`تم الاعتماد: ${data.id} — ${data.supplierAmount} ${data.currency}؛ النقد ${data.refund}؛ البنك ${data.bankRefund || '0'}؛ تاريخ التسوية ${data.settlementDate || 'لا توجد حركة نقدية'}`); await refresh(); }, onError: error => setOutcome(error.message) });
  const allocate = trpc.v2preturn.allocateCredit.useMutation({ onSuccess: async data => { setOutcome(`تم التخصيص ${data.id}`); await refresh(); }, onError: error => setOutcome(error.message) });
  const reverse = trpc.v2preturn.reverse.useMutation({ onSuccess: async data => { setOutcome(`تم العكس ${data.id}`); await refresh(); }, onError: error => setOutcome(error.message) });
  const reverseAllocation = trpc.v2preturn.reverseAllocation.useMutation({ onSuccess: async data => { setOutcome(`تم عكس التخصيص ${data.id}`); await refresh(); }, onError: error => setOutcome(error.message) });
  const busy = create.isPending || allocate.isPending || reverse.isPending || reverseAllocation.isPending;
  const locked = busy || frozen !== null || aux !== null;
  const newOperation = () => { create.reset(); allocate.reset(); reverse.reset(); reverseAllocation.reset(); setFrozen(null); setAux(null); setRequestId(crypto.randomUUID()); setConfirmed(false); setReceived(false); setOutcome(''); };
  const preview = source.data && !source.isError ? preturnPreview(source.data, quantity, reducePayable, refund, bankEnabled ? bankRefund : '0', futureCredit) : null;
  const ready = selectedPolicy === 'original-cost-v1' || (!!preview && !preview.error && preview.balanced && policyAcknowledged && source.data?.policy === selectedPolicy);
  const submit = () => {
    if (!canManage || !confirmed || (!frozen && (!ready || !source.data || source.isError || source.isFetching))) return;
    const input = frozen || { optIn: true as const, policy: selectedPolicy, requestId, purchaseId: lookup, inventoryId: source.data!.inventoryId, expectedSnapshot: source.data!.snapshot, quantity: Number(quantity), mode, effectiveDate, reducePayable, refund, futureCredit, supplierReference, reason, ...(bankEnabled && bankRefund !== '0' ? {bankRefund,bankAccountId,bankReference} : {}) };
    setFrozen(input); create.mutate(input);
  };
  const submitAux = (kind: 'allocate'|'reverse'|'reverseAllocation') => {
    if (!canManage || !confirmed || (kind === 'reverse' && !received && !aux) || (aux && aux.kind !== kind)) return;
    const input = aux?.input || (kind === 'allocate' ? { optIn:true as const,requestId,creditId,purchaseId:targetPurchase,amount:creditAmount,effectiveDate,...(selectedPolicy!=='original-cost-v1'?{policy:selectedPolicy}:{}) }
      : kind === 'reverse' ? { optIn:true as const,requestId,id:reverseId,effectiveDate,reason:reverseReason,physicallyReceived:true as const }
      : { optIn:true as const,requestId,id:allocationId,effectiveDate,reason:reverseReason });
    setAux({kind,input});
    if(kind==='allocate')allocate.mutate(input); else if(kind==='reverse')reverse.mutate(input); else reverseAllocation.mutate(input);
  };
  return <div className="space-y-4" onChangeCapture={e => { if ((e.target as HTMLInputElement).type !== 'checkbox') setConfirmed(false); }}>
    {selectedPolicy !== 'original-cost-v1' && <div className="rounded border p-3"><p>سياسة تطوير تتطلب اختيارًا مستقلًا من إعدادات الخادم. لا استرداد تلقائي من الناقل؛ تُحمّل حصة الشحن المستقل غير المسترد إلى كلفة المرتجع. تبقى مطالبة الناقل والكلفة المباعة تاريخيًا والمصروفات السابقة دون تغيير. لا تقبل وحدة كلفة غير دقيقة أو مصدرًا مصححًا أو مدمجًا.</p><label><input type="checkbox" checked={policyAcknowledged} disabled={locked} onChange={e=>{setPolicyAcknowledged(e.target.checked);setConfirmed(false);}} />راجعت أن الشحن المستقل غير قابل للاسترداد وأن المطالبة لا تتغير</label></div>}
    <form onSubmit={e => { e.preventDefault(); if (!locked) { setLookup(purchaseId.trim()); setConfirmed(false); } }} className="flex gap-2">
      <label>مرجع الشراء الأصلي <input className="border p-2" value={purchaseId} disabled={locked} onChange={e => setPurchaseId(e.target.value)} /></label>
      <button className="border p-2" disabled={locked || !purchaseId.trim()}>معاينة المصدر المقفل</button>
    </form>
    {source.isFetching && <p role="status">جارٍ قراءة المصدر…</p>}
    {source.isError && <div role="alert">تعذرت المعاينة: {source.error.message}<button onClick={() => source.refetch()}>إعادة المحاولة</button></div>}
    {source.data && !source.isError && <div className="rounded bg-muted p-3"><p>{source.data.name} — {source.data.supplierName} — IMEI {source.data.imei || 'صنف كمي'}</p><p>المتاح {source.data.eligibleQuantity} من الأصل {source.data.originalQuantity}؛ سبق إرجاع {source.data.priorQuantity}. الوحدة الأصلية {source.data.originalUnitCost} {source.data.currency}؛ كلفتها {source.data.originalUnitCostIqd} IQD. ذمة المورد {source.data.outstanding}؛ المتبقي لهذا الشراء {source.data.sourceOutstanding ?? source.data.outstanding}؛ الاسترداد المثبت {source.data.refundable}. التصحيحات الموثقة {source.data.correctionCount || 0}.</p></div>}
    {source.data?.correctionCount ? <p>أصل الفاتورة المحفوظ: {source.data.originalReceiptUnitCost} {source.data.currency}؛ كلفته {source.data.originalReceiptUnitCostIqd} IQD. تعتمد المعاينة الكلفة المصححة المثبتة ولا تعيد كتابة التاريخ.</p> : null}
    {source.data?.minimumEffectiveDate && <p>أقدم تاريخ مسموح بعد جميع التسويات: {source.data.minimumEffectiveDate}</p>}
    {source.data?.ambiguousPaymentIds?.length ? <p role="alert">يلزم مصالحة الدفعات غير المخصصة قبل خفض الذمة أو الاسترداد: {source.data.ambiguousPaymentIds.join('، ')}</p> : null}
    {source.data?.paymentReferences?.length ? <ul aria-label="مراجع الدفعات المثبتة">{source.data.paymentReferences.map((p:any)=><li key={`${p.paymentId}:${p.reference}`}>دفعة {p.paymentId} — {p.kind}؛ المرجع {p.reference}؛ الوحدات الصغرى {p.units}</li>)}</ul> : null}
    <button disabled={locked || !canManage || !lookup} onClick={()=>setShowReconciliation(v=>!v)}>مصالحة الدفعات اللاحقة المخصصة</button>
    {showReconciliation && <PreturnPaymentReconciliation key={`${lookup}:${selectedPolicy}`} policy={selectedPolicy} purchaseId={lookup} canManage={canManage && !locked} onDone={refresh} />}
    <fieldset disabled={locked || !canManage} className="grid gap-3 sm:grid-cols-2">
      <label>تاريخ المستند <input type="date" min={source.data?.minimumEffectiveDate} max={businessDate()} value={effectiveDate} onChange={e => setDate(e.target.value)} /></label>
      <label>الكمية <input type="number" min="1" max={source.data?.eligibleQuantity || 100000} value={quantity} onChange={e => setQuantity(e.target.value)} /></label>
      <label>نوع المرتجع <select value={mode} onChange={e => {setMode(e.target.value as 'full'|'partial'); if(e.target.value==='full' && source.data)setQuantity(String(source.data.originalQuantity-source.data.priorQuantity));}}><option value="partial">جزئي</option><option value="full">كل الكمية المتبقية</option></select></label>
      <label>خفض الذمة <input value={reducePayable} inputMode="decimal" onChange={e => setReduce(e.target.value)} /></label>
      <label>استرداد نقدي مثبت <input value={refund} inputMode="decimal" onChange={e => setRefund(e.target.value)} /></label>
      {bankEnabled && <><label>استرداد بنكي مثبت أو محفظة <input value={bankRefund} inputMode="decimal" onChange={e=>setBankRefund(e.target.value)} /></label>{source.data&&!source.isError&&/[1-9]/.test(bankRefund)&&<BankAccountSelect enabled={bankEnabled} disabled={locked||!canManage} currency={source.data.currency} value={bankAccountId} onChange={setBankAccount}/>}<label>مرجع التحويل البنكي للاسترداد <input value={bankReference} onChange={e=>setBankReference(e.target.value)} /></label></>}
      {!bankEnabled && <p>الاسترداد البنكي غير مفعّل؛ لا يُنشأ أثر بنكي تلقائيًا.</p>}
      <label>رصيد مورد مستقبلي <input value={futureCredit} inputMode="decimal" onChange={e => setFuture(e.target.value)} /></label>
      <label>مرجع إشعار المورد <input value={supplierReference} onChange={e => setReference(e.target.value)} /></label>
      <label>سبب المرتجع <input value={reason} onChange={e => setReason(e.target.value)} /></label>
    </fieldset>
    <label>سياسة تخصيص المرتجع <select value={selectedPolicy} disabled={locked || !canManage} onChange={e=>{setPolicy(e.target.value as typeof selectedPolicy);setConfirmed(false);setPolicyAcknowledged(false);}}><option value="original-cost-v1">الكلفة الأصلية — رفض تكلفة الوصول الفعالة</option><option value="proportional-nonrecoverable-freight-v1">توزيع نسبي موثق — الشحن المستقل غير مسترد (IQD)</option></select></label>
    {preview && <p role="status" aria-label="معاينة مجموع تسوية المرتجع">{preview.error || `قيمة المرتجع ${preview.supplierAmount} ${source.data!.currency}؛ أثر كلفة المخزون ${preview.inventoryCostIqd} IQD؛ ${preview.balanced ? 'التسوية متوازنة' : `فرق التسوية ${preview.difference} — يجب إكمال توزيع القيمة`}. يتحقق الخادم من الأهلية والتسوية النهائية.`}</p>}
    {preview && 'calculation' in preview && preview.calculation && <div role="status" aria-label="حسابات توزيع تكلفة المرتجع"><p>كلفة المورد القابلة للاسترداد {preview.calculation.supplierCostIqd} IQD (منها شحن المورد {preview.calculation.recoverableSupplierFreightIqd}). شحن الطرف الثالث القابل للاسترداد {preview.calculation.recoverableThirdPartyFreightIqd}؛ الشحن غير المسترد {preview.calculation.nonRecoverableFreightIqd} IQD.</p><p>كلفة المخزون المتبقي {preview.calculation.remainingInventoryCostIqd}؛ كلفة مستهلكة سابقًا غير مرسملة {preview.calculation.previouslyConsumedCostIqd}؛ كلفة المبيعات التاريخية المحفوظة {preview.calculation.historicalSoldCostIqd} IQD. أثر مطالبة الناقل {preview.calculation.freightObligationEffectIqd} IQD.</p></div>}
    <label><input type="checkbox" checked={confirmed} disabled={busy} onChange={e => setConfirmed(e.target.checked)} />راجعت المستند ومجموع التسويات والعملة وأعتمد العملية المحددة</label>
    <div className="flex gap-3"><button className="border p-2" disabled={!canManage || !confirmed || busy || Boolean(aux) || (!frozen && (!ready || !source.data || source.isError || source.isFetching)) || create.isSuccess} onClick={submit}>{frozen ? 'إعادة الطلب نفسه للتحقق من الإيصال' : 'اعتماد مرتجع المورد'}</button><button className="border p-2" disabled={busy} onClick={newOperation}>عملية جديدة بعد التحقق من النتيجة</button></div>
    {outcome && <p role="status">{outcome}</p>}
    {refreshFailed && <p role="alert">ثبت إيصال العملية، لكن تعذر تجديد بعض القراءات؛ لا تُنشئ عملية بديلة. <button onClick={refresh}>تجديد القراءات فقط</button></p>}
    {!canManage && <p>العرض فقط؛ الاعتماد يحتاج صلاحيات المشتريات والمخزون والمحاسبة معًا.</p>}
    <details><summary>تخصيص رصيد مورد مستقبلي</summary><fieldset disabled={locked || !canManage} className="space-y-2"><label>معرف الرصيد <input value={creditId} onChange={e=>setCreditId(e.target.value)} /></label><label>مرجع الشراء المستهدف <input value={targetPurchase} onChange={e=>setTarget(e.target.value)} /></label><label>مبلغ التخصيص <input value={creditAmount} onChange={e=>setCreditAmount(e.target.value)} /></label></fieldset><button disabled={!canManage||!confirmed||busy||Boolean(frozen)||(aux?.kind&&aux.kind!=='allocate')||allocate.isSuccess} onClick={()=>submitAux('allocate')}>تخصيص الرصيد دون نقد</button></details>
    <details><summary>عكس المرتجع أو تخصيصه</summary><fieldset disabled={locked || !canManage}><label>معرف المرتجع <input value={reverseId} onChange={e=>setReverseId(e.target.value)} /></label><label>معرف التخصيص <input value={allocationId} onChange={e=>setAllocationId(e.target.value)} /></label><label>سبب العكس <input value={reverseReason} onChange={e=>setReverseReason(e.target.value)} /></label><label><input type="checkbox" checked={received} onChange={e=>setReceived(e.target.checked)} />استلمت البضاعة فعليًا للعكس؛ لا عكس صوري</label></fieldset><button disabled={!canManage||!confirmed||!received||busy||Boolean(frozen)||(aux?.kind&&aux.kind!=='reverse')||reverse.isSuccess} onClick={()=>submitAux('reverse')}>عكس المرتجع</button><button disabled={!canManage||!confirmed||busy||Boolean(frozen)||(aux?.kind&&aux.kind!=='reverseAllocation')||reverseAllocation.isSuccess} onClick={()=>submitAux('reverseAllocation')}>عكس تخصيص الرصيد أولًا</button></details>
    <p>العكس يحفظ المستند الأصلي ويضيف حركة وقيدًا مقابلين؛ أعد الرصيد المستخدم أولًا، ويلزم تمويل النقد أو البنك عند إعادة الاسترداد.</p>
    <h4>سجل مستقل — آخر 100 مستند ورصيد</h4>
    {history.isPending && <p role="status">جارٍ تحميل السجل…</p>}
    {history.isError && <div role="alert">تعذر تحميل السجل: {history.error.message}<button onClick={()=>history.refetch()}>إعادة المحاولة</button></div>}
    {history.data && !history.isError && <><div className="overflow-auto"><table className="w-full text-sm"><thead><tr><th>المرجع</th><th>الشراء</th><th>التاريخ</th><th>الكمية</th><th>العملة</th><th>الحالة</th></tr></thead><tbody>{history.data.documents.map(d=><tr key={d.id}><td>{d.id}</td><td>{d.purchaseId}</td><td>{d.effectiveDate}</td><td>{d.quantity}</td><td>{d.currency}</td><td>{d.status}</td></tr>)}</tbody></table>{history.data.documents.length===0&&<p>لا توجد مرتجعات مسجلة.</p>}</div><ul>{history.data.credits.map(c=><li key={c.id}>رصيد {c.id} — {c.currency}؛ وحدات العملة الصغرى {c.totalUnits}، المخصص {c.allocatedUnits}؛ {c.status}</li>)}</ul><ul aria-label="سجل تخصيص رصيد المورد">{history.data.allocations?.map(a=><li key={a.id}>تخصيص {a.id} — شراء {a.purchaseId}؛ وحدات {a.units}؛ {a.reversalId?'معكوس':'فعال'}</li>)}</ul></>}
  </div>;
}
