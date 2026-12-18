/* @vitest-environment jsdom */
/** Real launcher/status/locale components; only permissions, trial chrome and
 * route prefetching are isolated. No services, image downloads or network.
 * JSDOM verifies DOM/effect contracts, not painted layout or screen readers. */
import * as React from "react";
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Standalone Vitest uses classic JSX in production modules.
vi.hoisted(async () => { vi.stubGlobal("React", await import("react")); });
const state = vi.hoisted(() => ({
  allowed: new Set<string>(), isAdmin: true, loading: false, warm: vi.fn(),
  fetch: vi.fn(() => { throw new Error("Network is forbidden in the grouped launcher fixture"); }),
}));
vi.mock("../client/src/hooks/usePermissions", () => ({ usePermissions: () => ({
  canView: (permission: string) => state.allowed.has(permission),
  isAdmin: state.isAdmin, isLoading: state.loading,
}) }));
vi.mock("../client/src/components/TrialBanner", () => ({ TrialBanner: () => null }));
vi.mock("../client/src/lib/lazyRoute", () => ({ prefetchRoute: state.warm }));

import StoreAppLauncher from "../client/src/pages/StoreAppLauncher";
import { WorkspaceStatusStrip } from "../client/src/components/launcher/WorkspaceStatusStrip";
import { WorkspaceLocaleProvider, useWorkspaceLanguage, SHARED_LOCALE_EVENT, SHARED_LOCALE_KEY, type Locale } from "../client/src/contexts/WorkspaceLocale";
import { LanguageChoice } from "../client/src/components/LanguageChoice";
import { loadSorani } from "../client/src/lib/sorani";
import soraniMessages from "../client/src/lib/sorani.messages.json";
import { workspaceLauncherGroups } from "../client/src/config/workspaceLauncherGroups";
import { allNavItems } from "../client/src/config/storeNavigation";
import { LAUNCHER_IOS_ARTWORK } from "../client/src/lib/launcherIosArtwork";
import { MILON_APP_ICONS_3D } from "../client/src/lib/milonAppIcons3d";

// Independent expected reading/Tab order: do not derive it from the new config.
const managerGroups = [
  { id: "daily", hrefs: ["/new-sale", "/sales", "/inventory", "/purchases", "/suppliers", "/delivery"] },
  { id: "finance", hrefs: ["/cash-register", "/debts", "/installments", "/accounting", "/account-statements", "/journal"] },
  { id: "service", hrefs: ["/maintenance", "/warranties", "/hr", "/loyalty"] },
  { id: "system", hrefs: ["/reports", "/settings", "/trash", "/support"] },
];
const managerOrder = managerGroups.flatMap(group => group.hrefs);
let root: Root | undefined;
let container: HTMLDivElement;
let online: ReturnType<typeof vi.spyOn>;
let observers: { observe: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }[];

