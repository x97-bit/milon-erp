/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  language: "en",
  loading: false,
  admin: true,
  allowed: null as Set<string> | null,
  navigate: vi.fn(),
  prefetch: vi.fn(),
  toggleTheme: vi.fn(),
}));
vi.mock("@/hooks/usePermissions", () => ({
  usePermissions: () => ({
    isAdmin: state.admin,
    isLoading: state.loading,
    canView: (permission: string) => !state.allowed || state.allowed.has(permission),
  }),
}));
vi.mock("@/contexts/WorkspaceLocale", () => ({
  useWorkspaceLanguage: () => ({
    language: state.language,
    isRtl: state.language === "ar",
    text: (ar: string, en: string) => state.language === "ar" ? ar : en,
  }),
}));
vi.mock("@/contexts/ThemeContext", () => ({
  useTheme: () => ({ theme: "light", toggleTheme: state.toggleTheme }),
}));
vi.mock("wouter", () => ({
  useLocation: () => ["/dashboard", state.navigate],
  Link: ({ children, ...props }: any) => createElement("a", props, children),
}));
vi.mock("@/lib/lazyRoute", () => ({ prefetchRoute: state.prefetch }));
vi.mock("@/components/TrialBanner", () => ({ TrialBanner: () => null }));
vi.mock("@/components/counter/CounterPage", () => ({
  CounterPage: ({ children, className }: any) => createElement("div", { className }, children),
}));
import StoreAppLauncher from "@/pages/StoreAppLauncher";
import { getMilonAppHue } from "@/lib/milonAppHues";
import { MILON_APP_ICONS_3D } from "@/lib/milonAppIcons3d";
import { LAUNCHER_IOS_ARTWORK } from "@/lib/launcherIosArtwork";

// Independent expected logical reading/Tab order from the layout requirements.
const expectedGroups = [
  { id: "daily", en: "Daily work", ar: "العمل اليومي", hrefs: ["/new-sale", "/sales", "/inventory", "/purchases", "/suppliers", "/delivery"] },
  { id: "finance", en: "Finance & collection", ar: "المالية والتحصيل", hrefs: ["/cash-register", "/debts", "/installments", "/accounting", "/account-statements", "/journal"] },
  { id: "service", en: "Service & people", ar: "الخدمة والفريق", hrefs: ["/maintenance", "/warranties", "/hr", "/loyalty"] },
  { id: "system", en: "Insights & system", ar: "التحليل والإدارة", hrefs: ["/reports", "/settings", "/trash", "/support"] },
];

