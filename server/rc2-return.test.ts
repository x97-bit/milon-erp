/* @vitest-environment jsdom */
/**
 * Corrected-RC Return lab: mounted production AppLayout and PageReturnButton,
 * real locale/theme providers, Wouter, history tracking, motion and leave guards.
 * Synthetic permissions and route content replace account/data dependencies;
 * only remote chrome, logout and code warming are mocked. No application API,
 * database, browser service or network is used. DOM assertions are not a claim
 * of painted layout, native keyboard synthesis or screen-reader verification.
 */
import * as React from "react";
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// This project's standalone Vitest configuration compiles classic JSX.
vi.hoisted(async () => { vi.stubGlobal("React", await import("react")); });
const fixture = vi.hoisted(() => ({
  admin: true, loading: false, error: false, allowed: new Set<string>(),
  logout: vi.fn().mockResolvedValue(undefined), warm: vi.fn(),
  idleWarm: vi.fn(() => () => undefined),
  fetch: vi.fn(() => { throw new Error("Network forbidden in the Return lab"); }),
}));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({
  isAdmin: fixture.admin, isLoading: fixture.loading, isError: fixture.error,
  canView: (permission: string) => fixture.allowed.has(permission),
}) }));
vi.mock("@/hooks/useSessionLogout", () => ({ useSessionLogout: () => ({ logout: fixture.logout, isPending: false }) }));
vi.mock("@/lib/lazyRoute", () => ({ prefetchRoute: fixture.warm, prefetchRoutesWhenIdle: fixture.idleWarm }));
vi.mock("@/components/NotificationBell", () => ({ NotificationBell: () => null }));

import { AppLayout } from "@/components/AppLayout";
import { PageReturnButton, PageReturnContext } from "@/contexts/WorkspacePageReturn";
import { ThemeProvider } from "@/contexts/ThemeContext";
import { WorkspaceLocaleProvider, WORKSPACE_LOCALE_KEY } from "@/contexts/WorkspaceLocale";
import { allNavItems } from "@/config/storeNavigation";
import { workspaceHref } from "@/lib/workspaceHistory";
import { clearWorkspaceLeaveGuards, installWorkspaceLeaveGuard, registerWorkspaceLeaveGuard } from "@/lib/navigationLeaveGuard";
import { useLocation } from "wouter";

type Language = "ar" | "en";
const labels = {
  ar: { name: "العودة إلى الصفحة السابقة", visible: "رجوع", dir: "rtl", arrow: "lucide-arrow-right" },
  en: { name: "Back to previous page", visible: "Back", dir: "ltr", arrow: "lucide-arrow-left" },
} as const;
let root: Root | undefined;
let container: HTMLDivElement;
let uninstall: (() => void) | undefined;
let originalRoot: { lang: string | null; dir: string | null; className: string | null };
let originalBodyClass: string | null;

