/* @vitest-environment jsdom */
/**
 * v0 readiness regression, not release signoff. Actual AppLayout, WorkspaceShortcuts,
 * locale, Wouter, grouped navigation and content-motion controller are mounted.
 * Only permissions, route warming and deferred private chrome are mocked;
 * no database, remote queries or network are permitted. JSDOM records WAAPI
 * calls rather than claiming painted-browser or screen-reader verification.
 */
import * as React from "react";
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The standalone Vitest config uses classic JSX. DockArtwork intentionally has
// module-level SVG JSX, so React must exist before static production imports.
vi.hoisted(async () => { vi.stubGlobal("React", await import("react")); });

const state = vi.hoisted(() => ({
  allowed: new Set<string>(), isAdmin: true, loading: false,
  warm: vi.fn(), idleWarm: vi.fn(() => () => undefined),
  logout: vi.fn().mockResolvedValue(undefined),
  fetch: vi.fn(() => { throw new Error("Network is forbidden in the dock fixture"); }),
  pending: false,
}));
vi.mock("../client/src/hooks/usePermissions", () => ({ usePermissions: () => ({
  canView: (permission: string) => state.allowed.has(permission),
  isAdmin: state.isAdmin, isLoading: state.loading,
}) }));
vi.mock("../client/src/hooks/useSessionLogout", () => ({ useSessionLogout: () => ({ logout: state.logout, isPending: false }) }));
vi.mock("../client/src/lib/lazyRoute", () => ({ prefetchRoute: state.warm, prefetchRoutesWhenIdle: state.idleWarm }));
vi.mock("../client/src/components/NotificationBell", () => ({ NotificationBell: () => null }));

import { AppLayout } from "../client/src/components/AppLayout";
import { WorkspaceDock } from "../client/src/components/dock/WorkspaceDock";
import { ThemeProvider } from "../client/src/contexts/ThemeContext";
import { allNavItems } from "../client/src/config/storeNavigation";
import { pearlNavigationGroups } from "../client/src/lib/pearlNavigation";
import { useLocation } from "wouter";

const groups = [
  { id: "daily", route: "/sales", hrefs: ["/new-sale", "/sales", "/inventory", "/purchases", "/suppliers", "/delivery"] },
  { id: "finance", route: "/accounting", hrefs: ["/cash-register", "/debts", "/installments", "/accounting", "/account-statements", "/journal"] },
  { id: "service", route: "/maintenance", hrefs: ["/maintenance", "/warranties", "/hr", "/loyalty"] },
  { id: "system", route: "/reports", hrefs: ["/reports", "/settings", "/trash", "/support"] },
];
type RecordedAnimation = {
  target: Element; keyframes: Keyframe[]; options: KeyframeAnimationOptions;
  cancel: ReturnType<typeof vi.fn>; onfinish: null | (() => void); oncancel: null | (() => void);
};
const originalAnimate = Object.getOwnPropertyDescriptor(Element.prototype, "animate");
let root: Root | undefined;
let container: HTMLDivElement;
let animations: RecordedAnimation[];
let media: { matches: boolean; addEventListener: ReturnType<typeof vi.fn>; removeEventListener: ReturnType<typeof vi.fn> };
let originalLang: string | null;
let originalDir: string | null;
let originalRootClass: string | null;