let root: Root | undefined;
let container: HTMLDivElement;
async function render() {
  if (!root) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  }
  await act(async () => root?.render(createElement(StoreAppLauncher)));
}
function search() { return container.querySelector<HTMLInputElement>("#app-launcher-search")!; }
function categorySelect() { return container.querySelector<HTMLSelectElement>("#launcher-category")!; }
async function selectCategory(value: string) {
  await act(async () => {
    categorySelect().value = value;
    categorySelect().dispatchEvent(new Event("change", { bubbles: true }));
  });
}
async function typeSearch(value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setter?.call(search(), value);
    search().dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function clickText(label: string) {
  const button = [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.includes(label));
  expect(button).toBeDefined();
  await act(async () => button?.click());
}
async function key(key: string, ctrlKey = false) {
  await act(async () => search().dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey, bubbles: true })));
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  state.language = "en";
  state.loading = false;
  state.admin = true;
  state.allowed = null;
  vi.clearAllMocks();
  sessionStorage.clear();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  container?.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Workspace v8 StoreAppLauncher owned presentation", () => {
  it("uses exact catalog icons and fallback route hues with one locale-first native link name and no extra main landmark", async () => {
    await render();
    expect(container.querySelector('[data-milon-page="StoreAppLauncher"]')).not.toBeNull();
    expect(container.querySelector("main")).toBeNull();
    const tiles = [...container.querySelectorAll<HTMLAnchorElement>(".launcher-tile")];
    expect(tiles).toHaveLength(20);
    expect(tiles.map(tile => tile.getAttribute("href"))).toEqual(expectedGroups.flatMap(group => group.hrefs));
    expect(tiles.map(tile => tile.getAttribute("href"))).not.toContain("/attendance");
    expect(tiles.findIndex(tile => tile.getAttribute("href") === "/stats")).toBe(-1);
    expect(tiles.findIndex(tile => tile.getAttribute("href") === "/reports")).toBeGreaterThan(-1);
    expect(tiles.findIndex(tile => tile.getAttribute("href") === "/reports")).toBeLessThan(tiles.findIndex(tile => tile.getAttribute("href") === "/settings"));
    for (const [index, tile] of tiles.entries()) {
      const image = tile.querySelector<HTMLImageElement>("img.launcher-3d-image")!;
      expect(tile).toBeInstanceOf(HTMLAnchorElement);
      expect(image).not.toBeNull();
      const href = tile.getAttribute("href")!;
      expect(image.getAttribute("src")).toBe(LAUNCHER_IOS_ARTWORK[href] ?? MILON_APP_ICONS_3D[href]);
      expect(image.classList.contains("launcher-ios-image")).toBe(Object.hasOwn(LAUNCHER_IOS_ARTWORK, href));
      expect(image.getAttribute("loading")).toBe(index < 6 ? "eager" : "lazy");
      expect(image.getAttribute("width")).toBe("160"); expect(image.getAttribute("height")).toBe("160");
      expect(image.getAttribute("decoding")).toBe("async");
      expect(image.getAttribute("alt")).toBe(""); expect(image.getAttribute("aria-hidden")).toBe("true");
      expect(tile.querySelector("svg, .launcher-tile-arrow, button, a, [role=button], [tabindex]")).toBeNull();
      expect(tile.style.getPropertyValue("--launcher-app-hue")).toBe(getMilonAppHue(tile.getAttribute("href")!));
      expect(tile.getAttribute("aria-label")).toBe(tile.querySelector(".launcher-tile-label")?.textContent);
      expect(tile.querySelector(".launcher-tile-en")).toBeNull();
      expect(tile.tabIndex).toBe(0);
      expect(tile.querySelectorAll(".launcher-tile-label")).toHaveLength(1);
    }
    expect(container.querySelectorAll(".launcher-grid")).toHaveLength(4);
    expect(container.querySelectorAll("select")).toHaveLength(1);
    expect(container.querySelector('label[for="launcher-category"]')).not.toBeNull();
    expect([...categorySelect().options].map(option => [option.value, option.textContent])).toEqual([
      ["all", "All categories"], ...expectedGroups.map(group => [group.id, group.en]),
    ]);
    const groups = [...container.querySelectorAll<HTMLElement>("section[data-launcher-group]")];
    expect(groups.map(group => group.dataset.launcherGroup)).toEqual(expectedGroups.map(group => group.id));
    for (const [index, group] of groups.entries()) {
      const expected = expectedGroups[index];
      expect(group.getAttribute("aria-labelledby")).toBe(`launcher-group-${expected.id}`);
      expect(group.querySelector("h3")?.id).toBe(`launcher-group-${expected.id}`);
      expect(group.querySelector("h3")?.textContent).toBe(expected.en);
      expect(group.querySelector(".launcher-grid")?.getAttribute("aria-labelledby")).toBe(`launcher-group-${expected.id}`);
      expect(group.querySelector(".launcher-grid")?.getAttribute("data-card-count")).toBe(String(expected.hrefs.length));
      expect([...group.querySelectorAll<HTMLAnchorElement>("a.launcher-tile")].map(tile => tile.getAttribute("href"))).toEqual(expected.hrefs);
    }
    expect(container.querySelector("#launcher-apps-label")?.textContent).toBe("Store applications");
    expect(tiles[0].classList.contains("counter-action-primary")).toBe(false);
    await act(async () => tiles[0].focus());
    expect(state.prefetch).toHaveBeenCalledWith("/new-sale");
    await act(async () => tiles[0].querySelector("img")!.dispatchEvent(new Event("error")));
    const fallback = tiles[0].querySelector<SVGElement>(".launcher-icon-fallback")!;
    const expected = document.createElement("span"); expected.style.color = getMilonAppHue("/new-sale");
    expect(fallback.style.color).toBe(expected.style.color);
    expect(tiles[0].querySelector("img")).toBeNull();
    expect(fallback.getAttribute("aria-hidden")).toBe("true");
    expect(container.querySelector('a[href="/new-sale"]')).toBe(tiles[0]);
    state.language = "ar";
    await render();
    expect(tiles[0].getAttribute("aria-label")).toBe("بيع جديد");
    expect(tiles[0].querySelector(".launcher-tile-en")).toBeNull();
    expect(groups.map(group => group.querySelector("h3")?.textContent)).toEqual(expectedGroups.map(group => group.ar));
    expect([...categorySelect().options].map(option => option.textContent)).toEqual(["كل الأقسام", ...expectedGroups.map(group => group.ar)]);
    expect(container.querySelector(".launcher-container")?.getAttribute("dir")).toBe("rtl");
    expect(container.querySelector(".launcher-language-toggle")).toBeNull();
  });

  it("clears only the search draft within the selected category and keeps that draft while permissions are awaited", async () => {
    await render();
    await selectCategory("finance");
    expect(search().placeholder).toBe("Search in Finance & collection...");
    await typeSearch("SYNTHETIC-NO-MATCH");
    expect(container.textContent).toContain("Search results: 0 · Finance & collection");
    expect(container.textContent).toContain("No matching applications");
    const input = search();
    state.loading = true;
    await render();
    expect(search()).toBe(input);
    expect(search().value).toBe("SYNTHETIC-NO-MATCH");
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    await key("1", true);
    expect(state.navigate).not.toHaveBeenCalled();
    state.loading = false;
    await render();
    expect(search().placeholder).toBe("Search in Finance & collection...");
    await clickText("Clear search, keep category");
    expect(search().value).toBe("");
    expect(document.activeElement).toBe(search());
    expect(categorySelect().value).toBe("finance");
    expect(categorySelect().selectedOptions[0].textContent).toBe("Finance & collection");
    expect([...container.querySelectorAll<HTMLAnchorElement>(".launcher-tile")].map(tile => tile.getAttribute("href"))).toEqual(expectedGroups[1].hrefs);
    expect(container.querySelectorAll("section[data-launcher-group]")).toHaveLength(1);
    expect(container.querySelector("h3")?.textContent).toBe("Finance & collection");
    await typeSearch("SYNTHETIC-NO-MATCH");
    await clickText("Show all applications");
    expect(search().value).toBe("");
    expect(categorySelect().value).toBe("all");
    expect(container.querySelectorAll(".launcher-tile")).toHaveLength(20);
  });

  it("returns a revoked category to All only after hydration, keeps the search draft and exposes no stale option or forbidden link", async () => {
    // An admin has no employee-only Attendance extra; revoking Cash register
    // empties Finance completely while Settings and Support remain available.
    state.allowed = new Set(["settings", "cashRegister"]);
    await render();
    await selectCategory("finance");
    expect(search().placeholder).toBe("Search in Finance & collection...");
    await typeSearch("settings");
    const input = search();
    state.loading = true;
    await render();
    expect(categorySelect().disabled).toBe(true);
    expect([...categorySelect().options].map(option => option.value)).toEqual(["all"]);
    expect(container.querySelectorAll("a.launcher-tile, section[data-launcher-group]")).toHaveLength(0);
    expect(container.querySelector('[role="status"].launcher-loading')?.textContent).toContain("Loading available applications");
    expect(search()).toBe(input);
    expect(input.value).toBe("settings");
    state.loading = false;
    state.allowed = new Set(["settings"]);
    await render();
    expect(categorySelect().disabled).toBe(false);
    expect(categorySelect().value).toBe("all");
    expect([...categorySelect().options].map(option => [option.value, option.textContent])).toEqual([["all", "All categories"], ["system", "Insights & system"]]);
    expect([...container.querySelectorAll("section[data-launcher-group]")].map(group => group.getAttribute("data-launcher-group"))).toEqual(["system"]);
    expect(container.querySelector("h3")?.textContent).toBe("Insights & system");
    expect(search()).toBe(input);
    expect(input.value).toBe("settings");
    expect(input.placeholder).toBe("Search applications...");
    expect([...container.querySelectorAll<HTMLAnchorElement>(".launcher-tile")].map(tile => tile.getAttribute("href"))).toEqual(["/settings"]);
    expect(container.querySelector('a[href="/cash-register"], #launcher-option-cash-register')).toBeNull();
    expect(state.navigate).not.toHaveBeenCalled();
  });

  it("scrolls the active suggestion only inside its list and retains Enter's original destination", async () => {
    await render();
    await typeSearch("a");
    const list = container.querySelector<HTMLDivElement>("#launcher-suggestions")!;
    const options = [...list.querySelectorAll<HTMLButtonElement>('[role="option"]')];
    expect(options.length).toBeGreaterThan(0);
    Object.defineProperty(list, "clientHeight", { configurable: true, value: 100 });
    vi.spyOn(list, "getBoundingClientRect").mockReturnValue({ top: 0, bottom: 100 } as DOMRect);
    vi.spyOn(options[0], "getBoundingClientRect").mockReturnValue({ top: 110, bottom: 160 } as DOMRect);
    await key("ArrowDown");
    expect(list.scrollTop).toBe(60);
    expect(search().getAttribute("aria-activedescendant")).toBe(options[0].id);
    expect(options[0].getAttribute("aria-label")).toBe(options[0].querySelector("strong")?.textContent);
    expect(options[0].querySelector("small")?.getAttribute("lang")).toBe("ar");
    const target = `/${options[0].id.replace("launcher-option-", "")}`;
    await key("Enter");
    expect(state.navigate).toHaveBeenCalledWith(target);
  });

  it("keeps autofocus, Ctrl K, Escape and permission-bound numeric shortcuts across grouped filters", async () => {
    await render();
    expect(document.activeElement).toBe(search());
    await selectCategory("system");
    await act(async () => categorySelect().focus());
    await key("k", true);
    expect(document.activeElement).toBe(search());
    await typeSearch("settings");
    await key("Escape");
    expect(search().value).toBe("");
    expect(categorySelect().value).toBe("system");
    await key("1", true);
    expect(state.navigate).toHaveBeenCalledTimes(1);
    expect(state.navigate).toHaveBeenCalledWith("/new-sale");
    state.navigate.mockClear();
    state.allowed = new Set(["settings"]);
    await render();
    await key("1", true);
    expect(state.navigate).not.toHaveBeenCalled();
  });

  it("keeps permission filtering before discovery and leaves subscription query/message/destination unchanged", async () => {
    state.admin = false;
    state.allowed = new Set(["sales"]);
    await render();
    const hrefs = [...container.querySelectorAll<HTMLAnchorElement>(".launcher-tile")].map(tile => tile.getAttribute("href"));
    expect(hrefs).toEqual(["/sales", "/delivery", "/attendance", "/support"]);
    await typeSearch("account");
    expect(container.querySelector("#launcher-suggestions")).toBeNull();
    expect(container.querySelectorAll(".launcher-tile")).toHaveLength(0);
    expect(state.navigate).not.toHaveBeenCalled();
    const trialSource = readFileSync(resolve(process.cwd(), "client/src/components/TrialBanner.tsx"), "utf8");
    expect(trialSource).toContain('const kurdish = useDisplayLocale() === "ckb"');
    expect(trialSource).toContain('getOfficialMilonContact("trial-active", kurdish ? "ckb" : locale)');
    const { getOfficialMilonContact } = await import("@/lib/officialMilonContact");
    const { loadSorani } = await import("@/lib/sorani");
    await loadSorani();
    for (const locale of ["ar", "en", "ckb"] as const) {
      const contact = getOfficialMilonContact("trial-active", locale);
      if (locale === "ckb") expect(contact.message).not.toBe(getOfficialMilonContact("trial-active", "ar").message);
      const target = new URL(contact.href);
      expect(target.origin + target.pathname).toBe("https://wa.me/9647818853753");
      expect(target.searchParams.get("text")).toBe(contact.message);
    }
    expect(trialSource).toContain('trpc.users.trialStatus.useQuery(undefined, { enabled, staleTime: 5 * 60 * 1000, refetchInterval: 30 * 60 * 1000, retry: false })');
    expect(trialSource).toContain('target="_blank" rel="noopener noreferrer"');
    expect(trialSource).toContain("Subscribe now — opens WhatsApp in a new window");
  });
});
