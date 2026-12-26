/* @vitest-environment jsdom */
import * as React from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import net from 'node:net';
const state = vi.hoisted(() => ({
  update: vi.fn(), edit: vi.fn(), selected: vi.fn(), review: vi.fn(), check: vi.fn(),
  phone: '07701234567', name: 'أحْمَـد ١٢', fetching: false, error: false, placeholder: false, canEdit: true,
  exact: { items: [] as any[], total: 0, hasMore: false },
}));
vi.mock('@/lib/trpc', () => ({ trpc: {
  useUtils: () => ({ customerDirectory: { invalidate: vi.fn(), identityReview: { fetch: state.review } },
    partyDirectory: { check: { fetch: state.check }, detail: { invalidate: vi.fn() } },
    partyBrowse: { invalidate: vi.fn() }, statementDirectory: { invalidate: vi.fn() },
    suppliers: { list: { invalidate: vi.fn() } } }),
  customerDirectory: {
    detail: { useQuery: () => ({ data: { id: 'editing', name: state.name, phone: state.phone, note: '', publicCode: 'C-AAAAA-BBBBB', version: 'v1', canEdit: state.canEdit }, isLoading: false, isFetching: false, isError: false }) },
    exactPhone: { useQuery: () => ({ data: state.exact, isLoading: false, isFetching: state.fetching, isError: state.error, isPlaceholderData: state.placeholder }) },
    update: { useMutation: () => ({ mutateAsync: state.update }) }, create: { useMutation: () => ({ mutateAsync: vi.fn() }) },
  },
  partyDirectory: { edit: { useMutation: () => ({ mutateAsync: state.edit }) }, create: { useMutation: () => ({ mutateAsync: vi.fn() }) } },
  suppliers: { create: { useMutation: () => ({ mutateAsync: vi.fn() }) } },
} }));
vi.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ permissions: { accountingManage: true, salesAdd: true } }) }));
vi.mock('@/contexts/WorkspaceLocale', () => ({ useWorkspaceLanguage: () => ({ text: (ar: string) => ar, isRtl: true }) }));
vi.mock('@/components/ui/dialog', () => ({ Dialog: ({ children }: any) => React.createElement('div', null, children), DialogContent: ({ children }: any) => React.createElement('div', { role: 'dialog', dir: 'rtl' }, children), DialogTitle: ({ children }: any) => React.createElement('h2', null, children) }));
import { CustomerProfileEditor } from '../client/src/components/sales/pos/PosCustomerPicker';
import { PartyEditor } from '../client/src/components/statements/PartyEditor';
let root: ReturnType<typeof createRoot>, host: HTMLDivElement;
beforeEach(() => {
  vi.spyOn(net.Socket.prototype, 'connect').mockImplementation(() => { throw Error('Network disabled in synthetic UI'); });
  vi.stubGlobal('fetch', async () => { throw Error('HTTP disabled'); });
  Object.assign(globalThis, { React, IS_REACT_ACT_ENVIRONMENT: true }); vi.useFakeTimers();
  for (const fn of [state.update, state.edit, state.selected, state.review, state.check]) fn.mockReset();
  state.phone = '07701234567'; state.name = 'أحْمَـد ١٢'; state.fetching = false; state.error = false; state.placeholder = false; state.canEdit = true;
  state.exact = { items: [{ id: 'editing', name: state.name, publicCode: 'C-AAAAA-BBBBB', phone: state.phone }, { id: 'separate', name: 'شخص مستقل', publicCode: 'C-CCCCC-DDDDD', phone: state.phone }], total: 2, hasMore: false };
  state.update.mockResolvedValue({ id: 'editing', name: state.name, phone: state.phone, publicCode: 'C-AAAAA-BBBBB', version: 'v2' });
  state.edit.mockResolvedValue({ id: 'account' });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const save = () => host.querySelector<HTMLButtonElement>('[data-testid=pos-customer-create-confirm]')!;
async function panel() { await act(async () => root.render(React.createElement(CustomerProfileEditor, { profile: { id: 'editing', name: state.name, phone: state.phone, publicCode: 'C-AAAAA-BBBBB' }, onSaved: state.selected, onClose: vi.fn() }))); }
async function change(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => { Object.getOwnPropertyDescriptor(element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value')!.set!.call(element, value); element.dispatchEvent(new Event('input', { bubbles: true })); });
}
async function click(element: HTMLElement) { await act(async () => element.click()); }
it('saves notes for an unchanged legitimately shared phone, without another identity decision', async () => {
  await panel(); await change(host.querySelector('textarea')!, 'ملاحظة جديدة');
  expect(save().disabled).toBe(false); expect(host.textContent).not.toContain('الهاتف مستخدم في ملفات أخرى');
  expect(host.querySelector('[role=dialog]')?.getAttribute('dir')).toBe('rtl');
  await click(save()); expect(state.update).toHaveBeenCalledWith(expect.objectContaining({ id: 'editing', name: state.name, phone: state.phone, note: 'ملاحظة جديدة', version: 'v1' }));
  expect(state.update.mock.calls[0][0]).not.toHaveProperty('identityReviewVersion'); expect(state.review).not.toHaveBeenCalled(); expect(state.selected).toHaveBeenCalledTimes(1);
});
it('treats normalized Arabic spelling as unchanged identity, like the server', async () => {
  await panel(); await change(host.querySelectorAll('input')[0], 'احمد 12'); await click(save());
  expect(state.update).toHaveBeenCalledTimes(1); expect(state.review).not.toHaveBeenCalled();
});
it('retains review for a rename while the phone is unchanged and shared', async () => {
  state.review.mockResolvedValue({ version: 'review-v1', items: [{ id: 'party:other', name: 'اسم جديد', publicCode: 'A-OTHER', last4: '4567' }] });
  await panel(); await change(host.querySelectorAll('input')[0], 'اسم جديد');
  expect(save().disabled).toBe(true); expect(host.textContent).toContain('الهاتف مستخدم في ملفات أخرى');
  const review = Array.from(host.querySelectorAll('button')).find(b => b.textContent === 'مراجعة الملفات المطابقة')!; await click(review);
  expect(state.review).toHaveBeenCalledWith(expect.objectContaining({ id: 'editing', name: 'اسم جديد' }), expect.any(Object));
  expect(save().disabled).toBe(true); await click(host.querySelector('[data-testid=pos-customer-identity-review] input')!); await click(save());
  expect(state.update).toHaveBeenCalledWith(expect.objectContaining({ identityReviewVersion: 'review-v1', version: 'v1' }));
});
it.each(['fetching', 'error', 'placeholder'] as const)('waits for reliable phone evidence during %s even for notes only', async flag => {
  state[flag] = true; await panel(); await change(host.querySelector('textarea')!, 'ملاحظة');
  expect(save().disabled).toBe(true); await click(save()); expect(state.update).not.toHaveBeenCalled();
  state[flag] = false; await panel(); expect(save().disabled).toBe(false);
});
it('preserves an unchanged historical non-Iraqi number for notes', async () => {
  state.phone = '+12025550123'; state.exact = { items: [], total: 0, hasMore: false }; await panel();
  await change(host.querySelector('textarea')!, 'ملاحظة تاريخية'); expect(save().disabled).toBe(false); await click(save());
  expect(state.update).toHaveBeenCalledWith(expect.objectContaining({ phone: '+12025550123', note: 'ملاحظة تاريخية' }));
});
it('new phone input still waits for debounce and never skips a shared-phone review', async () => {
  await panel(); await change(host.querySelectorAll('input')[1], '07709998877'); expect(save().disabled).toBe(true);
  await act(async () => vi.advanceTimersByTime(200)); expect(save().disabled).toBe(true); expect(host.textContent).toContain('الهاتف مستخدم في ملفات أخرى'); expect(state.update).not.toHaveBeenCalled();
});
it('does not render the editable form without the server owner decision', async () => {
  state.canEdit = false; await panel(); expect(save()).toBeNull(); expect(state.update).not.toHaveBeenCalled();
});
async function party() { await act(async () => root.render(React.createElement(PartyEditor, { lang: 'ar', profile: { id: 'account', name: 'حساب قديم', phone: null, note: '', kind: 'person', category: 'فحص', address: '', version: 7 }, done: state.selected }))); }
it('party notes-only edit does not re-review an unchanged shared identity', async () => {
  await party(); await change(host.querySelectorAll('input')[4], 'ملاحظة حساب');
  await act(async () => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(state.check).not.toHaveBeenCalled(); expect(state.edit).toHaveBeenCalledWith(expect.objectContaining({ id: 'account', version: 7, note: 'ملاحظة حساب' }));
});
it('party rename reviews reciprocal candidates and refreshes changed review before confirming', async () => {
  state.check.mockResolvedValueOnce({ version: 'r1', items: [{ id: 'customer:other', name: 'احمد 12', code: 'C-OTHER' }] }).mockResolvedValueOnce({ version: 'r2', items: [{ id: 'customer:other', name: 'احمد 12', code: 'C-OTHER' }] }).mockResolvedValueOnce({ version: 'r2', items: [{ id: 'customer:other', name: 'احمد 12', code: 'C-OTHER' }] });
  await party(); await change(host.querySelectorAll('input')[0], 'احمد 12');
  await act(async () => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(state.check).toHaveBeenCalledWith({ name: 'احمد 12', phone: '', except: 'account' }, { staleTime: 0, retry: false }); expect(state.edit).not.toHaveBeenCalled();
  const confirm = () => Array.from(host.querySelectorAll('button')).find(b => b.textContent === 'أؤكد أنّه طرف مختلف')!;
  await click(confirm()); expect(state.edit).not.toHaveBeenCalled(); await click(confirm());
  expect(state.edit).toHaveBeenCalledWith(expect.objectContaining({ id: 'account', version: 7, review: 'r2' }));
});
