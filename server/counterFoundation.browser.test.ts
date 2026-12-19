// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { createElement as h } from 'react';
import { Package } from 'lucide-react';

// Standalone Vitest uses classic JSX; the extracted dock has module-level SVG
// artwork, which is evaluated before this suite's existing beforeEach hook.
vi.hoisted(async () => { vi.stubGlobal('React', await import('react')); });

const state = vi.hoisted(() => ({
  location: '/sales', allowed: new Set<string>(['sales']), isAdmin: false, loading: false, pending: false,
  setLocation: vi.fn(), logout: vi.fn().mockResolvedValue(undefined), theme: 'light',
  restoreTheme: vi.fn(), setTemporaryTheme: vi.fn(),
}));
vi.mock('wouter', () => ({
  useLocation: () => [state.location, state.setLocation],
  Link: ({ children, href, onClick, ...props }: any) => h('a', { ...props, href, onClick: (event: any) => { event.preventDefault(); onClick?.(event); state.setLocation(href); } }, children),
}));
vi.mock('../client/src/hooks/usePermissions', () => ({ usePermissions: () => ({
  canView: (key: string) => state.allowed.has(key), isAdmin: state.isAdmin, isLoading: state.loading,
}) }));
vi.mock('../client/src/hooks/useSessionLogout', () => ({ useSessionLogout: () => ({ logout: state.logout, isPending: state.pending }) }));
vi.mock('../client/src/contexts/ThemeContext', () => ({ useTheme: () => ({ theme: state.theme, restoreTheme: state.restoreTheme, setTemporaryTheme: state.setTemporaryTheme }) }));
vi.mock('../client/src/lib/lazyRoute', () => ({ prefetchRoutesWhenIdle: vi.fn(() => () => undefined), prefetchRoute: vi.fn() }));
vi.mock('../client/src/components/NotificationBell', () => ({ NotificationBell: () => h('button', { 'aria-label': 'الإشعارات' }) }));
vi.mock('../client/src/components/branding/BrandLogo', () => ({ BrandLogo: ({ tone, variant, alt, width, height, className }: any) => h('img', { 'data-brand-tone': tone, 'data-brand-variant': variant, alt, width, height, className }) }));

import { AppLayout } from '../client/src/components/AppLayout';
import { CounterPage, CounterPageHeader, CounterPanel, CounterToolbar } from '../client/src/components/counter/CounterPage';
import { CounterStoreNavigation } from '../client/src/components/counter/CounterStoreNavigation';
import { Button } from '../client/src/components/ui/button';

let root: Root;
let container: HTMLDivElement;
function render(node: React.ReactNode) { act(() => root.render(node)); }
function button(name: string) {
  const found = [...container.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === name || b.textContent?.trim() === name);
  expect(found, `Missing real button: ${name}`).toBeDefined(); return found!;
}
function links() { return [...document.querySelectorAll('a')]; }
function openApps() { act(() => button('فتح كل التطبيقات').click()); }

beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('React', React);
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  state.location = '/sales'; state.allowed = new Set(['sales']); state.isAdmin = false; state.loading = false; state.pending = false; state.theme = 'light';
  state.setLocation.mockReset(); state.logout.mockReset().mockResolvedValue(undefined); state.restoreTheme.mockClear(); state.setTemporaryTheme.mockClear();
  sessionStorage.clear(); localStorage.clear();
  document.documentElement.lang = 'ar'; document.documentElement.dir = 'rtl';
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1)); vi.stubGlobal('cancelAnimationFrame', vi.fn());
});
afterEach(() => { vi.restoreAllMocks(); act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); document.body.innerHTML = ''; });

