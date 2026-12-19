/* @vitest-environment jsdom */
/**
 * RC2 navigation lab: mounted current AppLayout/WorkspaceShortcuts, real Wouter,
 * usePermissions, role filtering, grouping, drawer, history and leave guards.
 * Only remote-query responses, the logout service hook, route-code warming and
 * deferred notifications are fixtures. No API, DB, browser or live service use.
 * JSDOM verifies DOM/state/events, not painted layout or screen-reader output.
 */
import * as React from "react";
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Standalone Vitest uses classic JSX; production artwork has module-level JSX.
vi.hoisted(async () => { vi.stubGlobal("React", await import("react")); });
const fixture = vi.hoisted(() => ({
  query: {
    data: undefined as Record<string, boolean> | undefined,
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  },
  queryOptions: vi.fn(),
  logout: vi.fn<() => Promise<void>>(),
  signingOut: false,
  warm: vi.fn(),
  idleWarm: vi.fn(() => () => undefined),
  fetch: vi.fn(() => { throw new Error("Network is forbidden in RC2 navigation lab"); }),
}));
vi.mock("@/lib/trpc", () => ({ trpc: { permissions: { get: {
  useQuery: (_input: undefined, options: { enabled: boolean }) => {
    fixture.queryOptions(options);
    return fixture.query;
  },
} } } }));
vi.mock("@/hooks/useSessionLogout", () => ({ useSessionLogout: () => ({
  logout: fixture.logout, isPending: fixture.signingOut,
}) }));
vi.mock("@/lib/lazyRoute", () => ({
  prefetchRoute: fixture.warm, prefetchRoutesWhenIdle: fixture.idleWarm,
}));
vi.mock("@/components/NotificationBell", () => ({ NotificationBell: () => null }));

import { AppLayout } from "@/components/AppLayout";
import { ThemeProvider } from "@/contexts/ThemeContext";
import { useLocation } from "wouter";
import {
  clearWorkspaceLeaveGuards,
  installWorkspaceLeaveGuard,
  registerWorkspaceLeaveGuard,
} from "@/lib/navigationLeaveGuard";

let root: Root | undefined;
let container: HTMLDivElement;
let uninstallLeaveGuard: (() => void) | undefined;
let originalHtml: { lang: string | null; dir: string | null; className: string | null };

function RouteSurface() {
  const [route] = useLocation();
  return h("section", { "data-counter-page": route },
    h("h1", null, `Synthetic route ${route}`),
    h("input", { "aria-label": "Retained synthetic draft", defaultValue: "draft" }));
}
async function render() {
  if (!root) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  }
  await act(async () => root!.render(h(ThemeProvider, { defaultTheme: "light", switchable: true },
    h(AppLayout, null, h(RouteSurface)))));
}
function required<T extends Element = HTMLElement>(selector: string, scope: ParentNode = document): T {
  const element = scope.querySelector<T>(selector);
  expect(element, `Missing mounted navigation element: ${selector}`).not.toBeNull();
  return element!;
}
function links(scope: ParentNode, selector = "a[href]") {
  return Array.from(scope.querySelectorAll<HTMLAnchorElement>(selector));
}
function hrefs(scope: ParentNode, selector = "a[href]") {
  return links(scope, selector).map(link => link.getAttribute("href"));
}
function shortcuts() { return required("nav.xm-sections", container); }
function selectedHrefs() { return hrefs(shortcuts(), "a.xm-group-route"); }
async function click(element: Element) {
  await act(async () => { element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 })); });
}
async function choose(id: string) { await click(required(`button[data-section="${id}"]`, shortcuts())); }
async function openApps() {
  await click(required('button[aria-label="Open all apps"]', container));
  return required<HTMLElement>('[role="dialog"]');
}
async function closeApps() { await click(required('button[aria-label="Close store apps"]')); }
async function visit(href: string) { await act(async () => { history.pushState(null, "", href); }); }
function employee(data: Record<string, boolean> | undefined) {
  sessionStorage.setItem("authRole", "user");
  sessionStorage.setItem("authOpenId", "rc2-synthetic-employee");
  fixture.query = { ...fixture.query, data };
}
function assertSingleRows() {
  const nav = shortcuts();
  expect(container.querySelectorAll("nav.xm-sections")).toHaveLength(1);
  expect(nav.querySelectorAll(".xm-families")).toHaveLength(1);
  expect(nav.querySelectorAll(".xm-routes")).toHaveLength(1);
  const groups = Array.from(nav.querySelectorAll("button[data-section]"));
  expect(new Set(groups.map(button => button.getAttribute("data-section"))).size).toBe(groups.length);
  const destinations = selectedHrefs();
  expect(new Set(destinations).size).toBe(destinations.length);
  expect(container.querySelector(".pearl-context, .pearl-subnav, .counter-desktop-sidebar, .xm-dock")).toBeNull();
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", fixture.fetch);
  vi.spyOn(XMLHttpRequest.prototype, "open").mockImplementation(() => { throw new Error("XHR is forbidden in RC2 navigation lab"); });
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  // Neither decorative frames nor deferred chrome need to execute in this DOM lab.
  vi.stubGlobal("requestAnimationFrame", vi.fn(() => 1));
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  vi.stubGlobal("requestIdleCallback", vi.fn(() => 1));
  vi.stubGlobal("cancelIdleCallback", vi.fn());
  vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
  originalHtml = {
    lang: document.documentElement.getAttribute("lang"),
    dir: document.documentElement.getAttribute("dir"),
    className: document.documentElement.getAttribute("class"),
  };
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem("milon-workspace-locale", "en");
  sessionStorage.setItem("authRole", "store_admin");
  sessionStorage.setItem("authOpenId", "rc2-synthetic-owner");
  fixture.query = { data: undefined, isLoading: false, isError: false, refetch: vi.fn() };
  fixture.signingOut = false;
  fixture.logout.mockReset().mockResolvedValue(undefined);
  clearWorkspaceLeaveGuards();
  history.replaceState(null, "", "/sales");
  uninstallLeaveGuard = installWorkspaceLeaveGuard();
});