function RouteSurface() {
  const [route] = useLocation();
  return h("section", { key: route, "data-counter-page": route },
    h("header", { "data-counter-header": "" }, h("h1", null, `Synthetic ${route}`)),
    h("input", { "aria-label": "Synthetic draft", defaultValue: "retained draft" }),
    // A route attempting the real control must not inherit the shell's handler.
    h("div", { "data-route-return-attempt": "" }, h(PageReturnButton)));
}
async function mount(node: React.ReactNode = h(ThemeProvider, { defaultTheme: "light", switchable: true }, h(AppLayout, null, h(RouteSurface)))) {
  if (!root) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  }
  await act(async () => { root!.render(node); });
}
async function visit(href: string, replace = false) {
  await act(async () => { history[replace ? "replaceState" : "pushState"](null, "", href); });
}
async function click(node: HTMLElement) {
  await act(async () => { node.click(); });
}
function required<T extends HTMLElement = HTMLElement>(selector: string): T {
  const found = container.querySelector<T>(selector);
  expect(found, `Missing mounted Return fixture: ${selector}`).not.toBeNull();
  return found!;
}
function returnButton(language: Language = "en") {
  return required<HTMLButtonElement>(`button[aria-label="${labels[language].name}"]`);
}
function assertSingleHeaderReturn(language: Language = "en") {
  const button = returnButton(language);
  const header = required(".counter-workspace-column > header.pearl-topbar.pure-topbar");
  const row = required("header.pearl-topbar > .pearl-topbar-row.pure-topbar-row");
  const main = required("main#milon-workspace-content");
  expect(document.querySelectorAll(".xm-page-return")).toHaveLength(1);
  expect(document.querySelectorAll(`button[aria-label="${labels[language].name}"]`)).toHaveLength(1);
  expect(button.parentElement).toBe(row);
  expect(button.closest("header")).toBe(header);
  expect(header.nextElementSibling).toBe(main);
  expect(main.contains(button)).toBe(false);
  expect(container.querySelector("[data-route-return-attempt]")?.childElementCount).toBe(0);
  expect(container.querySelector(".xm-page-context-rail, .pearl-header-back, .milon-v8-mobile-back")).toBeNull();
  expect(button.closest('[hidden], [inert], [aria-hidden="true"]')).toBeNull();
  expect(button.hidden).toBe(false);
  expect(button.disabled).toBe(false);
  expect(button.type).toBe("button");
  expect(button.getAttribute("title")).toBe(labels[language].name);
  expect(button.getAttribute("dir")).toBe(labels[language].dir);
  expect(button.textContent).toBe(labels[language].visible);
  expect(button.classList.contains("print:hidden")).toBe(true);
  expect(header.classList.contains("print:hidden")).toBe(true);
  expect(button.tabIndex).toBe(0);
  expect(button.querySelectorAll('svg[aria-hidden="true"]')).toHaveLength(1);
  expect(button.querySelector("svg")?.classList.contains(labels[language].arrow)).toBe(true);
  return button;
}
function assertExcluded(route: "/dashboard" | "/new-sale") {
  expect(location.pathname).toBe(route);
  // Count the entire document, including hidden markup and any Radix portal.
  expect(document.querySelectorAll(".xm-page-return")).toHaveLength(0);
  for (const { name } of Object.values(labels)) expect(document.querySelector(`button[aria-label="${name}"]`)).toBeNull();
  expect(required("[data-route-return-attempt]").childElementCount).toBe(0);
  expect(document.querySelector(".xm-page-context-rail")).toBeNull();
  expect(required("header.pearl-topbar").hasAttribute("inert")).toBe(route === "/new-sale");
}
// Native traversal is asynchronous in JSDOM. Bound every wait and remove the
// listener even on failure; no sleep, fake history implementation or polling.
async function nativePop(action: () => void) {
  let listener: () => void = () => undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const popped = new Promise<void>((resolve, reject) => {
    listener = () => resolve();
    window.addEventListener("popstate", listener, { once: true });
    timer = setTimeout(() => reject(new Error("Expected native popstate did not arrive")), 1500);
  });
  try { await act(async () => { action(); await popped; }); }
  finally { clearTimeout(timer); window.removeEventListener("popstate", listener); }
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", fixture.fetch);
  vi.stubGlobal("matchMedia", vi.fn(() => ({
    matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(),
  })));
  // Hold only the optional deferred chrome idle callback; actual native history
  // and guard timers remain real and no deferred route/data work is executed.
  vi.stubGlobal("requestIdleCallback", vi.fn(() => 1));
  vi.stubGlobal("cancelIdleCallback", vi.fn());
  fixture.admin = true; fixture.loading = false; fixture.error = false;
  fixture.allowed = new Set(allNavItems.flatMap(item => item.permission ? [item.permission] : []));
  originalRoot = {
    lang: document.documentElement.getAttribute("lang"), dir: document.documentElement.getAttribute("dir"),
    className: document.documentElement.getAttribute("class"),
  };
  originalBodyClass = document.body.getAttribute("class");
  localStorage.clear(); sessionStorage.clear();
  localStorage.setItem(WORKSPACE_LOCALE_KEY, "en");
  clearWorkspaceLeaveGuards();
  history.replaceState(null, "", "/reports?tab=stock#direct");
  // Match application bootstrap order: guard capture precedes React/tracker.
  uninstall = installWorkspaceLeaveGuard();
});
afterEach(async () => {
  try {
    await act(async () => { root?.unmount(); });
    expect(fixture.fetch).not.toHaveBeenCalled();
    expect(fixture.logout).not.toHaveBeenCalled();
  } finally {
    root = undefined; container?.remove(); uninstall?.(); uninstall = undefined;
    clearWorkspaceLeaveGuards(); localStorage.clear(); sessionStorage.clear();
    for (const [attribute, value] of [["lang", originalRoot.lang], ["dir", originalRoot.dir], ["class", originalRoot.className]] as const) {
      if (value === null) document.documentElement.removeAttribute(attribute); else document.documentElement.setAttribute(attribute, value);
    }
    if (originalBodyClass === null) document.body.removeAttribute("class"); else document.body.setAttribute("class", originalBodyClass);
    vi.restoreAllMocks(); vi.unstubAllGlobals();
  }
});