describe('Counter foundation preserves real controls', () => {
  it('keeps header actions, form inputs and panel content interactive', () => {
    const submit = vi.fn(); const change = vi.fn();
    render(h(CounterPage, { page: 'demo' },
      h(CounterPageHeader, { title: 'المخزون', icon: Package, subtitle: 'الكميات الفعلية', actions: h(Button, { onClick: submit }, 'إضافة جهاز') }),
      h(CounterToolbar, { label: 'بحث المخزون' }, h('input', { id: 'search', onChange: change })),
      h(CounterPanel, { title: 'المنتجات' }, h('p', null, 'الأجهزة المسجلة'))));
    expect(container.querySelector('[data-counter-page="demo"]')).not.toBeNull();
    expect(container.querySelector('h1')?.textContent).toBe('المخزون');
    act(() => button('إضافة جهاز').click()); expect(submit).toHaveBeenCalledTimes(1);
    expect(container.querySelector('#search')).not.toBeNull(); expect(container.textContent).toContain('الأجهزة المسجلة');
    expect(container.querySelector('.xm-page-return')).toBeNull(); // A standalone page must not invent shell history.
  });
  it('preserves destructive, disabled and asChild behavior with explicit design markers', () => {
    const click = vi.fn();
    render(h('div', null, h(Button, { variant: 'destructive', size: 'sm', disabled: true, onClick: click }, 'حذف'), h(Button, { asChild: true, variant: 'outline' }, h('a', { href: '/sales' }, 'الفواتير'))));
    const disabled = button('حذف');
    expect(disabled.dataset.variant).toBe('destructive'); expect(disabled.dataset.size).toBe('sm');
    act(() => disabled.click()); expect(click).not.toHaveBeenCalled();
    expect(container.querySelector('a[data-slot="button"]')?.getAttribute('href')).toBe('/sales');
  });
  it('marks the matching route only and uses the real full logo variant', () => {
    state.theme = 'dark';
    render(h(CounterStoreNavigation, { location: '/inventory/movements', items: [
      { href: '/sales', label: 'المبيعات', icon: Package }, { href: '/inventory', label: 'المخزون', icon: Package },
    ] }));
    expect(container.querySelectorAll('a[aria-current="page"]')).toHaveLength(1);
    expect(container.querySelector('a[aria-current="page"]')?.getAttribute('href')).toBe('/inventory');
    expect(container.querySelector('img')?.getAttribute('data-brand-tone')).toBe('dark');
    expect(container.querySelector('img')?.getAttribute('data-brand-variant')).toBe('full');
  });
});

