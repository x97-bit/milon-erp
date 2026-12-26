import React, { useState } from 'react';
import { trpc } from '@/lib/trpc';
import { businessDate } from '@shared/businessDate';

/** Mounted only after explicit preturn opt-in and an operator requests reconciliation. */
export default function PreturnPaymentReconciliation({ purchaseId, canManage, onDone, policy = 'original-cost-v1' }: { purchaseId: string; canManage: boolean; onDone: () => Promise<void>; policy?:'original-cost-v1'|'proportional-nonrecoverable-freight-v1' }) {
  const [paymentId,setPayment] = useState(''), [amount,setAmount] = useState('0'), [reference,setReference] = useState(''), [reason,setReason] = useState('');
  const [date,setDate] = useState(businessDate()), [confirmed,setConfirmed] = useState(false);
  const [requestId,setRequest] = useState(() => crypto.randomUUID()), [frozen,setFrozen] = useState<any>(null), [message,setMessage] = useState('');
  const mutation = trpc.v2preturn.reconcilePayment.useMutation({ onSuccess: async data => { setMessage(`تم ربط الدفعة ${data.paymentId} بالشراء ${data.purchaseId} — ${data.amount} ${data.currency}؛ لا حركة نقد أو ذمة جديدة.`); await onDone(); }, onError: error => setMessage(error.message) });
  const locked = mutation.isPending || frozen !== null;
  const submit = () => {
    if (!canManage || !confirmed || (!frozen && (!purchaseId || !paymentId.trim() || reference.trim().length < 3 || reason.trim().length < 3))) return;
    const input = frozen || {optIn:true as const,requestId,paymentId:paymentId.trim(),purchaseId,amount,effectiveDate:date,reference:reference.trim(),reason:reason.trim(),...(policy !== 'original-cost-v1' ? {policy} : {})};
    setFrozen(input); mutation.mutate(input);
  };
  return <section className="space-y-2 rounded border p-3" aria-label="مصالحة دفعة المورد" onChangeCapture={e=>{if((e.target as HTMLInputElement).type!=='checkbox')setConfirmed(false);}}>
    <p>اربط جزءًا من دفعة موجودة بالشراء المحدد بعد مراجعة مرجع الدفع الأصلي. هذا الربط لا ينشئ دفعة ولا يعيد خفض الذمة. الدفعة المعكوسة أو التي دُفعت عند شراء آخر لا تُقبل.</p>
    <fieldset disabled={locked || !canManage} className="grid gap-2 sm:grid-cols-2">
      <label>معرف الدفعة الأصلي <input value={paymentId} onChange={e=>setPayment(e.target.value)} /></label>
      <label>المبلغ المخصص للشراء <input inputMode="decimal" value={amount} onChange={e=>setAmount(e.target.value)} /></label>
      <label>مرجع الدفع الأصلي <input value={reference} onChange={e=>setReference(e.target.value)} /></label>
      <label>تاريخ المصالحة <input type="date" value={date} onChange={e=>setDate(e.target.value)} /></label>
      <label>سبب وربط الأدلة <input value={reason} onChange={e=>setReason(e.target.value)} /></label>
      <label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} />راجعت أصل الدفعة وعدم تخصيصها مرتين</label>
    </fieldset>
    <button disabled={!canManage||!confirmed||mutation.isPending||mutation.isSuccess||(!frozen&&!purchaseId)} onClick={submit}>{frozen?'إعادة مصالحة الطلب نفسه':'اعتماد ربط الدفعة دون أثر مالي'}</button>
    <button disabled={mutation.isPending} onClick={()=>{mutation.reset();setFrozen(null);setRequest(crypto.randomUUID());setConfirmed(false);setMessage('');}}>مصالحة جديدة بعد التحقق من النتيجة</button>
    {message&&<p role="status">{message}</p>}
  </section>;
}
