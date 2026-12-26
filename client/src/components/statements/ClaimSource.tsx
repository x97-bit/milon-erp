import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { usePermissions } from '@/hooks/usePermissions';
import { trpc } from '@/lib/trpc';
import { words, type Lang } from './words';

// Do not load the POS or its operational modules during statement browsing.
const RecordDialog = React.lazy(() => import('@/components/sales/pos/CustomerRecord')
  .then(m => ({ default: m.CustomerRecord })));
type Claim = {
  kind: 'debt' | 'installment'; id: string; currency: 'IQD' | 'USD';
  direction: 'receivable' | 'payable'; remaining: string | number;
  owner?: string; parentKey?: string;
};
type Session = { store: string; user: string; role: string };
const validId = /^[A-Za-z0-9_-]{1,64}$/;
function session(): Session | null {
  try {
    const store = sessionStorage.getItem('currentStoreId') || '';
    const user = sessionStorage.getItem('authOpenId') || '';
    const role = sessionStorage.getItem('authRole') || '';
    return store !== 'default' && validId.test(store) && user ? { store, user, role } : null;
  } catch { return null; }
}
function current(scope: Session | null): scope is Session {
  const now = session();
  return !!scope && !!now && scope.store === now.store && scope.user === now.user && scope.role === now.role;
}
function positive(value: unknown, currency: Claim['currency']) {
  if (typeof value !== 'string' && typeof value !== 'number') return false;
  return /^\d{1,12}(?:\.\d{1,2})?$/.test(String(value)) && Number(value) > 0 &&
    (currency === 'USD' || (currency === 'IQD' && Number.isInteger(Number(value))));
}
function allowed(target: Claim, access: ReturnType<typeof usePermissions>) {
  const p = access.permissions;
  return !access.isLoading && !access.isError && !!p?.accountingView && validId.test(target.id) &&
    positive(target.remaining, target.currency) && (!target.owner || validId.test(target.owner)) &&
    (target.kind === 'debt' ? p.debtsView && p.debtsManage &&
      (target.direction === 'receivable' || (target.direction === 'payable' && p.accountingManage)) :
      target.kind === 'installment' && target.direction === 'receivable' && p.installmentsView && p.installmentsManage);
}
type Bridge = { scope: Session; access: ReturnType<typeof usePermissions>; open: (target: Claim) => void };
const Context = createContext<Bridge | null>(null);

/** Keep the original form mounted independently of any statement background refetch. */
export function ClaimSourceBoundary({ children, lang }: { children: React.ReactNode; lang: Lang }) {
  const access = usePermissions();
  const [scope, setScope] = useState(session);
  const [target, open] = useState<Claim | null>(null);
  const api = trpc.useUtils();
  useEffect(() => {
    const check = () => { if (!current(scope)) { setScope(null); open(null); } };
    const events = ['storage', 'focus', 'milon:session-change'];
    events.forEach(name => window.addEventListener(name, check));
    return () => events.forEach(name => window.removeEventListener(name, check));
  }, [scope]);
  function close() {
    open(null);
    if (!current(scope)) return;
    // Source modules refresh their own lists. Re-read active account projections only.
    void Promise.allSettled([api.partyBrowse.invalidate(), api.unified.statement.invalidate(), api.unified.history.invalidate()]);
  }
  return <Context.Provider value={current(scope) ? { scope, access, open } : null}>
    {children}
    {target && current(scope) && allowed(target, access) &&
      <React.Suspense fallback={<p role="status">{words(lang)('فتح السجل…', 'Opening record…', 'کردنەوەی تۆمار…')}</p>}>
        <RecordDialog key={target.kind + ':' + target.id} kind={target.kind} id={target.id} payment onClose={close} />
      </React.Suspense>}
  </Context.Provider>;
}