describe('store Counter navigation authorization and existing journeys', () => {
  it('shows only permitted operational routes and employee punch, not owner staff accounts', () => {
    render(h(AppLayout, null, h('div', null, 'الصفحة'))); openApps();
    expect(links().some(a => a.getAttribute('href') === '/sales')).toBe(true);
    expect(links().some(a => a.getAttribute('href') === '/debts')).toBe(false);
    expect(links().some(a => a.getAttribute('href') === '/admin')).toBe(false);
    expect(links().some(a => a.getAttribute('href') === '/attendance')).toBe(true);
    expect(container.querySelectorAll('.counter-desktop-sidebar')).toHaveLength(0);
    expect(document.querySelectorAll('#counter-store-nav-dialog[role="dialog"]')).toHaveLength(1);
  });
  it('puts New sale first when explicitly permitted and never shows retired standalone accounts', () => {
    state.allowed = new Set(['newSale', 'sales', 'users']); state.isAdmin = true;
    render(h(AppLayout, null, h('div', null, 'الصفحة'))); openApps();
    expect(document.querySelector('.counter-sidebar-nav > a')?.getAttribute('href')).toBe('/new-sale');
    expect(links().some(a => a.getAttribute('href') === '/admin')).toBe(false);
    expect(links().some(a => a.getAttribute('href') === '/attendance')).toBe(false);
  });
  it('fails closed while permissions are loading rather than showing stale routes, without losing Return', () => {
    state.loading = true;
    render(h(AppLayout, null, h('div', null, 'الصفحة')));
    expect(container.querySelector('.pearl-context, .xm-dock')).toBeNull();
    expect(container.querySelectorAll('.xm-page-return')).toHaveLength(1); openApps();
    expect(document.querySelectorAll('.counter-sidebar-nav > a')).toHaveLength(0);
    expect(document.body.textContent).toContain('جاري التحقق من الصلاحيات');
    expect(links().some(a => a.getAttribute('href') === '/sales' || a.getAttribute('href') === '/admin')).toBe(false);
  });
  it('traverses witnessed native history and replaces direct-entry fallback, ignoring stale stored paths', async () => {
    history.replaceState(null, '', '/inventory'); state.location = '/inventory';
    const stale = JSON.stringify(['/admin', '/sales']);
    sessionStorage.setItem('milon-store-navigation-history', stale);
    render(h(AppLayout, null, h('div', null, 'الصفحة')));
    act(() => history.pushState(null, '', '/sales')); state.location = '/sales';
    render(h(AppLayout, null, h('div', null, 'الصفحة')));
    const length = history.length; const push = vi.spyOn(history, 'pushState');
    const back = vi.spyOn(history, 'back');
    const popped = new Promise<void>(resolve => window.addEventListener('popstate', () => resolve(), { once: true }));
    await act(async () => {
      button('العودة إلى الصفحة السابقة').click();
      button('العودة إلى الصفحة السابقة').click();
      expect(back).toHaveBeenCalledTimes(1);
      await popped;
    });
    expect(location.pathname).toBe('/inventory'); expect(history.length).toBe(length);
    expect(push).not.toHaveBeenCalled(); expect(state.setLocation).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('milon-store-navigation-history')).toBe(stale);
    state.location = '/inventory';
    render(h(AppLayout, { key: 'fresh-history' }, h('div', null, 'الصفحة')));
    act(() => button('العودة إلى الصفحة السابقة').click());
    expect(state.setLocation).toHaveBeenCalledWith('/dashboard', { replace: true });
    expect(back).toHaveBeenCalledTimes(1); expect(push).not.toHaveBeenCalled();
  });
  it.each(['ar', 'en'])('renders one stable page Return inside the header, independent of page component (%s)', language => {
    localStorage.setItem('milon-workspace-locale', language);
    render(h(AppLayout, null, h('div', { 'data-testid': 'plain-page' }, 'page')));
    const back = button(language === 'ar' ? 'العودة إلى الصفحة السابقة' : 'Back to previous page');
    const header = container.querySelector('.pearl-topbar')!;
    expect(container.querySelectorAll('.xm-page-return')).toHaveLength(1);
    expect(back.classList.contains('xm-page-return')).toBe(true); expect(back.type).toBe('button'); expect(back.hidden).toBe(false);
    expect(back.textContent?.trim()).toBe(language === 'ar' ? 'رجوع' : 'Back');
    expect(back.closest('.pearl-topbar')).toBe(header);
    expect(back.closest('.xm-dock, [data-counter-page], .milon-pos')).toBeNull();
    expect(header.compareDocumentPosition(back) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(back.compareDocumentPosition(container.querySelector('[data-testid="plain-page"]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(back.closest('[dir]')?.getAttribute('dir')).toBe(language === 'ar' ? 'rtl' : 'ltr');
    expect(back.querySelectorAll('svg[aria-hidden="true"]')).toHaveLength(1);
    expect(container.querySelector('.xm-dock')).toBeNull();
    expect(container.querySelector('.counter-shell')?.getAttribute('data-xm-dock-present')).toBe('false');
    expect(container.querySelector('.pearl-context, .milon-v8-mobile-back, .pearl-breadcrumb, .pearl-header-back, .pearl-back-button')).toBeNull();
    state.location = '/inventory'; state.allowed.add('inventory');
    render(h(AppLayout, null, h(CounterPage, { key: 'inventory', page: 'inventory' },
      h(CounterPageHeader, { title: 'Inventory', icon: Package }), h(CounterPageHeader, { title: 'Second heading', icon: Package }))));
    expect(container.querySelectorAll('.xm-page-return')).toHaveLength(1);
    expect(container.querySelector('.xm-page-return')).toBe(back);
    expect(container.querySelector('[data-counter-page] .xm-page-return')).toBeNull();
    state.location = '/profile'; render(h(AppLayout, null, h('div', null, 'profile')));
    expect(container.querySelectorAll('.xm-page-return')).toHaveLength(1); expect(container.querySelector('.xm-page-return')).toBe(back);
    expect(container.querySelector('.xm-dock')).toBeNull();
    for (const route of ['/dashboard', '/new-sale']) {
      state.location = route; render(h(AppLayout, null, h('div', null, route)));
      expect(container.querySelectorAll('.xm-page-return, .pearl-header-back, .pearl-back-button')).toHaveLength(0);
      expect(container.querySelector('.xm-page-context-rail')).toBeNull();
      expect(container.querySelector('.xm-dock')).toBeNull();
      expect(container.querySelectorAll('.xm-all-apps')).toHaveLength(1);
      const home = container.querySelector('a.xm-home-link');
      if (route === '/new-sale') expect(home).toBeNull();
      else expect(home?.getAttribute('aria-current')).toBe('page');
    }
  });
  it.each(['ar', 'en'])('keeps bell, full platform signature, separate named All apps and locale in the header (%s)', language => {
    localStorage.setItem('milon-workspace-locale', language);
    render(h(AppLayout, null, h('div', null, 'page')));
    const row = container.querySelector('.pearl-topbar-row')!;
    const bell = row.querySelector('.counter-notification-button')!;
    const brand = row.querySelector<HTMLAnchorElement>('a.pearl-brand')!;
    const trigger = button(language === 'ar' ? 'فتح كل التطبيقات' : 'Open all apps');
    expect(row.getAttribute('dir')).toBe(language === 'ar' ? 'rtl' : 'ltr'); expect(row.firstElementChild).toBe(row.querySelector('.xm-page-return'));
    expect(bell.getAttribute('dir')).toBe(language === 'ar' ? 'rtl' : 'ltr');
    expect(brand.previousElementSibling).toBe(row.querySelector('.xm-page-return'));
    const switcher = row.querySelector('.xm-app-switcher')!;
    const home = switcher.querySelector<HTMLAnchorElement>('a.xm-home-link')!;
    expect(brand.nextElementSibling).toBe(switcher);
    expect(switcher.firstElementChild).toBe(home);
    expect(home.nextElementSibling).toBe(trigger);
    expect(home.getAttribute('href')).toBe('/dashboard');
    expect(home.getAttribute('aria-label')).toBe(language === 'ar' ? 'الرئيسية' : 'Home');
    expect(home.title).toBe(home.getAttribute('aria-label'));
    expect(home.hasAttribute('aria-current')).toBe(false);
    expect(trigger.querySelectorAll('svg circle')).toHaveLength(9);
    expect(row.querySelector('.pure-topbar-utilities')?.lastElementChild).toBe(bell);
    expect(brand.href).toContain('/dashboard'); expect(brand.getAttribute('data-xm-brand')).toBe('platform');
    expect(brand.getAttribute('aria-label')).toBe(language === 'ar' ? 'X-Milon — مساحة العمل' : 'X-Milon — workspace');
    const logo = brand.querySelector('img')!;
    expect(logo.getAttribute('data-brand-variant')).toBe('full'); expect(logo.getAttribute('data-brand-tone')).toBe('dark');
    expect(logo.getAttribute('width')).toBe('104'); expect(logo.getAttribute('height')).toBe('28'); expect(logo.alt).toBe('');
    expect(container.querySelectorAll('.pearl-brand')).toHaveLength(1);
    expect(row.lastElementChild).toBe(row.querySelector('.pure-topbar-utilities'));
    expect(row.querySelector('.pure-topbar-utilities')?.firstElementChild).toBe(row.querySelector('.pearl-locale-trigger'));
    expect(trigger.classList.contains('xm-all-apps')).toBe(true); expect(trigger.type).toBe('button');
    expect(trigger.title).toBe((language === 'ar' ? 'كل التطبيقات' : 'All apps') + ' · Ctrl K');
    expect(trigger.textContent?.trim()).toBe(language === 'ar' ? 'كل التطبيقات' : 'All apps');
    expect(trigger.getAttribute('aria-controls')).toBe('counter-store-nav-dialog'); expect(trigger.getAttribute('aria-haspopup')).toBe('dialog');
    expect(trigger.getAttribute('aria-expanded')).toBe('false'); expect(trigger.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    expect(row.querySelectorAll(':scope > .xm-page-return')).toHaveLength(1);
    expect(row.querySelector('.counter-logout-button')).toBeNull();
  });
  it.each(['ar', 'en'])('keeps logout only in the drawer and prevents repeated pending logout (%s)', language => {
    localStorage.setItem('milon-workspace-locale', language);
    render(h(AppLayout, null, h('div', null, 'page')));
    expect(document.querySelectorAll('.counter-logout-button')).toHaveLength(0);
    act(() => button(language === 'ar' ? 'فتح كل التطبيقات' : 'Open all apps').click());
    const drawer = document.querySelector('#counter-store-nav-dialog')!;
    const logout = drawer.querySelector<HTMLButtonElement>('.counter-sidebar-footer [data-logout-placement="bottom"] button')!;
    expect(document.querySelectorAll('.counter-logout-button')).toHaveLength(1);
    expect(logout.getAttribute('aria-label')).toBe(language === 'ar' ? 'تسجيل الخروج من X-Milon' : 'Sign out of X-Milon');
    act(() => logout.click()); expect(state.logout).toHaveBeenCalledTimes(1);
    state.pending = true; render(h(AppLayout, null, h('div', null, 'page')));
    expect(logout.disabled).toBe(true); expect(logout.getAttribute('aria-label')).toBe(language === 'ar' ? 'جاري تسجيل الخروج' : 'Signing out');
    act(() => logout.click()); expect(state.logout).toHaveBeenCalledTimes(1);
  });
  it.each([320, 768, 1440])('opens one apps dialog at %ipx and closes through the actual close control', width => {
    vi.stubGlobal('innerWidth', width);
    render(h(AppLayout, null, h('div', null, 'الصفحة')));
    const trigger = button('فتح كل التطبيقات'); act(() => trigger.click());
    const drawer = document.querySelector('#counter-store-nav-dialog')!;
    expect(document.querySelectorAll('#counter-store-nav-dialog[role="dialog"]')).toHaveLength(1);
    expect(document.querySelectorAll('.pearl-apps-overlay')).toHaveLength(1);
    expect(container.closest('[aria-hidden="true"]')).not.toBeNull(); // Radix modal hides background from assistive tech.
    expect(document.getElementById(drawer.getAttribute('aria-labelledby')!)?.textContent).toBe('تطبيقات المتجر');
    expect(document.getElementById(drawer.getAttribute('aria-describedby')!)?.textContent).toContain('حسب صلاحيات حسابك');
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const close = drawer.querySelector<HTMLButtonElement>('button[aria-label="إغلاق قائمة المتجر"]')!;
    expect(close).not.toBeNull(); act(() => close.click());
    expect(document.querySelector('#counter-store-nav-dialog')).toBeNull(); expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });
  it.each(['ar', 'en'])('Escape closes the single All apps dialog and restores focus to its original trigger (%s)', async language => {
    localStorage.setItem('milon-workspace-locale', language);
    render(h(AppLayout, null, h('div', null, 'page')));
    const trigger = button(language === 'ar' ? 'فتح كل التطبيقات' : 'Open all apps');
    trigger.focus(); act(() => trigger.click());
    expect(document.querySelectorAll('#counter-store-nav-dialog[role="dialog"]')).toHaveLength(1);
    expect(trigger.getAttribute('aria-expanded')).toBe('true'); expect(state.setLocation).not.toHaveBeenCalled();
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await new Promise(resolve => window.setTimeout(resolve, 0));
    });
    expect(document.querySelector('#counter-store-nav-dialog')).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    // Radix schedules FocusScope close restoration after unmount; do not race
    // that task against an unrelated zero-delay timer under parallel workers.
    await vi.waitFor(() => expect(document.activeElement).toBe(trigger), { timeout: 500, interval: 10 });
    expect(state.setLocation).not.toHaveBeenCalled(); expect(state.logout).not.toHaveBeenCalled();
  });
});
