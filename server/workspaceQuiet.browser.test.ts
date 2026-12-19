/* @vitest-environment jsdom */

import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import postcss from "postcss";

const mocks = vi.hoisted(() => ({
  permissions: {
    isLoading: false,
    isAdmin: false,
    canView: vi.fn<(permission: string) => boolean>(() => false),
  },
  theme: "light",
  toggleTheme: vi.fn(),
  prefetchRoute: vi.fn(),
  prefetchRoutesWhenIdle: vi.fn(),
  setTemporaryTheme: vi.fn(),
  restoreTheme: vi.fn(),
  logout: vi.fn(),
  setLocation: vi.fn(),
  fetch: vi.fn(),
  gridWidth: 1000,
  resizeCallbacks: [] as ResizeObserverCallback[],
}));

vi.mock("@/hooks/usePermissions", () => ({
  usePermissions: () => mocks.permissions,
}));
vi.mock("@/contexts/ThemeContext", () => ({
  useTheme: () => ({ theme: mocks.theme, toggleTheme: mocks.toggleTheme, setTemporaryTheme: mocks.setTemporaryTheme, restoreTheme: mocks.restoreTheme }),
}));
vi.mock("@/lib/lazyRoute", () => ({ prefetchRoute: mocks.prefetchRoute, prefetchRoutesWhenIdle: mocks.prefetchRoutesWhenIdle }));
// Mount the real shell/locale control, but never a session mutation, notification
// query or route import. This is jsdom integration, not a live browser/API test.
vi.mock("@/hooks/useSessionLogout", () => ({ useSessionLogout: () => ({ logout: mocks.logout, isPending: false }) }));
vi.mock("@/components/NotificationBell", () => ({ NotificationBell: () => null }));
// The launcher owns only whether this private banner is enabled. Its data is not
// part of this page-level contract, so no trial data is rendered or fetched here.
vi.mock("@/components/TrialBanner", () => ({ TrialBanner: () => null }));
vi.mock("wouter", () => ({
  useLocation: () => ["/dashboard", mocks.setLocation],
  Link: ({ children, href, ...props }: { children: React.ReactNode; href: string }) => createElement("a", { ...props, href }, children),
}));

import StoreAppLauncher from "@/pages/StoreAppLauncher";
import { AppLayout } from "@/components/AppLayout";
import { WorkspaceLocaleProvider, WORKSPACE_LOCALE_KEY } from "@/contexts/WorkspaceLocale";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let container: HTMLDivElement;
let originalDocumentLang: string | null;
let originalDocumentDir: string | null;

type PermissionOptions = {
  isLoading?: boolean;
  isAdmin?: boolean;
  grants?: readonly string[];
};

function permissionState({ isLoading = false, isAdmin = false, grants = [] }: PermissionOptions = {}) {
  const allowed = new Set(grants);
  return {
    isLoading,
    isAdmin,
    canView: vi.fn((permission: string) => isAdmin || allowed.has(permission)),
  };
}

async function mountWorkspace(withShell = false) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(createElement(withShell ? AppLayout : WorkspaceLocaleProvider, null, createElement(StoreAppLauncher)));
  });
}

async function unmountWorkspace() {
  await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
}

function searchInput() {
  const input = container.querySelector<HTMLInputElement>("#app-launcher-search");
  if (!input) throw new Error("لم يتم العثور على حقل بحث مساحة العمل");
  return input;
}

