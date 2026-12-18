/* @vitest-environment jsdom */
/** Offline navigation integration: real Wouter, AppLayout, drawer, top shortcuts,
 * shared Back wrapper and WAAPI controller; permissions and remote chrome are
 * synthetic. WAAPI is recorded, not painted. CSS checks do not claim layout. */
import { nativeHistoryTask } from "./fixtures/shellNativeHistoryClock";
import React, { act, createElement as h, useEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useLocation } from "wouter";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import postcss from "postcss";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(async () => { vi.stubGlobal("React", await import("react")); });
const fixture = vi.hoisted(() => ({ pending: false, blocked: false, fixed: false, mounts: 0, unmounts: 0 }));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ canView: () => true, isAdmin: true, isLoading: false }) }));
vi.mock("@/hooks/useSessionLogout", () => ({ useSessionLogout: () => ({ logout: vi.fn(), isPending: false }) }));
vi.mock("@/lib/lazyRoute", () => ({ prefetchRoute: vi.fn(), prefetchRoutesWhenIdle: vi.fn(() => () => undefined) }));
vi.mock("@/components/NotificationBell", () => ({ NotificationBell: () => null }));
vi.mock("@/components/branding/BrandLogo", () => ({ BrandLogo: () => h("span", null, "X-Milon") }));
vi.mock("@/contexts/ThemeContext", () => ({ useTheme: () => ({ theme: "light", setTheme: vi.fn() }) }));
import { AppLayout } from "@/components/AppLayout";
import { useWorkspaceBack } from "@/contexts/WorkspaceBackMotion";

const source = (file: string) => readFileSync(resolve(import.meta.dirname, "../client/src", file), "utf8");
const origin = "50% min(22vh, 180px)";
const frames = (back = false) => [{ transform: back ? "scale(1.035)" : "scale(0.96)", transformOrigin: origin }, { transform: "scale(1)", transformOrigin: origin }];
type Record = { target: Element; keyframes: Keyframe[]; options: KeyframeAnimationOptions; cancel: ReturnType<typeof vi.fn>; onfinish: null | (() => void); oncancel: null | (() => void) };
let records: Record[];
let root: Root;
let container: HTMLDivElement;
let reduced: MediaQueryList;
let listeners: Set<() => void>;
let width: number;
let preference: { current: boolean } | null;
const animateDescriptor = Object.getOwnPropertyDescriptor(Element.prototype, "animate");