export function ClaimSource({ claim, lang }: { claim: Claim; lang: Lang }) {
  const bridge = useContext(Context);
  if (!bridge || !current(bridge.scope) || !allowed(claim, bridge.access)) return null;
  return <Verify key={JSON.stringify(claim)} bridge={bridge} claim={claim} lang={lang} />;
}
function Verify({ claim, bridge, lang }: { claim: Claim; bridge: Bridge; lang: Lang }) {
  const api = trpc.useUtils();
  const t = words(lang);
  const alive = useRef(true), locked = useRef(false);
  const [state, setState] = useState<'ready' | 'checking' | 'changed'>('ready');
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  async function verify() {
    if (locked.current || !current(bridge.scope)) return;
    locked.current = true;
    setState('checking');
    const opts = { staleTime: 0, retry: false };
    try {
      let expectedOwner = claim.owner;
      if (claim.parentKey) {
        const parent = /^(customer|party):([A-Za-z0-9_-]{1,64})$/.exec(claim.parentKey);
        if (!parent) throw new Error('parent');
        const { items } = await api.partyBrowse.related.fetch({ key: claim.parentKey }, opts);
        if (!alive.current || !current(bridge.scope)) return;
        const matching = items.filter(i => i.id === claim.id && i.kind === claim.kind);
        if (matching.length !== 1) throw new Error('link');
        const exact = matching[0];
        const partyOwned = parent[1] === 'party' && claim.kind === 'debt' && exact.partyOwnerId === parent[2];
        if (partyOwned && !exact.customerProfileId) {
          if (expectedOwner) throw new Error('owner');
          expectedOwner = undefined;
        } else {
        const profiles = items.filter(i => i.kind === 'customer');
        const linked = parent[1] === 'customer' ? parent[2] : profiles.length === 1 ? profiles[0].id : undefined;
        if (!linked || !validId.test(linked) || (expectedOwner && linked !== expectedOwner)) throw new Error('owner');
        expectedOwner = linked;
        }
      }
      const debt = claim.kind === 'debt' ? await api.debts.getById.fetch(claim.id, opts) : null;
      const contract = claim.kind === 'installment' ? await api.installments.getById.fetch({ id: claim.id }, opts) : null;
      if (!alive.current || !current(bridge.scope)) return;
      const record = debt ?? contract?.installment;
      const owner = debt?.customerProfileId ?? contract?.customerProfileId;
      if (!record || record.storeId !== bridge.scope.store || record.id !== claim.id ||
          (owner ?? undefined) !== expectedOwner ||
          (debt && debt.direction !== claim.direction) || record.currency !== claim.currency ||
          !['active', 'overdue'].includes(record.status ?? '') || !positive(record.remainingAmount, claim.currency) ||
          Number(record.remainingAmount) !== Number(claim.remaining)) throw new Error('stale');
      setState('ready');
      bridge.open(claim);
    } catch {
      if (alive.current) setState('changed');
    } finally { locked.current = false; }
  }
  return <div className="pc-actions print:hidden">
    <button type="button" disabled={state === 'checking'} onClick={() => void verify()}>
      {state === 'checking' ? t('جارٍ التحقق…', 'Checking…', 'پشکنین…') : claim.kind === 'installment'
        ? t('فتح سداد هذا العقد', 'Open contract payment', 'کردنەوەی پارەدانی ئەم گرێبەستە')
        : claim.direction === 'payable' ? t('فتح سداد هذا الدين', 'Open debt repayment', 'کردنەوەی دانەوەی ئەم قەرزە')
        : t('فتح تحصيل هذا الدين', 'Open debt collection', 'کردنەوەی وەرگرتنی ئەم قەرزە')}
    </button>
    {state === 'changed' && <span role="alert">{t('تعذّر تأكيد السجل أو رصيده. حدّث الكشف قبل المتابعة.', 'Record or balance not confirmed. Refresh the statement first.', 'تۆمار یان باڵانس پشتڕاست نەکرا. کەشف نوێ بکەرەوە.')}</span>}
  </div>;
}
