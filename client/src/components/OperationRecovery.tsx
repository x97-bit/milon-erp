import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { trpc } from '../lib/trpc';
import { changed, finishPending, listPending, scopeKey, type Pending } from '../lib/operationPending';
import { sessionChangeStamp, subscribeToSessionChanges } from '../lib/sessionEvents';
import { storeAccessTicket } from '../lib/storeAccessGate';
import { isPublicPagePath } from '@shared/sessionExpiry';
import { useLocation } from 'wouter';

export function OperationRecovery() {
  const [path] = useLocation();
  const stamp = useSyncExternalStore(subscribeToSessionChanges, sessionChangeStamp, sessionChangeStamp);
  const [snapshot, setSnapshot] = useState<{ stamp: string; items: Pending[] }>({ stamp, items: [] });
  const [notice, setNotice] = useState({ stamp, message: '' });
  const verified = useRef<{ stamp: string; user: string; store: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const utils = trpc.useUtils(), cache = useQueryClient();
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let active = true;
    const deadline = Date.now() + 15000;
    verified.current = null;
    function sync() {
      clearTimeout(timer);
      const identity = verified.current;
      if (!active || !identity || identity.stamp !== sessionChangeStamp() ||
        identity.user !== sessionStorage.getItem('authOpenId') || identity.store !== sessionStorage.getItem('currentStoreId')) {
        setSnapshot({ stamp, items: [] });
        if (active && identity && Date.now() < deadline) timer = setTimeout(sync, 100);
        return;
      }
      try {
        const pending = listPending(), visible = pending.filter(p => p.state === 'uncertain' || Date.now() - p.sent >= 12000);
        setSnapshot({ stamp, items: visible });
        if (pending.length > visible.length) timer = setTimeout(sync, 1500);
      } catch {
        setSnapshot({ stamp, items: [] });
        // Corrupt storage is never discarded or treated as a confirmed receipt.
        setNotice({ stamp, message: 'تعذر قراءة مراجع الاسترداد. لا تكرر أي عملية غير مؤكدة؛ راجع التخزين والجلسة.' });
      }
    }
    setNotice({ stamp, message: '' });
    setSnapshot({ stamp, items: [] });
    if (!isPublicPagePath(path)) void utils.client.users.me.query().then(identity => {
      if (!active || stamp !== sessionChangeStamp() || !identity?.openId || !identity.storeId) return;
      verified.current = { stamp, user: identity.openId, store: identity.storeId };
      sync();
    }).catch(() => { if (active) setSnapshot({ stamp, items: [] }); });
    window.addEventListener(changed, sync);
    window.addEventListener('storage', sync);
    window.addEventListener('focus', sync);
    return () => {
      active = false;
      clearTimeout(timer);
      window.removeEventListener(changed, sync);
      window.removeEventListener('storage', sync);
      window.removeEventListener('focus', sync);
    };
  }, [path, stamp, utils.client]);
  async function check(item: Pending, fence: boolean) {
    if (busyRef.current || navigator.onLine === false) return;
    if (fence && !window.confirm('سيُغلق هذا المرجع فقط إذا لم يُنفّذ. لن يُعكس أي مبلغ مسجّل. هل تريد المتابعة؟')) return;
    const started = sessionChangeStamp();
    const message = (value: string) => { if (started === sessionChangeStamp()) setNotice({ stamp: started, message: value }); };
    busyRef.current = true; setBusy(true);
    message('جارٍ التحقق من نتيجة العملية السابقة…');
    try {
      const ticket = storeAccessTicket(fence ? 'operations.fence' : 'operations.status');
      const assert = () => {
        ticket();
        if (started !== sessionChangeStamp() || scopeKey(item.kind) !== item.key) throw new Error('Session changed');
      };
      assert();
      const command = { kind: item.kind, requestId: item.requestId };
      const status = await utils.client.operations.status.query(command);
      assert();
      const value = status.state === 'unknown' && fence ? await utils.client.operations.fence.mutate(command) : status;
      assert();
      if (value.state === 'unknown') {
        message('النتيجة غير مؤكدة. لا تكرر العملية. يمكنك التحقق مجدداً أو إغلاق المرجع غير المنفذ.');
        return;
      }
      if (value.state !== 'committed' && value.state !== 'cancelled') throw new Error('Invalid receipt state');
      if (value.state === 'committed' && !Object.prototype.hasOwnProperty.call(value, 'result')) throw new Error('Missing receipt');
      finishPending(item, true);
      message(value.state === 'committed'
        ? `تم تأكيد التسجيل. لا تكرر العملية. الإيصال: ${String(value.result?.id ?? value.result?.cashTransactionId ?? item.requestId)}`
        : 'تأكد عدم تنفيذ الطلب وأُغلق مرجعه دون أي حركة مالية.');
      void cache.invalidateQueries();
    } catch (error) {
      message((error as { data?: { code?: string } })?.data?.code === 'CONFLICT'
        ? 'تعارض في مرجع العملية أو صاحبها. احتُفظ بالمرجع؛ يلزم تحقق خادمي مخوّل دون تكرار الدفع.'
        : 'تعذر التحقق من الإيصال. احتُفظ بالمرجع ولم نرسل العملية مرة أخرى.');
    } finally { busyRef.current = false; setBusy(false); }
  }
  const items = snapshot.stamp === stamp ? snapshot.items : [];
  const message = notice.stamp === stamp ? notice.message : '';
  if (isPublicPagePath(path) || (!items.length && !message)) return null;
  return <aside dir="rtl" role="status" data-operation-recovery className="fixed bottom-4 inset-x-3 z-[150] mx-auto max-w-md max-h-[45vh] overflow-auto rounded-xl border bg-background p-4 text-foreground shadow-lg print:hidden">
    {message && <p>{message}</p>}
    {items.map(p => <div key={p.key} className="my-2"><b>عملية بانتظار التحقق، لا تكررها</b><p dir="ltr" className="break-all text-xs">{p.kind} · {p.requestId}</p>
      <button type="button" className="min-h-11 px-2 underline" disabled={busy || navigator.onLine === false} onClick={() => void check(p, false)}>تحقق من الإيصال</button>
      <button type="button" className="min-h-11 px-2 underline" disabled={busy || navigator.onLine === false} onClick={() => void check(p, true)}>إغلاق المرجع إن لم يُنفّذ</button></div>)}
    {!busy && message && <button type="button" className="min-h-11 underline" onClick={() => setNotice({ stamp, message: '' })}>إغلاق الرسالة</button>}
  </aside>;
}