describe("RC2 mounted shell Return ownership, visibility and naming", () => {
  it.each(["ar", "en"] as const)("renders exactly one accessible real control inside the approved header (%s)", async language => {
    localStorage.setItem(WORKSPACE_LOCALE_KEY, language);
    await mount();
    const button = assertSingleHeaderReturn(language);
    await act(async () => { button.focus(); });
    expect(document.activeElement).toBe(button);
    await mount();
    expect(assertSingleHeaderReturn(language)).toBe(button);
  });

  it.each(["/sales", "/inventory/detail/fixture", "/accounting", "/reports", "/profile", "/new-sale/detail/fixture"])("owns exactly one Return on operational route %s", async route => {
    await visit(`${route}?fixture=1#heading`, true);
    await mount();
    assertSingleHeaderReturn();
  });

  it.each(["/dashboard", "/new-sale"] as const)("renders no hidden, page-local or drawer Return on %s", async route => {
    await visit(`${route}?fixture=1#heading`, true); await mount(); assertExcluded(route);
    await click(required('button[aria-label="Open all apps"]'));
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    assertExcluded(route);
  });

  it.each(["/dashboard", "/new-sale"] as const)("removes and restores the shell control across %s without granting children its context", async excluded => {
    await mount(); assertSingleHeaderReturn();
    await visit(`${excluded}?fixture=1#excluded`); assertExcluded(excluded);
    await visit("/inventory?fixture=1#returned"); assertSingleHeaderReturn();
    expect(required("[data-counter-page]").getAttribute("data-counter-page")).toBe("/inventory");
  });

  it.each(["restricted", "loading", "error"] as const)("does not duplicate or hide the navigation exit when synthetic permissions are %s", async status => {
    fixture.admin = false; fixture.allowed.clear();
    fixture.loading = status === "loading"; fixture.error = status === "error";
    await mount(); assertSingleHeaderReturn();
  });

  it.each(["ar", "en"] as const)("real PageReturnButton invokes only its supplied synthetic context action (%s)", async language => {
    localStorage.setItem(WORKSPACE_LOCALE_KEY, language);
    const goBack = vi.fn();
    await mount(h(WorkspaceLocaleProvider, null, h(PageReturnContext.Provider, { value: goBack }, h(PageReturnButton))));
    const button = returnButton(language);
    expect(button.getAttribute("title")).toBe(labels[language].name);
    expect(button.textContent).toBe(labels[language].visible);
    expect(button.type).toBe("button");
    const back = vi.spyOn(history, "back");
    await click(button);
    expect(goBack).toHaveBeenCalledTimes(1);
    expect(back).not.toHaveBeenCalled();
    await mount(h(WorkspaceLocaleProvider, null, h(PageReturnContext.Provider, { value: null }, h(PageReturnButton))));
    expect(container.querySelector("button")).toBeNull();
    await mount(h(WorkspaceLocaleProvider, null, h(PageReturnButton)));
    expect(container.querySelector("button")).toBeNull();
  });
});