function Destination() {
  const [path] = useLocation();
  const [draft, setDraft] = useState("untouched");
  preference = useWorkspaceBack().preference;
  useEffect(() => { fixture.mounts++; return () => { fixture.unmounts++; }; }, []);
  return h("section", { "data-counter-page": path.slice(1), "data-launcher-page-pending": fixture.pending ? "" : undefined,
    "data-launcher-route-blocked": fixture.blocked ? "" : undefined },
    h("header", { "data-counter-header": "" }, h("p", { className: "counter-eyebrow" }, path)),
    h("input", { "aria-label": "Draft", value: draft, onChange: event => setDraft(event.currentTarget.value) }),
    h("button", { onClick: () => setDraft("clicked") }, "Work"),
    h("button", { disabled: true, onClick: () => setDraft("should-not-run") }, "Disabled"),
    fixture.fixed ? h("div", { className: "fixed" }, "Overlay") : null);
}
function render() { act(() => root.render(h(AppLayout, null, h(Destination)))); }
function element<T extends HTMLElement = HTMLElement>(selector: string): T {
  const node = document.querySelector<T>(selector);
  expect(node, `Missing real navigation target ${selector}`).not.toBeNull();
  return node!;
}
function click(node: HTMLElement, options: MouseEventInit = {}) {
  act(() => { node.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...options })); });
}
function routeRecords() { return records.filter(record => record.target.matches("[data-counter-page]")); }
function navigate(path: string) { act(() => { history.pushState(null, "", path); }); }
async function backTo(path: string) {
  const nativeBack = vi.spyOn(history, "back"), push = vi.spyOn(history, "pushState"), length = history.length;
  const now = performance.now();
  const popped = new Promise<void>(resolve => window.addEventListener("popstate", () => resolve(), { once: true }));
  await act(async () => {
    nativeHistoryTask(() => element<HTMLButtonElement>(".xm-page-return").click());
    expect(nativeBack).toHaveBeenCalledTimes(1); expect(push).not.toHaveBeenCalled();
    expect(performance.now()).toBe(now);
    await popped;
  });
  expect(location.pathname).toBe(path); expect(history.length).toBe(length);
  nativeBack.mockRestore(); push.mockRestore();
}
function assertZoom(back = false, index = 0) {
  const record = routeRecords()[index];
  expect(record).toBeDefined();
  expect(record.target).toBe(element("[data-counter-page]"));
  expect(record.keyframes).toEqual(frames(back));
  expect(record.options.duration).toBe(back ? 120 : 150);
  expect(record.options.duration).toBeLessThan(back ? 145 : 160);
  expect(record.options.delay ?? 0).toBe(0);
  expect(record.options.fill ?? "none").toBe("none");
  expect(record.target.querySelector(".xm-page-return, .pearl-topbar, .tp-shortcuts")).toBeNull();
  expect(element("#milon-workspace-content").style.transform).toBe("");
  expect(element(".xm-page-return").style.transform).toBe("");
}
function toggleReduced(matches: boolean) {
  Object.defineProperty(reduced, "matches", { configurable: true, value: matches });
  act(() => { for (const listener of [...listeners]) listener(); });
}
function drawerLink(href = "/inventory") {
  click(element(".xm-all-apps"));
  return element<HTMLAnchorElement>(`.counter-sidebar-nav a[href="${href}"]`);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Network is forbidden"); }));
  fixture.pending = fixture.blocked = fixture.fixed = false; fixture.mounts = fixture.unmounts = 0;
  records = []; listeners = new Set(); width = 1024; preference = null;
  sessionStorage.clear(); localStorage.clear();
  localStorage.setItem("milon-workspace-locale", "en");
  history.replaceState(null, "", "/sales");
  reduced = { matches: false, media: "(prefers-reduced-motion: reduce)",
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener) } as unknown as MediaQueryList;
  vi.stubGlobal("matchMedia", vi.fn((query: string) => query.includes("prefers-reduced-motion") ? reduced : {
    matches: width >= 768, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }));
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("requestAnimationFrame", vi.fn(() => 1));
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 1000, height: 44, top: 0, left: 0, right: 1000, bottom: 44, x: 0, y: 0, toJSON: () => ({}) });
  Object.defineProperty(Element.prototype, "animate", { configurable: true, value: vi.fn(function (this: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions) {
    const record: Record = { target: this, keyframes, options, cancel: vi.fn(), onfinish: null, oncancel: null };
    records.push(record); return record as unknown as Animation;
  }) });
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount()); container.remove();
  expect(listeners.size).toBe(0);
  expect(fetch).not.toHaveBeenCalled();
  if (animateDescriptor) Object.defineProperty(Element.prototype, "animate", animateDescriptor);
  else delete (Element.prototype as unknown as { animate?: unknown }).animate;
  vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers();
  document.body.innerHTML = ""; document.body.className = ""; document.documentElement.className = "";
});