function RouteSurface() {
  const [route] = useLocation();
  return h("section", { key: route, "data-counter-page": route, "data-launcher-page-pending": state.pending ? "" : undefined },
    h("h1", null, route), h("input", { id: "dock-text-input", "aria-label": "Search", defaultValue: "" }),
    h("input", { id: "dock-number-input", type: "number", "aria-label": "Quantity", defaultValue: "" }),
    h("textarea", { id: "dock-textarea", "aria-label": "Notes" }),
    h("div", { id: "dock-editable", contentEditable: true, suppressContentEditableWarning: true }, "Editable"));
}
async function render(node: React.ReactNode = h(AppLayout, null, h(RouteSurface))) {
  if (!root) {
    container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
  }
  // App.tsx supplies this real, switchable provider; the launcher header at
  // /dashboard now consumes it. Keep the fixture faithful rather than mocking useTheme.
  await act(async () => { root!.render(h(ThemeProvider, { defaultTheme: "light", switchable: true, children: node })); });
}
function element<T extends HTMLElement = HTMLElement>(selector: string): T {
  const node = container.querySelector<T>(selector);
  expect(node, `Missing actual quick link fixture DOM: ${selector}`).not.toBeNull(); return node!;
}
function dockLinks() { return [...container.querySelectorAll<HTMLAnchorElement>("nav.xm-sections a.xm-group-route")]; }
function contentAnimations() { return animations.filter(record => !record.target.matches(".xm-dock-bounce")); }
async function visit(route: string) {
  await act(async () => { history.pushState(null, "", route); });
}
async function activate(node: HTMLElement, options: MouseEventInit = {}) {
  await act(async () => { node.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...options })); });
}
function assertDockMotion(record = contentAnimations()[0]) {
  expect(record.target).toBe(element('[data-counter-page="/inventory"]'));
  expect(record.target).not.toBe(element("#milon-workspace-content"));
  expect(record.keyframes).toEqual([
    { transform: "scale(0.96)", transformOrigin: "50% min(22vh, 180px)" },
    { transform: "scale(1)", transformOrigin: "50% min(22vh, 180px)" },
  ]);
  expect(record.options).toMatchObject({ duration: 150, easing: "cubic-bezier(0.22, 0.72, 0.24, 1)" });
  expect(record.options.iterations ?? 1).toBe(1);
  expect(record.options.delay ?? 0).toBe(0);
  expect(record.options.fill ?? "none").toBe("none");
  for (const selector of [".tp-shortcuts", ".pearl-topbar", "#milon-workspace-content", ".counter-shell"]) {
    const chrome = element(selector);
    expect(animations.some(animation => animation.target === chrome)).toBe(false);
    expect(chrome.style.opacity).toBe(""); expect(chrome.style.transform).toBe("");
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
  vi.stubGlobal("React", React); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", state.fetch);
  state.allowed = new Set(allNavItems.flatMap(item => item.permission ? [item.permission] : []));
  state.isAdmin = true; state.loading = false; state.pending = false;
  localStorage.clear(); sessionStorage.clear(); localStorage.setItem("milon-workspace-locale", "en");
  history.replaceState(null, "", "/sales");
  originalLang = document.documentElement.getAttribute("lang"); originalDir = document.documentElement.getAttribute("dir");
  originalRootClass = document.documentElement.getAttribute("class");
  animations = [];
  media = { matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() };
  vi.stubGlobal("matchMedia", vi.fn(() => media));
  vi.stubGlobal("requestAnimationFrame", vi.fn(() => 1)); vi.stubGlobal("cancelAnimationFrame", vi.fn());
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Object.defineProperty(Element.prototype, "animate", { configurable: true, writable: true,
    value: function (this: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions) {
      const record: RecordedAnimation = { target: this, keyframes, options, cancel: vi.fn(), onfinish: null, oncancel: null };
      animations.push(record); return record as unknown as Animation;
    },
  });
});
afterEach(async () => {
  try {
    await act(async () => { root?.unmount(); });
    expect(state.fetch).not.toHaveBeenCalled(); expect(state.logout).not.toHaveBeenCalled();
  } finally {
    root = undefined; container?.remove();
    if (originalAnimate) Object.defineProperty(Element.prototype, "animate", originalAnimate);
    else delete (Element.prototype as unknown as { animate?: unknown }).animate;
    if (originalLang === null) document.documentElement.removeAttribute("lang"); else document.documentElement.setAttribute("lang", originalLang);
    if (originalDir === null) document.documentElement.removeAttribute("dir"); else document.documentElement.setAttribute("dir", originalDir);
    if (originalRootClass === null) document.documentElement.removeAttribute("class"); else document.documentElement.setAttribute("class", originalRootClass);
    localStorage.clear(); sessionStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers();
  }
});

