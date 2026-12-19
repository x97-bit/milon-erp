/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import postcss from "postcss";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Only private boundaries are mocked. The real grouped page, navigation catalog,
// discovery code, artwork and status strip run here. jsdom does not lay out CSS:
// parsed declarations prove the responsive track contract, not pixel geometry;
// DOM tests prove accessible order, filtering and actual React node identity.
const state = vi.hoisted(() => ({
  language: "en", loading: false, admin: true, allowed: null as Set<string> | null,
  navigate: vi.fn(), prefetch: vi.fn(), toggleTheme: vi.fn(), fetch: vi.fn(),
}));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({
  isAdmin: state.admin, isLoading: state.loading,
  canView: (permission: string) => !state.allowed || state.allowed.has(permission),
}) }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({
  locale: state.language, language: state.language, isRtl: state.language === "ar",
  text: (ar: string, en: string) => state.language === "ar" ? ar : en,
}) }));
vi.mock("@/contexts/ThemeContext", () => ({ useTheme: () => ({ theme: "light", toggleTheme: state.toggleTheme }) }));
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
import { workspaceLauncherGroups } from "@/config/workspaceLauncherGroups";
import { MILON_APP_ICONS_3D } from "@/lib/milonAppIcons3d";
import { LAUNCHER_IOS_ARTWORK } from "@/lib/launcherIosArtwork";

const read = (file: string) => readFileSync(resolve(import.meta.dirname, "../client/src", file), "utf8");
const css = postcss.parse(read("styles/pearl-01-workspace.css"));
const layoutCss = postcss.parse(read("styles/workspace-launcher-layout.css"));
const source = read("pages/StoreAppLauncher.tsx");
const compact = (value: string) => value.replace(/\s+/g, "");
function values(rule: postcss.Rule) {
  return Object.fromEntries(rule.nodes.filter((node): node is postcss.Declaration => node.type === "decl").map(node => [node.prop, node.value]));
}
function baseRule(selector: string) {
  const found: postcss.Rule[] = [];
  css.walkRules(rule => {
    if (compact(rule.selector) !== compact(selector)) return;
    for (let parent = rule.parent; parent; parent = parent.parent) {
      if (parent.type === "atrule" && !(parent.name === "media" && parent.params === "screen")) return;
    }
    found.push(rule);
  });
  expect(found, selector).toHaveLength(1);
  return found[0];
}
function ruleWithin(root: postcss.Container, selector: string) {
  const found: postcss.Rule[] = [];
  root.walkRules(rule => { if (compact(rule.selector) === compact(selector)) found.push(rule); });
  expect(found, selector).toHaveLength(1);
  return found[0];
}
const layoutScope = 'html body.milon-unified-screen.milon-counter-active .counter-launcher-page.launcher-page[data-counter-page="store-launcher"] .launcher-container[data-milon-page][data-workspace-launcher-layout="grouped"]';
function layoutMedia(params: string) {
  const found: postcss.AtRule[] = [];
  layoutCss.walkAtRules("media", rule => { if (compact(rule.params) === compact(params)) found.push(rule); });
  expect(found, params).toHaveLength(1);
  return found[0];
}
// Evaluate only the explicit screen/min-width/max-width column declarations in
// the parsed stylesheet, in source order. This is not jsdom computed layout.
function cssColumnContract(width: number) {
  let columns: string | undefined;
  layoutCss.walkRules(rule => {
    if (compact(rule.selector) !== compact(layoutScope)) return;
    for (let parent = rule.parent; parent; parent = parent.parent) {
      if (parent.type !== "atrule") continue;
      expect(parent.name).toBe("media");
      expect(compact(parent.params)).toMatch(/^screen(?:and\((?:min|max)-width:\d+px\))?$/);
      const bound = parent.params.match(/(min|max)-width:\s*(\d+)px/);
      if (bound && (bound[1] === "min" ? width < Number(bound[2]) : width > Number(bound[2]))) return;
    }
    columns = values(rule)["--workspace-launcher-columns"] ?? columns;
  });
  expect(columns).toBeDefined();
  return Number(columns);
}
const expectedGroups = [
  { id: "daily", title: "العمل اليومي", titleEn: "Daily work", hrefs: ["/new-sale", "/sales", "/inventory", "/purchases", "/suppliers", "/delivery"] },
  { id: "finance", title: "المالية والتحصيل", titleEn: "Finance & collection", hrefs: ["/cash-register", "/debts", "/installments", "/accounting", "/account-statements", "/journal"] },
  { id: "service", title: "الخدمة والفريق", titleEn: "Service & people", hrefs: ["/maintenance", "/warranties", "/attendance", "/hr", "/loyalty"] },
  { id: "system", title: "التحليل والإدارة", titleEn: "Insights & system", hrefs: ["/reports", "/settings", "/trash", "/support"] },
];
const dailyHrefs = expectedGroups[0].hrefs;
const financeHrefs = expectedGroups[1].hrefs;
const systemHrefs = expectedGroups[3].hrefs;
const ownerHrefs = expectedGroups.flatMap(group => group.hrefs).filter(href => href !== "/attendance");