describe("Torino explicit workspace motion", () => {
  it("never animates the initial direct page or an unrelated programmatic/popstate visit", () => {
    render(); expect(records).toHaveLength(0);
    navigate("/inventory");
    act(() => { history.replaceState(null, "", "/sales"); window.dispatchEvent(new PopStateEvent("popstate")); });
    expect(records).toHaveLength(0);
    expect(source("App.tsx")).toContain('<PageTransition disabled={layoutType === "store"}>');
  });
  it.each(["en", "ar"])("%s top shortcut links immediately zoom forward without replacing shell, Back, page or draft", locale => {
    localStorage.setItem("milon-workspace-locale", locale); render();
    click(element("[data-counter-page] button"));
    const main = element("main"), back = element(".xm-page-return"), page = element("[data-counter-page]"), input = element<HTMLInputElement>("input");
    const now = performance.now();
    act(() => {
      element('.tp-shortcuts a[href="/inventory"]').click();
      expect(location.pathname).toBe("/inventory"); expect(performance.now()).toBe(now);
    });
    assertZoom(); expect(routeRecords()).toHaveLength(1);
    expect(element("main")).toBe(main); expect(element(".xm-page-return")).toBe(back);
    expect(element("[data-counter-page]")).toBe(page); expect(element("input")).toBe(input); expect(input.value).toBe("clicked");
    expect(fixture.mounts).toBe(1); expect(fixture.unmounts).toBe(0);
  });
  it("All apps drawer links arm the same forward zoom without a second route handler", () => {
    render(); const link = drawerLink(); const now = performance.now();
    act(() => { link.click(); expect(location.pathname).toBe("/inventory"); expect(performance.now()).toBe(now); });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    assertZoom(); expect(routeRecords()).toHaveLength(1);
  });
  it.each(["ctrl", "meta", "alt", "shift", "middle", "download", "new tab", "cancelled"])("drawer %s clicks leave no stale intent for a programmatic revisit", mode => {
    render(); const link = drawerLink();
    if (mode === "download") link.setAttribute("download", "");
    if (mode === "new tab") link.target = "_blank";
    // Native target listener cancellation runs before React/Wouter's delegated handler.
    link.addEventListener("click", event => event.preventDefault(), { once: true });
    const options: MouseEventInit = mode === "middle" ? { button: 1 } : mode === "ctrl" ? { ctrlKey: true } : mode === "meta" ? { metaKey: true } : mode === "alt" ? { altKey: true } : mode === "shift" ? { shiftKey: true } : {};
    click(link, options); expect(location.pathname).toBe("/sales"); expect(routeRecords()).toHaveLength(0);
    navigate("/inventory"); expect(routeRecords()).toHaveLength(0);
  });
  it("same-route drawer activation cannot animate a subsequent unrelated route", () => {
    render(); click(drawerLink("/sales")); expect(routeRecords()).toHaveLength(0);
    navigate("/inventory"); expect(routeRecords()).toHaveLength(0);
  });
  it.each(["download", "new tab"])("%s drawer links do not arm motion or alter Wouter's existing destination contract", mode => {
    render(); const link = drawerLink();
    if (mode === "download") link.setAttribute("download", ""); else link.target = "_blank";
    // Wouter 3.11 retains its original route behavior for these attributes. Our
    // optional intent callback must not become an alternate navigation handler.
    click(link); expect(location.pathname).toBe("/inventory"); expect(routeRecords()).toHaveLength(0);
  });
  it("Back requests native traversal immediately and zooms the witnessed predecessor without duplicate pops", async () => {
    render(); navigate("/inventory"); const back = element(".xm-page-return");
    const now = performance.now();
    await backTo("/sales"); expect(performance.now()).toBe(now);
    assertZoom(true); expect(element(".xm-page-return")).toBe(back);
    const historyAfter = JSON.stringify({ length: history.length, state: history.state });
    click(back); expect(location.pathname).toBe("/sales"); expect(JSON.stringify({ length: history.length, state: history.state })).toBe(historyAfter);
    act(() => { vi.advanceTimersByTime(250); });
    click(back); expect(location.pathname).toBe("/dashboard");
    expect(sessionStorage.getItem("milon-store-navigation-history")).toBeNull();
  });
  it("a second forward click is accepted immediately and stale animation callbacks cannot reroute", () => {
    render(); click(element('.tp-shortcuts a[href="/inventory"]')); assertZoom();
    const first = routeRecords()[0]; const stale = first.onfinish;
    click(element('.tp-shortcuts a[href="/sales"]')); expect(location.pathname).toBe("/sales");
    expect(first.cancel).toHaveBeenCalledTimes(1); assertZoom(false, 1);
    act(() => { stale?.(); vi.advanceTimersByTime(300); }); expect(location.pathname).toBe("/sales");
  });
  it.each(["click", "keydown"])("%s cancels geometry before business handlers; disabled native buttons still do nothing", eventType => {
    render(); click(element('.tp-shortcuts a[href="/inventory"]')); assertZoom();
    const record = routeRecords()[0], work = element("[data-counter-page] button");
    work.addEventListener(eventType, () => expect(record.cancel).toHaveBeenCalledTimes(1), { once: true });
    const event = new Event(eventType, { bubbles: true, cancelable: true });
    act(() => { work.dispatchEvent(event); }); expect(event.defaultPrevented).toBe(false);
    const input = element<HTMLInputElement>("input"); const value = input.value;
    act(() => { element<HTMLButtonElement>("[data-counter-page] button[disabled]").click(); }); expect(input.value).toBe(value);
  });
  it.each(["reduced", "paused", "WAAPI missing", "WAAPI throws"])("%s never blocks accepted forward or Back navigation", async mode => {
    render();
    if (mode === "reduced") toggleReduced(true);
    if (mode === "paused") preference!.current = false;
    if (mode === "WAAPI missing") delete (Element.prototype as unknown as { animate?: unknown }).animate;
    if (mode === "WAAPI throws") Object.defineProperty(Element.prototype, "animate", { configurable: true, value: () => { throw new Error("unsupported"); } });
    click(drawerLink()); expect(location.pathname).toBe("/inventory"); expect(routeRecords()).toHaveLength(0);
    await backTo("/sales"); expect(routeRecords()).toHaveLength(0);
  });
  it("reduced motion toggled on cancels an active zoom and toggling off never replays it", () => {
    render(); click(element('.tp-shortcuts a[href="/inventory"]')); assertZoom();
    const record = routeRecords()[0]; toggleReduced(true); expect(record.cancel).toHaveBeenCalledTimes(1);
    toggleReduced(false); render(); expect(routeRecords()).toHaveLength(1);
  });
  it.each([79, 80, 120, 200, 350, 449, 450, 600])("genuinely pending destination ready at %dms has a 450ms action-time ceiling", elapsed => {
    render(); fixture.pending = true;
    click(element('.tp-shortcuts a[href="/inventory"]')); expect(location.pathname).toBe("/inventory"); expect(routeRecords()).toHaveLength(0);
    act(() => { vi.advanceTimersByTime(elapsed); }); fixture.pending = false; render();
    return act(async () => {
      await Promise.resolve(); expect(routeRecords()).toHaveLength(elapsed < 450 ? 1 : 0);
      if (elapsed < 450) {
        const record = routeRecords()[0];
        expect(Number(record.options.duration)).toBeLessThanOrEqual(450 - elapsed);
        expect(record.keyframes[1].transform).toBe("scale(1)");
        if (elapsed > 200) expect(record.keyframes[0].transform).not.toBe("scale(0.96)");
        vi.advanceTimersByTime(450 - elapsed);
        expect(record.cancel).toHaveBeenCalledTimes(1);
      }
    });
  });
  it.each([79, 80, 120, 200])("already-ready content committed at %dms retains the strict 80ms cutoff", elapsed => {
    render();
    act(() => {
      element<HTMLAnchorElement>('.tp-shortcuts a[href="/inventory"]').click();
      expect(location.pathname).toBe("/inventory");
      vi.advanceTimersByTime(elapsed);
    });
    expect(routeRecords()).toHaveLength(elapsed < 80 ? 1 : 0);
    // A later busy marker cannot retroactively claim this painted tree was pending.
    fixture.pending = true; render(); fixture.pending = false; render();
    return act(async () => { await Promise.resolve(); expect(routeRecords()).toHaveLength(elapsed < 80 ? 1 : 0); });
  });
  it("a delayed initial effect at 120ms may wait only when its destination is actually pending", async () => {
    render(); fixture.pending = true;
    act(() => {
      element<HTMLAnchorElement>('.tp-shortcuts a[href="/inventory"]').click();
      vi.advanceTimersByTime(120);
      expect(location.pathname).toBe("/inventory");
    });
    expect(routeRecords()).toHaveLength(0);
    fixture.pending = false; render();
    await act(async () => { await Promise.resolve(); });
    assertZoom(); expect(routeRecords()).toHaveLength(1);
  });
  it.each(["click", "scroll", "focus", "reduce"])("%s between the accepted action and its route commit revokes intent even in the same clock tick", action => {
    render();
    act(() => {
      element<HTMLAnchorElement>('.tp-shortcuts a[href="/inventory"]').click();
      if (action === "reduce") {
        Object.defineProperty(reduced, "matches", { configurable: true, value: true });
        for (const listener of [...listeners]) listener();
        Object.defineProperty(reduced, "matches", { configurable: true, value: false });
      } else if (action === "focus") {
        element<HTMLInputElement>("input").focus(); element<HTMLInputElement>("input").blur();
      } else element("[data-counter-page]").dispatchEvent(new Event(action, { bubbles: true }));
      expect(location.pathname).toBe("/inventory");
    });
    expect(routeRecords()).toHaveLength(0);
  });
  it("a background pending marker after the first ready commit never causes a second zoom", async () => {
    render(); click(element('.tp-shortcuts a[href="/inventory"]')); assertZoom();
    act(() => { routeRecords()[0].onfinish?.(); vi.advanceTimersByTime(120); });
    fixture.pending = true; render(); fixture.pending = false; render();
    await act(async () => { await Promise.resolve(); });
    expect(routeRecords()).toHaveLength(1);
  });
  it.each(["fixed", "blocked"])("%s incoming surface does not zoom or replay on retry", marker => {
    render(); fixture[marker as "fixed" | "blocked"] = true;
    click(element('.tp-shortcuts a[href="/inventory"]')); expect(location.pathname).toBe("/inventory"); expect(routeRecords()).toHaveLength(0);
    fixture[marker as "fixed" | "blocked"] = false; render(); expect(routeRecords()).toHaveLength(0);
  });
  it.each(["dialog", "alertdialog", "native"])("an open %s still blocks decoration, never the route or a later retry", role => {
    render(); const modal = document.createElement(role === "native" ? "dialog" : "div");
    if (role === "native") modal.setAttribute("open", ""); else modal.setAttribute("role", role);
    document.body.append(modal);
    click(element('.tp-shortcuts a[href="/inventory"]')); expect(location.pathname).toBe("/inventory"); expect(routeRecords()).toHaveLength(0);
    modal.remove(); render(); expect(routeRecords()).toHaveLength(0);
  });
  it.each(["click", "keydown", "pointerdown", "wheel", "touchmove", "scroll", "focus", "reduce", "paused"])("%s during a late pending arrival permanently revokes the upcoming zoom", action => {
    render(); fixture.pending = true;
    click(element('.tp-shortcuts a[href="/inventory"]')); expect(routeRecords()).toHaveLength(0);
    act(() => { vi.advanceTimersByTime(120); });
    if (action === "reduce") { toggleReduced(true); toggleReduced(false); }
    else if (action === "paused") preference!.current = false;
    else if (action === "focus") act(() => { element<HTMLInputElement>("input").focus(); element<HTMLInputElement>("input").blur(); });
    else act(() => { element("[data-counter-page]").dispatchEvent(new Event(action, { bubbles: true })); });
    fixture.pending = false; render();
    return act(async () => { await Promise.resolve(); expect(routeRecords()).toHaveLength(0); expect(location.pathname).toBe("/inventory"); });
  });
  it("a modal appearing while pending permanently revokes motion even when dismissed before data arrives", async () => {
    render(); fixture.pending = true; click(element('.tp-shortcuts a[href="/inventory"]'));
    act(() => { vi.advanceTimersByTime(120); });
    const modal = document.createElement("div"); modal.setAttribute("role", "dialog"); document.body.append(modal);
    await act(async () => { await Promise.resolve(); });
    modal.remove(); fixture.pending = false; render();
    await act(async () => { await Promise.resolve(); });
    expect(routeRecords()).toHaveLength(0); expect(location.pathname).toBe("/inventory");
  });
  it.each(["input", "scroll"])("pre-existing %s activity suppresses motion but accepts navigation", mode => {
    render();
    if (mode === "input") act(() => { element<HTMLInputElement>("input").focus(); });
    else act(() => { element("[data-counter-page]").dispatchEvent(new Event("scroll")); vi.advanceTimersByTime(20); });
    click(element('.tp-shortcuts a[href="/inventory"]'));
    expect(location.pathname).toBe("/inventory"); expect(routeRecords()).toHaveLength(0);
  });
  it.each(["dialog", "fixed", "paused"])("%s introduced during motion cancels without replay", async mode => {
    render(); click(element('.tp-shortcuts a[href="/inventory"]')); assertZoom();
    const record = routeRecords()[0];
    if (mode === "dialog") { const modal = document.createElement("div"); modal.setAttribute("role", "dialog"); document.body.append(modal); }
    else if (mode === "fixed") { fixture.fixed = true; render(); }
    else { preference!.current = false; element("[data-counter-page]").setAttribute("aria-busy", "true"); }
    await act(async () => { await Promise.resolve(); });
    expect(record.cancel).toHaveBeenCalledTimes(1); expect(routeRecords()).toHaveLength(1);
    expect(location.pathname).toBe("/inventory");
  });
  it("unmount clears active WAAPI callbacks and reduced-motion listeners without navigation", () => {
    render(); click(element('.tp-shortcuts a[href="/inventory"]')); assertZoom();
    const record = routeRecords()[0], stale = record.onfinish;
    act(() => root.unmount()); expect(record.cancel).toHaveBeenCalledTimes(1);
    expect(record.onfinish).toBeNull(); expect(record.oncancel).toBeNull(); expect(listeners.size).toBe(0);
    act(() => { stale?.(); }); expect(location.pathname).toBe("/inventory");
    root = createRoot(container);
  });
});

