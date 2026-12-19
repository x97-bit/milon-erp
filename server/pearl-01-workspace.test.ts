/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { containsCode } from "./fixtures/sourceSyntaxContains";

const mocks = vi.hoisted(() => ({
  permissions: { isAdmin: false, isLoading: false, canView: vi.fn<(permission: string) => boolean>(() => false) },
  theme: "light", toggleTheme: vi.fn(), setTheme: vi.fn(), prefetchRoute: vi.fn(), setLocation: vi.fn(),
  setTemporaryTheme: vi.fn(), restoreTheme: vi.fn(), prefetchRoutesWhenIdle: vi.fn(), logout: vi.fn(),
  trial: vi.fn(), fetch: vi.fn(), width: 700, resize: [] as ResizeObserverCallback[],
}));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => mocks.permissions }));
vi.mock("@/contexts/ThemeContext", () => ({ useTheme: () => ({ theme: mocks.theme, toggleTheme: mocks.toggleTheme, setTheme: mocks.setTheme, setTemporaryTheme: mocks.setTemporaryTheme, restoreTheme: mocks.restoreTheme }) }));
vi.mock("@/lib/lazyRoute", () => ({ prefetchRoute: mocks.prefetchRoute, prefetchRoutesWhenIdle: mocks.prefetchRoutesWhenIdle }));
// Real AppLayout and WorkspaceLocale, with only side-effecting shell dependencies
// isolated: no session logout, deferred notification query or route module import.
vi.mock("@/hooks/useSessionLogout", () => ({ useSessionLogout: () => ({ logout: mocks.logout, isPending: false }) }));
vi.mock("@/components/NotificationBell", () => ({ NotificationBell: () => null }));
// Do not mount queries, trial data or production APIs in a page-level presentation test.
vi.mock("@/components/TrialBanner", () => ({ TrialBanner: (props: { enabled: boolean; locale: string }) => { mocks.trial(props); return null; } }));
vi.mock("wouter", () => ({
  useLocation: () => ["/dashboard", mocks.setLocation],
  Link: ({ children, href, ...props }: { children: React.ReactNode; href: string }) => createElement("a", { ...props, href }, children),
}));
import StoreAppLauncher from "@/pages/StoreAppLauncher";
import { AppLayout } from "@/components/AppLayout";
import { MILON_APP_HUES } from "@/lib/milonAppHues";
import { MILON_APP_ICONS_3D } from "@/lib/milonAppIcons3d";
import { LAUNCHER_IOS_ARTWORK } from "@/lib/launcherIosArtwork";
import { workspaceLauncherGroups } from "@/config/workspaceLauncherGroups";
import { allNavItems } from "@/config/storeNavigation";
import { CounterIcon } from "@/components/counter/CounterIcon";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | undefined;
let container: HTMLDivElement;
let originalLang: string | null;
let originalDir: string | null;
function grants(allowed: string[], isAdmin = false, isLoading = false) {
  mocks.permissions = { isAdmin, isLoading, canView: vi.fn((permission: string) => isAdmin || allowed.includes(permission)) };
}
async function render() {
  if (!root) { container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container); }
  await act(async () => root?.render(createElement(AppLayout, null, createElement(StoreAppLauncher))));
}
function input() { return container.querySelector<HTMLInputElement>("#app-launcher-search")!; }
function tiles() { return [...container.querySelectorAll<HTMLAnchorElement>("a.launcher-tile")].map((link) => link.getAttribute("href")); }
function categorySelect() {
  const select = container.querySelector<HTMLSelectElement>(".launcher-discovery #launcher-category.launcher-category-select");
  if (!select) throw new Error("Missing native launcher category select");
  return select;
}
async function chooseCategory(value: string) {
  const select = categorySelect();
  expect([...select.options].map(option => option.value)).toContain(value);
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set?.call(select, value);
  await act(async () => select.dispatchEvent(new Event("change", { bubbles: true })));
}
function launcherGrid(id?: string) {
  const grids = container.querySelectorAll<HTMLElement>(id ? `.launcher-apps [data-launcher-group="${id}"] .launcher-grid` : ".launcher-apps .launcher-grid");
  expect(grids).toHaveLength(1);
  return grids[0];
}
async function search(value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input(), value);
  await act(async () => { input().dispatchEvent(new Event("input", { bubbles: true })); input().dispatchEvent(new Event("change", { bubbles: true })); });
}
async function key(target: EventTarget, keyValue: string, options: KeyboardEventInit = {}) {
  await act(async () => { (target === window ? document.body : target).dispatchEvent(new KeyboardEvent("keydown", { key: keyValue, bubbles: true, cancelable: true, ...options })); });
}
async function click(selector: string) {
  const control = container.querySelector<HTMLElement>(selector);
  if (!control) throw new Error(`Missing control ${selector}`);
  await act(async () => control.click());
}
async function chooseLocale(value: "ar" | "en" | "ckb", label: string) {
  const select = container.querySelector<HTMLSelectElement>(`.pearl-topbar .pearl-locale-trigger select[aria-label="${label}"]`);
  expect(select, `Missing native locale select: ${label}`).toBeInstanceOf(HTMLSelectElement);
  expect([...select!.options].map(option => [option.value, option.textContent, option.dir])).toEqual([
    ["ar", "العربية", "rtl"], ["en", "English", "ltr"], ["ckb", "کوردی (سۆرانی)", "rtl"],
  ]);
  expect(select!.disabled).toBe(false);
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(select, value);
  await act(async () => { select!.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(select!.value).toBe(value);
  expect(select!.disabled).toBe(false);
  expect(select!.hasAttribute("aria-invalid")).toBe(false);
}
async function clickText(selector: string, label: string) {
  const control = [...container.querySelectorAll<HTMLButtonElement>(selector)].find(button => button.textContent?.startsWith(label));
  expect(control, `Missing ${selector}: ${label}`).toBeDefined();
  await act(async () => control!.click());
}

beforeEach(() => {
  originalLang = document.documentElement.getAttribute("lang");
  originalDir = document.documentElement.getAttribute("dir");
  vi.stubGlobal("React", React);
  vi.stubGlobal("fetch", mocks.fetch);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => ({ width: mocks.width, height: 0, x: 0, y: 0, top: 0, right: mocks.width, bottom: 0, left: 0, toJSON: () => ({}) } as DOMRect));
  class TestResizeObserver { constructor(callback: ResizeObserverCallback) { mocks.resize.push(callback); } observe() {} disconnect() {} unobserve() {} }
  vi.stubGlobal("ResizeObserver", TestResizeObserver);
  window.history.replaceState(null, "", "/dashboard");
  grants([]); mocks.width = 700; mocks.resize.length = 0; mocks.theme = "light";
  mocks.toggleTheme.mockReset(); mocks.prefetchRoute.mockReset(); mocks.setLocation.mockReset(); mocks.trial.mockReset(); mocks.fetch.mockReset();
  mocks.setTheme.mockReset().mockImplementation((theme: string) => { mocks.theme = theme; });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  mocks.setTemporaryTheme.mockReset(); mocks.restoreTheme.mockReset(); mocks.prefetchRoutesWhenIdle.mockReset(); mocks.logout.mockReset();
  localStorage.clear(); sessionStorage.clear(); document.body.innerHTML = "";
  document.documentElement.setAttribute("lang", "ar"); document.documentElement.setAttribute("dir", "rtl");
});
afterEach(async () => {
  try {
    await act(async () => root?.unmount()); root = undefined; container?.remove();
    expect(mocks.fetch).not.toHaveBeenCalled(); expect(mocks.logout).not.toHaveBeenCalled();
    expect(document.documentElement.getAttribute("lang")).toBe("ar"); expect(document.documentElement.getAttribute("dir")).toBe("rtl");
  } finally {
    if (originalLang === null) document.documentElement.removeAttribute("lang"); else document.documentElement.setAttribute("lang", originalLang);
    if (originalDir === null) document.documentElement.removeAttribute("dir"); else document.documentElement.setAttribute("dir", originalDir);
    localStorage.clear(); sessionStorage.clear();
    vi.unstubAllGlobals(); vi.restoreAllMocks();
  }
});

describe("Pearl workspace preserved operational contracts", () => {
  it("shows no links, counts or shortcuts while permission discovery is loading", async () => {
    grants(["sales"], true, true); await render();
    expect(tiles()).toEqual([]); expect(container.querySelectorAll(".launcher-skeleton")).toHaveLength(21);
    expect([...container.querySelectorAll('.workspace-launcher-loading-grid')]
      .map(grid => grid.querySelectorAll('.launcher-skeleton').length)).toEqual([6, 6, 5, 4]);
    expect(categorySelect().disabled).toBe(true); expect(container.querySelector(".launcher-result-count")).toBeNull();
    expect(container.querySelector(".launcher-filter-toolbar")).toBeNull();
    await key(window, "1", { ctrlKey: true }); expect(mocks.setLocation).not.toHaveBeenCalled(); expect(mocks.permissions.canView).not.toHaveBeenCalled();
  });
  it("offers only employee-visible categories in ordered native group grids and never exposes forbidden staff accounts", async () => {
    grants(["sales", "inventory"]); await render();
    expect(tiles()).toEqual(["/sales", "/inventory", "/delivery", "/attendance", "/support"]);
    expect([...categorySelect().options].map(option => option.value)).toEqual(["all", "daily", "service", "system"]);
    expect(categorySelect().querySelector('option[value="finance"]')).toBeNull();
    expect(container.querySelector('a[href="/admin"]')).toBeNull();
    expect([...container.querySelectorAll('.launcher-apps .launcher-grid')].map(grid => grid.getAttribute('data-card-count'))).toEqual(['3', '1', '1']);
    expect([...container.querySelectorAll('.launcher-apps .launcher-grid > a')].map(link => link.getAttribute('href'))).toEqual(tiles());
    expect(container.querySelectorAll('.launcher-apps .launcher-grid button')).toHaveLength(0);
    await search("staff accounts"); expect(container.querySelector('[role="listbox"]')).toBeNull(); expect(tiles()).toEqual([]);
    expect(container.querySelector(".launcher-empty")?.textContent).toContain("لا توجد تطبيقات مطابقة");
  });
  it("keeps all owner routes in the shared four groups and reports before settings", async () => {
    grants([], true); await render();
    expect([...categorySelect().options].map(option => option.value)).toEqual(["all", "daily", "finance", "service", "system"]);
    const ownerRoutes = ["/new-sale", "/sales", "/inventory", "/purchases", "/suppliers", "/delivery", "/cash-register", "/debts", "/installments", "/accounting", "/account-statements", "/journal", "/maintenance", "/warranties", "/hr", "/loyalty", "/reports", "/settings", "/trash", "/support"];
    expect(tiles()).toEqual(ownerRoutes);
    expect([...container.querySelectorAll('.launcher-apps .launcher-grid')].map(grid => grid.getAttribute('data-card-count'))).toEqual(['6', '6', '4', '4']);
    expect(container.querySelector('a[data-featured="true"]')?.getAttribute("href")).toBe("/new-sale");
    for (const group of workspaceLauncherGroups) {
      await chooseCategory(group.id);
      expect(tiles()).toEqual(group.hrefs.filter(href => href !== '/attendance'));
      expect(launcherGrid().getAttribute('data-card-count')).toBe(String(tiles().length));
      expect(launcherGrid().getAttribute('aria-labelledby')).toBe(`launcher-group-${group.id}`);
    }
    expect(container.querySelector('a[href="/admin"]')).toBeNull();
  });
  it("renders all 21 active catalog images and exact hue-styled vector fallbacks across owner and employee boundaries", async () => {
    const seen = new Set<string>();
    for (const isAdmin of [true, false]) {
      // Fresh mounts test native image priority at each permission boundary.
      await act(async () => root?.render(null));
      grants(allNavItems.flatMap(item => item.permission ? [item.permission] : []), isAdmin);
      await render();
      const links = [...container.querySelectorAll<HTMLAnchorElement>('a.launcher-tile')];
      expect(links).toHaveLength(isAdmin ? 20 : 21);
      expect(tiles()).not.toContain(isAdmin ? '/attendance' : '/admin');
      for (const [index, link] of links.entries()) {
        const href = link.getAttribute('href')!;
        const item = allNavItems.find(item => item.href === href)!;
        const image = link.querySelector<HTMLImageElement>('img.launcher-3d-image')!;
        expect(image, href).not.toBeNull(); expect(image.getAttribute('src'), href).toBe(LAUNCHER_IOS_ARTWORK[href] ?? MILON_APP_ICONS_3D[href]);
        expect(image.classList.contains('launcher-ios-image'), href).toBe(Object.hasOwn(LAUNCHER_IOS_ARTWORK, href));
        if (href === '/attendance') expect(image.getAttribute('src')).toBe('/brand/app-icons-3d/attendance.a73e5f887847.webp');
        expect(image.getAttribute('width'), href).toBe('160'); expect(image.getAttribute('height'), href).toBe('160');
        expect(image.getAttribute('loading'), href).toBe(index < 6 ? 'eager' : 'lazy');
        expect(image.getAttribute('decoding'), href).toBe('async'); expect(image.getAttribute('alt'), href).toBe('');
        expect(image.getAttribute('aria-hidden'), href).toBe('true'); expect(link.querySelector('svg'), href).toBeNull();
        expect(link.querySelector('button, a, .launcher-tile-arrow, [role=button], [tabindex]'), href).toBeNull();
        expect([...link.children].map(child => child.className), href).toEqual(item.shortcut
          ? ['launcher-icon-wrap', 'studio-key', 'launcher-tile-copy']
          : ['launcher-icon-wrap', 'launcher-tile-copy']);
        const hint = link.querySelector('kbd.studio-key');
        expect(link.getAttribute('aria-keyshortcuts'), href).toBe(item.shortcut ? `Control+${item.shortcut} Meta+${item.shortcut}` : null);
        if (item.shortcut) {
          expect(hint?.textContent, href).toBe(`Ctrl ${item.shortcut}`);
          expect(hint?.getAttribute('aria-hidden'), href).toBe('true');
          expect(hint?.getAttribute('dir'), href).toBe('ltr');
        } else expect(hint, href).toBeNull();
        await act(async () => image.dispatchEvent(new Event('error')));
        const svg = link.querySelector<SVGElement>('svg.launcher-icon-fallback')!;
        expect(svg, href).not.toBeNull();
        expect(link.style.getPropertyValue('--launcher-app-hue'), href).toBe(MILON_APP_HUES[href]);
        const expectedStyle = document.createElement('span'); expectedStyle.style.color = MILON_APP_HUES[href];
        expect(svg.style.color, href).toBe(expectedStyle.style.color); expect(svg.getAttribute('color'), href).toBeNull();
        expect(svg.getAttribute('stroke'), href).toBe('currentColor');
        const expected = document.createElement('div'); expected.innerHTML = renderToStaticMarkup(createElement(CounterIcon, { icon: item.icon, kind: 'application' }));
        expect(svg.innerHTML, href).toBe(expected.querySelector('svg')!.innerHTML);
        expect(svg.getAttribute('data-counter-icon')).toBe('application');
        expect(svg.getAttribute('width')).toBe('28'); expect(svg.getAttribute('height')).toBe('28');
        expect(svg.getAttribute('stroke-width')).toBe('1.8'); expect(svg.getAttribute('aria-hidden')).toBe('true');
        expect(svg.getAttribute('focusable')).toBe('false'); expect(link.querySelector('img')).toBeNull();
        expect(link.getAttribute('aria-label')).toBe(link.querySelector('.launcher-tile-label')?.textContent);
        expect(link.querySelector('.launcher-tile-en')).toBeNull();
        seen.add(href);
      }
    }
    expect([...seen].sort()).toEqual(Object.keys(MILON_APP_HUES).filter(href => href !== "/admin").sort()); expect(seen.size).toBe(21);
    await search('sales');
    const suggestionIcon = container.querySelector<SVGElement>('#launcher-option-sales .counter-icon')!;
    const probe = document.createElement('span'); probe.style.color = MILON_APP_HUES['/sales'];
    expect(suggestionIcon.style.color).toBe(probe.style.color);
    expect(suggestionIcon.innerHTML).toBe(container.querySelector('a.launcher-tile[href="/sales"] svg')!.innerHTML);
  });
  it("keeps one shell main and the owner trial slot after the header, before discovery's select and the grid", async () => {
    grants([], true); await render();
    expect(container.querySelectorAll('main')).toHaveLength(1);
    expect(container.querySelector('main')?.id).toBe('milon-workspace-content');
    expect(container.querySelector('.launcher-container main')).toBeNull();
    const workspace = container.querySelector('.launcher-container')!;
    expect([...workspace.children].map(child => child.className)).toEqual(['launcher-counter-header', 'launcher-trial-slot', 'launcher-discovery', 'launcher-main']);
    expect(categorySelect()).toBeInstanceOf(HTMLSelectElement);
    expect(container.querySelector('.launcher-discovery label.sr-only[for="launcher-category"]')).not.toBeNull();
    expect(container.querySelector('.launcher-filter-toolbar')).toBeNull();
    expect(container.querySelector('.launcher-main > .launcher-result-count.sr-only + .launcher-apps')).not.toBeNull();
    expect(container.querySelector('.launcher-result-count')?.getAttribute('aria-live')).toBe('polite');
    expect(container.querySelector('.launcher-result-count bdi')?.textContent).toBe('20');
    const grids = [...container.querySelectorAll('.launcher-apps .launcher-grid')];
    expect(grids).toHaveLength(4);
    for (const [index, grid] of grids.entries()) {
      expect(grid.getAttribute('role')).toBe('group');
      expect(grid.getAttribute('aria-labelledby')).toBe(`launcher-group-${workspaceLauncherGroups[index].id}`);
      expect(container.querySelector(`#${grid.getAttribute('aria-labelledby')}`)?.textContent).toBe(workspaceLauncherGroups[index].title);
    }
    expect(container.querySelector('.launcher-apps > h2#launcher-apps-label.sr-only')?.textContent).toBe('تطبيقات المتجر');
    expect(container.querySelector('.pearl-context-row, .pearl-mobile-back, .pearl-header-back')).toBeNull();
    expect(mocks.trial).toHaveBeenLastCalledWith({ enabled: true, locale: 'ar' });
  });
  it("uses the shared saved locale, actual store labels and no grant recalculation for a language switch", async () => {
    sessionStorage.setItem("authDisplayName", "Rana"); sessionStorage.setItem("authStoreName", "North Store");
    grants(["newSale", "sales"]); await render(); const before = tiles(); const calls = mocks.permissions.canView.mock.calls.length;
    expect(container.querySelectorAll(".pearl-locale-trigger")).toHaveLength(1);
    expect(container.querySelector('.launcher-container .launcher-language-toggle, .launcher-container [aria-label="التبديل إلى الإنجليزية"]')).toBeNull();
    await chooseLocale("en", "لغة مساحة العمل");
    expect(localStorage.getItem("milon-workspace-locale")).toBe("en");
    expect(document.documentElement.getAttribute("lang")).toBe("en"); expect(document.documentElement.getAttribute("dir")).toBe("ltr");
    expect(container.querySelector(".launcher-container")?.getAttribute("dir")).toBe("ltr");
    expect(container.querySelector("h1")?.textContent).toBe("Your workspace");
    const status = container.querySelector('.workspace-status-strip')!;
    expect([...status.querySelectorAll('.workspace-status-field')].map(field => field.textContent)).toEqual(["Store: North Store", "User: Rana"]);
    expect(container.querySelector('.launcher-eyebrow bdi')?.textContent).toBe("North Store");
    expect(container.querySelector('a[href="/new-sale"] .launcher-tile-label')?.textContent).toBe("New sale");
    expect(input().placeholder).toBe("Search applications..."); expect(tiles()).toEqual(before); expect(mocks.permissions.canView).toHaveBeenCalledTimes(calls);
    await chooseLocale("ar", "Workspace language"); expect(document.documentElement.getAttribute("dir")).toBe("rtl");
    expect(localStorage.getItem("milon-workspace-locale")).toBe("ar");
    expect(container.querySelector('a[href="/new-sale"] .launcher-tile-label')?.textContent).toBe("بيع جديد");
    expect(tiles()).toEqual(before); expect(mocks.permissions.canView).toHaveBeenCalledTimes(calls);
    expect(sessionStorage.getItem("authDisplayName")).toBe("Rana"); expect(sessionStorage.getItem("authStoreName")).toBe("North Store");
  });
  it("loads the existing saved locale through the provider rather than a second page preference", async () => {
    localStorage.setItem("milon-workspace-locale", "en"); await render();
    expect(container.querySelector("h1")?.textContent).toBe("Your workspace"); expect(document.documentElement.getAttribute("dir")).toBe("ltr");
  });
  it("keeps theme toggling and trial visibility semantics independent of language", async () => {
    grants([], true); await render(); expect(mocks.trial).toHaveBeenLastCalledWith({ enabled: true, locale: "ar" });
    expect(container.querySelectorAll('.pearl-topbar button.launcher-theme-toggle')).toHaveLength(1);
    expect(container.querySelector('.launcher-container .launcher-theme-toggle')).toBeNull();
    expect(container.querySelector('.launcher-theme-toggle')?.getAttribute('aria-pressed')).toBe('false');
    await click('.launcher-theme-toggle[aria-label="تفعيل الوضع الليلي"]'); await render();
    expect(mocks.setTheme.mock.calls).toEqual([["dark"]]);
    expect(container.querySelector('.launcher-theme-toggle')?.getAttribute('aria-pressed')).toBe('true');
    await chooseLocale("en", "لغة مساحة العمل"); expect(mocks.trial).toHaveBeenLastCalledWith({ enabled: true, locale: "en" });
    expect(mocks.setTheme.mock.calls).toEqual([["dark"]]);
    grants([], false); await render();
    expect(mocks.trial).toHaveBeenLastCalledWith({ enabled: false, locale: "en" });
    expect(container.querySelector(".launcher-theme-toggle")?.getAttribute("aria-pressed")).toBe("true");
    await click('.launcher-theme-toggle[aria-label="Enable light mode"]'); await render();
    expect(mocks.setTheme.mock.calls).toEqual([["dark"], ["light"]]);
    expect(container.querySelector('.launcher-theme-toggle')?.getAttribute('aria-pressed')).toBe('false');
    expect(container.querySelector('.launcher-theme-toggle')?.getAttribute('aria-label')).toBe('Enable dark mode');
    expect(mocks.toggleTheme).not.toHaveBeenCalled();
    expect(mocks.setTemporaryTheme).not.toHaveBeenCalled(); expect(mocks.restoreTheme).not.toHaveBeenCalled();
  });
  it("searches Arabic and English locally, navigates suggestions and clears with Escape", async () => {
    grants(["sales", "inventory"]); await render(); await key(window, "k", { metaKey: true }); expect(document.activeElement).toBe(input());
    await search("المبيعات"); expect(container.querySelectorAll('[role="option"]')).toHaveLength(1);
    await key(input(), "ArrowDown"); expect(input().getAttribute("aria-activedescendant")).toBe("launcher-option-sales");
    await key(input(), "Enter"); expect(mocks.setLocation).toHaveBeenLastCalledWith("/sales");
    await search("inventory"); await key(input(), "ArrowUp"); expect(input().getAttribute("aria-activedescendant")).toBe("launcher-option-inventory");
    await key(input(), "Escape"); expect(input().value).toBe(""); expect(document.activeElement).toBe(input()); expect(container.querySelector('[role="listbox"]')).toBeNull();
  });
  it("restricts suggestions to the selected category, clears within it and resets all only by the explicit action", async () => {
    grants(["cashRegister", "purchases"]); await render(); await chooseCategory('daily');
    expect(tiles()).toEqual(["/purchases"]); await search("cash"); expect(container.querySelector('[role="listbox"]')).toBeNull(); expect(tiles()).toEqual([]);
    expect(container.querySelector('.launcher-empty')?.textContent).toContain("لا توجد تطبيقات مطابقة");
    await clickText('.launcher-reset-button', 'مسح البحث مع إبقاء الفئة');
    expect(input().value).toBe(""); expect(tiles()).toEqual(["/purchases"]);
    expect(categorySelect().value).toBe('daily'); expect(categorySelect().selectedOptions[0]?.textContent).toBe("العمل اليومي");
    expect(input().placeholder).toBe("ابحث في العمل اليومي..."); expect(document.activeElement).toBe(input());
    expect(container.querySelector('[role="listbox"]')).toBeNull(); expect(input().getAttribute('aria-activedescendant')).toBeNull();
    await search("purchases"); await key(input(), "ArrowDown"); expect(input().getAttribute('aria-activedescendant')).toBe('launcher-option-purchases');
    await click('.launcher-search-clear'); expect(input().value).toBe(""); expect(tiles()).toEqual(["/purchases"]);
    expect(input().getAttribute('aria-activedescendant')).toBeNull(); expect(document.activeElement).toBe(input());
    await search("purchases"); await key(input(), "ArrowDown"); await key(input(), "Escape");
    expect(input().value).toBe(""); expect(tiles()).toEqual(["/purchases"]); expect(container.querySelector('[role="listbox"]')).toBeNull();
    await search("purchases"); await key(window, "Escape"); expect(input().value).toBe(""); expect(tiles()).toEqual(["/purchases"]);
    await search("cash"); await clickText('.launcher-reset-button', 'عرض جميع التطبيقات');
    expect(input().value).toBe(""); expect(tiles()).toEqual(["/purchases", "/cash-register", "/attendance", "/support"]);
    expect(categorySelect().value).toBe('all'); expect(categorySelect().selectedOptions[0]?.textContent).toBe("كل الأقسام");
    expect(input().placeholder).toBe("ابحث عن تطبيق..."); expect(document.activeElement).toBe(input()); expect(mocks.setLocation).not.toHaveBeenCalled();
  });
  it("preserves the category and query during permission loading, then falls back to all only for a settled revoked category", async () => {
    grants(["suppliers", "cashRegister"]); await render(); await chooseCategory('finance'); await search('cash');
    const draft = input();
    grants(["suppliers"], false, true); await render();
    expect(input()).toBe(draft); expect(input().value).toBe('cash'); expect(tiles()).toEqual([]);
    expect(categorySelect().disabled).toBe(true); expect(mocks.permissions.canView).not.toHaveBeenCalled();
    grants(["suppliers", "cashRegister"]); await render();
    expect(categorySelect().value).toBe('finance'); expect(input().value).toBe('cash'); expect(tiles()).toEqual(['/cash-register']);
    await search('suppliers');
    grants(["suppliers"]); await render();
    expect(input()).toBe(draft); expect(input().value).toBe('suppliers'); expect(categorySelect().value).toBe('all');
    expect([...categorySelect().options].map(option => option.value)).toEqual(['all', 'daily', 'service', 'system']);
    expect(input().placeholder).toBe('ابحث عن تطبيق...'); expect(tiles()).toEqual(['/suppliers']);
    expect(launcherGrid().getAttribute('data-card-count')).toBe('1'); expect(mocks.setLocation).not.toHaveBeenCalled();
  });
  it("keeps declared shortcut 2 on sales only and never transfers it to purchases", async () => {
    grants(["sales", "purchases"]); await render(); await act(async () => input().blur()); await key(window, "2", { ctrlKey: true }); expect(mocks.setLocation).toHaveBeenLastCalledWith("/sales");
    mocks.setLocation.mockReset(); grants(["purchases"]); await render(); await key(window, "2", { ctrlKey: true }); expect(mocks.setLocation).not.toHaveBeenCalled();
    expect(container.querySelector('a[href="/purchases"]')?.getAttribute("aria-keyshortcuts")).toBeNull();
    mocks.setLocation.mockReset(); await key(window, "9", { ctrlKey: true }); expect(mocks.setLocation).not.toHaveBeenCalled();
  });
  it("retains lazy route prefetch on pointer, focus and touch without loading any API", async () => {
    grants(["sales"]); await render(); const tile = container.querySelector('a.launcher-tile[href="/sales"]')!;
    await act(async () => { tile.dispatchEvent(new Event("focusin", { bubbles: true })); tile.dispatchEvent(new Event("pointerover", { bubbles: true })); tile.dispatchEvent(new Event("touchstart", { bubbles: true })); });
    expect(mocks.prefetchRoute.mock.calls).toEqual([["/sales"], ["/sales"], ["/sales"]]);
  });
  it("retains DOM order, native links and fixed responsive CSS tracks without a resize runtime", async () => {
    grants([], true); await render(); await chooseCategory('daily'); const grid = launcherGrid();
    const routes = ['/new-sale', '/sales', '/inventory', '/purchases', '/suppliers', '/delivery'];
    expect(grid.getAttribute('data-card-count')).toBe('6'); expect(tiles()).toEqual(routes);
    const cards = [...grid.children];
    for (const width of [320, 650, 768, 1200, 1440]) {
      await act(async () => { mocks.width = width; window.dispatchEvent(new Event('resize')); });
      expect(tiles()).toEqual(routes); expect([...grid.children]).toEqual(cards);
      expect(cards.every(card => card.matches('a.launcher-tile'))).toBe(true);
      expect(grid.hasAttribute('data-grid-columns')).toBe(false);
      expect(cards.every(card => !card.hasAttribute('data-row-columns'))).toBe(true);
    }
    const layout = readFileSync(path.resolve(import.meta.dirname, '../client/src/styles/workspace-launcher-layout.css'), 'utf8');
    expect(layout).toContain('--workspace-launcher-columns: 4');
    expect(layout).toMatch(/min-width: 1200px[\s\S]*--workspace-launcher-columns: 7/);
    expect(layout).toMatch(/max-width: 650px[\s\S]*--workspace-launcher-columns: 3/);
    expect(layout).toContain('var(--workspace-launcher-columns)');
  });
});

describe("Pearl workspace presentation scope", () => {
  const read = (file: string) => readFileSync(path.resolve(import.meta.dirname, "..", "client/src", file), "utf8");
  const launcher = read("pages/StoreAppLauncher.tsx"); const css = read("styles/launcher-quiet.css") + read("styles/pearl-01-workspace.css");
  it("imports only its namespaced composition and the single shared language hook", () => {
    expect(launcher).toContain('import "@/styles/pearl-01-workspace.css"'); expect(launcher).toContain("useWorkspaceLanguage()");
    expect(launcher).not.toContain("readLocale"); expect(launcher).not.toContain("localStorage"); const file = ts.createSourceFile('launcher.tsx', launcher, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const roots: ts.PropertyAccessExpression[] = [];
    function visit(node: ts.Node) {
      if (ts.isPropertyAccessExpression(node) && node.getText() === 'document.documentElement') roots.push(node);
      ts.forEachChild(node, visit);
    }
    visit(file); expect(roots).toHaveLength(1);
    expect(roots[0].parent.getText()).toBe('active !== document.documentElement');
    expect(launcher).not.toMatch(/document\.documentElement\.(?:classList|style|setAttribute|removeAttribute)/);
    expect(containsCode(launcher, '<LauncherAppIcon href={item.href} icon={item.icon} eager={index < 6} />')).toBe(true); expect(launcher).not.toContain("item.iconAsset}");
  });
  it("keeps logical responsive geometry, 44–48px controls and reduced-motion/focus support", () => {
    expect(css).toMatch(/\.counter-launcher-page \.launcher-grid\s*\{[^}]*display: grid;[^}]*grid-template-columns: repeat\(calc\(var\(--launcher-columns, 1\) \* 2\), minmax\(0, 1fr\)\);[^}]*gap: 16px;[^}]*row-gap: 8px;/);
    expect(css.match(/\.counter-launcher-page \.launcher-grid\s*\{([^}]*)\}/)?.[1]).not.toMatch(/flex-wrap|flex-basis/);
    expect(css).not.toContain('grid-template-columns: repeat(2, minmax(0, 1fr))');
    expect(css).toMatch(/\.launcher-discovery\s*\{[^}]*grid-template-columns: minmax\(0, 1fr\) minmax\(200px, 264px\)/);
    expect(css).toMatch(/\.launcher-category-select\s*\{[^}]*min-height: 48px/);
    expect(css).toContain('env(safe-area-inset-bottom)'); expect(css).toContain('padding-inline'); expect(css).toContain('inset-block-start');
    expect(css).toContain('min-height: 44px'); expect(css).toContain('min-height: 48px'); expect(css).toContain(':focus-visible'); expect(css).toContain('prefers-reduced-motion: reduce');
    expect(css).not.toMatch(/counter-orange|#122b4e|#112b4f|linear-gradient|\b(?:left|right|top|bottom):/i);
    expect(css).toContain('font-size: 17px'); expect(css).toContain('var(--pearl-font, "Noto Sans Arabic")');
    expect(css).toContain('--counter-window: var(--pearl-ground, #F5F6F8)');
    expect(css).toContain('--counter-text: var(--pearl-ink, #18283E)');
    expect(css).toContain('color: var(--launcher-on-primary)');
    const tileRule = css.match(/\.launcher-tile\s*\{([^}]*)\}/)?.[1];
    expect(tileRule).toContain('background: transparent'); expect(tileRule).toContain('color: var(--launcher-ink)');
    expect(tileRule).toContain('border: 0'); expect(tileRule).toContain('box-shadow: none'); expect(tileRule).toContain('transform: none');
    expect(css).not.toContain('--launcher-tile-surface');
    expect(css).toMatch(/\.launcher-icon-wrap\s*\{[^}]*background: transparent;[^}]*color: var\(--launcher-app-hue\)/);
    expect(css).toMatch(/\.launcher-icon-fallback\s*\{[^}]*width: 52px;[^}]*height: 52px/);
    expect(css).toMatch(/\.launcher-tile-label\s*\{[^}]*color: var\(--launcher-ink\)/);
    const hoverRule = css.match(/\.launcher-tile:hover\s*\{([^}]*)\}/)?.[1];
    expect(hoverRule).toContain('transform: none'); expect(hoverRule).toContain('box-shadow: none'); expect(hoverRule).toContain('background: transparent');
    expect(hoverRule).not.toMatch(/(?:^|;)\s*(?:background-color|color|--launcher-tile-surface)\s*:/);
    expect(css).toContain('.launcher-tile:hover .launcher-3d-image { animation-play-state: paused; }');
    expect(css).toContain('[data-launcher-motion="off"] .launcher-3d-image { animation: none !important; }');
  });
});