let root: Root | undefined;
let container: HTMLDivElement | undefined;
let expectedPrefetch: string[];
let storageBefore: { local: Record<string, string>; session: Record<string, string> };
let storageWrites: ReturnType<typeof vi.spyOn>[];
let xhrSend: ReturnType<typeof vi.spyOn>;
let observers: Array<{ callback: ResizeObserverCallback; observe: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }>;
let media: { matches: boolean; media: string; addEventListener: ReturnType<typeof vi.fn>; removeEventListener: ReturnType<typeof vi.fn> };
let mediaListeners: Set<() => void>;
function snapshot() { return { local: { ...localStorage }, session: { ...sessionStorage } }; }
async function render() {
  if (!root) { container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container); }
  await act(async () => root?.render(createElement(StoreAppLauncher)));
}
async function unmount() { await act(async () => root?.unmount()); root = undefined; }
function grids() { return [...container!.querySelectorAll<HTMLDivElement>('.launcher-grid[role="group"]')]; }
function tiles() { return [...container!.querySelectorAll<HTMLAnchorElement>("a.launcher-tile")]; }
function hrefs() { return tiles().map(tile => tile.getAttribute("href")); }
function search() { return container!.querySelector<HTMLInputElement>("#app-launcher-search")!; }
function category() { return container!.querySelector<HTMLSelectElement>("#launcher-category")!; }
async function selectCategory(value: string) {
  expect([...category().options].map(option => option.value)).toContain(value);
  await act(async () => { category().value = value; category().dispatchEvent(new Event("change", { bubbles: true })); });
}
async function typeSearch(value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => { setter.call(search(), value); search().dispatchEvent(new Event("input", { bubbles: true })); });
}
async function resize(width: number) {
  await act(async () => {
    vi.stubGlobal("innerWidth", width);
    window.dispatchEvent(new Event("resize"));
    for (const observer of observers.filter(observer => observer.disconnect.mock.calls.length === 0)) {
      observer.callback([], observer as unknown as ResizeObserver);
    }
  });
}
async function changeReducedMotion(matches: boolean) {
  await act(async () => { media.matches = matches; mediaListeners.forEach(listener => listener()); });
}
function expectGroups(expectedHrefs: string[]) {
  expect(hrefs()).toEqual(expectedHrefs);
  expect(new Set(hrefs()).size).toBe(expectedHrefs.length);
  const sections = [...container!.querySelectorAll<HTMLElement>("section[data-launcher-group]")];
  const expected = expectedGroups.map(group => ({ ...group, hrefs: group.hrefs.filter(href => expectedHrefs.includes(href)) })).filter(group => group.hrefs.length);
  expect(sections.map(section => section.dataset.launcherGroup)).toEqual(expected.map(group => group.id));
  expect(grids()).toHaveLength(expected.length);
  expect(container!.querySelectorAll(".launcher-grid")).toHaveLength(expected.length);
  if (expected.length) expect(container!.querySelector("#launcher-apps-label")?.textContent).toBe(state.language === "ar" ? "تطبيقات المتجر" : "Store applications");
  sections.forEach((section, index) => {
    const group = expected[index];
    const labelId = `launcher-group-${group.id}`;
    expect(section.getAttribute("aria-labelledby")).toBe(labelId);
    const label = section.querySelector("h3")!;
    expect(label.id).toBe(labelId);
    expect(label.textContent).toBe(state.language === "ar" ? group.title : group.titleEn);
    const grid = grids()[index];
    expect(grid.parentElement).toBe(section);
    expect(grid.getAttribute("aria-labelledby")).toBe(labelId);
    expect(grid.dataset.cardCount).toBe(String(group.hrefs.length));
    const anchors = [...grid.querySelectorAll<HTMLAnchorElement>("a.launcher-tile")];
    expect(anchors.map(anchor => anchor.getAttribute("href"))).toEqual(group.hrefs);
    // Native anchors are direct children, with no fillers, wrappers, row
    // metadata or inline placement that could contradict CSS or reading order.
    expect([...grid.children]).toEqual(anchors);
    expect(grid.hasAttribute("data-grid-columns")).toBe(false);
    expect(grid.style.getPropertyValue("--launcher-columns")).toBe("");
  });
  for (const tile of tiles()) {
    expect(tile.getAttribute("aria-label")).toBe(tile.querySelector(".launcher-tile-label")!.textContent);
    expect(tile.hasAttribute("tabindex")).toBe(false);
    expect(tile.hasAttribute("data-row-columns")).toBe(false);
    for (const property of ["--launcher-float-duration", "--launcher-float-delay"]) {
      const value = tile.style.getPropertyValue(property);
      expect(value, property).toMatch(/^-?\d+(?:\.\d+)?ms$/);
      expect(Number.isFinite(Number.parseFloat(value))).toBe(true);
      if (property === "--launcher-float-duration") expect(Number.parseFloat(value)).toBeGreaterThan(0);
    }
    for (const property of ["--launcher-row-columns", "--launcher-motion-index", "width", "inline-size", "flex", "flex-basis", "order", "grid-column", "grid-column-start", "grid-column-end", "animation-delay", "transform"]) {
      expect(tile.style.getPropertyValue(property), `${tile.getAttribute("href")} ${property}`).toBe("");
    }
  }
  const selected = expectedGroups.find(group => group.id === category().value);
  const scope = selected ? state.language === "ar" ? selected.title : selected.titleEn : state.language === "ar" ? "كل التطبيقات المتاحة" : "All available applications";
  const prefix = search().value.trim() ? state.language === "ar" ? "نتائج البحث" : "Search results" : state.language === "ar" ? "التطبيقات المعروضة" : "Shown applications";
  const count = container!.querySelector(".launcher-result-count")!;
  expect(count.getAttribute("aria-live")).toBe("polite");
  expect(count.textContent).toBe(`${prefix}: ${expectedHrefs.length} · ${scope}`);
}
function expectOptions(ids = expectedGroups.map(group => group.id)) {
  expect(category().tagName).toBe("SELECT");
  expect(category().name).toBe("appLauncherCategory");
  expect([...category().options].map(option => [option.value, option.textContent])).toEqual([
    ["all", state.language === "ar" ? "كل الأقسام" : "All categories"],
    ...ids.map(id => { const group = expectedGroups.find(group => group.id === id)!; return [id, state.language === "ar" ? group.title : group.titleEn]; }),
  ]);
}
function expectSameNodes(anchors: HTMLAnchorElement[], images: Element[]) {
  const nextAnchors = tiles();
  const nextImages = [...container!.querySelectorAll(".launcher-3d-image")];
  expect(nextAnchors).toHaveLength(anchors.length);
  expect(nextImages).toHaveLength(images.length);
  anchors.forEach((anchor, index) => expect(nextAnchors[index]).toBe(anchor));
  images.forEach((image, index) => expect(nextImages[index]).toBe(image));
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // Guard against DB access in addition to the env-unset invocation and hooks.
  for (const key of Object.keys(process.env).filter(key => /^(?:DATABASE|DB|MYSQL|MARIADB)(?:_|$)/i.test(key))) vi.stubEnv(key, undefined);
  vi.clearAllMocks();
  state.language = "en"; state.loading = false; state.admin = true; state.allowed = null;
  vi.stubGlobal("innerWidth", 1440);
  container = undefined; expectedPrefetch = []; observers = []; mediaListeners = new Set();
  localStorage.clear(); sessionStorage.clear();
  localStorage.setItem("theme", "light"); localStorage.setItem("milon-workspace-locale", "en");
  sessionStorage.setItem("authDisplayName", "Synthetic User"); sessionStorage.setItem("authStoreName", "Synthetic Store");
  storageBefore = snapshot();
  storageWrites = [vi.spyOn(Storage.prototype, "setItem"), vi.spyOn(Storage.prototype, "removeItem"), vi.spyOn(Storage.prototype, "clear")];
  state.fetch.mockImplementation(() => { throw new Error("Unexpected network request in isolated alignment fixture"); });
  vi.stubGlobal("fetch", state.fetch);
  xhrSend = vi.spyOn(XMLHttpRequest.prototype, "send").mockImplementation(() => { throw new Error("Unexpected XHR in isolated alignment fixture"); });
  vi.stubGlobal("ResizeObserver", class {
    observe = vi.fn(); disconnect = vi.fn(); unobserve = vi.fn();
    constructor(public callback: ResizeObserverCallback) { observers.push(this); }
  });
  media = {
    matches: false, media: "(prefers-reduced-motion: reduce)",
    addEventListener: vi.fn((event: string, listener: () => void) => { expect(event).toBe("change"); mediaListeners.add(listener); }),
    removeEventListener: vi.fn((event: string, listener: () => void) => { expect(event).toBe("change"); mediaListeners.delete(listener); }),
  };
  vi.stubGlobal("matchMedia", vi.fn((query: string) => { expect(query).toBe(media.media); return media; }));
});
afterEach(async () => {
  try {
    await unmount();
    expect(snapshot()).toEqual(storageBefore);
    storageWrites.forEach(writer => expect(writer).not.toHaveBeenCalled());
    expect(state.fetch).not.toHaveBeenCalled(); expect(xhrSend).not.toHaveBeenCalled();
    expect(state.navigate).not.toHaveBeenCalled();
    expect(state.prefetch.mock.calls).toEqual(expectedPrefetch.map(href => [href]));
    expect(mediaListeners.size).toBe(0);
    observers.forEach(observer => expect(observer.disconnect).toHaveBeenCalledTimes(1));
  } finally {
    container?.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs();
    localStorage.clear(); sessionStorage.clear();
  }
});

