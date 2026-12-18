// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement as h, type ReactNode } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
vi.hoisted(async () => { vi.stubGlobal('React',await import('react')); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true); });
let root: Root;
function render(view: ReactNode) {
  const host = document.createElement('div');
  root = createRoot(host);
  const rerender = (next: ReactNode) => act(() => { root.render(next); });
  rerender(view);
  return { rerender, button: () => host.querySelector('button')! };
}
function click(button: HTMLButtonElement) { act(() => { button.click(); }); }
import { WorkspacePins, usePins, workspacePinKey } from '@/components/WorkspacePins';
import type { NavItem } from '@/config/storeNavigation';

const hrefs = ['/dashboard','/sales','/inventory','/debts','/maintenance','/reports','/hr','/warranties'];
const items = hrefs.map(href => ({ href })) as NavItem[];
function Probe() {
  const {pins, save} = usePins();
  return h('button', {onClick: () => save(['/outside', '/debts','/debts',...hrefs])}, pins.join(','));
}
function tree(allowed = items): ReactNode {
  return h(WorkspacePins, {items:allowed, children:h(Probe)});
}
afterEach(() => { act(() => root.unmount()); vi.restoreAllMocks(); sessionStorage.clear(); });
describe('Graphite workspace favorites', () => {
  it('retains only six allowed unique destinations in selection order and hides revoked items', () => {
    sessionStorage.setItem('authOpenId','one'); sessionStorage.setItem('currentStoreId','A');
    const route = render(tree());
    click(route.button());
    expect(route.button().textContent).toBe('/debts,/sales,/inventory,/maintenance,/reports,/hr');
    route.rerender(tree([])); expect(route.button().textContent).toBe('');
    route.rerender(tree(items.slice(1,3))); expect(route.button().textContent).toBe('/sales,/inventory');
  });
  it('never shows another store or actor’s selections, including on re-entry', () => {
    sessionStorage.setItem('authOpenId','one'); sessionStorage.setItem('currentStoreId','A');
    const route = render(tree()); click(route.button());
    for (const [actor, store] of [['one','B'],['two','A'],['one','']]) {
      sessionStorage.setItem('authOpenId',actor); sessionStorage.setItem('currentStoreId',store);
      route.rerender(tree()); expect(route.button().textContent).toBe('');
    }
    sessionStorage.setItem('currentStoreId','A'); route.rerender(tree());
    expect(route.button().textContent).toMatch(/^\/debts,/);
  });
  it('does not persist anonymous selections and tolerates unavailable storage', () => {
    expect(workspacePinKey()).toBeNull(); const route = render(tree());
    click(route.button()); expect(sessionStorage.length).toBe(0);
    vi.spyOn(Storage.prototype,'getItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(workspacePinKey()).toBeNull();
  });
});
