/* @vitest-environment jsdom */
import React, {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
const state = vi.hoisted(() => ({queries: [] as any[], docs: [] as any[], statement: undefined as any, error: undefined as any, loading: false, preview: vi.fn(), post: vi.fn(), reverse: vi.fn(), invalidate: vi.fn()}));
vi.mock('../client/src/lib/trpc', () => ({trpc: {useUtils: () => Object.fromEntries(['v2freight', 'inventory', 'supplierPurchases', 'suppliers', 'accounting', 'reports', 'sales'].map(k => [k, {invalidate: state.invalidate}])), v2freight: {
  list: {useQuery: (input: any, options: any) => {state.queries.push({path: 'list', input, options}); return {data: options.enabled ? state.docs : undefined};}},
  liabilities: {useQuery: (input: any, options: any) => {state.queries.push({path: 'liabilities', input, options}); return {data: options.enabled ? state.statement : undefined, error: state.error, isLoading: state.loading};}},
  preview: {useMutation: () => ({mutateAsync: state.preview, isPending: false})}, post: {useMutation: () => ({mutateAsync: state.post, isPending: false})}, reverse: {useMutation: () => ({mutateAsync: state.reverse, isPending: false})},
}}}));
import FreightPanel, {type FreightAccess} from '../client/src/components/v2/freight';
let root: Root, container: HTMLDivElement;
const full = {canView: true, canManage: true};
async function render(access?: FreightAccess) {await act(async () => root.render(React.createElement(FreightPanel, {access})));}
const button = (text: string) => [...container.querySelectorAll('button')].find(b => b.textContent?.trim() === text)!;
async function click(text: string) {expect(button(text), text).toBeDefined(); await act(async () => button(text).click());}
async function enable() {await act(async () => (container.querySelector('input[type=checkbox]') as HTMLInputElement).click());}
async function changeLabel(text: string, value: string) {
  const label = [...container.querySelectorAll('label')].find(l => l.textContent?.startsWith(text))!;
  expect(label, text).toBeDefined(); const input = label.querySelector('input,textarea,select') as HTMLInputElement;
  const prototype = input.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : input.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  await act(async () => {Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(input, value); input.dispatchEvent(new Event('input', {bubbles: true})); input.dispatchEvent(new Event('change', {bubbles: true}));});
}
beforeEach(() => {
  vi.stubGlobal('React', React); (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  state.queries = []; state.docs = []; state.statement = undefined; state.error = undefined; state.loading = false;
  state.preview.mockReset().mockResolvedValue({snapshot: 'a'.repeat(64), capitalizedUnits: '100', expenseUnits: '0', supplierDeltaUnits: '0', thirdPartyUnits: '100', lines: []});
  state.post.mockReset().mockResolvedValue({id: 'posted'}); state.reverse.mockReset().mockResolvedValue({id: 'reversed'}); state.invalidate.mockReset().mockResolvedValue(undefined);
});
afterEach(async () => {await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals();});

describe('XM-07-07 real freight panel interaction, synthetic data only', () => {
  it('defaults OFF with all freight queries disabled even for an authorized owner', async () => {
    await render(full); expect(state.queries.every(q => q.options.enabled === false)).toBe(true); expect(container.textContent).toContain('متوقف.'); expect(button('اعتماد تكلفة الوصول والمطالبات')).toBeUndefined();
  });
  it('fails closed when no explicit access or view permission is supplied', async () => {
    await render(); await enable(); expect((container.querySelector('input[type=checkbox]') as HTMLInputElement).disabled).toBe(true); expect(state.queries.every(q => q.options.enabled === false)).toBe(true);
    await render({canView: false, canManage: true}); expect(container.textContent).toContain('لا تُقرأ الذمم دون التفويض'); expect(state.post).not.toHaveBeenCalled();
  });
  it('allows read and preview without rendering post or reversal controls for a viewer', async () => {
    state.docs = [{id: 'd', sourceRef: 'invoice', effectiveDate: '2026-12-24', kind: 'post', reversed: false}];
    await render({canView: true, canManage: false}); await enable(); expect(state.queries.some(q => q.options.enabled === true)).toBe(true);
    await click('معاينة دون ترحيل'); expect(state.preview).toHaveBeenCalledTimes(1); expect(button('اعتماد تكلفة الوصول والمطالبات')).toBeUndefined(); expect(button('عكس d')).toBeUndefined(); expect(state.post).not.toHaveBeenCalled();
  });
  it('retains exact post request identity and payload after a lost response; success clears preview', async () => {
    state.post.mockRejectedValueOnce(Error('lost response')).mockResolvedValueOnce({id: 'posted'});
    await render(full); await enable(); await click('معاينة دون ترحيل'); await click('اعتماد تكلفة الوصول والمطالبات');
    const first = structuredClone(state.post.mock.calls[0][0]); expect(first.requestId).toBeTruthy(); expect(first.expectedSnapshot).toBe('a'.repeat(64));
    expect((container.querySelector('input[type=checkbox]') as HTMLInputElement).disabled).toBe(true); expect(button('معاينة دون ترحيل').disabled).toBe(true);
    await click('إعادة المحاولة بنفس هوية الطلب'); expect(state.post.mock.calls[1][0]).toEqual(first); expect(button('اعتماد تكلفة الوصول والمطالبات').disabled).toBe(true); expect(container.textContent).toContain('تم اعتماد المستند posted');
  });
  it('does not repost a successful operation when invalidating a downstream read fails', async () => {
    state.invalidate.mockRejectedValue(Error('read failure')); await render(full); await enable(); await click('معاينة دون ترحيل'); await click('اعتماد تكلفة الوصول والمطالبات');
    expect(container.textContent).toContain('لا تعد الترحيل'); expect(state.post).toHaveBeenCalledTimes(1); expect(button('اعتماد تكلفة الوصول والمطالبات').disabled).toBe(true);
  });
  it('blocks same-tick double-click before mutation hook pending state changes', async () => {
    let resolve!: (v: any) => void; state.post.mockImplementation(() => new Promise(r => {resolve = r;})); await render(full); await enable(); await click('معاينة دون ترحيل');
    await act(async () => {const submit = button('اعتماد تكلفة الوصول والمطالبات'); submit.click(); submit.click();}); expect(state.post).toHaveBeenCalledTimes(1);
    await act(async () => resolve({id: 'posted'})); expect(button('اعتماد تكلفة الوصول والمطالبات').disabled).toBe(true);
  });
  it('locks the reversal source and date after a lost response and retries the same identity', async () => {
    state.docs = ['d', 'd2'].map(id => ({id, sourceRef: id, effectiveDate: '2026-12-24', kind: 'post', reversed: false}));
    state.reverse.mockRejectedValueOnce(Error('lost response')).mockResolvedValueOnce({id: 'reversed'});
    await render(full); await enable(); await changeLabel('تاريخ العكس', '2027-01-10'); await changeLabel('سبب العكس', 'عكس موثق'); await click('عكس d');
    const first = structuredClone(state.reverse.mock.calls[0][0]); expect(button('عكس d2').disabled).toBe(true); expect(button('معاينة دون ترحيل').disabled).toBe(true);
    await click('إعادة محاولة العكس بنفس الهوية'); expect(state.reverse.mock.calls[1][0]).toEqual(first); expect(first.id).toBe('d'); expect(first.effectiveDate).toBe('2027-01-10');
  });
  it('disables source queries and hides cached financial data on permission revocation', async () => {
    state.statement = {balances: [{partyId: 'carrier', amount: '100'}], entries: []}; await render(full); await enable(); expect(container.textContent).toContain('carrier: 100');
    state.queries = []; await render({canView: false, canManage: false}); expect(state.queries.every(q => q.options.enabled === false)).toBe(true); expect(container.textContent).not.toContain('carrier: 100');
  });
  it('uses statement date and displays explicit source evidence, treatment and running balance', async () => {
    state.statement = {balances: [{partyId: 'carrier', amount: '100'}], entries: [{id: 'e', partyId: 'carrier', partyName: 'ناقل', partyKind: 'third-party', effectiveDate: '2026-12-24', sourceRef: 'original-invoice', documentKind: 'post', amountUnits: '100', capitalizedUnits: '60', expenseUnits: '40', runningBalanceUnits: '100', components: [{id: 'handling', kind: 'handling', evidenceRef: 'full-reference'}]}]};
    await render(full); await enable(); await changeLabel('الكشف حتى تاريخ', '2026-12-24');
    expect(state.queries.filter(q => q.path === 'liabilities').at(-1).input.asOf).toBe('2026-12-24'); expect(container.textContent).toContain('original-invoice'); expect(container.textContent).toContain('full-reference'); expect(container.textContent).toContain('أثر القاصة لهذه المستندات: 0');
  });
  it('does not show stale balances as valid when the source statement fails', async () => {
    state.statement = {balances: [{partyId: 'carrier', amount: '999'}], entries: []}; state.error = Error('source unavailable'); await render(full); await enable();
    expect(container.textContent).toContain('source unavailable'); expect(container.textContent).not.toContain('carrier: 999'); expect(container.textContent).not.toContain('أثر القاصة لهذه المستندات: 0');
  });
});