function localized(language: Locale, arabic: string, english: string) {
  return language === "ckb" ? (soraniMessages as Record<string, string>)[arabic] ?? arabic : language === "ar" ? arabic : english;
}
function LocaleControls() {
  const { locale, language, setLanguage } = useWorkspaceLanguage();
  return h("section", { "data-locale": locale, "data-language": language }, h(LanguageChoice, { locale, onChange: setLanguage, label: "Workspace language" }));
}
async function render(node: React.ReactNode = h(StoreAppLauncher), language: Locale = "en") {
  localStorage.setItem("milon-workspace-locale", language);
  if (language === "ckb") await loadSorani();
  if (!root) {
    container = document.createElement("div"); document.body.appendChild(container);
    root = createRoot(container);
  }
  await act(async () => { root!.render(h(WorkspaceLocaleProvider, { children: node })); });
  // JSDOM history/selection bookkeeping queues zero-delay callbacks. Drain only
  // those, without advancing the business clock or firing the midnight timer.
  await act(async () => { vi.advanceTimersByTime(0); });
}
async function unmount() {
  await act(async () => { root?.unmount(); });
  root = undefined;
  await act(async () => { vi.advanceTimersByTime(0); });
}
function tiles(scope: ParentNode = container) { return [...scope.querySelectorAll<HTMLAnchorElement>("a.launcher-tile")]; }
function hrefs(scope: ParentNode = container) { return tiles(scope).map(link => link.getAttribute("href")); }
function footer() {
  const node = document.body.querySelector<HTMLElement>("footer.workspace-status-strip");
  expect(node).not.toBeNull(); return node!;
}
function today() { return footer().querySelector("time")!; }
const strip = () => h(WorkspaceStatusStrip, { storeName: "متجر Test", displayName: "User مستخدم" });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  vi.setSystemTime(new Date("2026-12-04T12:00:00Z"));
  vi.stubGlobal("React", React); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", state.fetch);
  vi.stubGlobal("requestAnimationFrame", vi.fn(() => 1)); vi.stubGlobal("cancelAnimationFrame", vi.fn());
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  observers = [];
  vi.stubGlobal("ResizeObserver", class {
    observe = vi.fn(); disconnect = vi.fn();
    constructor() { observers.push(this); }
  });
  online = vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(true);
  state.allowed = new Set(allNavItems.flatMap(item => item.permission ? [item.permission] : []));
  state.isAdmin = true; state.loading = false;
  state.fetch.mockClear(); state.warm.mockClear();
  localStorage.clear(); sessionStorage.clear();
  window.dispatchEvent(new CustomEvent(SHARED_LOCALE_EVENT, { detail: null }));
  sessionStorage.setItem("authStoreName", "متجر Test"); sessionStorage.setItem("authDisplayName", "User مستخدم");
  history.replaceState(null, "", "/dashboard");
  vi.advanceTimersByTime(0);
});
afterEach(async () => {
  try {
    if (root && localStorage.getItem(SHARED_LOCALE_KEY) === "ckb") {
      await act(async () => { root!.render(h(WorkspaceLocaleProvider, { children: h(LocaleControls) })); });
      const select = container.querySelector("select")!;
      await act(async () => { select.value = "en"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    }
    await unmount();
    expect(document.body.querySelector(".workspace-status-strip")).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    expect(state.fetch).not.toHaveBeenCalled();
  } finally {
    container?.remove(); localStorage.clear(); sessionStorage.clear();
    vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers();
  }
});

describe("workspace-only grouped launcher", () => {
  it("covers each original app once, with attendance as the sole employee extra", () => {
    expect(workspaceLauncherGroups.map(group => ({ id: group.id, hrefs: group.hrefs }))).toEqual([
      managerGroups[0], managerGroups[1],
      { id: "service", hrefs: ["/maintenance", "/warranties", "/attendance", "/hr", "/loyalty"] },
      managerGroups[3],
    ]);
    const configured = workspaceLauncherGroups.flatMap(group => group.hrefs);
    expect(new Set(configured).size).toBe(21);
    expect(configured.filter(href => href !== "/attendance").sort()).toEqual(Object.keys(LAUNCHER_IOS_ARTWORK).filter(href => href !== "/admin").sort());
    expect(allNavItems.find(item => item.href === "/attendance")?.employeeOnly).toBe(true);
  });

  it.each(["ar", "en", "ckb"] as const)("renders all 20 active icons exactly once in exact group/DOM order (%s)", async language => {
    await render(h(StoreAppLauncher), language);
    const sections = [...container.querySelectorAll<HTMLElement>("section[data-launcher-group]")];
    expect(sections.map(section => ({ id: section.dataset.launcherGroup, hrefs: hrefs(section) }))).toEqual(managerGroups);
    expect(hrefs()).toEqual(managerOrder);
    expect(new Set(hrefs()).size).toBe(20);
    expect(container.querySelector('a.launcher-tile[href="/attendance"]')).toBeNull();
    expect(container.querySelector(".launcher-container")?.getAttribute("dir")).toBe(language === "en" ? "ltr" : "rtl");
    expect(container.querySelector(".launcher-container")?.getAttribute("lang")).toBe(language);
    for (const section of sections) {
      const labelId = section.getAttribute("aria-labelledby")!;
      expect(section.querySelector("h3")?.id).toBe(labelId);
      expect(section.querySelector('[role="group"]')?.getAttribute("aria-labelledby")).toBe(labelId);
      const group = workspaceLauncherGroups.find(group => group.id === section.dataset.launcherGroup)!;
      const heading = section.querySelector("h3")!;
      const count = heading.querySelector(".studio-quantity")!;
      expect(count.getAttribute("data-count")).toBe(String(tiles(section).length));
      expect(count.textContent).toBe("");
      expect(count.getAttribute("aria-hidden")).toBe("true");
      expect(heading.textContent).toBe(localized(language, group.title, group.titleEn));
      expect(container.querySelector(`option[value="${group.id}"]`)?.textContent).toBe(localized(language, group.title, group.titleEn));
    }
    for (const link of tiles()) {
      const href = link.getAttribute("href")!;
      const item = allNavItems.find(item => item.href === href)!;
      expect(link.getAttribute("aria-label")).toBe(localized(language, item.label, item.labelEn || item.label));
      expect(link.getAttribute("lang")).toBe(language);
      expect(link.querySelectorAll("img")).toHaveLength(1);
      expect(link.querySelector("img")?.getAttribute("src")).toBe(LAUNCHER_IOS_ARTWORK[href]);
      expect(link.tabIndex).toBe(0);
    }
    if (language === "ckb") expect(container.querySelector('a[href="/sales"]')?.getAttribute("aria-label")).toBe("فرۆشتنەکان");
  });

  it.each(["ar", "en", "ckb"] as const)("shows attendance only for employees, in its exact group position, without granting owner-only staff accounts (%s)", async language => {
    state.isAdmin = false;
    await render(h(StoreAppLauncher), language);
    expect(hrefs()).toEqual(managerOrder.flatMap(href => href === "/hr" ? ["/attendance", href] : [href]));
    expect(container.querySelectorAll('a.launcher-tile[href="/attendance"]')).toHaveLength(1);
    expect(container.querySelector('a.launcher-tile[href="/attendance"] img')?.getAttribute("src")).toBe(MILON_APP_ICONS_3D["/attendance"]);
    expect(container.querySelector('a.launcher-tile[href="/admin"]')).toBeNull();
    state.isAdmin = true; await render(h(StoreAppLauncher), language);
    expect(hrefs()).toEqual(managerOrder);
  });

  it.each(["ar", "en", "ckb"] as const)("filters before grouping and removes all destinations during permission hydration (%s)", async language => {
    state.isAdmin = false; state.allowed = new Set(["sales"]);
    await render(h(StoreAppLauncher), language);
    expect(hrefs()).toEqual(["/sales", "/delivery", "/attendance", "/support"]);
    state.loading = true; await render(h(StoreAppLauncher), language);
    expect(hrefs()).toEqual([]);
    expect(container.querySelectorAll("section[data-launcher-group]")).toHaveLength(0);
    expect(container.querySelector('.launcher-main[aria-busy="true"]')).not.toBeNull();
    expect(container.querySelector<HTMLSelectElement>("#launcher-category")?.disabled).toBe(true);
    state.loading = false; state.allowed = new Set(["users", "hr"]); await render(h(StoreAppLauncher), language);
    expect(hrefs()).toEqual(["/attendance", "/hr", "/support"]);
    expect([...container.querySelectorAll("section[data-launcher-group]")].map(section => section.getAttribute("data-launcher-group"))).toEqual(["service", "system"]);
  });

  it("uses one accessible three-choice selector, preserves binary language and restores the root after Sorani", async () => {
    const originalLang = document.documentElement.getAttribute("lang");
    const originalDir = document.documentElement.getAttribute("dir");
    await render(h(LocaleControls), "en");
    const select = container.querySelector("select")!;
    expect(container.querySelectorAll("select")).toHaveLength(1);
    expect(select.getAttribute("aria-label")).toBe("Workspace language");
    expect([...select.options].map(option => [option.value, option.textContent, option.dir])).toEqual([
      ["ar", "العربية", "rtl"], ["en", "English", "ltr"], ["ckb", "کوردی (سۆرانی)", "rtl"],
    ]);
    await act(async () => { select.value = "ckb"; select.dispatchEvent(new Event("change", { bubbles: true })); await loadSorani(); });
    expect(select.value).toBe("ckb"); expect(select.disabled).toBe(false);
    expect(select.getAttribute("lang")).toBe("ckb"); expect(select.dir).toBe("rtl");
    expect(container.querySelector("section")?.dataset.language).toBe("ar");
    expect(document.documentElement.lang).toBe("ckb"); expect(document.documentElement.dir).toBe("rtl");
    expect(localStorage.getItem(SHARED_LOCALE_KEY)).toBe("ckb");
    expect(localStorage.getItem("milon-workspace-locale")).toBe("en");
    expect(localStorage.getItem("milon-permission-language")).toBe("en");
    await act(async () => { select.value = "en"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(select.value).toBe("en"); expect(container.querySelector("section")?.dataset.language).toBe("en");
    expect(localStorage.getItem(SHARED_LOCALE_KEY)).toBeNull();
    expect(document.documentElement.lang).toBe("en"); expect(document.documentElement.dir).toBe("ltr");
    await unmount();
    expect(document.documentElement.getAttribute("lang")).toBe(originalLang);
    expect(document.documentElement.getAttribute("dir")).toBe(originalDir);
  });
});

describe.each(["ar", "en", "ckb"] as const)("real WorkspaceStatusStrip (%s)", language => {
  it("changes the business date exactly at Baghdad midnight, not UTC midnight, and rearms the next day", async () => {
    vi.setSystemTime(new Date("2026-12-04T20:59:59.500Z"));
    await render(strip(), language);
    const previousLabel = today().textContent;
    expect(today().dateTime).toBe("2026-12-04");
    expect(footer().getAttribute("lang")).toBe(language);
    expect(footer().getAttribute("dir")).toBe(language === "en" ? "ltr" : "rtl");
    expect([...footer().querySelectorAll("bdi")].map(node => node.textContent)).toEqual(["متجر Test", "User مستخدم"]);
    await act(async () => { vi.advanceTimersByTime(499); });
    expect(today().dateTime).toBe("2026-12-04");
    await act(async () => { vi.advanceTimersByTime(1); });
    expect(today().dateTime).toBe("2026-12-05");
    expect(today().textContent).not.toBe(previousLabel);
    expect(today().getAttribute("aria-label")).toContain(today().textContent);
    expect(new Date().toISOString().slice(0, 10)).toBe("2026-12-04");
    expect(vi.getTimerCount()).toBe(1);
    await act(async () => { vi.advanceTimersByTime(86_400_000); });
    expect(today().dateTime).toBe("2026-12-06");
    expect(vi.getTimerCount()).toBe(1);
  });

  it("catches up after a suspended tab resumes and replaces the stale midnight timer", async () => {
    await render(strip(), language);
    // setSystemTime simulates sleeping without delivering the pending timeout.
    vi.setSystemTime(new Date("2026-12-07T20:59:59Z"));
    expect(today().dateTime).toBe("2026-12-04");
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    await act(async () => { vi.advanceTimersByTime(0); });
    expect(today().dateTime).toBe("2026-12-07");
    expect(vi.getTimerCount()).toBe(1);
    await act(async () => { vi.advanceTimersByTime(999); });
    expect(today().dateTime).toBe("2026-12-07");
    await act(async () => { vi.advanceTimersByTime(1); });
    expect(today().dateTime).toBe("2026-12-08");
    expect(vi.getTimerCount()).toBe(1);
  });

  it("reads initial browser offline state and reacts to online/offline events without a server probe", async () => {
    online.mockReturnValue(false);
    await render(strip(), language);
    const network = footer().querySelector<HTMLElement>("[data-workspace-network]")!;
    expect(network.dataset.workspaceNetwork).toBe("offline");
    expect(network.textContent).toBe(localized(language, "غير متصل", "Offline"));
    expect(network.getAttribute("role")).toBe("status"); expect(network.getAttribute("aria-live")).toBe("polite");
    online.mockReturnValue(true);
    await act(async () => { window.dispatchEvent(new Event("online")); });
    expect(network.dataset.workspaceNetwork).toBe("online");
    expect(network.textContent).toBe(localized(language, "متصل", "Online"));
    online.mockReturnValue(false);
    await act(async () => { window.dispatchEvent(new Event("offline")); });
    expect(network.dataset.workspaceNetwork).toBe("offline");
    expect(state.fetch).not.toHaveBeenCalled();
  });
});

describe("status strip resource cleanup", () => {
  it("removes its inline strip, midnight timer and visibility/network listeners on unmount without layout observers", async () => {
    const windowAdd = vi.spyOn(window, "addEventListener"); const windowRemove = vi.spyOn(window, "removeEventListener");
    const documentAdd = vi.spyOn(document, "addEventListener"); const documentRemove = vi.spyOn(document, "removeEventListener");
    await render(strip());
    expect(container.querySelector("footer")).toBe(footer());
    expect(document.body.querySelectorAll(".workspace-status-strip")).toHaveLength(1);
    expect(container.querySelector(".workspace-status-tail")).toBeNull();
    expect(observers).toHaveLength(0);
    const listeners = ["online", "offline"].map(type => [type, windowAdd.mock.calls.find(call => call[0] === type)![1]] as const);
    const visibility = documentAdd.mock.calls.find(call => call[0] === "visibilitychange")![1];
    expect(vi.getTimerCount()).toBe(1);
    await unmount();
    for (const [type, listener] of listeners) expect(windowRemove).toHaveBeenCalledWith(type, listener);
    expect(documentRemove).toHaveBeenCalledWith("visibilitychange", visibility);
    expect(observers).toHaveLength(0);
    expect(document.body.querySelector(".workspace-status-strip")).toBeNull(); expect(vi.getTimerCount()).toBe(0);
    await act(async () => {
      vi.setSystemTime(new Date("2026-12-10T21:00:00Z"));
      document.dispatchEvent(new Event("visibilitychange")); window.dispatchEvent(new Event("offline"));
    });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("needs no resize fallback listener for the inline strip when ResizeObserver is unavailable", async () => {
    vi.stubGlobal("ResizeObserver", undefined);
    const add = vi.spyOn(window, "addEventListener"); const remove = vi.spyOn(window, "removeEventListener");
    await render(strip());
    expect(container.querySelector("footer")).toBe(footer());
    expect(add.mock.calls.filter(call => call[0] === "resize")).toHaveLength(0);
    await unmount();
    expect(remove.mock.calls.filter(call => call[0] === "resize")).toHaveLength(0);
    expect(document.body.querySelector(".workspace-status-strip")).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });
});
