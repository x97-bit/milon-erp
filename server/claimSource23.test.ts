// @vitest-environment jsdom
import React, { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeEach, afterEach, it, expect, vi } from 'vitest';
const state = vi.hoisted(() => ({
  read: vi.fn(), related: vi.fn(), contract: vi.fn(), post: vi.fn(), invalidate: vi.fn(),
  access: { isLoading: false, isError: false, permissions: { accountingView: true, accountingManage: false,
    debtsView: true, debtsManage: true, installmentsView: true, installmentsManage: true } },
}));
vi.mock('@/lib/trpc', () => ({ trpc: { useUtils: () => ({
  partyBrowse: { related: { fetch: state.related }, invalidate: state.invalidate },
  debts: { getById: { fetch: state.read }, recordPayment: { mutate: state.post } },
  installments: { getById: { fetch: state.contract } },
  unified: { statement: { invalidate: state.invalidate }, history: { invalidate: state.invalidate } },
}) } }));
vi.mock('@/hooks/usePermissions', () => ({ usePermissions: () => state.access }));
vi.mock('@/components/sales/pos/CustomerRecord', () => ({ CustomerRecord: (r: {kind:string; id:string; payment:boolean; onClose:()=>void}) =>
  h('button', { onClick: r.onClose, 'data-owner': r.kind + ':' + r.id }, r.payment ? 'Payment form' : 'Other') }));
import { ClaimSource, ClaimSourceBoundary } from '../client/src/components/statements/ClaimSource';
const claim = { kind: 'debt', direction: 'receivable', currency: 'USD', remaining: '80.00', owner: 'c1', id: 'd1' } as const;
const row = { id: 'd1', customerProfileId: 'c1', status: 'active', currency: 'USD', direction: 'receivable', remainingAmount: '80', storeId: 's1' };
let root: Root, el: HTMLElement;
function mount(patch: Partial<React.ComponentProps<typeof ClaimSource>['claim']> = {}) {
  return act(async () => { root.render(h(ClaimSourceBoundary, { lang: 'en', children: h(ClaimSource, { lang: 'en', claim: { ...claim, ...patch } }) })); });
}
async function click() { await act(async () => { el.querySelector('button')!.click(); }); }
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); vi.resetAllMocks();
  state.access.isError = false; state.access.permissions.debtsManage = true;
  sessionStorage.setItem('currentStoreId', 's1'); sessionStorage.setItem('authOpenId', 'u1');
  state.read.mockResolvedValue(row); el = document.createElement('div'); document.body.appendChild(el); root = createRoot(el);
});
afterEach(async () => {
  expect(state.post).not.toHaveBeenCalled(); await act(async () => { root.unmount(); });
  el.remove(); sessionStorage.clear(); vi.unstubAllGlobals();
});
it('rechecks the exact id only on explicit click; close refreshes reads without posting', async () => {
  await mount(); expect(state.read).not.toHaveBeenCalled(); await click();
  expect(state.read).toHaveBeenCalledWith('d1', { retry: false, staleTime: 0 });
  const dialog = el.querySelector<HTMLButtonElement>('[data-owner="debt:d1"]')!;
  expect(dialog.textContent).toBe('Payment form'); await act(async () => dialog.click());
  expect(state.invalidate).toHaveBeenCalledTimes(3); expect(el.querySelector('[data-owner]')).toBeNull();
});
it('passes only an exact contract id to the original module, never a debt id', async () => {
  state.contract.mockResolvedValue({ installment: { ...row, id: 'i1' }, customerProfileId: 'c1' });
  await mount({ kind:'installment', id:'i1' }); await click();
  expect(state.read).not.toHaveBeenCalled(); expect(el.querySelector('[data-owner="installment:i1"]')).toBeTruthy();
});
it.each([{ storeId:'s2' }, { id:'d2' }, { direction:'payable' }, { customerProfileId:'c2' }, { currency:'IQD' }, { status:'paid' }, { remainingAmount:'79.99' }, { remainingAmount:null }])('rejects a changed source %j', async changed => {
  state.read.mockResolvedValue({ ...row, ...changed }); await mount(); await click();
  expect(el.querySelector('[data-owner]')).toBeNull(); expect(el.querySelector('[role=alert]')).toBeTruthy();
});
it('denies paying out without accounting management and hides actions for zero, missing permission or errors', async () => {
  await mount({ direction: 'payable' }); expect(el.querySelector('button')).toBeNull();
  await mount({ remaining: 0 }); expect(el.querySelector('button')).toBeNull();
  state.access.permissions.debtsManage = false; await mount(); expect(el.querySelector('button')).toBeNull();
  state.access.permissions.debtsManage = true; state.access.isError = true; await mount(); expect(el.querySelector('button')).toBeNull();
  expect(state.read).not.toHaveBeenCalled();
});
it('requires a unique current parent link, not just matching names', async () => {
  state.related.mockResolvedValue({ items: [{ id:'d2',kind:'debt',name:'Same' }] });
  await mount({ owner: undefined, parentKey: 'customer:c1' }); await click();
  expect(state.read).not.toHaveBeenCalled(); expect(el.querySelector('[data-owner]')).toBeNull();
});
it('does not open a payment after switching accounts during a delayed read', async () => {
  let finish!: (value: typeof row) => void;
  state.read.mockReturnValue(new Promise(resolve => { finish = resolve; }));
  await mount(); await click(); await mount({ id: 'd2' }); await act(async () => finish(row));
  expect(el.querySelector('[data-owner]')).toBeNull();
});
it('clears the action on session change and ignores a delayed result', async () => {
  let finish!: (value: typeof row) => void;
  state.read.mockReturnValue(new Promise(resolve => { finish = resolve; }));
  await mount(); await click(); sessionStorage.setItem('currentStoreId', 's2');
  await act(async () => { window.dispatchEvent(new Event('milon:session-change')); finish(row); });
  expect(el.querySelector('button')).toBeNull();
});
const debtLink = { kind: 'debt', id: 'd1' };
const profile = { kind: 'customer', id: 'c1' };
it.each(['customer:c1', 'party:p1'])('rejects a different owner between related and record reads: %s', async parentKey => {
  state.related.mockResolvedValue({ items: [debtLink, ...(parentKey.startsWith('party:') ? [profile] : [])] });
  state.read.mockResolvedValue({ ...row, customerProfileId: 'c2' });
  await mount({ owner: undefined, parentKey }); await click();
  expect(state.read).toHaveBeenCalledTimes(1);
  expect(el.querySelector('[data-owner]')).toBeNull(); expect(el.querySelector('[role=alert]')).toBeTruthy();
});
it.each([[], [profile, profile], [{ ...profile, id: 'c2' }], [profile, debtLink]].map(extra => ({ extra })))('blocks missing, duplicate or changed links before source read: %j', async ({ extra }) => {
  state.related.mockResolvedValue({ items: [debtLink, ...extra] });
  await mount({ parentKey: 'party:p1' }); await click();
  expect(state.read).not.toHaveBeenCalled(); expect(el.querySelector('[role=alert]')).toBeTruthy();
});
it('opens the same verified owner via a party and permits no implicit reassignment', async () => {
  state.related.mockResolvedValue({ items: [debtLink, profile] });
  await mount({ parentKey: 'party:p1' }); await click();
  expect(el.querySelector('[data-owner="debt:d1"]')).toBeTruthy();
});
it('blocks a recently linked debt when opened from its old standalone card', async () => {
  await mount({ owner: undefined }); await click();
  expect(el.querySelector('[data-owner]')).toBeNull(); expect(el.querySelector('[role=alert]')).toBeTruthy();
});