describe("RC2 real Return route history, safe fallback and leave guards", () => {
  it("clicks native Back exactly once, preserving query/hash and the matching one-use draft approval", async () => {
    await mount();
    await visit("/inventory?filter=available#second");
    await visit("/sales?status=paid#third");
    const surface = required("[data-counter-page]");
    const release = registerWorkspaceLeaveGuard("Synthetic unsaved Return draft");
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const back = vi.spyOn(history, "back");
    const push = vi.spyOn(history, "pushState");
    const length = history.length;
    try {
      await nativePop(() => { returnButton().click(); });
      expect(workspaceHref()).toBe("/inventory?filter=available#second");
      expect(back).toHaveBeenCalledTimes(1); expect(push).not.toHaveBeenCalled();
      expect(history.length).toBe(length); expect(surface.isConnected).toBe(false);
      expect(confirm).toHaveBeenCalledTimes(1);
      expect(confirm).toHaveBeenLastCalledWith("Synthetic unsaved Return draft");
      assertSingleHeaderReturn();
      // The shell approval is not a blanket approval for later browser Back.
      await nativePop(() => { history.back(); });
      expect(workspaceHref()).toBe("/reports?tab=stock#direct");
      expect(confirm).toHaveBeenCalledTimes(2);
      await nativePop(() => { history.forward(); });
      expect(workspaceHref()).toBe("/inventory?filter=available#second");
    } finally { release(); }
  });

  it("returns to the replacement URL rather than resurrecting a replaced legacy route", async () => {
    await mount(); await visit("/stats?tab=stock#legacy");
    await visit("/reports?tab=stock#replacement", true); await visit("/inventory?filter=low#current");
    const back = vi.spyOn(history, "back");
    await nativePop(() => { returnButton().click(); });
    expect(workspaceHref()).toBe("/reports?tab=stock#replacement");
    expect(back).toHaveBeenCalledTimes(1); assertSingleHeaderReturn();
  });

  it("replaces direct entry with dashboard, ignoring pre-mount and stale session history", async () => {
    await visit("/sales?fixture=unwitnessed#old");
    await visit("/inventory?fixture=direct#entry");
    sessionStorage.setItem("milon-store-navigation-history", JSON.stringify(["/admin", "/sales"]));
    await mount();
    const back = vi.spyOn(history, "back");
    const push = vi.spyOn(history, "pushState");
    const replace = vi.spyOn(history, "replaceState");
    const length = history.length;
    await click(assertSingleHeaderReturn());
    expect(workspaceHref()).toBe("/dashboard");
    expect(history.length).toBe(length);
    expect(back).not.toHaveBeenCalled(); expect(push).not.toHaveBeenCalled();
    // Production guard/tracker also stamp metadata; require the real URL write.
    expect(replace.mock.calls.some(args => args[2] === "/dashboard")).toBe(true);
    assertExcluded("/dashboard");
  });

  it.each(["history", "fallback"] as const)("cancelled dirty-draft %s Return preserves the mounted draft and never mutates history", async mode => {
    await mount(); if (mode === "history") await visit("/inventory?fixture=dirty#draft");
    const surface = required("[data-counter-page]");
    const input = required<HTMLInputElement>('input[aria-label="Synthetic draft"]');
    input.value = "synthetic edited draft";
    const release = registerWorkspaceLeaveGuard("Synthetic denied Return draft");
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const back = vi.spyOn(history, "back"); const push = vi.spyOn(history, "pushState"); const replace = vi.spyOn(history, "replaceState");
    const before = workspaceHref(); const length = history.length;
    try {
      await click(returnButton());
      expect(confirm).toHaveBeenCalledTimes(1);
      expect(confirm).toHaveBeenCalledWith("Synthetic denied Return draft");
      expect(workspaceHref()).toBe(before); expect(history.length).toBe(length);
      expect(back).not.toHaveBeenCalled(); expect(push).not.toHaveBeenCalled(); expect(replace).not.toHaveBeenCalled();
      expect(required("[data-counter-page]")).toBe(surface);
      expect(required<HTMLInputElement>('input[aria-label="Synthetic draft"]')).toBe(input);
      expect(input.value).toBe("synthetic edited draft"); assertSingleHeaderReturn();
    } finally { release(); }
  });

  it("confirms a direct-entry fallback once before replacing the URL", async () => {
    await mount(); const release = registerWorkspaceLeaveGuard("Synthetic fallback draft");
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const back = vi.spyOn(history, "back");
    try {
      await click(returnButton());
      expect(confirm).toHaveBeenCalledTimes(1);
      expect(confirm).toHaveBeenCalledWith("Synthetic fallback draft");
      expect(back).not.toHaveBeenCalled(); expect(workspaceHref()).toBe("/dashboard"); assertExcluded("/dashboard");
    } finally { release(); }
  });

  it.each(["history", "fallback"] as const)("honors a real hard-block guard for %s Return without prompting", async mode => {
    await mount(); if (mode === "history") await visit("/inventory?fixture=blocked#draft");
    const release = registerWorkspaceLeaveGuard("Synthetic hard-block draft", true);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const back = vi.spyOn(history, "back"); const replace = vi.spyOn(history, "replaceState"); const before = workspaceHref();
    try {
      await click(returnButton());
      expect(workspaceHref()).toBe(before); expect(back).not.toHaveBeenCalled(); expect(replace).not.toHaveBeenCalled();
      expect(confirm).not.toHaveBeenCalled(); assertSingleHeaderReturn();
    } finally { release(); }
  });

  it("does not issue a second native Back or second confirmation for repeated activation in one commit", async () => {
    await mount(); await visit("/inventory?fixture=previous#one"); await visit("/sales?fixture=current#two");
    const release = registerWorkspaceLeaveGuard("Synthetic repeated Return draft");
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const back = vi.spyOn(history, "back"); const button = returnButton();
    try {
      await nativePop(() => { button.click(); button.click(); });
      expect(workspaceHref()).toBe("/inventory?fixture=previous#one");
      expect(back).toHaveBeenCalledTimes(1); expect(confirm).toHaveBeenCalledTimes(1);
    } finally { release(); }
  });
});