afterEach(async () => {
  try {
    await act(async () => root?.unmount());
    expect(fixture.fetch).not.toHaveBeenCalled();
  } finally {
    root = undefined;
    container?.remove();
    uninstallLeaveGuard?.();
    uninstallLeaveGuard = undefined;
    clearWorkspaceLeaveGuards();
    localStorage.clear();
    sessionStorage.clear();
    for (const [attribute, value] of [["lang", originalHtml.lang], ["dir", originalHtml.dir], ["class", originalHtml.className]] as const) {
      if (value === null) document.documentElement.removeAttribute(attribute);
      else document.documentElement.setAttribute(attribute, value);
    }
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

describe("RC2 current mounted navigation authorization lab", () => {
  it("gives a confirmed owner the complete current groups once, owner utilities and no employee-only attendance", async () => {
    // Owner permissions come from the real role guard, not an employee response.
    fixture.query = { ...fixture.query, data: undefined, isError: true };
    await render();
    expect(fixture.queryOptions).toHaveBeenLastCalledWith({ enabled: false });
    const expected = [
      ["daily", ["/new-sale", "/sales", "/inventory", "/purchases", "/suppliers", "/delivery"]],
      ["finance", ["/cash-register", "/debts", "/installments", "/accounting", "/account-statements", "/journal"]],
      ["service", ["/maintenance", "/warranties", "/hr", "/loyalty"]],
      ["system", ["/reports", "/settings", "/trash", "/support"]],
    ] as const;
    expect(shortcuts().getAttribute("aria-label")).toBe("Store shortcuts");
    expect(Array.from(shortcuts().querySelectorAll("button[data-section]")).map(button => button.getAttribute("data-section")))
      .toEqual(["daily", "finance", "service", "system"]);
    for (const [id, destinations] of expected) {
      await choose(id);
      expect(selectedHrefs()).toEqual(destinations);
      assertSingleRows();
    }
    const dialog = await openApps();
    const appNav = required('nav[aria-label="Store sections"]', dialog);
    const expectedApps = ["/new-sale", "/dashboard", "/sales", "/purchases", "/inventory", "/suppliers", "/maintenance", "/delivery", "/installments", "/debts", "/cash-register", "/accounting", "/account-statements", "/journal", "/warranties", "/hr", "/loyalty", "/reports", "/settings", "/trash", "/support"];
    expect(hrefs(appNav)).toEqual(expectedApps);
    expect(new Set(hrefs(appNav)).size).toBe(expectedApps.length);
    expect(hrefs(required('nav[aria-label="Account and store tools"]', dialog))).toEqual(["/profile", "/migrate", "/admin/audit-log"]);
    expect(dialog.querySelector('a[href="/attendance"]')).toBeNull();
    expect(dialog.querySelectorAll('footer[data-logout-placement="bottom"]')).toHaveLength(1);
    await closeApps();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("uses actual employee canView rules, not management flags, for every visible group and the drawer", async () => {
    employee({ salesView: true, salesAdd: false, inventoryView: true, purchasesManage: true, accountingView: true, journalView: true, maintenanceView: true, hrManage: true });
    await render();
    expect(fixture.queryOptions).toHaveBeenLastCalledWith({ enabled: true });
    const expected = [
      ["daily", ["/sales", "/inventory", "/delivery"]],
      ["finance", ["/cash-register", "/accounting", "/account-statements", "/journal"]],
      ["service", ["/maintenance", "/warranties", "/attendance"]],
      ["system", ["/support"]],
    ] as const;
    for (const [id, destinations] of expected) {
      await choose(id);
      expect(selectedHrefs()).toEqual(destinations);
      assertSingleRows();
    }
    const dialog = await openApps();
    expect(hrefs(required('nav[aria-label="Store sections"]', dialog))).toEqual([
      "/dashboard", "/sales", "/inventory", "/maintenance", "/delivery", "/cash-register", "/accounting", "/account-statements", "/journal", "/warranties", "/attendance", "/support",
    ]);
    expect(hrefs(required('nav[aria-label="Account and store tools"]', dialog))).toEqual(["/profile"]);
    expect(dialog.querySelector('a[href="/new-sale"], a[href="/purchases"], a[href="/hr"], a[href="/migrate"], a[href="/admin/audit-log"]')).toBeNull();
  });

  it("removes retained links during permission loading, then displays only newly granted destinations on the same mounted shell", async () => {
    employee({ salesView: true, inventoryView: true, accountingView: true });
    await render();
    await choose("finance");
    const shell = required(".counter-shell", container);
    const dialog = await openApps();
    expect(dialog.querySelector('a[href="/inventory"]')).not.toBeNull();
    // Retain the old response as a background load would; the real shell must gate it.
    fixture.query = { ...fixture.query, isLoading: true };
    await render();
    expect(required(".counter-shell", container)).toBe(shell);
    expect(container.querySelector("nav.xm-sections")).toBeNull();
    expect(hrefs(required('nav[aria-label="Store sections"]', dialog))).toEqual([]);
    expect(required('[role="status"]', dialog).textContent).toBe("Checking permissions…");
    expect(dialog.querySelector('nav[aria-label="Account and store tools"]')).toBeNull();
    expect(document.querySelector('a[href="/inventory"], a[href="/accounting"], a[href="/account-statements"]')).toBeNull();
    fixture.query = { ...fixture.query, isLoading: false, data: { salesAdd: true, reportsView: true } };
    await render();
    expect(required(".counter-shell", container)).toBe(shell);
    expect(hrefs(required('nav[aria-label="Store sections"]', dialog))).toEqual(["/new-sale", "/dashboard", "/attendance", "/reports", "/support"]);
    expect(document.querySelector('a[href="/sales"], a[href="/delivery"], a[href="/inventory"], a[href="/accounting"]')).toBeNull();
    await closeApps();
    await choose("daily");
    expect(selectedHrefs()).toEqual(["/new-sale"]);
    await choose("system");
    expect(selectedHrefs()).toEqual(["/reports", "/support"]);
    expect(shortcuts().querySelector('[data-section="finance"]')).toBeNull();
    assertSingleRows();
  });

  it("reconciles an open selected group immediately when grants are revoked, including derived cash-register and account-statement links", async () => {
    employee({ salesView: true, accountingView: true, journalView: true, debtsView: true, cashRegisterOperate: true });
    await render();
    await choose("finance");
    const nav = shortcuts();
    expect(selectedHrefs()).toEqual(["/cash-register", "/debts", "/accounting", "/account-statements", "/journal"]);
    fixture.query = { ...fixture.query, data: { salesView: true, accountingView: false, journalView: false, debtsView: true, cashRegisterOperate: true } };
    await render();
    expect(shortcuts()).toBe(nav);
    expect(selectedHrefs()).toEqual(["/cash-register", "/debts"]);
    expect(document.querySelector('a[href="/accounting"], a[href="/account-statements"], a[href="/journal"]')).toBeNull();
    fixture.query = { ...fixture.query, data: { salesView: true, accountingView: false, debtsView: false, cashRegisterOperate: false } };
    await render();
    expect(shortcuts()).toBe(nav);
    expect(shortcuts().querySelector('[data-section="finance"]')).toBeNull();
    expect(selectedHrefs()).toEqual(["/sales", "/delivery"]);
    expect(document.querySelector('a[href="/cash-register"], a[href="/debts"]')).toBeNull();
    const dialog = await openApps();
    expect(hrefs(required('nav[aria-label="Store sections"]', dialog))).toEqual(["/dashboard", "/sales", "/delivery", "/attendance", "/support"]);
    expect(document.querySelector('a[href="/accounting"], a[href="/account-statements"], a[href="/journal"], a[href="/cash-register"], a[href="/debts"]')).toBeNull();
  });

  it.each([undefined, {}])("fails closed for a missing or empty employee permission record (%j), leaving only unguarded destinations", async data => {
    employee(data);
    await render();
    expect(Array.from(shortcuts().querySelectorAll("button[data-section]")).map(button => button.getAttribute("data-section"))).toEqual(["service", "system"]);
    await choose("service");
    expect(selectedHrefs()).toEqual(["/attendance"]);
    await choose("system");
    expect(selectedHrefs()).toEqual(["/support"]);
    const dialog = await openApps();
    expect(hrefs(required('nav[aria-label="Store sections"]', dialog))).toEqual(["/dashboard", "/attendance", "/support"]);
    expect(hrefs(required('nav[aria-label="Account and store tools"]', dialog))).toEqual(["/profile"]);
  });

  it("browses sections without navigation or draft loss, then follows a real link and retains nested-section identity", async () => {
    employee({ salesView: true, inventoryView: true, accountingView: true, debtsView: true });
    await render();
    const nav = shortcuts();
    const draft = required<HTMLInputElement>('input[aria-label="Retained synthetic draft"]', container);
    draft.value = "synthetic unsaved draft";
    const push = vi.spyOn(history, "pushState");
    await choose("finance");
    expect(location.pathname).toBe("/sales");
    expect(push).not.toHaveBeenCalled();
    expect(required<HTMLInputElement>('input[aria-label="Retained synthetic draft"]', container)).toBe(draft);
    expect(draft.value).toBe("synthetic unsaved draft");
    expect(shortcuts().querySelectorAll('[aria-current="page"]')).toHaveLength(0);
    await click(required('a[href="/debts"]', nav));
    expect(location.pathname).toBe("/debts");
    expect(push).toHaveBeenCalledTimes(1);
    expect(shortcuts()).toBe(nav);
    expect(required('[aria-current="page"]', nav).getAttribute("href")).toBe("/debts");
    await choose("daily");
    await visit("/accounting/rc2-synthetic-child");
    expect(required('button[aria-pressed="true"]', nav).getAttribute("data-section")).toBe("finance");
    expect(nav.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
    expect(required('[aria-current="page"]', nav).getAttribute("href")).toBe("/accounting");
    assertSingleRows();
    const dialog = await openApps();
    await click(required('nav[aria-label="Store sections"] a[href="/inventory"]', dialog));
    expect(location.pathname).toBe("/inventory");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(required('button[aria-label="Open all apps"]', container).getAttribute("aria-expanded")).toBe("false");
    expect(required('button[aria-pressed="true"]', nav).getAttribute("data-section")).toBe("daily");
  });

  it("keeps the actual signout footer single and wired, disables it while pending and handles a rejected callback", async () => {
    employee({ salesView: true });
    await render();
    await openApps();
    expect(document.querySelectorAll('footer[data-logout-placement="bottom"]')).toHaveLength(1);
    await click(required('button[aria-label="Sign out of X-Milon"]'));
    expect(fixture.logout).toHaveBeenCalledTimes(1);
    fixture.signingOut = true;
    await render();
    const pending = required<HTMLButtonElement>('button[aria-label="Signing out"]');
    expect(pending.disabled).toBe(true);
    await click(pending);
    expect(fixture.logout).toHaveBeenCalledTimes(1);
    fixture.signingOut = false;
    fixture.logout.mockRejectedValueOnce(new Error("synthetic logout failure"));
    await render();
    await click(required('button[aria-label="Sign out of X-Milon"]'));
    expect(fixture.logout).toHaveBeenCalledTimes(2);
    expect(location.pathname).toBe("/sales");
  });

  it("preserves real dirty-workspace guards for link and Return interactions rather than bypassing them", async () => {
    employee({ salesView: true, inventoryView: true });
    await render();
    const release = registerWorkspaceLeaveGuard("Synthetic unsaved navigation fixture", true);
    const push = vi.spyOn(history, "pushState");
    const replace = vi.spyOn(history, "replaceState");
    const back = vi.spyOn(history, "back");
    await click(required('nav.xm-sections a[href="/inventory"]', container));
    await click(required('button[aria-label="Back to previous page"]', container));
    expect(location.pathname).toBe("/sales");
    expect(push).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    expect(back).not.toHaveBeenCalled();
    release();
    await click(required('nav.xm-sections a[href="/inventory"]', container));
    expect(location.pathname).toBe("/inventory");
    expect(push).toHaveBeenCalledTimes(1);
  });
});
