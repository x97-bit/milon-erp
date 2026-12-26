/* @vitest-environment jsdom */
import * as React from "react";
import { createElement as el, act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CurrentSupplierAdvance, SupplierAdvanceScope } from '@/components/purchases/CurrentSupplierAdvance';

const h = vi.hoisted(() => ({
  switched: () => {}, allowed: true, enabled: true, uncertain: false, read: vi.fn(),
  data: { items: [{ supplierId: 'a', available: { IQD: '12000', USD: '7.50' } }] },
}));
vi.mock('@/lib/sessionEvents', () => ({ sessionChangeStamp: () => 'session', subscribeToSessionChanges: (listener: () => void) => { h.switched = listener; return () => {}; } }));
vi.mock('@/contexts/WorkspaceLocale', () => ({ useWorkspaceLanguage: () => ({ text: (ar: string) => ar }) }));
vi.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ permissions: { accountingView: true, purchasesView: true, suppliersView: h.allowed } }) }));
vi.mock('@/lib/trpc', () => ({ trpc: {
  v2Capabilities: { useQuery: () => ({ data: h.enabled ? ['advances'] : [] }) },
  v2advances: { exposure: { useQuery: (input: unknown) => { h.read(input); return { data: h.data, isFetching: h.uncertain }; } } },
} }));
let host: HTMLDivElement, root: Root;
async function render(id = 'a') {
  const children: ReactNode = el(CurrentSupplierAdvance, { supplierId: id });
  await act(async () => root.render(el(SupplierAdvanceScope, { children })));
}
async function expand() {
  const details = host.querySelector('details')!;
  await act(async () => { details.open = true; details.dispatchEvent(new Event('toggle')); });
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  h.read.mockClear(); h.allowed = h.enabled = true; h.uncertain = false;
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
describe('Supplier advances outside the historical period totals', () => {
  it('does not read an unavailable capability, denied role, or collapsed supplier', async () => {
    h.enabled = false; await render(); expect(host.querySelector('details')).toBeNull();
    h.enabled = true; h.allowed = false; await render(); expect(host.querySelector('details')).toBeNull();
    h.allowed = true; await render(); expect(host.querySelector('details')).toBeTruthy(); expect(h.read).not.toHaveBeenCalled();
  });
  it('separates both currencies and discards the displayed amount during refresh or session switch', async () => {
    await render(); await expand(); expect(h.read).toHaveBeenCalledWith({supplierIds:['a']});
    expect(host.textContent).toContain('12000 IQD · 7.50 USD'); expect(host.textContent).toContain('لا خصم');
    h.uncertain = true; await render(); expect(host.textContent).not.toContain('12000'); expect(host.textContent).toContain('ليس صفراً');
    h.uncertain = false; await render(); expect(host.textContent).toContain('12000');
    await act(async () => h.switched()); expect(host.querySelector('details')).toBeNull(); expect(host.textContent).not.toContain('12000');
  });
  it('does not carry a previous supplier balance into another record or revoked role', async () => {
    await render(); await expand(); await render('b'); expect(host.textContent).not.toContain('12000'); await expand();
    expect(h.read).toHaveBeenLastCalledWith({supplierIds:['b']}); expect(host.textContent).toContain('ليس صفراً');
    h.allowed = false; await render('b'); expect(host.querySelector('details')).toBeNull();
  });
});