async function searchFor(value: string) {
  const input = searchInput();
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  await act(async () => {
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

function tileHrefs() {
  return [...container.querySelectorAll<HTMLAnchorElement>("a.launcher-tile")]
    .map((anchor) => anchor.getAttribute("href"));
}

function categorySelect() {
  const select = container.querySelector<HTMLSelectElement>(".launcher-discovery #launcher-category.launcher-category-select");
  if (!select) throw new Error("لم يتم العثور على اختيار فئة التطبيقات");
  return select;
}

async function chooseCategory(value: string) {
  const select = categorySelect();
  expect([...select.options].map(option => option.value)).toContain(value);
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set?.call(select, value);
  await act(async () => select.dispatchEvent(new Event("change", { bubbles: true })));
}

function launcherGrid(groupId?: string) {
  const grids = container.querySelectorAll<HTMLElement>(groupId
    ? `.launcher-apps [data-launcher-group="${groupId}"] .launcher-grid`
    : ".launcher-apps .launcher-grid");
  expect(grids).toHaveLength(1);
  return grids[0];
}

// jsdom has no layout engine. Inspect the real, last-imported stylesheet rather
// than pretending getBoundingClientRect drives the now CSS-only equal slots.
function assertEqualSlotLayout() {
  const source = readFileSync(resolve(process.cwd(), "client/src/pages/StoreAppLauncher.tsx"), "utf8");
  expect(source.indexOf('import "@/styles/workspace-launcher-layout.css"')).toBeGreaterThan(source.indexOf('import "@/styles/pearl-01-workspace.css"'));
  const css = postcss.parse(readFileSync(resolve(process.cwd(), "client/src/styles/workspace-launcher-layout.css"), "utf8"));
  expect(css.nodes.filter(node => node.type !== "comment").every(node => node.type === "atrule" && node.name === "media" && node.params.startsWith("screen"))).toBe(true);
  const columns: Record<string, string> = {};
  let grids = 0, tiles = 0;
  css.walkRules(rule => {
    const selector = rule.selector.replace(/\s+/g, " ").trim();
    const parent = rule.parent;
    expect(parent?.type).toBe("atrule");
    if (parent?.type !== "atrule") throw new Error("Launcher rule escaped screen scope");
    expect(selector).toContain('.counter-launcher-page.launcher-page[data-counter-page="store-launcher"]');
    expect(selector).toContain('[data-workspace-launcher-layout="grouped"]');
    rule.walkDecls("--workspace-launcher-columns", decl => { columns[parent.params] = decl.value; });
    if (selector.endsWith(" .launcher-grid") && parent.params === "screen") {
      grids++;
      const declarations: Record<string, string> = {};
      rule.walkDecls(decl => { declarations[decl.prop] = decl.value.replace(/\s+/g, ""); expect(decl.important).toBe(true); });
      expect(declarations).toMatchObject({ display: "grid", "grid-template-columns": "repeat(var(--workspace-launcher-columns),minmax(0,1fr))", "grid-auto-flow": "row", "align-items": "stretch", "inline-size": "100%", "min-inline-size": "0" });
    }
    if (selector.endsWith(" .launcher-grid > .launcher-tile")) {
      tiles++;
      expect(rule.nodes.filter(node => node.type === "decl").map(decl => [decl.prop, decl.value, decl.important])).toEqual([["grid-column", "auto", true]]);
    }
  });
  expect(grids).toBe(1);
  expect(tiles).toBe(1);
  expect(columns).toEqual({ screen: "4", "screen and (min-width: 1200px)": "7", "screen and (max-width: 650px)": "3" });
}

beforeEach(() => {
  originalDocumentLang = document.documentElement.getAttribute("lang");
  originalDocumentDir = document.documentElement.getAttribute("dir");
  vi.stubGlobal("React", React);
  mocks.permissions = permissionState();
  mocks.theme = "light";
  mocks.toggleTheme.mockReset();
  mocks.prefetchRoute.mockReset();
  mocks.prefetchRoutesWhenIdle.mockReset();
  mocks.setTemporaryTheme.mockReset();
  mocks.restoreTheme.mockReset();
  mocks.logout.mockReset();
  mocks.setLocation.mockReset();
  mocks.fetch.mockReset();
  mocks.gridWidth = 1000;
  mocks.resizeCallbacks.length = 0;
  localStorage.clear();
  sessionStorage.clear();
  document.body.innerHTML = "";

  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => ({
    width: mocks.gridWidth,
    height: 0,
    top: 0,
    right: mocks.gridWidth,
    bottom: 0,
    left: 0,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  }) as DOMRect);

  class TestResizeObserver {
    constructor(callback: ResizeObserverCallback) {
      mocks.resizeCallbacks.push(callback);
    }

    observe() {}
    unobserve() {}
    disconnect() {}
  }

  vi.stubGlobal("ResizeObserver", TestResizeObserver);
  vi.stubGlobal("fetch", mocks.fetch);
});

afterEach(async () => {
  try {
    await unmountWorkspace();
    expect(document.documentElement.getAttribute("lang")).toBe(originalDocumentLang);
    expect(document.documentElement.getAttribute("dir")).toBe(originalDocumentDir);
    // Shared presentation locale must never issue a request (and consequently
    // can never POST) while rendering or interacting with this workspace.
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.logout).not.toHaveBeenCalled();
  } finally {
    if (originalDocumentLang === null) document.documentElement.removeAttribute("lang");
    else document.documentElement.setAttribute("lang", originalDocumentLang);
    if (originalDocumentDir === null) document.documentElement.removeAttribute("dir");
    else document.documentElement.setAttribute("dir", originalDocumentDir);
    localStorage.clear();
    sessionStorage.clear();
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  }
});

describe("StoreAppLauncher quiet workspace", () => {
  it("keeps loading isolated to skeletons and a disabled category control without exposing apps, granted categories, or counts", async () => {
    mocks.permissions = permissionState({ isLoading: true, grants: ["sales"] });
    await mountWorkspace();

    expect(container.querySelector('[role="status"].launcher-loading')).not.toBeNull();
    expect(container.querySelectorAll(".launcher-skeleton")).toHaveLength(21);
    expect([...container.querySelectorAll(".workspace-launcher-loading-grid")]
      .map(grid => grid.querySelectorAll(".launcher-skeleton").length)).toEqual([6, 6, 5, 4]);
    expect(container.querySelectorAll(".launcher-tile")).toHaveLength(0);
    const select = categorySelect();
    expect(select.disabled).toBe(true);
    expect([...select.options].map(option => [option.value, option.textContent])).toEqual([["all", "كل الأقسام"]]);
    expect(container.querySelector('.launcher-main')?.getAttribute("aria-busy")).toBe("true");
    expect(container.querySelectorAll("section[data-launcher-group], [role=option]")).toHaveLength(0);
    expect(container.querySelector(".launcher-filter-toolbar")).toBeNull();
    expect(container.querySelector(".launcher-result-count")).toBeNull();
    expect(container.querySelectorAll("a.launcher-tile")).toHaveLength(0);
    await searchFor("sales");
    expect(container.querySelector('[role="listbox"]')).toBeNull();
    expect(tileHrefs()).toEqual([]);
    expect(mocks.permissions.canView).not.toHaveBeenCalled();
    mocks.permissions = permissionState({ grants: ["sales"] });
    await act(async () => root?.render(createElement(WorkspaceLocaleProvider, null, createElement(StoreAppLauncher))));
    expect(categorySelect()).toBe(select);
    expect(select.disabled).toBe(false);
    expect([...select.options].map(option => option.value)).toEqual(["all", "daily", "service", "system"]);
    expect(searchInput().value).toBe("sales");
    expect(tileHrefs()).toEqual(["/sales"]);
    expect(container.querySelector('.launcher-main')?.getAttribute("aria-busy")).toBe("false");
    expect(container.querySelectorAll(".launcher-skeleton")).toHaveLength(0);
    expect(mocks.setLocation).not.toHaveBeenCalled();
  });

  it("blocks app keyboard shortcuts until permissions finish loading", async () => {
    mocks.permissions = permissionState({ isLoading: true, isAdmin: true });
    await mountWorkspace();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "1", ctrlKey: true, bubbles: true, cancelable: true }));
    });
    expect(mocks.setLocation).not.toHaveBeenCalled();
    expect(mocks.permissions.canView).not.toHaveBeenCalled();
    expect(tileHrefs()).toEqual([]);
  });

  it("renders only a viewer's granted real routes and cannot leak admin destinations through search", async () => {
    mocks.permissions = permissionState({ grants: ["sales", "inventory"] });
    await mountWorkspace();

    // Link is deliberately mocked as a native anchor: these are the actual href
    // values a browser would expose, not a router implementation detail.
    const sales = container.querySelector<HTMLAnchorElement>('a.launcher-tile[href="/sales"]');
    expect(sales).toBeInstanceOf(HTMLAnchorElement);
    expect(sales?.getAttribute("href")).toBe("/sales");
    // Attendance is an explicit employee-only destination, so it is available
    // to a non-admin viewer without becoming an admin permission leak.
    expect(tileHrefs()).toEqual(["/sales", "/inventory", "/delivery", "/attendance", "/support"]);
    expect([...categorySelect().options].map(option => option.value)).toEqual(["all", "daily", "service", "system"]);
    const groups = [
      { id: "daily", hrefs: ["/sales", "/inventory", "/delivery"] },
      { id: "service", hrefs: ["/attendance"] },
      { id: "system", hrefs: ["/support"] },
    ];
    expect([...container.querySelectorAll("section[data-launcher-group]")]
      .map(section => section.getAttribute("data-launcher-group"))).toEqual(groups.map(group => group.id));
    for (const group of groups) {
      const grid = launcherGrid(group.id);
      expect(grid.getAttribute("data-card-count")).toBe(String(group.hrefs.length));
      expect(grid.getAttribute("aria-labelledby")).toBe(`launcher-group-${group.id}`);
      expect([...grid.children].map(link => link.getAttribute("href"))).toEqual(group.hrefs);
      expect([...grid.children].every(link => link.matches("a.launcher-tile"))).toBe(true);
    }
    expect(container.querySelector('[data-launcher-group="finance"]')).toBeNull();
    expect(container.querySelector("h2#launcher-apps-label.sr-only")?.textContent).toBe("تطبيقات المتجر");
    expect(container.querySelector('a[href="/admin"]')).toBeNull();
    expect(container.textContent).not.toContain("حسابات الموظفين");

    await searchFor("الموظفين");
    expect(container.querySelector('[role="listbox"]')).toBeNull();
    expect(container.querySelector("#launcher-option-admin")).toBeNull();
    expect(container.querySelector(".launcher-empty")?.textContent).toContain("لا توجد تطبيقات مطابقة");
  });

  it("applies screen-scoped equal CSS slots to the four real owner service cards without JS measurement", async () => {
    mocks.permissions = permissionState({ isAdmin: true });
    mocks.gridWidth = 1000;
    await mountWorkspace();

    await chooseCategory("service");
    const grid = launcherGrid();
    const cards = [...grid.querySelectorAll<HTMLElement>(".launcher-tile")];
    expect(grid?.getAttribute("data-card-count")).toBe("4");
    expect(cards).toHaveLength(4);
    expect(cards.map((card) => card.getAttribute("href"))).toEqual(["/maintenance", "/warranties", "/hr", "/loyalty"]);
    expect(container.querySelector('a[href="/admin"], a[href="/attendance"]')).toBeNull();
    expect(grid.getAttribute("role")).toBe("group");
    expect(grid.getAttribute("aria-labelledby")).toBe("launcher-group-service");
    expect([...grid.children]).toEqual(cards);
    assertEqualSlotLayout();
    expect(mocks.resizeCallbacks).toHaveLength(0);

    await act(async () => {
      mocks.gridWidth = 358;
      window.dispatchEvent(new Event("resize"));
    });

    expect(launcherGrid()).toBe(grid);
    expect([...grid.children]).toEqual(cards);
    expect(categorySelect().value).toBe("service");
    expect(tileHrefs()).toEqual(["/maintenance", "/warranties", "/hr", "/loyalty"]);
  });

  it("keeps all six daily cards in DOM order with equal responsive CSS slots and no filler links", async () => {
    mocks.permissions = permissionState({ isAdmin: true });
    mocks.gridWidth = 358;
    await mountWorkspace();

    await chooseCategory("daily");
    const grid = launcherGrid();
    const cards = [...grid.querySelectorAll<HTMLElement>(".launcher-tile")];
    expect(grid?.getAttribute("data-card-count")).toBe("6");
    assertEqualSlotLayout();
    expect(cards).toHaveLength(6);
    expect([...grid!.children].every((child) => child.matches("a.launcher-tile"))).toBe(true);
    expect(grid.getAttribute("aria-labelledby")).toBe("launcher-group-daily");
    expect(cards.map((card) => card.getAttribute("href"))).toEqual(["/new-sale", "/sales", "/inventory", "/purchases", "/suppliers", "/delivery"]);

    await act(async () => {
      mocks.gridWidth = 1440;
      window.dispatchEvent(new Event("resize"));
    });

    expect(launcherGrid()).toBe(grid);
    expect([...grid.children]).toEqual(cards);
    expect(tileHrefs()).toEqual(["/new-sale", "/sales", "/inventory", "/purchases", "/suppliers", "/delivery"]);
    expect(mocks.setLocation).not.toHaveBeenCalled();
  });

  it("does not commit a React render or remount links on viewport resize, including across CSS breakpoints", async () => {
    mocks.permissions = permissionState({ isAdmin: true });
    const commits = vi.fn();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(createElement(WorkspaceLocaleProvider, null, createElement(React.Profiler, { id: "workspace", onRender: commits }, createElement(StoreAppLauncher))));
    });
    await chooseCategory("service");
    const grid = launcherGrid();
    const links = [...grid.children];
    const input = searchInput();
    await act(async () => input.focus());
    commits.mockClear();
    const bounds = vi.mocked(HTMLElement.prototype.getBoundingClientRect);
    bounds.mockClear();
    for (const width of [1001, 650, 358, 1200, 1440]) {
      await act(async () => {
        mocks.gridWidth = width;
        vi.stubGlobal("innerWidth", width);
        window.dispatchEvent(new Event("resize"));
      });
      expect(commits).not.toHaveBeenCalled();
      expect(launcherGrid()).toBe(grid);
      expect([...grid.children]).toEqual(links);
      expect(document.activeElement).toBe(input);
      expect(categorySelect().value).toBe("service");
    }
    expect(bounds).not.toHaveBeenCalled();
    expect(mocks.resizeCallbacks).toHaveLength(0);
    assertEqualSlotLayout();
  });

  it("switches the shared workspace locale while preserving permissions, rehydrates it, and restores document language and direction", async () => {
    sessionStorage.setItem("authDisplayName", "Rana");
    sessionStorage.setItem("authStoreName", "North Store");
    mocks.permissions = permissionState({ grants: ["newSale", "sales"] });
    const globalDir = document.documentElement.getAttribute("dir");
    const globalLang = document.documentElement.getAttribute("lang");
    await mountWorkspace(true);
    expect(document.documentElement.getAttribute("lang")).toBe("ar");
    expect(document.documentElement.getAttribute("dir")).toBe("rtl");

    const hrefsBefore = tileHrefs();
    const permissionCallsBefore = mocks.permissions.canView.mock.calls.length;
    const localeToggle = container.querySelector<HTMLSelectElement>('.pearl-topbar .pearl-locale-trigger select');
    expect(localeToggle).not.toBeNull();
    expect(container.querySelectorAll('.pearl-locale-trigger')).toHaveLength(1);
    expect(container.querySelector('.launcher-container .launcher-language-toggle')).toBeNull();
    expect(container.querySelector('.launcher-container [aria-label="التبديل إلى الإنجليزية"]')).toBeNull();
    expect(container.querySelectorAll('main')).toHaveLength(1);
    expect(container.querySelector('#milon-workspace-content .launcher-container')).not.toBeNull();
    await act(async () => {
      localeToggle!.value = "en";
      localeToggle!.dispatchEvent(new Event("change", { bubbles: true }));
    });

    const workspace = container.querySelector<HTMLElement>(".launcher-container");
    expect(workspace?.getAttribute("dir")).toBe("ltr");
    expect(workspace?.getAttribute("lang")).toBe("en");
    expect(container.textContent).toContain("Your workspace");
    expect([...container.querySelectorAll("footer.workspace-status-strip bdi")].map(element => element.textContent)).toEqual(["North Store", "Rana"]);
    expect(container.textContent).toContain("North Store");
    expect(searchInput().placeholder).toBe("Search applications...");
    expect(container.querySelector('a[href="/new-sale"] .launcher-tile-label')?.textContent).toBe("New sale");
    expect(container.querySelector('.pearl-locale-trigger select option[value="ar"]')?.textContent).toBe("العربية");
    expect(container.querySelector('.counter-shell')?.getAttribute('lang')).toBe('en');
    expect(container.querySelector('.counter-shell')?.getAttribute('dir')).toBe('ltr');
    expect(localStorage.getItem(WORKSPACE_LOCALE_KEY)).toBe("en");
    expect(localStorage.getItem("milon-permission-language")).toBe("en");
    expect(tileHrefs()).toEqual(hrefsBefore);
    expect(mocks.permissions.canView).toHaveBeenCalledTimes(permissionCallsBefore);
    expect(document.documentElement.getAttribute("dir")).toBe("ltr");
    expect(document.documentElement.getAttribute("lang")).toBe("en");
    await unmountWorkspace();
    expect(document.documentElement.getAttribute("dir")).toBe(globalDir);
    expect(document.documentElement.getAttribute("lang")).toBe(globalLang);
    await mountWorkspace(true);
    expect(container.querySelector("h1")?.textContent).toBe("Your workspace");
    expect(document.documentElement.getAttribute("dir")).toBe("ltr");
    expect(document.documentElement.getAttribute("lang")).toBe("en");
    expect(tileHrefs()).toEqual(hrefsBefore);
    await unmountWorkspace();
    expect(document.documentElement.getAttribute("dir")).toBe(globalDir);
    expect(document.documentElement.getAttribute("lang")).toBe(globalLang);
  });

  it("preserves the same mounted search draft and selected category through the single shell locale switch", async () => {
    const { loadSorani } = await import("@/lib/sorani");
    const { default: catalog } = await import("@/lib/sorani.messages.json");
    // Use the real partial catalog: primary group/app labels are defined, while
    // missing workspace/search copy deliberately keeps its Arabic fallback.
    expect(catalog["العمل اليومي"]).toBe("کاری ڕۆژانە");
    expect(catalog["القاصة"]).toBe("سندووقی پارە");
    const soraniCopy = (source: string) => (catalog as Record<string, string>)[source] ?? source;
    mocks.permissions = permissionState({ grants: ["sales", "cashRegister"] });
    sessionStorage.setItem("authToken", "synthetic-not-a-real-token");
    sessionStorage.setItem("authDisplayName", "المبيعات Rana 123");
    sessionStorage.setItem("authStoreName", "القاصة North Store 001");
    const businessDraft = JSON.stringify({ query: "cash", amount: "00123.45" });
    localStorage.setItem("synthetic-business-draft", businessDraft);
    localStorage.setItem(WORKSPACE_LOCALE_KEY, "ar");
    await mountWorkspace(true);
    expect(tileHrefs()).toEqual(["/sales", "/delivery", "/cash-register", "/attendance", "/support"]);
    expect([...categorySelect().options].map(option => option.value)).toEqual(["all", "daily", "finance", "service", "system"]);
    await chooseCategory("finance");
    await searchFor("cash");
    const input = searchInput();
    const select = categorySelect();
    const workspace = container.querySelector<HTMLElement>(".launcher-container")!;
    const shell = container.querySelector<HTMLElement>(".counter-shell")!;
    const main = container.querySelector<HTMLElement>("#milon-workspace-content")!;
    const cashTile = container.querySelector<HTMLAnchorElement>('a.launcher-tile[href="/cash-register"]')!;
    const footer = document.body.querySelector<HTMLElement>("footer.workspace-status-strip")!;
    const hrefsBefore = tileHrefs();
    expect(hrefsBefore).toEqual(["/cash-register"]);
    const callsBefore = mocks.permissions.canView.mock.calls.length;
    expect(callsBefore).toBeGreaterThan(0);
    const permissionsBefore = mocks.permissions;
    const grantsBefore = [...mocks.permissions.canView.mock.calls];
    const sessionBefore = { ...sessionStorage };
    const language = container.querySelector<HTMLSelectElement>('.pearl-topbar .pearl-locale-trigger select')!;
    expect(language).toBeInstanceOf(HTMLSelectElement);
    expect([...language.options].map(option => [option.value, option.textContent])).toEqual([
      ["ar", "العربية"], ["en", "English"], ["ckb", "کوردی (سۆرانی)"],
    ]);
    await act(async () => input.focus());
    expect(document.activeElement).toBe(input);
    expect(container.querySelectorAll('[role="option"]')).toHaveLength(1);
    expect(container.querySelector('[role="option"]')?.id).toBe("launcher-option-cash-register");

    const states = [
      { locale: "ar", dir: "rtl", group: "المالية والتحصيل", app: "القاصة", title: "مساحة العمل", search: "ابحث في" },
      { locale: "ckb", dir: "rtl", group: catalog["المالية والتحصيل"], app: catalog["القاصة"], title: soraniCopy("مساحة العمل"), search: soraniCopy("ابحث في") },
      { locale: "en", dir: "ltr", group: "Finance & collection", app: "Cash register", title: "Your workspace", search: "Search in" },
      { locale: "ar", dir: "rtl", group: "المالية والتحصيل", app: "القاصة", title: "مساحة العمل", search: "ابحث في" },
    ] as const;
    for (const [index, state] of states.entries()) {
      if (index > 0) {
        await act(async () => {
          // Native selection owns focus; a locale rerender must not remount the
          // launcher or steal focus back to its initial search autofocus.
          language.focus();
          language.value = state.locale;
          language.dispatchEvent(new Event("change", { bubbles: true }));
          if (state.locale === "ckb") await loadSorani();
        });
        expect(document.activeElement).toBe(language);
      }
      expect(container.querySelectorAll('.pearl-locale-trigger')).toHaveLength(1);
      expect(container.querySelector('.pearl-locale-trigger select')).toBe(language);
      expect(language.value).toBe(state.locale);
      expect(language.disabled).toBe(false);
      expect(language.getAttribute("aria-invalid")).toBeNull();
      expect(container.querySelector('.launcher-container .pearl-locale-trigger, .launcher-language-toggle')).toBeNull();
      expect(container.querySelectorAll("main")).toHaveLength(1);
      expect(container.querySelector("#milon-workspace-content")).toBe(main);
      expect(container.querySelector(".launcher-container")).toBe(workspace);
      expect(container.querySelector(".counter-shell")).toBe(shell);
      expect(document.body.querySelector("footer.workspace-status-strip")).toBe(footer);
      for (const element of [document.documentElement, shell, workspace, footer, language]) {
        expect(element.getAttribute("lang")).toBe(state.locale);
        expect(element.getAttribute("dir")).toBe(state.dir);
      }
      expect(workspace.querySelector("h1")?.textContent).toBe(state.title);
      expect([...workspace.querySelectorAll(".launcher-eyebrow bdi")].map(element => element.textContent)).toEqual(["القاصة North Store 001"]);
      expect([...footer.querySelectorAll("bdi")].map(element => element.textContent)).toEqual(["القاصة North Store 001", "المبيعات Rana 123"]);
      expect(searchInput()).toBe(input);
      expect(input.value).toBe("cash");
      expect(input.placeholder).toBe(`${state.search} ${state.group}...`);
      expect(categorySelect()).toBe(select);
      expect(select.value).toBe("finance");
      expect(select.selectedOptions[0]?.textContent).toBe(state.group);
      expect(select.disabled).toBe(false);
      expect(container.querySelectorAll("section[data-launcher-group]")).toHaveLength(1);
      expect(container.querySelector("section[data-launcher-group]")?.getAttribute("data-launcher-group")).toBe("finance");
      expect(container.querySelector("#launcher-group-finance")?.textContent).toBe(state.group);
      expect(container.querySelector("#launcher-group-finance .studio-quantity")?.getAttribute("data-count")).toBe("1");
      expect(container.querySelector("#launcher-group-finance .studio-quantity")?.getAttribute("aria-hidden")).toBe("true");
      expect(launcherGrid().getAttribute("data-card-count")).toBe("1");
      expect(tileHrefs()).toEqual(hrefsBefore);
      expect(container.querySelector('a.launcher-tile[href="/cash-register"]')).toBe(cashTile);
      expect(cashTile.getAttribute("aria-label")).toBe(state.app);
      expect(cashTile.querySelector(".launcher-tile-label")?.textContent).toBe(state.app);
      expect(container.querySelector('a[href="/admin"], a[href="/admin/audit-log"], a[href="/migrate"], a[href="/inventory"], a[href="/hr"]')).toBeNull();
      expect(container.querySelector("#launcher-option-admin, #launcher-option-inventory, #launcher-option-hr")).toBeNull();
      expect(mocks.permissions).toBe(permissionsBefore);
      expect(mocks.permissions.isAdmin).toBe(false);
      expect(mocks.permissions.canView).toHaveBeenCalledTimes(callsBefore);
      expect(mocks.permissions.canView.mock.calls).toEqual(grantsBefore);
      expect({ ...sessionStorage }).toEqual(sessionBefore);
      expect(localStorage.getItem("synthetic-business-draft")).toBe(businessDraft);
      expect(localStorage.getItem(WORKSPACE_LOCALE_KEY)).toBe(state.locale === "ckb" ? "ar" : state.locale);
      expect(localStorage.getItem("milon-permission-language")).toBe(state.locale === "ckb" ? "ar" : state.locale);
      expect(localStorage.getItem("milon-shared-locale")).toBe(state.locale === "ckb" ? "ckb" : null);
      expect(mocks.setLocation).not.toHaveBeenCalled();
      expect(mocks.fetch).not.toHaveBeenCalled();
      expect(mocks.logout).not.toHaveBeenCalled();
      expect(mocks.toggleTheme).not.toHaveBeenCalled();
      expect(mocks.setTemporaryTheme).not.toHaveBeenCalled();
      expect(mocks.restoreTheme).not.toHaveBeenCalled();
    }
  });

  it("focuses search with Ctrl+K and offers Arabic and English matches only from permitted apps", async () => {
    mocks.permissions = permissionState({ grants: ["sales", "inventory"] });
    await mountWorkspace();

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true, cancelable: true }));
    });
    expect(document.activeElement).toBe(searchInput());

    await searchFor("المبيعات");
    expect(container.querySelectorAll('[role="option"]')).toHaveLength(1);
    expect(container.querySelector("#launcher-option-sales")?.textContent).toContain("المبيعات");
    expect(container.querySelector("#launcher-option-admin")).toBeNull();

    await searchFor("inventory");
    expect(container.querySelectorAll('[role="option"]')).toHaveLength(1);
    expect(container.querySelector("#launcher-option-inventory")?.textContent).toContain("Inventory");
    expect(container.querySelector('[role="option"]')?.id).toBe("launcher-option-inventory");
    expect(container.querySelector("#launcher-option-admin")).toBeNull();
  });

  it("prefetches an existing native route on focus and hover, then resets an empty search without navigation", async () => {
    mocks.permissions = permissionState({ grants: ["sales"] });
    await mountWorkspace();

    const sales = container.querySelector<HTMLAnchorElement>('a.launcher-tile[href="/sales"]');
    if (!sales) throw new Error("لم يتم العثور على رابط المبيعات المصرح به");
    await act(async () => {
      sales.dispatchEvent(new Event("focusin", { bubbles: true }));
      sales.dispatchEvent(new Event("pointerover", { bubbles: true }));
    });
    expect(mocks.prefetchRoute).toHaveBeenCalledTimes(2);
    expect(mocks.prefetchRoute).toHaveBeenNthCalledWith(1, "/sales");
    expect(mocks.prefetchRoute).toHaveBeenNthCalledWith(2, "/sales");

    await searchFor("missing application");
    expect(container.querySelector(".launcher-empty")).not.toBeNull();
    const reset = container.querySelector<HTMLButtonElement>(".launcher-reset-button");
    expect(reset).not.toBeNull();
    await act(async () => reset?.click());

    expect(searchInput().value).toBe("");
    expect(container.querySelector(".launcher-empty")).toBeNull();
    expect(container.querySelector('a.launcher-tile[href="/sales"]')).toBeInstanceOf(HTMLAnchorElement);
    expect(mocks.setLocation).not.toHaveBeenCalled();
  });
});
