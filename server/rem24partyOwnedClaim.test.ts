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
it('opens an explicit Party-owned debt without inventing a customer role', async () => {
  state.related.mockResolvedValue({ items: [{ kind: 'debt', id: 'd1', partyOwnerId: 'p1', customerProfileId: null }] });
  state.read.mockResolvedValue({ ...row, customerProfileId: null });
  await mount({ owner: undefined, parentKey: 'party:p1' }); await click();
  expect(el.querySelector('[data-owner="debt:d1"]')).toBeTruthy(); expect(state.post).not.toHaveBeenCalled();
});
it('does not accept a Party-owned debt for another party', async () => {
  state.related.mockResolvedValue({ items: [{ kind: 'debt', id: 'd1', partyOwnerId: 'p2', customerProfileId: null }] });
  state.read.mockResolvedValue({ ...row, customerProfileId: null });
  await mount({ owner: undefined, parentKey: 'party:p1' }); await click();
  expect(el.querySelector('[data-owner]')).toBeNull(); expect(state.read).not.toHaveBeenCalled();
});