describe.each(["ar", "en"] as const)("WorkspaceDock real shell destinations (%s)", language => {
  it.each(groups)("renders the authorized $id group and permitted quick links, with native named links and one active nested section", async group => {
    localStorage.setItem("milon-workspace-locale", language);
    history.replaceState(null, "", `${group.route}/fixture-child`);
    await render();
    const nav = element("nav.xm-sections");
    expect(nav.getAttribute("aria-label")).toBe(language === "ar" ? "اختصارات المتجر" : "Store shortcuts");
    expect(element(".counter-shell").getAttribute("dir")).toBe(language === "ar" ? "rtl" : "ltr");
    expect(container.querySelectorAll("nav.xm-sections")).toHaveLength(1);
    expect(container.querySelector(".pearl-subnav, .pearl-context, .counter-desktop-sidebar")).toBeNull();
    const links = dockLinks();
    expect([...nav.querySelectorAll('button[data-section]')].map(button=>button.getAttribute('data-section'))).toEqual(groups.map(g=>g.id));
    expect(nav.querySelector('button[aria-pressed=true]')?.getAttribute('data-section')).toBe(group.id);
    expect(links.map(link => link.getAttribute("href"))).toEqual(group.hrefs);
    expect(links.every(link=>link.querySelector('.xm-small-art[aria-hidden=true]'))).toBe(true);
    const authorized = allNavItems.filter(item => !item.employeeOnly);
    expect(pearlNavigationGroups(authorized).find(candidate => candidate.id === group.id)?.items.map(item => item.href)).toEqual(group.hrefs);
    expect(new Set(links.map(link => link.href)).size).toBe(links.length);
    expect(nav.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
    expect(nav.querySelector('[aria-current="page"]')?.getAttribute("href")).toBe(group.route);
    for (const link of links) {
      const item = allNavItems.find(item => item.href === link.getAttribute("href"))!;
      const label = language === "ar" ? item.label : item.labelEn || item.label;
      expect(link.getAttribute("aria-label") || link.textContent).toBe(label);
      expect(link.getAttribute("role")).not.toBe("button"); expect(link.tabIndex).toBeGreaterThanOrEqual(0);
      expect(link.getAttribute("aria-keyshortcuts")).toBeNull();
      expect(link.querySelector('svg:not([aria-hidden="true"])')).toBeNull();
    }
    expect(animations).toHaveLength(0); // Direct URLs are not dock-origin actions.
  });
});

describe("WorkspaceDock authorization and shell boundaries", () => {
  it("browses each permitted group without history changes, and returns to the current group after a route change", async () => {
    await render(); const nav=element('nav.xm-sections'); const push=vi.spyOn(history,'pushState');
    const input=element<HTMLInputElement>('#dock-text-input');input.value='local draft';
    for(const group of groups){
      await activate(element(`[data-section=${group.id}]`));
      expect(dockLinks().map(l=>l.getAttribute('href'))).toEqual(group.hrefs);
      expect(location.pathname).toBe('/sales'); expect(push).not.toHaveBeenCalled();
      expect(element<HTMLInputElement>('#dock-text-input').value).toBe('local draft');
    }
    await activate(element('[data-section=finance]'));await activate(element('.xm-routes a[href="/debts"]'));
    expect(location.pathname).toBe('/debts');expect(element('nav.xm-sections')).toBe(nav);
    expect(element('.xm-routes [aria-current=page]').getAttribute('href')).toBe('/debts');
    await visit('/sales');expect(element('button[aria-pressed=true]').getAttribute('data-section')).toBe('daily');
  });
  it("keeps restrictive employees limited to their actual daily destinations", async () => {
    state.isAdmin = false; state.allowed = new Set(["sales", "inventory"]);
    await render();
    expect(dockLinks().map(link => link.getAttribute("href"))).toEqual(["/sales", "/inventory", "/delivery"]);
    expect(container.querySelector('a[href="/new-sale"], a[href="/admin"], a[href="/debts"]')).toBeNull();
    await visit("/attendance");
    expect(dockLinks().map(link => link.getAttribute("href"))).toEqual(["/attendance"]);
    state.allowed = new Set(["users", "hr"]); await render();
    expect(dockLinks().map(link => link.getAttribute("href"))).toEqual(["/attendance", "/hr"]);
    expect(container.querySelector('a[href="/admin"]')).toBeNull(); // users permission alone never grants owner-only access.
  });

  it("removes stale authorized destinations while permissions load and restores only newly allowed routes", async () => {
    await render(); expect(dockLinks()).toHaveLength(6);
    state.loading = true; await render();
    expect(container.querySelector(".tp-shortcuts")).toBeNull();
    expect(container.querySelector('a[href="/inventory"], a[href="/admin"]')).toBeNull();
    state.loading = false; state.isAdmin = false; state.allowed = new Set(["sales"]); await render();
    expect(dockLinks().map(link => link.getAttribute("href"))).toEqual(["/sales", "/delivery"]);
    state.allowed.clear(); await render(); expect(dockLinks()).toHaveLength(0);
    expect(container.querySelector('[data-section=daily], [data-section=finance]')).toBeNull();
    expect(element('.xm-routes').hidden).toBe(true);
  });

  it.each(["/dashboard", "/profile", "/new-sale"])("does not create hidden or duplicate dock exits on %s", async route => {
    history.replaceState(null, "", route); await render();
    expect(container.querySelector(".xm-dock")).toBeNull();
    if (route === "/new-sale") {
      expect(container.querySelector(".tp-shortcuts")).toBeNull();
      expect(container.querySelector("header[inert]")).not.toBeNull();
    } else {
      expect(container.querySelectorAll("nav.xm-sections")).toHaveLength(1);
      expect(new Set(dockLinks().map(link => link.href)).size).toBe(dockLinks().length);
    }
  });

  it("retains the permitted New sale destination outside the full-screen POS route", async () => {
    await render(); expect(element('a.xm-group-route[href="/new-sale"]')).not.toBeNull();
  });
});

describe("WorkspaceDock native interaction and separate ready-surface motion", () => {
  it("focus warms the actual route and native keyboard link activation navigates without a timer or RAF", async () => {
    await render();
    const link = element<HTMLAnchorElement>('a.xm-group-route[href="/inventory"]');
    const now = performance.now(); const header = element(".pearl-topbar"); const nav = element("nav.xm-sections");
    await act(async () => { link.focus(); });
    expect(document.activeElement).toBe(link); expect(state.warm).toHaveBeenCalledWith("/inventory");
    const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    await act(async () => { link.dispatchEvent(enter); });
    expect(enter.defaultPrevented).toBe(false);
    // JSDOM does not synthesize the browser's native Enter-to-anchor click.
    await activate(link, { detail: 0 });
    expect(location.pathname).toBe("/inventory"); expect(performance.now()).toBe(now);
    expect(element(".pearl-topbar")).toBe(header); expect(element("nav.xm-sections")).toBe(nav);
    expect(contentAnimations()).toHaveLength(1); assertDockMotion();
    // Only the entering surface animates; no obsolete dock bounce or delayed link.
    expect(animations.some(record => record.target.matches(".xm-dock-bounce, .xm-group-route"))).toBe(false);
  });

  it("pointer intent warms without navigating, and a click decorates only the incoming content", async () => {
    await render();
    const link = element('a.xm-group-route[href="/inventory"]');
    await act(async () => { link.dispatchEvent(new MouseEvent("pointerover", { bubbles: true })); });
    expect(state.warm).toHaveBeenCalledWith("/inventory"); expect(location.pathname).toBe("/sales");
    const outgoing = element('[data-counter-page="/sales"]'); const now = performance.now();
    await activate(link);
    expect(location.pathname).toBe("/inventory"); expect(performance.now()).toBe(now);
    expect(outgoing.isConnected).toBe(false); expect(contentAnimations()).toHaveLength(1); assertDockMotion();
    expect(animations.some(record => record.target === outgoing)).toBe(false);
    await render(); expect(contentAnimations()).toHaveLength(1);
  });

  it("clicking the current section never spends a dock animation", async () => {
    await render(); await activate(element('a.xm-group-route[href="/sales"]'));
    expect(location.pathname).toBe("/sales"); expect(contentAnimations()).toHaveLength(0);
  });

  it.each([
    ["Ctrl", { ctrlKey: true }], ["Meta", { metaKey: true }], ["Shift", { shiftKey: true }],
    ["Alt", { altKey: true }], ["middle", { button: 1 }], ["right", { button: 2 }],
  ] as const)("%s activation leaves the native link alone and cannot arm a later programmatic visit", async (_label, options) => {
    await render();
    const link = element('a.xm-group-route[href="/inventory"]');
    // Observe the component's decision before suppressing JSDOM's unsupported
    // external-tab navigation. React delegated handlers run on the root first.
    const observed: boolean[] = [];
    const preventNative = (event: MouseEvent) => { observed.push(event.defaultPrevented); event.preventDefault(); };
    document.addEventListener("click", preventNative, { once: true });
    await activate(link, options);
    expect(observed).toEqual([false]); expect(location.pathname).toBe("/sales");
    await visit("/inventory"); expect(animations).toHaveLength(0);
  });

  it("an already-cancelled link click cannot arm later dock motion", async () => {
    await render(); const link = element('a.xm-group-route[href="/inventory"]');
    link.addEventListener("click", event => event.preventDefault(), { once: true });
    await activate(link); expect(location.pathname).toBe("/sales");
    await visit("/inventory"); expect(animations).toHaveLength(0);
  });

  it.each(["reduced", "missing WAAPI"] as const)("%s keeps routing immediate without motion", async mode => {
    if (mode === "reduced") media.matches = true;
    else delete (Element.prototype as unknown as { animate?: unknown }).animate;
    await render(); const now = performance.now();
    await activate(element('a.xm-group-route[href="/inventory"]'));
    expect(location.pathname).toBe("/inventory"); expect(performance.now()).toBe(now); expect(animations).toHaveLength(0);
  });

  it.each([81, 120, 200, 450, 600])("pending incoming content ready at %dms never blocks routing or animates its skeleton", async elapsed => {
    await render(); state.pending = true;
    await activate(element('a.xm-group-route[href="/inventory"]'));
    expect(location.pathname).toBe("/inventory"); expect(contentAnimations()).toHaveLength(0);
    await act(async () => { vi.advanceTimersByTime(elapsed); });
    state.pending = false; await render();
    expect(element('[data-counter-page="/inventory"]')).not.toBeNull();
    expect(contentAnimations()).toHaveLength(elapsed < 450 ? 1 : 0);
    if (elapsed < 450) assertDockMotion();
  });

  it("does not install global numeric navigation in text, number, textarea or editable inputs", async () => {
    await render(); const push = vi.spyOn(history, "pushState");
    for (const selector of ["#dock-text-input", "#dock-number-input", "#dock-textarea", "#dock-editable"]) {
      const input = element(selector); input.focus();
      for (const key of "0123456789") {
        const event = new KeyboardEvent("keydown", { key, code: `Digit${key}`, bubbles: true, cancelable: true });
        await act(async () => { input.dispatchEvent(event); });
        expect(event.defaultPrevented).toBe(false); expect(document.activeElement).toBe(input);
      }
    }
    expect(location.pathname).toBe("/sales"); expect(push).not.toHaveBeenCalled(); expect(animations).toHaveLength(0);
  });

  it.each(["ltr", "rtl"] as const)("arrow/Home/End keys only move focus within the %s dock and never change the route", async direction => {
    await render(); const links = dockLinks(); element("nav.xm-sections").style.direction = direction;
    await act(async () => { links[1].focus(); });
    const right = new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true });
    await act(async () => { links[1].dispatchEvent(right); });
    expect(right.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(links[direction === "rtl" ? 0 : 2]);
    for (const [key, index] of [["End", links.length - 1], ["Home", 0]] as const) {
      await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
      expect(document.activeElement).toBe(links[index]);
    }
    expect(location.pathname).toBe("/sales"); expect(contentAnimations()).toHaveLength(0);
  });

  it("numbers activate only existing items with dock focus, while repeat/modified/global numbers are untouched", async () => {
    await render(); const links = dockLinks();
    const globalNumber = new KeyboardEvent("keydown", { key: "3", bubbles: true, cancelable: true });
    await act(async () => { document.dispatchEvent(globalNumber); });
    expect(globalNumber.defaultPrevented).toBe(false); expect(location.pathname).toBe("/sales");
    await act(async () => { links[1].focus(); });
    for (const options of [{ key: "3", repeat: true }, { key: "3", ctrlKey: true }, { key: "7" }]) {
      const ignored = new KeyboardEvent("keydown", { ...options, bubbles: true, cancelable: true });
      await act(async () => { links[1].dispatchEvent(ignored); });
      expect(ignored.defaultPrevented).toBe(false); expect(location.pathname).toBe("/sales");
    }
    const number = new KeyboardEvent("keydown", { key: "3", bubbles: true, cancelable: true });
    await act(async () => { links[1].dispatchEvent(number); });
    expect(number.defaultPrevented).toBe(true); expect(location.pathname).toBe("/inventory");
    expect(contentAnimations()).toHaveLength(1); assertDockMotion();
  });

  it("focused Space activates the original link once, without a timer-owned route", async () => {
    await render(); const link = element('a.xm-group-route[href="/inventory"]');
    await act(async () => { link.focus(); });
    const push = vi.spyOn(history, "pushState"); const now = performance.now();
    const space = new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true });
    await act(async () => { link.dispatchEvent(space); });
    expect(space.defaultPrevented).toBe(true); expect(location.pathname).toBe("/inventory");
    expect(performance.now()).toBe(now); expect(push).toHaveBeenCalledTimes(1);
    expect(contentAnimations()).toHaveLength(1); assertDockMotion();
  });

  it("standalone actual WorkspaceDock honors only supplied hrefs, label and active destination", async () => {
    await render(h(WorkspaceDock, { label: "Explicit destinations", items: [
      { href: "/sales", label: "Sales" }, { href: "/inventory", label: "Inventory" },
    ], activeHref: "/inventory", onWarm: state.warm }));
    expect(element("nav.xm-dock").getAttribute("aria-label")).toBe("Explicit destinations");
    expect([...container.querySelectorAll("nav.xm-dock a.xm-dock-item")].map(link => link.getAttribute("href"))).toEqual(["/sales", "/inventory"]);
    expect(element('[aria-current="page"]').getAttribute("href")).toBe("/inventory");
  });
});