describe("Store arrival source/time policy (not painted Chromium evidence)", () => {
  it("keeps the strict ready-tree cutoff and an observed-pending-only hard ceiling", () => {
    const controller = source("contexts/WorkspaceBackMotion.ts");
    expect(controller).toContain("const START_BUDGET = 80;");
    expect(controller).toContain("const PENDING_BUDGET = 450;");
    expect(controller).toContain("let sawPending = !content.childElementCount || !!content.querySelector(PENDING)");
    expect(controller).toContain("performance.now() - action.at >= (sawPending ? PENDING_BUDGET : START_BUDGET)");
    expect(controller).toContain("Math.min(back ? 120 : 150, remaining)");
    expect(controller).toContain("navigate(); // No animation, timer or frame callback is ever responsible for routing.");
    expect(controller).not.toMatch(/requestAnimationFrame|setInterval|cloneNode|\.pushState\(|\.replaceState\(|\.back\(/);
    expect(source("App.tsx")).toContain('<PageTransition disabled={layoutType === "store"}>');
  });
});

describe("Torino top-navigation Back placement contracts (source/CSS, not painted geometry)", () => {
  it.each([320, 375, 768, 1024])("one stable shell Back remains above main at %dpx in both locales", viewport => {
    width = viewport;
    for (const locale of ["en", "ar"]) {
      localStorage.setItem("milon-workspace-locale", locale); render();
      act(() => { window.dispatchEvent(new CustomEvent("milon:workspace-locale", { detail: locale })); });
      const header = element(".pearl-topbar"), shortcuts = element(".tp-shortcuts"), back = element<HTMLButtonElement>(".xm-page-return"), main = element("main");
      expect(document.querySelectorAll(".xm-page-return")).toHaveLength(1);
      expect(header.nextElementSibling).toBe(main); expect(main.querySelector(".xm-page-return")).toBeNull();
      expect(back.closest(".pearl-topbar")).toBe(header); expect(back.parentElement?.firstElementChild).toBe(back);
      expect(back.nextElementSibling).toBe(element(".pearl-brand"));
      expect(shortcuts.closest("nav.xm-sections")?.closest(".pearl-topbar")).toBe(header);
      expect(document.querySelector(".xm-page-context-rail, .xm-dock")).toBeNull();
      expect(back.dir).toBe(locale === "ar" ? "rtl" : "ltr");
      expect(back.textContent).toContain(locale === "ar" ? "رجوع" : "Back");
      expect(back.querySelector("svg")?.classList.contains(locale === "ar" ? "lucide-arrow-right" : "lucide-arrow-left")).toBe(true);
    }
  });
  it.each(["/dashboard", "/new-sale"])("%s retains no shell Back or hidden alternative focus target", path => {
    history.replaceState(null, "", path); render();
    expect(document.querySelector(".xm-page-return, .xm-page-context-rail, .xm-dock")).toBeNull();
    const header = element(".pearl-topbar");
    if (path === "/new-sale") expect(container.querySelector(".tp-shortcuts, .tp-top-link")).toBeNull();
    else expect(header.querySelector(".tp-shortcuts")).not.toBeNull();
    expect(header.hasAttribute("inert")).toBe(path === "/new-sale");
  });
  it("top navigation keeps normal-flow Back, touch targets and retired sales anchor positioning", () => {
    const layout = source("components/AppLayout.tsx");
    expect(layout.indexOf('import "@/styles/torino-navigation.css"')).toBeGreaterThan(layout.indexOf('import "@/styles/workspace-navigation.css"'));
    expect(layout).not.toContain("<WorkspaceDock");
    expect(layout).not.toContain('className="xm-page-context-rail"');
    const topCss = postcss.parse(source("styles/graphite/precision.css"));
    const topRules: postcss.Rule[] = []; topCss.walkRules(rule => { topRules.push(rule); });
    const css = postcss.parse(source("styles/torino-navigation.css"));
    const rules: postcss.Rule[] = []; css.walkRules(rule => { rules.push(rule); });
    const declarations = (rule: postcss.Rule) => Object.fromEntries(rule.nodes.filter((node): node is postcss.Declaration => node.type === "decl").map(node => [node.prop, node.value]));
    expect(declarations(topRules.find(rule => rule.selector === ".pure-quick-links,.tp-shortcuts,.tp-related,.tp-top-link")!)).toMatchObject({ display: "flex", "align-items": "center", "min-width": "0" });
    expect(declarations(topRules.find(rule => rule.selector === ".tp-shortcuts")!)).toMatchObject({ "overflow-x": "auto", "flex-wrap": "nowrap", "min-block-size": "44px" });
    expect(declarations(topRules.find(rule => rule.selector === ".pure-store-shell .pure-topbar :is(.xm-all-apps,.xm-page-return)")!)).toMatchObject({ "min-height": "44px", "min-width": "44px", flex: "none" });
    const salesButton = rules.find(rule => rule.selector.endsWith("> .xm-page-return"))!;
    expect(declarations(salesButton)).toMatchObject({ position: "static", "position-anchor": "auto", inset: "auto", "inline-size": "auto", "block-size": "auto", "z-index": "auto" });
    expect(declarations(rules.find(rule => rule.selector.endsWith(".counter-eyebrow::before"))!)).toMatchObject({ content: "none" });
    const legacy = source("styles/workspace-navigation.css");
    expect(legacy).toContain("min-height: 44px"); expect(legacy).toContain("min-width: 44px");
    expect(legacy).toContain("env(safe-area-inset-right, 0px)");
    expect(legacy).toContain(".xm-page-context-rail, .xm-page-return { display: none !important; }");
    rules.forEach(rule => expect(rule.selector).not.toMatch(/pearl-brand|counter-store-drawer|milon-pos|data-slot/));
  });
});