describe("Workspace v12 launcher grouped-column alignment", () => {
  it("uses CSS-only equal slots at 7/4/3 columns, without per-row sizing, dense flow or physical positioning", () => {
    expect(source.indexOf('import "@/styles/workspace-launcher-layout.css"')).toBeGreaterThan(source.indexOf('import "@/styles/pearl-01-workspace.css"'));
    const base = layoutMedia("screen");
    expect(values(ruleWithin(base, layoutScope))).toMatchObject({ "--workspace-launcher-columns": "4", "max-inline-size": "1200px", "margin-inline": "auto" });
    const grid = ruleWithin(base, `${layoutScope} .launcher-grid`);
    expect(values(grid)).toMatchObject({ display: "grid", "grid-auto-flow": "row", "min-inline-size": "0", "inline-size": "100%", "max-inline-size": "100%", "gap": "12px var(--launcher-v2-gap, 16px)" });
    expect(compact(values(grid)["grid-template-columns"])).toBe("repeat(var(--workspace-launcher-columns),minmax(0,1fr))");
    const tile = ruleWithin(base, `${layoutScope} .launcher-grid > .launcher-tile`);
    expect(values(tile)["grid-column"]).toBe("auto");
    for (const [rule, property] of [[grid, "display"], [grid, "grid-template-columns"], [grid, "grid-auto-flow"], [tile, "grid-column"]] as const) {
      expect(rule.nodes.find(node => node.type === "decl" && node.prop === property)).toMatchObject({ important: true });
    }
    expect(values(ruleWithin(layoutMedia("screen and (min-width: 1200px)"), layoutScope))["--workspace-launcher-columns"]).toBe("7");
    expect(values(ruleWithin(layoutMedia("screen and (max-width: 650px)"), layoutScope))["--workspace-launcher-columns"]).toBe("3");
    for (const [width, columns] of [[1920, 7], [1601, 7], [1440, 7], [1200, 7], [1199, 4], [1024, 4], [768, 4], [651, 4], [650, 3], [390, 3], [358, 3]]) {
      expect(cssColumnContract(width), `parsed CSS contract at ${width}px`).toBe(columns);
    }
    layoutCss.walkDecls(declaration => {
      expect(declaration.prop).not.toMatch(/^(?:left|right|order|flex-wrap|flex-basis|grid-column-start|grid-area)$/);
      expect(declaration.value).not.toMatch(/--launcher-row-columns|\bdense\b/);
    });
    expect(source).not.toMatch(/launcherGrid|planLauncherGrid|ResizeObserver|data-row-columns|data-grid-columns|--launcher-columns|--launcher-row-columns|\.sort\s*\(|\.reverse\s*\(|gridAutoFlow/);
  });

  it("retains automatic parameterized CSS-only 5px image motion with hover pause and device reduction", () => {
    const image = values(baseRule(".counter-launcher-page .launcher-3d-image"));
    expect(image.animation).toBe("milon-launcher-icon-float var(--launcher-float-duration, 4s) ease-in-out infinite");
    expect(image["animation-delay"]).toBe("var(--launcher-float-delay, 0ms)");
    const frames: postcss.AtRule[] = [];
    css.walkAtRules("keyframes", rule => { if (rule.params === "milon-launcher-icon-float") frames.push(rule); });
    expect(frames).toHaveLength(1);
    const frameRules = frames[0].nodes!.filter((node): node is postcss.Rule => node.type === "rule");
    expect(frameRules.map(rule => [compact(rule.selector), compact(values(rule).transform)])).toEqual([["0%,100%", "translateY(0)"], ["50%", "translateY(-5px)"]]);
    expect(frameRules.every(rule => Object.keys(values(rule)).every(property => property === "transform"))).toBe(true);
    expect(values(ruleWithin(css, ".counter-launcher-page .launcher-tile:hover .launcher-3d-image"))["animation-play-state"]).toBe("paused");
    const reduced: postcss.AtRule[] = [];
    css.walkAtRules("media", rule => { if (compact(rule.params) === "(prefers-reduced-motion:reduce)") reduced.push(rule); });
    expect(reduced).toHaveLength(1);
    for (const [scope, imageSelector, wrapSelector] of [
      [css, '.counter-launcher-page .launcher-container[data-launcher-motion="off"] .launcher-3d-image', '.counter-launcher-page .launcher-container[data-launcher-motion="off"] .launcher-icon-wrap'],
      [reduced[0], ".counter-launcher-page .launcher-3d-image", ".counter-launcher-page .launcher-icon-wrap"],
    ] as const) {
      expect(values(ruleWithin(scope, imageSelector)).animation).toBe("none");
      expect(values(ruleWithin(scope, wrapSelector))).toMatchObject({ transform: "none", transition: "none" });
    }
    for (const sheet of [css, layoutCss]) sheet.walkDecls(declaration => {
      expect(declaration.prop).not.toMatch(/perspective/);
      expect(declaration.value).not.toMatch(/rotate(?:X|Y|Z)?\s*\(|perspective\s*\(|--launcher-(?:motion|stagger)/i);
    });
    expect(source).not.toMatch(/framer-motion|requestAnimationFrame|setInterval|setTimeout|animationDelay|--launcher-(?:motion|stagger)|rotate[XYZ]|perspective|useMutation|\btrpc\b|\bfetch\s*\(|(?:localStorage|sessionStorage)\.(?:setItem|removeItem|clear)/);
  });

  it("defines the exact four shared bilingual group orders and keeps toolbar controls in logical DOM order", async () => {
    expect(workspaceLauncherGroups).toEqual(expectedGroups);
    expect(new Set(workspaceLauncherGroups.flatMap(group => group.hrefs)).size).toBe(21);
    await render();
    expectGroups(ownerHrefs); expectOptions();
    expect(container!.querySelector(".launcher-container")!.getAttribute("data-workspace-launcher-layout")).toBe("grouped");
    expect([...container!.querySelector(".launcher-discovery")!.children].map(element => element.className)).toEqual(["launcher-search-area", "launcher-category-field"]);
    const focusOrder = [...container!.querySelectorAll("input, select, button, a")];
    const customize = container!.querySelector('button.studio-customize')!;
    expect(customize.textContent).toBe('Customize');
    expect(customize.getAttribute('aria-haspopup')).toBe('dialog');
    expect(customize.getAttribute('aria-expanded')).toBe('false');
    expect(focusOrder).toEqual([customize, search(), category(), ...tiles()]);
    expect(container!.querySelector(".launcher-motion-toggle")).toBeNull();
    expect(container!.querySelector('label[for="launcher-category"]')!.textContent).toBe("Filter applications by category");
    expect(category().disabled).toBe(false);
  });

  it("keeps all 20 owner links and exact artwork in four labelled groups across desktop/tablet/mobile resize", async () => {
    await render(); expectGroups(ownerHrefs);
    const anchors = tiles(); const images = [...container!.querySelectorAll(".launcher-3d-image")];
    const originalGrids = grids();
    expect(images).toHaveLength(20);
    anchors.forEach((tile, index) => {
      const image = tile.querySelector("img")!;
      const href = ownerHrefs[index];
      expect(image.getAttribute("src")).toBe(LAUNCHER_IOS_ARTWORK[href] ?? MILON_APP_ICONS_3D[href]);
      expect(image.classList.contains("launcher-ios-image")).toBe(Object.hasOwn(LAUNCHER_IOS_ARTWORK, href));
      expect(image.getAttribute("loading")).toBe(index < 6 ? "eager" : "lazy");
    });
    expect(hrefs()).not.toContain("/dashboard"); expect(hrefs()).not.toContain("/attendance");
    expect(hrefs().indexOf("/settings")).toBe(hrefs().indexOf("/reports") + 1);
    // Both grid and footer now use CSS flow; neither needs measurement.
    expect(observers).toHaveLength(0);
    const footer = container!.querySelector('footer.workspace-status-strip.studio-status')!;
    expect(footer).not.toBeNull();
    expect(footer.previousElementSibling).toBe(container!.querySelector('.launcher-container'));
    expect(footer.querySelector('time')?.getAttribute('datetime')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect([...footer.querySelectorAll('.workspace-status-field bdi')].map(field => field.textContent)).toEqual(['Synthetic Store', 'Synthetic User']);
    for (const width of [1920, 1440, 1200, 1199, 1024, 768, 651, 650, 390, 358, 1440]) {
      await resize(width); expectGroups(ownerHrefs); expectSameNodes(anchors, images);
      grids().forEach((grid, index) => expect(grid).toBe(originalGrids[index]));
      expect(container!.querySelector('.workspace-status-strip')).toBe(footer);
      expect(observers).toHaveLength(0);
    }
  });

  it("filters system to its exact four routes without stretching remainder slots or replacing nodes on resize", async () => {
    await resize(390); await render(); await selectCategory("system");
    expectGroups(systemHrefs); expectOptions();
    expect(search().placeholder).toBe("Search in Insights & system...");
    const anchors = tiles(); const images = [...container!.querySelectorAll(".launcher-3d-image")];
    for (const [width, columns] of [[390, 3], [768, 4], [1440, 7], [390, 3]]) {
      expect(cssColumnContract(width)).toBe(columns);
      await resize(width); expectGroups(systemHrefs); expectSameNodes(anchors, images);
    }
  });

  it("keeps six daily routes on the same fixed CSS tracks as every group, including the 650px boundary", async () => {
    await resize(650); await render(); await selectCategory("daily");
    expectGroups(dailyHrefs);
    const anchors = tiles(); const images = [...container!.querySelectorAll(".launcher-3d-image")];
    for (const [width, columns] of [[650, 3], [651, 4], [1000, 4], [1200, 7], [650, 3]]) {
      expect(cssColumnContract(width)).toBe(columns);
      await resize(width); expectGroups(dailyHrefs); expectSameNodes(anchors, images);
    }
  });

  it("needs no resize observer or fallback with a flow-positioned footer and cleans up its live status listeners exactly", async () => {
    vi.stubGlobal("ResizeObserver", undefined);
    const add = vi.spyOn(window, "addEventListener"); const remove = vi.spyOn(window, "removeEventListener");
    const addDocument = vi.spyOn(document, 'addEventListener'); const removeDocument = vi.spyOn(document, 'removeEventListener');
    const network = vi.spyOn(navigator, 'onLine', 'get'); network.mockReturnValue(true);
    await render(); await selectCategory("finance");
    expectGroups(financeHrefs);
    const anchors = tiles(); const images = [...container!.querySelectorAll(".launcher-3d-image")];
    await resize(390); expectGroups(financeHrefs); expectSameNodes(anchors, images);
    const registrations = add.mock.calls.filter(call => call[0] === "resize");
    expect(registrations).toHaveLength(0);
    expect(source).not.toMatch(/addEventListener\(["']resize["']/);
    const footerSource = read('components/launcher/WorkspaceStatusStrip.tsx');
    expect(footerSource).not.toMatch(/ResizeObserver|getBoundingClientRect|addEventListener\(["']resize["']/);
    // Parsed CSS proves flow/no-overlap intent; jsdom does not prove pixels.
    const studio = postcss.parse(read('styles/graphite/studio.css'));
    const footerRule = ruleWithin(studio, '.launcher-shell footer.studio-status');
    expect(values(footerRule)).toMatchObject({ position: 'static', inset: 'auto', display: 'flex', 'margin-top': 'auto', 'z-index': 'auto' });
    expect(values(footerRule).padding).toContain('env(safe-area-inset-bottom)');
    expect(footerRule.nodes.find(node => node.type === 'decl' && node.prop === 'position')).toMatchObject({ important: true });
    expect(read('main.tsx')).toContain('import "./styles/graphite/studio.css"');
    const status = container!.querySelector('[data-workspace-network]')!;
    expect(status.getAttribute('role')).toBe('status'); expect(status.getAttribute('aria-live')).toBe('polite');
    expect(status.getAttribute('data-workspace-network')).toBe('online'); expect(status.textContent).toBe('Online');
    await act(async () => { network.mockReturnValue(false); window.dispatchEvent(new Event('offline')); });
    expect(status.getAttribute('data-workspace-network')).toBe('offline'); expect(status.textContent).toBe('Offline');
    await act(async () => { network.mockReturnValue(true); window.dispatchEvent(new Event('online')); });
    expect(status.getAttribute('data-workspace-network')).toBe('online'); expect(status.textContent).toBe('Online');
    const connectivity = add.mock.calls.filter(call => call[0] === 'online' || call[0] === 'offline');
    expect(connectivity.map(call => call[0])).toEqual(['online', 'offline']);
    const visibility = addDocument.mock.calls.filter(call => call[0] === 'visibilitychange');
    expect(visibility).toHaveLength(1);
    await unmount();
    for (const [event, listener] of connectivity) expect(remove.mock.calls.filter(call => call[0] === event && call[1] === listener)).toHaveLength(1);
    expect(removeDocument.mock.calls.filter(call => call[0] === 'visibilitychange' && call[1] === visibility[0][1])).toHaveLength(1);
    expect(remove.mock.calls.filter(call => call[0] === 'resize')).toHaveLength(0);
    expect(observers).toHaveLength(0);
  });

  it("scopes bilingual search, ranked suggestions and exact live counts to the selected native group", async () => {
    await render(); await selectCategory("daily"); expectOptions();
    expect(category().value).toBe("daily"); expect(search().placeholder).toBe("Search in Daily work...");
    expect(container!.querySelector('label[for="app-launcher-search"]')!.textContent).toBe("Search in Daily work");
    expect(container!.querySelector("#launcher-search-scope")!.textContent).toBe("Search scope: Daily work");
    await typeSearch("sale"); expectGroups(["/new-sale", "/sales"]);
    expect([...container!.querySelectorAll('[role="option"]')].map(option => option.id)).toEqual(["launcher-option-sales", "launcher-option-new-sale"]);
    expect([...container!.querySelectorAll(".launcher-suggestion-category")].map(option => option.textContent)).toEqual(["Daily work", "Daily work"]);
    await act(async () => search().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
    expect(search().getAttribute("aria-activedescendant")).toBe("launcher-option-sales");
    expect(container!.querySelector('#launcher-option-sales')!.getAttribute("aria-selected")).toBe("true");
    await typeSearch("cash"); expectGroups([]);
    expect(container!.querySelector("#launcher-suggestions")).toBeNull();
    expect(search().getAttribute("aria-expanded")).toBe("false");
    expect(search().hasAttribute("aria-activedescendant")).toBe(false);
    await act(async () => container!.querySelector<HTMLButtonElement>(".launcher-search-clear")!.click());
    expect(category().value).toBe("daily"); expect(search().value).toBe(""); expectGroups(dailyHrefs);
    await selectCategory("service"); await typeSearch("ضمان"); expectGroups(["/warranties"]);
    expect(search().getAttribute("role")).toBe("combobox");
    expect(search().getAttribute("aria-expanded")).toBe("true");
    expect(search().getAttribute("aria-controls")).toBe("launcher-suggestions");
    expect([...container!.querySelectorAll('[role="option"]')].map(option => option.id)).toEqual(["launcher-option-warranties"]);
    expect(container!.querySelector(".launcher-suggestion-category")!.textContent).toBe("Service & people");
  });

  it.each([false, true])("keeps keyboard search scoped and focused with reduced motion %s and no pause control", async (reduced) => {
    await changeReducedMotion(reduced); await render(); await selectCategory("daily");
    await act(async () => search().focus());
    await typeSearch("sale");
    expectGroups(["/new-sale", "/sales"]);
    expect(container!.querySelector(".launcher-motion-toggle")).toBeNull();
    expect(container!.querySelector(".launcher-container")!.getAttribute("data-launcher-motion")).toBe(reduced ? "off" : "on");
    for (const [key, active] of [["ArrowDown", "sales"], ["ArrowDown", "new-sale"], ["ArrowDown", "sales"], ["ArrowUp", "new-sale"]]) {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
      await act(async () => search().dispatchEvent(event));
      expect(event.defaultPrevented).toBe(true);
      expect(search().getAttribute("aria-activedescendant")).toBe(`launcher-option-${active}`);
      expect(container!.querySelector(`#launcher-option-${active}`)!.getAttribute("aria-selected")).toBe("true");
      expect(document.activeElement).toBe(search());
    }
    const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    await act(async () => search().dispatchEvent(escape));
    expect(escape.defaultPrevented).toBe(true);
    expect(search().value).toBe(""); expect(category().value).toBe("daily");
    expect(search().hasAttribute("aria-activedescendant")).toBe(false);
    expectGroups(dailyHrefs); expect(document.activeElement).toBe(search());
    expect(state.navigate).not.toHaveBeenCalled();
  });

  it("filters before groups/search, retains loading drafts, and falls back after whole-group revocation without bypassing grants", async () => {
    state.admin = false; state.allowed = new Set(["sales", "cashRegister", "users"]);
    await render();
    expectGroups(["/sales", "/delivery", "/cash-register", "/attendance", "/support"]); expectOptions();
    expect(container!.querySelector('a[href="/admin"], a[href="/dashboard"]')).toBeNull();
    await selectCategory("daily"); await typeSearch("cash"); expectGroups([]);
    const input = search(); const select = category();
    state.loading = true; await render();
    expect(search()).toBe(input); expect(input.value).toBe("cash");
    expect(category()).toBe(select); expect(category().disabled).toBe(true); expectOptions([]);
    expect(grids()).toHaveLength(0); expect(tiles()).toHaveLength(0);
    expect(container!.querySelector("#launcher-suggestions")).toBeNull();
    expect(container!.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(container!.querySelectorAll(".launcher-skeleton")).toHaveLength(21);
    expect([...container!.querySelectorAll('.workspace-launcher-loading-grid')]
      .map(grid => grid.querySelectorAll('.launcher-skeleton').length)).toEqual([6, 6, 5, 4]);
    expect(container!.querySelector('.workspace-launcher-groups[aria-hidden="true"]')).not.toBeNull();
    state.allowed = new Set(["cashRegister", "users"]); state.loading = false; await render();
    expect(category().value).toBe("all"); expect(category().disabled).toBe(false);
    expectOptions(["finance", "service", "system"]);
    expect(search()).toBe(input); expect(input.value).toBe("cash"); expectGroups(["/cash-register"]);
    expect(container!.querySelector('a[href="/sales"], a[href="/delivery"], a[href="/admin"], #launcher-option-sales, #launcher-option-delivery, #launcher-option-admin')).toBeNull();
    await typeSearch("staff accounts"); expectGroups([]); expect(container!.querySelector("#launcher-suggestions")).toBeNull();
    await typeSearch(""); expectGroups(["/cash-register", "/attendance", "/support"]);
    // Removed sales grants must not survive in keyboard shortcut lookup either.
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "2", ctrlKey: true, bubbles: true })));
    expect(state.navigate).not.toHaveBeenCalled();
    // Admin status is not a permission bypass; employee-only attendance is gone.
    state.admin = true; state.allowed = new Set(); await render();
    expectGroups(["/support"]); expectOptions(["system"]);
    expect(container!.querySelector('[data-launcher-group="daily"], [data-launcher-group="finance"], [data-launcher-group="service"]')).toBeNull();
  });

  it("retains automatic device reduction and bilingual group/link labels across resize without replacing nodes", async () => {
    await render();
    const anchors = tiles(); const images = [...container!.querySelectorAll(".launcher-3d-image")];
    expect(container!.querySelector(".launcher-motion-toggle")).toBeNull();
    const launcher = container!.querySelector(".launcher-container")!;
    expect(launcher.getAttribute("data-launcher-motion")).toBe("on");
    await resize(390); expectGroups(ownerHrefs);
    await changeReducedMotion(true);
    expect(launcher.getAttribute("data-launcher-motion")).toBe("off");
    await changeReducedMotion(false);
    expect(launcher.getAttribute("data-launcher-motion")).toBe("on");
    state.language = "ar"; await render(); expectGroups(ownerHrefs); expectOptions();
    expect(launcher.getAttribute("dir")).toBe("rtl"); expect(launcher.getAttribute("lang")).toBe("ar");
    expect(container!.querySelector(".launcher-motion-toggle")).toBeNull();
    expect(anchors[0].getAttribute("aria-label")).toBe("بيع جديد");
    expect(launcher.getAttribute("data-launcher-motion")).toBe("on");
    await changeReducedMotion(true); expect(launcher.getAttribute("data-launcher-motion")).toBe("off");
    await changeReducedMotion(false); expect(launcher.getAttribute("data-launcher-motion")).toBe("on");
    expectSameNodes(anchors, images);
    await selectCategory("system"); expectGroups(systemHrefs);
    const groupAnchors = tiles(); const groupImages = [...container!.querySelectorAll(".launcher-3d-image")];
    for (const width of [768, 1440, 390]) {
      await resize(width); expectGroups(systemHrefs); expectSameNodes(groupAnchors, groupImages);
    }
  });

  it("prefetches only via existing native-link focus/hover handlers and never due to mount, resize, category, or motion", async () => {
    await render(); await resize(390); await selectCategory("daily");
    expect(state.prefetch).not.toHaveBeenCalled();
    const newSale = tiles()[0];
    expectedPrefetch = ["/new-sale", "/new-sale"];
    await act(async () => newSale.focus());
    await act(async () => newSale.dispatchEvent(new MouseEvent("pointerover", { bubbles: true })));
    expect(state.prefetch.mock.calls).toEqual(expectedPrefetch.map(href => [href]));
    await resize(1440); expect(tiles()[0]).toBe(newSale); expect(document.activeElement).toBe(newSale);
    await changeReducedMotion(true);
    await changeReducedMotion(false);
    expect(tiles()[0]).toBe(newSale); expect(document.activeElement).toBe(newSale);
    expect(source).toMatch(/onTouchStart=\{\(\) => prefetchRoute\(item\.href\)\}/);
  });
});
