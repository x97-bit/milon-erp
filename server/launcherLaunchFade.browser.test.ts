/* @vitest-environment jsdom */
/**
 * Offline React integration: real App/router/launcher/layout/ProtectedRoute and
 * motion implementation. Only remote queries, private chrome and destination
 * page bodies are synthetic. Never replace the production route guards.
 * JSDOM cannot paint WAAPI: record actual Element.animate calls and cleanup,
 * while asserting real navigation, fallback, readiness and chrome DOM behavior.
 */
import { nativeHistoryTask } from "./fixtures/shellNativeHistoryClock";
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  permissions: { salesView: true, salesAdd: true, inventoryView: true, purchasesView: true, suppliersView: true },
  permissionsLoading: false,
  permissionsError: false,
  permissionsLoadingFor: null as string | null,
  permissionsErrorFor: null as string | null,
  cold: undefined as undefined | { promise: Promise<void>; resolve: () => void },
  pageRenders: 0,
  firstDataPending: false,
  salesOverlay: null as null | "fixed" | "dialog" | "alertdialog" | "native dialog",
  fetch: vi.fn(() => { throw new Error("Network is forbidden in this fixture"); }),
  logout: vi.fn(),
}));
vi.mock("@/lib/trpc", () => ({ trpc: {
  permissions: { get: { useQuery: () => ({ data: state.permissions,
    isLoading: state.permissionsLoading || state.permissionsLoadingFor === location.pathname,
    isError: state.permissionsError || state.permissionsErrorFor === location.pathname, refetch: vi.fn() }) } },
  users: { checkSubscription: { useQuery: () => ({ data: { status: "active" }, isLoading: false }) } },
  useUtils: () => liveUtils,
} }));
vi.mock("@/hooks/useSessionLogout", () => ({ useSessionLogout: () => ({ logout: state.logout, isPending: false }) }));
vi.mock("@/components/TrialBanner", () => ({ TrialBanner: () => null }));
vi.mock("@/components/NotificationBell", () => ({ NotificationBell: () => null }));
vi.mock("@/components/GlobalPrefetcher", () => ({ GlobalPrefetcher: () => null }));
vi.mock("@/components/ui/sonner", () => ({ Toaster: () => null }));
vi.mock("@/pages/Home", () => ({ default: () => {
  state.pageRenders++;
  const [waiting, setWaiting] = React.useState(state.firstDataPending);
  React.useEffect(() => { const done = () => setWaiting(false); window.addEventListener("synthetic-page-data-arrived", done); return () => window.removeEventListener("synthetic-page-data-arrived", done); }, []);
  if (state.cold) throw state.cold.promise;
  return createElement("section", { "data-testid": waiting ? "first-data-skeleton" : "sales-page", "data-counter-page": "sales", "data-launcher-page-pending": waiting ? "" : undefined },
    waiting ? "Loading" : "Synthetic sales destination",
    state.salesOverlay ? createElement(state.salesOverlay === "native dialog" ? "dialog" : "div", {
      className: state.salesOverlay === "fixed" ? "fixed" : undefined,
      role: state.salesOverlay === "dialog" || state.salesOverlay === "alertdialog" ? state.salesOverlay : undefined,
      open: state.salesOverlay === "native dialog" ? true : undefined,
      "data-testid": "synthetic-destination-overlay",
    }, "Synthetic overlay") : null);
} }));
vi.mock("@/pages/Inventory", () => ({ default: () => createElement("section", { "data-counter-page": "inventory", "data-testid": "inventory-page" }, "Synthetic inventory destination") }));
vi.mock("@/pages/NewSale", () => ({ default: () => {
  const { leave } = useWorkspaceBack();
  const [, setLocation] = useLocation();
  // Match NewSale's own onClose contract, not an alternate shell exit. Actual
  // SalesForm unsaved-cart consent remains covered by the POS browser suites.
  return createElement("section", { className: "milon-pos", "data-testid": "new-sale-page" },
    createElement("header", { className: "pos-titlebar" }, createElement("button", {
      type: "button", "data-testid": "pos-own-exit", onClick: () => leave(() => setLocation("/dashboard")),
    }, "Exit")), createElement("div", { className: "pos-main" }, "Synthetic cash register body"));
} }));

import App from "@/App";
import { prefetchRoute } from "@/lib/lazyRoute";
import { useWorkspaceBack } from "@/contexts/WorkspaceBackMotion";
import { useLocation } from "wouter";

const liveUtils = { client: { users: { checkSubscription: { query: async () => ({ status: "active", reason: null, endDate: null, storeName: "Synthetic", actorId: "synthetic-test-user", storeId: "synthetic-store", audience: "employee", expiryOrigin: "unknown" }) } }, permissions: { get: { query: async () => state.permissions } } }, users: { checkSubscription: { setData: vi.fn() } }, permissions: { get: { setData: vi.fn() } } };
let queryClient: QueryClient;
const originalAnimateDescriptor = Object.getOwnPropertyDescriptor(Element.prototype, "animate");

type AnimationRecord = {
  target: Element;
  keyframes: Keyframe[];
  options: KeyframeAnimationOptions;
  cancel: ReturnType<typeof vi.fn>;
  onfinish: null | (() => void);
  oncancel: null | (() => void);
};
let root: Root | undefined;
let container: HTMLDivElement;
let frameId: number;
let frames: Map<number, FrameRequestCallback>;
let animations: AnimationRecord[];
let animate: ReturnType<typeof vi.fn>;
let media: MediaQueryList;
let mediaListeners: Set<EventListenerOrEventListenerObject>;
let originalLang: string | null;
let originalDir: string | null;

async function settleImports() {
  // AppLayout and its selected page are independently lazy. Settle both import
  // levels while keeping the fake navigation/loader clock completely frozen.
  for (let depth = 0; depth < 3; depth++) {
    await act(async () => { await vi.dynamicImportSettled(); });
  }
}
async function render() {
  if (!root) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  }
  await act(async () => { root!.render(createElement(QueryClientProvider, { client: queryClient }, createElement(App))); });
  await settleImports();
}
function element<T extends HTMLElement = HTMLElement>(selector: string): T {
  const node = container.querySelector<T>(selector);
  expect(node, `Missing production DOM target: ${selector}`).not.toBeNull();
  return node!;
}
function tile(href = "/sales") { return element<HTMLAnchorElement>(`a.launcher-tile[href="${href}"]`); }
async function click(node: HTMLElement, options: MouseEventInit = {}) {
  await act(async () => { node.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...options })); });
  await settleImports();
}
async function navigate(path: string, pop = false) {
  await act(async () => {
    history[pop ? "replaceState" : "pushState"](null, "", path);
    if (pop) window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await settleImports();
}
async function flushFrames() {
  for (let round = 0; frames.size && round < 5; round++) {
    const pending = [...frames.values()]; frames.clear();
    await act(async () => { for (const callback of pending) callback(performance.now()); });
  }
}
async function changeReducedMotion(matches: boolean) {
  Object.defineProperty(media, "matches", { configurable: true, value: matches });
  await act(async () => {
    const event = new Event("change");
    for (const listener of mediaListeners) {
      if (typeof listener === "function") listener.call(media, event);
      else listener.handleEvent(event);
    }
  });
}
function assertChromeIsNotAnimated() {
  const main = element("#milon-workspace-content");
  for (const record of animations) {
    expect(record.target.closest(".tp-shortcuts, .pure-quick-links")).toBeNull();
    expect(record.target.matches(".launcher-main, [data-counter-page], .milon-pos > .pos-main")).toBe(true);
    expect(record.target.matches("#milon-workspace-content, .pearl-topbar, .xm-page-return, .tp-shortcuts, .xm-dock, .counter-shell, .milon-pos, .pos-titlebar, [data-counter-page=store-launcher]")).toBe(false);
    expect(record.target.querySelector(".pearl-topbar, .xm-page-return, .tp-shortcuts, .xm-dock, .pos-titlebar, .launcher-counter-header")).toBeNull();
  }
  for (const selector of [".pearl-topbar", ".xm-page-return", ".tp-shortcuts", ".xm-dock", ".counter-shell", ".milon-pos", ".pos-titlebar", ".launcher-counter-header"]) {
    const node = container.querySelector<HTMLElement>(selector);
    if (!node) continue;
    for (let ancestor: HTMLElement | null = node; ancestor && ancestor !== container; ancestor = ancestor.parentElement) {
      expect(["", "1"]).toContain(ancestor.style.opacity);
      expect(ancestor.style.transform).toBe("");
      expect(ancestor.style.transition).not.toContain("opacity");
      expect(ancestor.style.willChange).not.toContain("opacity");
    }
  }
  expect(main.style.opacity).toBe("");
  expect(main.style.transform).toBe("");
}
function assertForwardContentZoom(record: AnimationRecord) {
  const main = element("#milon-workspace-content");
  const surface = main.querySelector(".milon-pos > .pos-main, [data-counter-page]");
  expect(surface).not.toBeNull();
  expect(record.target).toBe(surface);
  expect(record.target.isConnected).toBe(true);
  // Deliberate contract change: top shortcuts and drawer are forward entries too, so
  // assert the approved 150ms zoom, never the legacy 130ms opacity/slide.
  expect(record.keyframes).toEqual([
    { transform: "scale(0.96)", transformOrigin: "50% min(22vh, 180px)" },
    { transform: "scale(1)", transformOrigin: "50% min(22vh, 180px)" },
  ]);
  expect(record.options.duration).toBe(150);
  expect(record.options.delay ?? 0).toBe(0);
  expect(record.options.fill ?? "none").toBe("none");
  expect(record.options.iterations ?? 1).toBe(1);
  expect(record.options.easing).toBe("cubic-bezier(0.22, 0.72, 0.24, 1)");
  assertChromeIsNotAnimated();
}
function assertSingleContentZoom() {
  expect(animate).toHaveBeenCalledTimes(1);
  assertForwardContentZoom(animations[0]);
}
function assertReturnedContentZoom(record: AnimationRecord = animations[0]) {
  const main = element("#milon-workspace-content");
  const surface = location.pathname === "/dashboard"
    ? main.querySelector(".launcher-main")
    : main.querySelector(".milon-pos > .pos-main, [data-counter-page]");
  expect(surface).not.toBeNull();
  expect(record.target).toBe(surface);
  expect(record.target.isConnected).toBe(true);
  expect(record.keyframes).toEqual([
    { transform: "scale(1.035)", transformOrigin: "50% min(22vh, 180px)" },
    { transform: "scale(1)", transformOrigin: "50% min(22vh, 180px)" },
  ]);
  expect(record.options.duration).toBe(120);
  expect(record.options.delay ?? 0).toBe(0);
  expect(record.options.iterations ?? 1).toBe(1);
  expect(record.options.fill ?? "none").toBe("none");
  expect(record.options.easing).toBe("cubic-bezier(0.22, 0.72, 0.24, 1)");
  assertChromeIsNotAnimated();
}
const nativeHistorySnapshot = () => JSON.stringify({ length: history.length, state: history.state });
async function explicitBack(expectedPath: string, back = element(".xm-page-return")) {
  const date = Date.now(), monotonic = performance.now(), length = history.length;
  const nativeBack = vi.spyOn(history, "back");
  const push = vi.spyOn(history, "pushState");
  let popped: Promise<void> | undefined;
  const onPop = () => expect(location.pathname).toBe(expectedPath);
  let resolvePop!: () => void;
  const completion = new Promise<void>(resolve => { resolvePop = resolve; });
  const popListener = () => { onPop(); resolvePop(); };
  window.addEventListener("popstate", popListener, { once: true });
  await act(async () => {
    nativeHistoryTask(() => back.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 })));
    // Request native Back synchronously. The browser changes URL in a later
    // traversal task; neither WAAPI nor a motion timer owns that request.
    if (nativeBack.mock.calls.length) {
      expect(nativeBack).toHaveBeenCalledTimes(1); expect(push).not.toHaveBeenCalled();
      popped = completion;
    } else {
      expect(location.pathname).toBe(expectedPath); // Direct entry / POS local exit.
      window.removeEventListener("popstate", popListener);
    }
    expect(Date.now()).toBe(date); expect(performance.now()).toBe(monotonic);
    if (popped) await popped;
  });
  if (popped) expect(history.length).toBe(length);
  nativeBack.mockRestore(); push.mockRestore();
  await settleImports();
}
function staleCallbacks(record: AnimationRecord) {
  const finish = record.onfinish;
  const cancel = record.oncancel;
  return async () => {
    await act(async () => { finish?.(); cancel?.(); });
    await settleImports();
  };
}
async function finishAnimation(record: AnimationRecord) {
  expect(record.onfinish).toBeTypeOf("function");
  await act(async () => { record.onfinish!(); });
  await settleImports();
}
async function advanceClock(milliseconds: number) {
  const date = Date.now();
  const monotonic = performance.now();
  await act(async () => { vi.advanceTimersByTime(milliseconds); });
  await settleImports();
  expect(Date.now() - date).toBe(milliseconds);
  expect(performance.now() - monotonic).toBe(milliseconds);
}
function holdSales() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  state.cold = { promise, resolve };
  return async () => {
    state.cold = undefined;
    await act(async () => { resolve(); await promise; });
    await settleImports();
  };
}
type ReadinessBoundary = "route" | "data" | "permission";
function holdSalesBoundary(boundary: ReadinessBoundary) {
  if (boundary === "route") return holdSales();
  if (boundary === "data") {
    state.firstDataPending = true;
    return async () => {
      state.firstDataPending = false;
      await act(async () => { window.dispatchEvent(new Event("synthetic-page-data-arrived")); });
      await settleImports();
    };
  }
  state.permissionsLoadingFor = "/sales";
  return async () => {
    state.permissionsLoadingFor = null;
    await render();
  };
}
function assertSalesPending(boundary: ReadinessBoundary) {
  expect(element(boundary === "data" ? '[data-testid="first-data-skeleton"]' : "[data-launcher-route-pending]")).not.toBeNull();
  expect(container.querySelector('[data-testid="sales-page"]')).toBeNull();
  expect(animate).not.toHaveBeenCalled();
  assertChromeIsNotAnimated();
}

beforeEach(() => {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.clearAllMocks();
  // Readiness budgets use performance.now from the actual intent; Date-only
  // fake timers would incorrectly make every slow destination look immediate.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", state.fetch);
  vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
  state.permissions = { salesView: true, salesAdd: true, inventoryView: true, purchasesView: true, suppliersView: true };
  state.permissionsLoading = false; state.permissionsError = false;
  state.permissionsLoadingFor = null; state.permissionsErrorFor = null;
  state.cold = undefined; state.pageRenders = 0; state.firstDataPending = false;
  state.salesOverlay = null;
  localStorage.clear(); sessionStorage.clear();
  localStorage.setItem("milon-workspace-locale", "en");
  localStorage.setItem("theme", "light");
  sessionStorage.setItem("isAuthenticated", "true");
  sessionStorage.setItem("authOpenId", "synthetic-test-user");
  sessionStorage.setItem("authRole", "user");
  originalLang = document.documentElement.getAttribute("lang");
  originalDir = document.documentElement.getAttribute("dir");
  history.replaceState(null, "", "/dashboard");
  frameId = 0; frames = new Map(); animations = [];
  vi.stubGlobal("requestAnimationFrame", vi.fn((callback: FrameRequestCallback) => { frames.set(++frameId, callback); return frameId; }));
  vi.stubGlobal("cancelAnimationFrame", vi.fn((id: number) => frames.delete(id)));
  // JSDOM has no WAAPI implementation. This mock is the browser primitive, not
  // the launch code: its calls must originate from the real mounted AppLayout.
  animate = vi.fn(function (this: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions) {
    const record: AnimationRecord = { target: this, keyframes, options, cancel: vi.fn(), onfinish: null, oncancel: null };
    animations.push(record);
    return record as unknown as Animation;
  });
  Object.defineProperty(Element.prototype, "animate", { configurable: true, writable: true, value: animate });
  mediaListeners = new Set();
  media = {
    matches: false, media: "(prefers-reduced-motion: reduce)", onchange: null,
    addEventListener: (_type: string, listener: EventListenerOrEventListenerObject) => { mediaListeners.add(listener); },
    removeEventListener: (_type: string, listener: EventListenerOrEventListenerObject) => { mediaListeners.delete(listener); },
    addListener: (listener: EventListener) => { mediaListeners.add(listener); },
    removeListener: (listener: EventListener) => { mediaListeners.delete(listener); },
    dispatchEvent: () => true,
  } as unknown as MediaQueryList;
  vi.stubGlobal("matchMedia", vi.fn((query: string) => {
    // Viewport/pointer capability and reduced motion are independent queries.
    // Keep their listeners separate from the OS motion preference.
    if (query === "(min-width: 768px)" || query === "(pointer:fine)") return {
      matches: query === "(pointer:fine)" || window.innerWidth >= 768, media: query,
      addEventListener: () => {}, removeEventListener: () => {},
    };
    expect(query).toBe("(prefers-reduced-motion: reduce)"); return media;
  }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 1000, height: 0, top: 0, left: 0, right: 1000, bottom: 0, x: 0, y: 0, toJSON: () => ({}) });
});
afterEach(async () => {
  queryClient.clear();
  try {
    await act(async () => { root?.unmount(); });
    expect(state.fetch).not.toHaveBeenCalled();
    expect(state.logout).not.toHaveBeenCalled();
    expect(mediaListeners.size).toBe(0);
  } finally {
    root = undefined; container?.remove(); frames?.clear();
    if (originalAnimateDescriptor) Object.defineProperty(Element.prototype, "animate", originalAnimateDescriptor);
    else delete (Element.prototype as unknown as { animate?: unknown }).animate;
    if (originalLang === null) document.documentElement.removeAttribute("lang"); else document.documentElement.setAttribute("lang", originalLang);
    if (originalDir === null) document.documentElement.removeAttribute("dir"); else document.documentElement.setAttribute("dir", originalDir);
    localStorage.clear(); sessionStorage.clear();
    document.body.className = ""; document.documentElement.className = "";
    vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers();
  }
});

describe("launcher-origin content-only launch zoom", () => {
  it("original nested tile click immediately opens a warm destination with exactly one content-only zoom", async () => {
    await render();
    await act(async () => { prefetchRoute("/sales"); });
    await settleImports();
    const main = element("#milon-workspace-content");
    const header = element(".pearl-topbar");
    const now = Date.now();
    await click(tile().querySelector<HTMLElement>(".launcher-tile-label")!);
    expect(location.pathname).toBe("/sales");
    expect(element('[data-testid="sales-page"]').textContent).toContain("Synthetic sales destination");
    expect(element("#milon-workspace-content")).toBe(main);
    expect(element(".pearl-topbar")).toBe(header);
    expect(Date.now()).toBe(now); // No navigation/zoom delay was advanced.
    expect(frames.size).toBe(0); // Top shortcuts need no dock artwork paint.
    assertSingleContentZoom();
    await flushFrames();
    await act(async () => { animations[0].onfinish?.(); });
    await render();
    await click(element(".pearl-locale-trigger"));
    expect(animate).toHaveBeenCalledTimes(1);
    expect(animations[0].cancel).toHaveBeenCalledTimes(1);
    assertChromeIsNotAnimated();
  });

  it("does not spend the zoom on the first-data skeleton after the route code is ready", async () => {
    state.firstDataPending = true;
    await render();
    await click(tile());
    expect(location.pathname).toBe("/sales");
    expect(element('[data-testid="first-data-skeleton"]')).toBeTruthy();
    expect(animate).not.toHaveBeenCalled();
    await act(async () => { window.dispatchEvent(new Event("synthetic-page-data-arrived")); });
    expect(element('[data-testid="sales-page"]')).toBeTruthy();
    assertSingleContentZoom();
    expect(animations[0].target).toBe(element('[data-testid="sales-page"]'));
  });

  it("does not animate a late data result after leaving its section", async () => {
    state.firstDataPending = true;
    await render();
    await click(tile());
    expect(element('[data-testid="first-data-skeleton"]')).toBeTruthy();
    await navigate("/inventory");
    await act(async () => { window.dispatchEvent(new Event("synthetic-page-data-arrived")); });
    expect(animate).not.toHaveBeenCalled();
  });

  it("cold Suspense fallback stays visible without zooming, then only the resolved destination zooms once", async () => {
    await render();
    const release = holdSales();
    const now = Date.now();
    await click(tile());
    expect(location.pathname).toBe("/sales");
    expect(state.pageRenders).toBeGreaterThan(0);
    expect(element('#milon-workspace-content [data-launcher-route-pending]').getAttribute("aria-busy")).toBe("true");
    expect(container.querySelector('[data-testid="sales-page"]')).toBeNull();
    expect(animate).not.toHaveBeenCalled();
    expect(Date.now()).toBe(now);
    assertChromeIsNotAnimated();
    await release();
    expect(element('[data-testid="sales-page"]')).not.toBeNull();
    expect(container.querySelector("[data-launcher-route-pending]")).toBeNull();
    expect(Date.now()).toBe(now);
    assertSingleContentZoom();
    await render();
    expect(animate).toHaveBeenCalledTimes(1);
  });

  it("page Return requests native Back to the true previous section and zooms only its returned surface", async () => {
    await render();
    await click(tile());
    assertSingleContentZoom();
    await click(element('.tp-shortcuts a.xm-group-route[href="/inventory"]'));
    expect(location.pathname).toBe("/inventory");
    expect(animations[1].target.closest(".tp-shortcuts")).toBeNull();
    expect(animate).toHaveBeenCalledTimes(2);
    assertForwardContentZoom(animations[1]);
    const outgoing = element('[data-testid="inventory-page"]');
    const main = element("#milon-workspace-content");
    const header = element(".pearl-topbar");
    const now = Date.now();
    await explicitBack("/sales");
    expect(outgoing.isConnected).toBe(false);
    expect(container.querySelector('[data-testid="inventory-page"]')).toBeNull();
    expect(element('[data-testid="sales-page"]')).not.toBeNull();
    expect(element("#milon-workspace-content")).toBe(main);
    expect(element(".pearl-topbar")).toBe(header);
    expect(Date.now()).toBe(now);
    expect(animate).toHaveBeenCalledTimes(3);
    assertReturnedContentZoom(animations[2]);
    expect(animations[1].target).toBe(outgoing); // The preceding top shortcut entry, not an outgoing Back animation.
    expect(animations.slice(2).some(record => record.target === outgoing)).toBe(false);
    await finishAnimation(animations[2]);
    expect(location.pathname).toBe("/sales");
    expect(element('[data-testid="sales-page"]')).not.toBeNull();
    expect(animations[2].cancel).toHaveBeenCalledTimes(1);
    await click(element(".pearl-brand"));
    expect(location.pathname).toBe("/dashboard");
    await navigate("/inventory", true);
    await render();
    await click(element(".pearl-locale-trigger"));
    await flushFrames();
    await advanceClock(280);
    expect(location.pathname).toBe("/inventory");
    expect(animate).toHaveBeenCalledTimes(3);
    assertChromeIsNotAnimated();
  });

  it("a direct destination URL and subsequent programmatic visits have no motion", async () => {
    history.replaceState(null, "", "/sales");
    await render();
    expect(element('[data-testid="sales-page"]')).not.toBeNull();
    await navigate("/inventory");
    await navigate("/sales", true);
    await flushFrames();
    expect(animate).not.toHaveBeenCalled();
    assertChromeIsNotAnimated();
  });

  it("automatic launcher motion needs no pause control and never delays the native route", async () => {
    await render();
    expect(container.querySelector(".launcher-motion-toggle")).toBeNull();
    expect(element(".launcher-container").dataset.launcherMotion).toBe("on");
    await click(tile());
    expect(location.pathname).toBe("/sales");
    expect(element('[data-testid="sales-page"]')).not.toBeNull();
    await flushFrames();
    assertSingleContentZoom();
    assertChromeIsNotAnimated();
  });

  it("OS reduced motion suppresses even an original tile launch", async () => {
    await changeReducedMotion(true);
    await render();
    expect(container.querySelector(".launcher-motion-toggle")).toBeNull();
    expect(element(".launcher-container").dataset.launcherMotion).toBe("off");
    await click(tile());
    expect(location.pathname).toBe("/sales");
    expect(element('[data-testid="sales-page"]')).not.toBeNull();
    await flushFrames();
    expect(animate).not.toHaveBeenCalled();
    assertChromeIsNotAnimated();
  });

  it.each([
    ["Ctrl", { ctrlKey: true }], ["Meta", { metaKey: true }],
    ["Shift", { shiftKey: true }], ["Alt", { altKey: true }],
    ["middle", { button: 1 }], ["right", { button: 2 }],
  ] as const)("%s click does not navigate or leave a zoom armed for a later visit", async (_label, options) => {
    await render();
    const link = tile();
    // Avoid JSDOM attempting native external-tab navigation after Wouter has
    // ignored this activation. Check that no accepted launcher navigation is left armed.
    link.addEventListener("click", event => event.preventDefault(), { once: true });
    await click(link, options);
    expect(location.pathname).toBe("/dashboard");
    expect(animate).not.toHaveBeenCalled();
    await navigate("/sales");
    expect(element('[data-testid="sales-page"]')).not.toBeNull();
    expect(animate).not.toHaveBeenCalled();
    assertChromeIsNotAnimated();
  });

  it("a cancelled normal click cannot arm a later visit to its destination", async () => {
    await render();
    tile().addEventListener("click", event => event.preventDefault(), { once: true });
    await click(tile());
    expect(location.pathname).toBe("/dashboard");
    await navigate("/sales");
    expect(element('[data-testid="sales-page"]')).not.toBeNull();
    expect(animate).not.toHaveBeenCalled();
  });

  it("a pending launch abandoned for another route cannot animate it or a later visit", async () => {
    await render();
    const release = holdSales();
    await click(tile());
    expect(element("[data-launcher-route-pending]")).not.toBeNull();
    expect(animate).not.toHaveBeenCalled();
    await navigate("/inventory");
    await release();
    expect(element('[data-testid="inventory-page"]')).not.toBeNull();
    expect(animate).not.toHaveBeenCalled();
    await navigate("/sales");
    expect(element('[data-testid="sales-page"]')).not.toBeNull();
    expect(animate).not.toHaveBeenCalled();
  });

  it("real permission-guard redirect discards launch intent without zooming the launcher or a later allowed visit", async () => {
    await render();
    state.permissions = { ...state.permissions, salesView: false };
    await click(tile()); // The already rendered original link is now revoked.
    expect(location.pathname).toBe("/dashboard");
    expect(container.querySelector('[data-testid="sales-page"]')).toBeNull();
    expect(container.querySelector('a.launcher-tile[href="/sales"]')).toBeNull();
    expect(animate).not.toHaveBeenCalled();
    state.permissions = { ...state.permissions, salesView: true };
    await render();
    await navigate("/sales");
    expect(element('[data-testid="sales-page"]')).not.toBeNull();
    expect(animate).not.toHaveBeenCalled();
  });

  it("real permission loading is pending, and readiness after successful verification triggers one zoom", async () => {
    await render();
    state.permissionsLoading = true;
    await click(tile());
    expect(location.pathname).toBe("/sales");
    expect(element("[data-launcher-route-pending]")).not.toBeNull();
    expect(container.querySelector('[data-testid="sales-page"]')).toBeNull();
    expect(animate).not.toHaveBeenCalled();
    state.permissionsLoading = false;
    await render();
    expect(element('[data-testid="sales-page"]')).not.toBeNull();
    assertSingleContentZoom();
  });

  it("real permission error is a blocked surface, not destination readiness", async () => {
    await render();
    state.permissionsError = true;
    await click(tile());
    expect(element('[data-launcher-route-blocked] [role="alert"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="sales-page"]')).toBeNull();
    expect(animate).not.toHaveBeenCalled();
    state.permissionsError = false;
    await render();
    expect(element('[data-testid="sales-page"]')).not.toBeNull();
    expect(animate).not.toHaveBeenCalled();
  });

  it("reduced motion enabled during a cold launch prevents the later ready zoom", async () => {
    await render();
    const release = holdSales();
    await click(tile());
    expect(element("[data-launcher-route-pending]")).not.toBeNull();
    await changeReducedMotion(true);
    await release();
    expect(element('[data-testid="sales-page"]')).not.toBeNull();
    expect(animate).not.toHaveBeenCalled();
    await changeReducedMotion(false);
    await render();
    expect(animate).not.toHaveBeenCalled();
  });

  it("OS preference change cancels an active zoom and never restarts it", async () => {
    await render();
    await click(tile());
    assertSingleContentZoom();
    await changeReducedMotion(true);
    expect(animations[0].cancel).toHaveBeenCalledTimes(1);
    await changeReducedMotion(false);
    await render();
    expect(animate).toHaveBeenCalledTimes(1);
    assertChromeIsNotAnimated();
  });

  it("unmount cancels an active zoom and removes its preference listener", async () => {
    await render();
    await click(tile());
    assertSingleContentZoom();
    await act(async () => { root!.unmount(); });
    root = undefined;
    expect(animations[0].cancel).toHaveBeenCalledTimes(1);
    expect(mediaListeners.size).toBe(0);
  });

  it("zooms only the body inside the fixed full-screen till, not its header or viewport", async () => {
    await render();
    await click(tile("/new-sale"));
    assertSingleContentZoom();
    expect(animations[0].target).toBe(element(".milon-pos > .pos-main"));
  });

  it.each(["click", "keydown"])("restores normal geometry before a %s handler can open an overlay", async (type) => {
    await render();
    await click(tile());
    const surface = element('[data-counter-page="sales"]');
    const ownHandler = vi.fn(() => expect(animations[0].cancel).toHaveBeenCalledTimes(1));
    surface.addEventListener(type, ownHandler, { once: true });
    surface.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(animations[0].cancel).toHaveBeenCalledTimes(1); // Early user interaction now revokes decoration.
    const event = new Event(type, { bubbles: true, cancelable: true });
    surface.dispatchEvent(event);
    expect(ownHandler).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(false);
  });

  it("absent WAAPI leaves the destination fully visible and immediately navigable", async () => {
    delete (Element.prototype as unknown as { animate?: unknown }).animate;
    await render();
    const now = Date.now();
    await click(tile());
    expect(location.pathname).toBe("/sales");
    expect(element('[data-testid="sales-page"]')).not.toBeNull();
    expect(Date.now()).toBe(now);
    await flushFrames();
    expect(animate).not.toHaveBeenCalled();
    assertChromeIsNotAnimated();
  });

  it("a second activation landing on the dashboard logo after Back cannot duplicate browser history", async () => {
    await render();
    await click(tile());
    await explicitBack("/dashboard");
    expect(location.pathname).toBe("/dashboard");
    const push = vi.spyOn(history, "pushState");
    const brand = element<HTMLAnchorElement>(".pearl-brand");
    expect(brand.getAttribute("href")).toBe("/dashboard");
    await click(brand);
    expect(push).not.toHaveBeenCalled();
    await navigate("/inventory");
    push.mockClear();
    await click(element(".pearl-brand"));
    expect(location.pathname).toBe("/dashboard");
    expect(push).toHaveBeenCalledTimes(1);
  });

  it("a fresh original tile activation after returning to the launcher gets its own single zoom", async () => {
    await render();
    await click(tile());
    assertSingleContentZoom();
    await click(element(".pearl-brand"));
    expect(location.pathname).toBe("/dashboard");
    await click(tile("/inventory"));
    expect(location.pathname).toBe("/inventory");
    expect(element('[data-testid="inventory-page"]')).not.toBeNull();
    expect(animate).toHaveBeenCalledTimes(2);
    assertChromeIsNotAnimated();
  });
});

describe.each(["shortcuts", "drawer"] as const)("%s forward content-only zoom", (source) => {
  async function sectionLink(preference?: "reduced" | "changed", href = "/inventory") {
    if (preference === "reduced") await changeReducedMotion(true);
    await render();
    if (preference === "changed") await changeReducedMotion(true);
    await navigate("/sales");
    if (source === "shortcuts") return element<HTMLAnchorElement>(`.tp-shortcuts a.xm-group-route[href="${href}"]`);
    const trigger = element<HTMLButtonElement>(".pearl-apps-trigger");
    expect(trigger.type).toBe("button");
    expect(trigger.getAttribute("aria-haspopup")).toBe("dialog");
    expect(trigger.getAttribute("aria-controls")).toBe("counter-store-nav-dialog");
    await click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    const drawer = document.querySelector<HTMLElement>('#counter-store-nav-dialog[role="dialog"]');
    expect(drawer).not.toBeNull();
    expect(drawer!.getAttribute("data-state")).toBe("open");
    expect(document.getElementById(drawer!.getAttribute("aria-labelledby")!)?.textContent).toBe("Store apps");
    expect(document.getElementById(drawer!.getAttribute("aria-describedby")!)?.textContent).toBe("Work destinations available within your account permissions");
    const link = drawer!.querySelector<HTMLAnchorElement>(`a.counter-nav-item[href="${href}"]`);
    expect(link).not.toBeNull();
    return link!;
  }
  async function forwardInline(link: HTMLAnchorElement, expectedPath = "/inventory") {
    const date = Date.now();
    const monotonic = performance.now();
    await act(async () => {
      link.dispatchEvent(new MouseEvent("click", { button: 0, bubbles: true, cancelable: true }));
      // The original Wouter anchor routes in this stack, before any paint,
      // lazy import, animation callback or readiness/watchdog timer can run.
      expect(location.pathname).toBe(expectedPath);
      expect(Date.now()).toBe(date);
      expect(performance.now()).toBe(monotonic);
    });
    await settleImports();
  }
  function assertNoContentOrChromeAnimation() {
    expect(animate).not.toHaveBeenCalled();
    expect(animations).toHaveLength(0);
    assertChromeIsNotAnimated();
  }

  it("the original nested link navigates inline with one forward zoom and stable chrome", async () => {
    const link = await sectionLink();
    expect(link.tagName).toBe("A");
    expect(link.getAttribute("href")).toBe("/inventory");
    expect(link.getAttribute("aria-current")).toBeNull();
    expect(link.closest("nav")?.getAttribute("aria-label")).toBe(source === "shortcuts" ? "Store shortcuts" : "Store sections");
    expect(link.closest("nav")?.querySelector('a[href="/sales"]')?.getAttribute("aria-current")).toBe("page");
    const main = element("#milon-workspace-content");
    const header = element(".pearl-topbar");
    const outgoing = element('[data-testid="sales-page"]');
    const nested = link.querySelector<HTMLElement>(source === "shortcuts" ? "span" : ".counter-nav-label");
    expect(nested).not.toBeNull();
    const date = Date.now();
    const monotonic = performance.now();
    await act(async () => {
      nested!.dispatchEvent(new MouseEvent("click", { button: 0, bubbles: true, cancelable: true }));
      expect(location.pathname).toBe("/inventory");
      expect(Date.now()).toBe(date);
      expect(performance.now()).toBe(monotonic);
    });
    await settleImports();
    expect(outgoing.isConnected).toBe(false);
    expect(element('[data-testid="inventory-page"]')).not.toBeNull();
    expect(element("#milon-workspace-content")).toBe(main);
    expect(element(".pearl-topbar")).toBe(header);
    expect(element('.tp-shortcuts a[href="/inventory"]').getAttribute("aria-current")).toBe("page");
    expect(element('.tp-shortcuts a[href="/sales"]').getAttribute("aria-current")).toBeNull();
    expect(element(".pearl-apps-trigger").getAttribute("aria-expanded")).toBe("false");
    expect(document.querySelector('#counter-store-nav-dialog[data-state="open"]')).toBeNull();
    expect(animate).toHaveBeenCalledTimes(1);
    const record = animations[0];
    assertForwardContentZoom(record);
    const stale = staleCallbacks(record);
    await finishAnimation(record);
    expect(record.cancel).toHaveBeenCalledTimes(1);
    await stale();
    await flushFrames();
    await advanceClock(280);
    expect(location.pathname).toBe("/inventory");
    expect(animate).toHaveBeenCalledTimes(1);
    assertChromeIsNotAnimated();
  });

  it("the current section remains a real active link without a route zoom or store-history change", async () => {
    const link = await sectionLink(undefined, "/sales");
    expect(link.getAttribute("aria-current")).toBe("page");
    const storeHistory = nativeHistorySnapshot();
    const push = vi.spyOn(history, "pushState");
    await forwardInline(link, "/sales");
    // Keep the original Wouter link contract, including its same-path push;
    // workspace history and motion must not infer a new section from it.
    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith(null, "", "/sales");
    expect(history.length).toBe(JSON.parse(storeHistory).length + 1);
    expect(history.state.xmWorkspaceHistory.index).toBe(JSON.parse(storeHistory).state.xmWorkspaceHistory.index + 1);
    expect(sessionStorage.getItem("milon-store-navigation-history")).toBeNull();
    assertNoContentOrChromeAnimation();
  });

  it.each([
    ["Ctrl", { ctrlKey: true }], ["Meta", { metaKey: true }],
    ["Shift", { shiftKey: true }], ["Alt", { altKey: true }],
    ["middle", { button: 1 }], ["right", { button: 2 }],
  ] as const)("%s activation cannot arm motion for a later programmatic visit", async (_label, options) => {
    const link = await sectionLink();
    // Stop JSDOM's native-tab fallback after the production link rejects this
    // activation, as in the original launcher modified-click guard fixtures.
    link.addEventListener("click", event => event.preventDefault(), { once: true });
    await click(link, options);
    expect(location.pathname).toBe("/sales");
    expect(animate).not.toHaveBeenCalled();
    await navigate("/inventory");
    expect(element('[data-testid="inventory-page"]')).not.toBeNull();
    expect(animate).not.toHaveBeenCalled();
    assertChromeIsNotAnimated();
  });

  it("a cancelled normal activation cannot arm a later visit", async () => {
    const link = await sectionLink();
    link.addEventListener("click", event => event.preventDefault(), { once: true });
    await click(link);
    expect(location.pathname).toBe("/sales");
    expect(animate).not.toHaveBeenCalled();
    await navigate("/inventory");
    expect(element('[data-testid="inventory-page"]')).not.toBeNull();
    expect(animate).not.toHaveBeenCalled();
    assertChromeIsNotAnimated();
  });

  it.each(["reduced", "changed"] as const)("%s motion preserves immediate routing but suppresses all animations", async (preference) => {
    const link = await sectionLink(preference);
    await forwardInline(link);
    expect(element('[data-testid="inventory-page"]')).not.toBeNull();
    await flushFrames();
    expect(animate).not.toHaveBeenCalled();
    assertChromeIsNotAnimated();
  });

  it("the real permission loading boundary keeps content pending until a prompt verification zoom", async () => {
    const link = await sectionLink();
    state.permissionsLoadingFor = "/inventory";
    await forwardInline(link);
    expect(element("[data-launcher-route-pending]")).not.toBeNull();
    expect(container.querySelector('[data-testid="inventory-page"]')).toBeNull();
    assertNoContentOrChromeAnimation();
    await advanceClock(79);
    state.permissionsLoadingFor = null;
    await render();
    expect(element('[data-testid="inventory-page"]')).not.toBeNull();
    expect(animate).toHaveBeenCalledTimes(1);
    assertForwardContentZoom(animations[0]);
  });

  it.each(["revoked", "error"] as const)("the real %s permission guard discards forward intent, including a later allowed visit", async (boundary) => {
    const link = await sectionLink();
    if (boundary === "revoked") state.permissions = { ...state.permissions, inventoryView: false };
    else state.permissionsErrorFor = "/inventory";
    await forwardInline(link); // Assert the original route before real guard effects.
    expect(location.pathname).toBe(boundary === "revoked" ? "/dashboard" : "/inventory");
    expect(container.querySelector('[data-testid="inventory-page"]')).toBeNull();
    if (boundary === "revoked") expect(container.querySelector('a.launcher-tile[href="/inventory"]')).toBeNull();
    else expect(element('[data-launcher-route-blocked] [role="alert"]')).not.toBeNull();
    assertNoContentOrChromeAnimation();
    state.permissions = { ...state.permissions, inventoryView: true };
    state.permissionsErrorFor = null;
    await render();
    await navigate("/inventory");
    expect(element('[data-testid="inventory-page"]')).not.toBeNull();
    await advanceClock(280);
    assertNoContentOrChromeAnimation();
  });
});

describe("workspace page Return native traversal and returned-surface zoom", () => {
  async function visitTwoSections() {
    await render();
    await navigate("/sales");
    await navigate("/inventory");
    expect(element('[data-testid="inventory-page"]')).not.toBeNull();
    expect(animate).not.toHaveBeenCalled();
  }

  it("a direct destination falls back inline to the launcher and zooms only .launcher-main", async () => {
    history.replaceState(null, "", "/sales");
    await render();
    const outgoing = element('[data-testid="sales-page"]');
    const main = element("#milon-workspace-content");
    const header = element(".pearl-topbar");
    await explicitBack("/dashboard");
    expect(outgoing.isConnected).toBe(false);
    expect(element("#milon-workspace-content")).toBe(main);
    expect(element(".pearl-topbar")).toBe(header);
    expect(animate).toHaveBeenCalledTimes(1);
    assertReturnedContentZoom();
    expect(animations[0].target).toBe(element(".launcher-main"));
    // The launcher restores its visible search focus when there is no opener.
    // That focus now cancels geometry rather than moving the active input.
    expect(document.activeElement).toBe(element('input[role="combobox"]'));
    expect(animations[0].cancel).toHaveBeenCalledTimes(1);
    expect(animations[0].onfinish).toBeNull();
    expect(location.pathname).toBe("/dashboard");
    expect(element(".launcher-container")).not.toBeNull();
    await advanceClock(280);
    expect(animate).toHaveBeenCalledTimes(1);
    expect(animations[0].cancel).toHaveBeenCalledTimes(1);
  });

  it("Back from a cold Suspense fallback is inline and cannot arm a late entry or returned zoom", async () => {
    await render();
    const release = holdSales();
    await click(tile());
    expect(element("[data-launcher-route-pending]")).not.toBeNull();
    await explicitBack("/dashboard");
    await release();
    await navigate("/sales");
    expect(element('[data-testid="sales-page"]')).not.toBeNull();
    await advanceClock(280);
    expect(location.pathname).toBe("/sales");
    expect(animate).not.toHaveBeenCalled();
    assertChromeIsNotAnimated();
  });

  it("Back from a first-data skeleton cannot arm return motion and clears pending launcher entry", async () => {
    state.firstDataPending = true;
    await render();
    await click(tile());
    expect(element('[data-testid="first-data-skeleton"]')).not.toBeNull();
    await explicitBack("/dashboard");
    state.firstDataPending = false;
    await navigate("/sales");
    await act(async () => { window.dispatchEvent(new Event("synthetic-page-data-arrived")); });
    expect(element('[data-testid="sales-page"]')).not.toBeNull();
    expect(animate).not.toHaveBeenCalled();
  });

  it.each(["loading", "error"] as const)("Back leaving the real permission %s boundary is inline and never arms motion", async (boundary) => {
    await render();
    state.permissionsLoading = boundary === "loading";
    state.permissionsError = boundary === "error";
    await click(tile());
    expect(element(boundary === "loading" ? "[data-launcher-route-pending]" : "[data-launcher-route-blocked]")).not.toBeNull();
    await explicitBack("/dashboard");
    state.permissionsLoading = false;
    state.permissionsError = false;
    await navigate("/sales");
    expect(element('[data-testid="sales-page"]')).not.toBeNull();
    expect(animate).not.toHaveBeenCalled();
  });

  it.each(["absent", "throws"] as const)("%s WAAPI cannot delay Back or arm later motion", async (support) => {
    await visitTwoSections();
    if (support === "absent") delete (Element.prototype as unknown as { animate?: unknown }).animate;
    else animate.mockImplementationOnce(() => { throw new Error("Synthetic unsupported WAAPI"); });
    await explicitBack("/sales");
    expect(element('[data-testid="sales-page"]')).not.toBeNull();
    expect(animations).toHaveLength(0);
    expect(animate).toHaveBeenCalledTimes(support === "absent" ? 0 : 1);
    await advanceClock(280);
    expect(location.pathname).toBe("/sales");
    assertChromeIsNotAnimated();
  });

  it.each(["reduced", "changed"] as const)("%s motion skips returned zoom and keeps the device preference without a local control", async (preference) => {
    if (preference === "reduced") await changeReducedMotion(true);
    await render();
    const main = element("#milon-workspace-content");
    if (preference === "changed") await changeReducedMotion(true);
    expect(element(".launcher-container").dataset.launcherMotion).toBe("off");
    await click(tile());
    expect(location.pathname).toBe("/sales");
    await explicitBack("/dashboard");
    expect(element("#milon-workspace-content")).toBe(main);
    expect(element(".launcher-container").dataset.launcherMotion).toBe("off");
    expect(container.querySelector(".launcher-motion-toggle")).toBeNull();
    await click(tile("/inventory"));
    await explicitBack("/dashboard");
    await advanceClock(280);
    expect(animate).not.toHaveBeenCalled();
    assertChromeIsNotAnimated();
  });

  it("enabling reduced motion during returned zoom cancels motion without consuming history again", async () => {
    await visitTwoSections();
    const baselineListeners = mediaListeners.size;
    await explicitBack("/sales");
    assertReturnedContentZoom();
    const stale = staleCallbacks(animations[0]);
    const storeHistory = nativeHistorySnapshot();
    await changeReducedMotion(true);
    expect(location.pathname).toBe("/sales");
    expect(animations[0].cancel).toHaveBeenCalledTimes(1);
    expect(mediaListeners.size).toBe(baselineListeners);
    await changeReducedMotion(false);
    await stale();
    await advanceClock(280);
    expect(location.pathname).toBe("/sales");
    expect(nativeHistorySnapshot()).toBe(storeHistory);
    expect(animate).toHaveBeenCalledTimes(1);
  });

  it("same-commit double Back requests traversal once and consumes only the actual previous route", async () => {
    await visitTwoSections();
    const back = element(".xm-page-return");
    const nativeBack = vi.spyOn(history, "back"), push = vi.spyOn(history, "pushState"), length = history.length;
    const popped = new Promise<void>(resolve => window.addEventListener("popstate", () => resolve(), { once: true }));
    await act(async () => {
      nativeHistoryTask(() => {
        back.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
        back.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
      });
      expect(nativeBack).toHaveBeenCalledTimes(1); expect(push).not.toHaveBeenCalled();
      await popped;
    });
    expect(location.pathname).toBe("/sales"); expect(history.length).toBe(length);
    nativeBack.mockRestore(); push.mockRestore();
    await settleImports();
    // The repeated interaction revokes the uncommitted decoration, even though
    // Back's existing debounce still accepts exactly one native traversal.
    expect(animate).not.toHaveBeenCalled();
    expect(location.pathname).toBe("/sales");
    expect(history.state.xmWorkspaceHistory.index).toBe(1);
    expect(sessionStorage.getItem("milon-store-navigation-history")).toBeNull();
    await advanceClock(280);
    expect(location.pathname).toBe("/sales");
    expect(animate).not.toHaveBeenCalled();
  });

  it("separate React commits on the persistent Back button suppress duplicates for 250ms without reconsuming history", async () => {
    await visitTwoSections();
    const back = element(".xm-page-return");
    await explicitBack("/sales", back);
    assertReturnedContentZoom();
    expect(element(".xm-page-return")).toBe(back);
    const storeHistory = nativeHistorySnapshot();
    await click(back); // Different act/commit: callback now closes over /sales.
    expect(location.pathname).toBe("/sales");
    expect(nativeHistorySnapshot()).toBe(storeHistory);
    await advanceClock(249);
    await render();
    expect(element(".xm-page-return")).toBe(back);
    await click(back);
    expect(location.pathname).toBe("/sales");
    expect(nativeHistorySnapshot()).toBe(storeHistory);
    expect(animate).toHaveBeenCalledTimes(1);
    await advanceClock(1);
    await explicitBack("/dashboard", back);
    expect(history.state.xmWorkspaceHistory.index).toBe(0);
    expect(sessionStorage.getItem("milon-store-navigation-history")).toBeNull();
    expect(animate).toHaveBeenCalledTimes(2);
    assertReturnedContentZoom(animations[1]);
  });

  it.each(["reduced", "absent WAAPI", "pending return"] as const)("duplicate suppression still protects history with %s and no active animation", async (mode) => {
    await visitTwoSections();
    if (mode === "reduced") await changeReducedMotion(true);
    if (mode === "absent WAAPI") delete (Element.prototype as unknown as { animate?: unknown }).animate;
    const release = mode === "pending return" ? holdSales() : async () => {};
    const back = element(".xm-page-return");
    await explicitBack("/sales", back);
    expect(element(".xm-page-return")).toBe(back);
    expect(animate).not.toHaveBeenCalled();
    const storeHistory = nativeHistorySnapshot();
    await click(back);
    await advanceClock(249);
    await click(back);
    expect(location.pathname).toBe("/sales");
    expect(nativeHistorySnapshot()).toBe(storeHistory);
    await release();
    await advanceClock(280);
    expect(location.pathname).toBe("/sales");
    expect(element('[data-testid="sales-page"]')).not.toBeNull();
    expect(nativeHistorySnapshot()).toBe(storeHistory);
    expect(animate).not.toHaveBeenCalled();
  });

  it.each(["Enter", " "])("held %s plus browser-generated repeat clicks cannot pop two routes", async (key) => {
    await visitTwoSections();
    const back = element<HTMLButtonElement>(".xm-page-return");
    back.focus();
    await act(async () => { back.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
    // JSDOM does not synthesize native button activation; dispatch the click a
    // browser produces after Enter/Space, then separately commit repeat events.
    await explicitBack("/sales", back);
    const storeHistory = nativeHistorySnapshot();
    for (let repeat = 0; repeat < 3; repeat++) {
      await advanceClock(40);
      await act(async () => {
        back.dispatchEvent(new KeyboardEvent("keydown", { key, repeat: true, bubbles: true, cancelable: true }));
        back.dispatchEvent(new MouseEvent("click", { detail: 0, bubbles: true, cancelable: true, button: 0 }));
        expect(location.pathname).toBe("/sales");
      });
      await settleImports();
      expect(element(".xm-page-return")).toBe(back);
      expect(nativeHistorySnapshot()).toBe(storeHistory);
    }
    await advanceClock(280);
    expect(location.pathname).toBe("/sales");
    expect(animate).toHaveBeenCalledTimes(1);
  });

  it.each(["section link", "programmatic", "popstate"] as const)("subsequent %s navigation wins over stale finish, cancel, and old watchdog callbacks", async (navigation) => {
    await visitTwoSections();
    const baselineListeners = mediaListeners.size;
    await explicitBack("/sales");
    assertReturnedContentZoom();
    const record = animations[0];
    const stale = staleCallbacks(record);
    if (navigation === "section link") await click(element('.tp-shortcuts a.xm-group-route[href="/inventory"]'));
    else await navigate("/inventory", navigation === "popstate");
    expect(location.pathname).toBe("/inventory");
    expect(record.cancel).toHaveBeenCalledTimes(1);
    expect(record.onfinish).toBeNull();
    expect(record.oncancel).toBeNull();
    expect(mediaListeners.size).toBe(baselineListeners + (navigation === "section link" ? 1 : 0));
    if (navigation === "section link") {
      expect(animations[1].target.closest(".tp-shortcuts")).toBeNull();
      expect(animations[1].target).toBe(element('[data-testid="inventory-page"]'));
      assertForwardContentZoom(animations[1]);
    }
    // Revisit the animation URL too: revoke intent, not just a URL comparison.
    await navigate("/sales");
    const storeHistory = nativeHistorySnapshot();
    await stale();
    await advanceClock(280);
    expect(location.pathname).toBe("/sales");
    expect(element('[data-testid="sales-page"]')).not.toBeNull();
    expect(nativeHistorySnapshot()).toBe(storeHistory);
    expect(animate).toHaveBeenCalledTimes(navigation === "section link" ? 2 : 1);
    assertChromeIsNotAnimated();
  });

  it("unmount releases returned motion and listeners without reviving Back navigation", async () => {
    await visitTwoSections();
    await explicitBack("/sales");
    assertReturnedContentZoom();
    const record = animations[0];
    const stale = staleCallbacks(record);
    const storeHistory = nativeHistorySnapshot();
    await act(async () => { root!.unmount(); });
    root = undefined;
    expect(record.cancel).toHaveBeenCalledTimes(1);
    expect(record.onfinish).toBeNull();
    expect(record.oncancel).toBeNull();
    expect(mediaListeners.size).toBe(0);
    await stale();
    await advanceClock(280);
    expect(location.pathname).toBe("/sales");
    expect(nativeHistorySnapshot()).toBe(storeHistory);
    expect(animate).toHaveBeenCalledTimes(1);
  });

  it("maliciously missing WAAPI finish and cancel cannot defer Back or navigate after popstate", async () => {
    await visitTwoSections();
    const baselineListeners = mediaListeners.size;
    await explicitBack("/sales");
    assertReturnedContentZoom();
    const record = animations[0];
    const stale = staleCallbacks(record);
    // This primitive deliberately never emits finish/cancel, even when asked.
    record.cancel.mockImplementation(() => undefined);
    await advanceClock(20);
    expect(location.pathname).toBe("/sales");
    expect(element('[data-testid="sales-page"]')).not.toBeNull();
    await navigate("/inventory", true);
    expect(record.cancel).toHaveBeenCalledTimes(1);
    expect(record.onfinish).toBeNull();
    expect(record.oncancel).toBeNull();
    expect(mediaListeners.size).toBe(baselineListeners);
    const storeHistory = nativeHistorySnapshot();
    await stale();
    await advanceClock(259);
    expect(location.pathname).toBe("/inventory");
    await advanceClock(1); // Cross the former 280ms navigation watchdog.
    expect(location.pathname).toBe("/inventory");
    await advanceClock(1_000);
    expect(location.pathname).toBe("/inventory");
    expect(nativeHistorySnapshot()).toBe(storeHistory);
    expect(animate).toHaveBeenCalledTimes(1);
    assertChromeIsNotAnimated();
  });

  it("Back returning to POS zooms only the returned .pos-main, never its viewport or titlebar", async () => {
    await render();
    await navigate("/new-sale");
    await navigate("/inventory");
    const outgoing = element('[data-testid="inventory-page"]');
    const main = element("#milon-workspace-content");
    const header = element(".pearl-topbar");
    await explicitBack("/new-sale");
    const pos = element(".milon-pos");
    const titlebar = element(".pos-titlebar");
    const body = element(".milon-pos > .pos-main");
    expect(outgoing.isConnected).toBe(false);
    expect(element("#milon-workspace-content")).toBe(main);
    expect(element(".pearl-topbar")).toBe(header);
    expect(animate).toHaveBeenCalledTimes(1);
    assertReturnedContentZoom();
    expect(animations[0].target).toBe(body);
    expect(container.querySelector(".xm-page-return, .pearl-header-back, .xm-dock")).toBeNull();
    expect(container.querySelector(".xm-page-context-rail, .xm-dock")).toBeNull();
    expect(element(".pearl-topbar").hasAttribute("inert")).toBe(true);
    expect(container.querySelector(".tp-shortcuts, .xm-group-route")).toBeNull();
    expect(element('[data-testid="pos-own-exit"]').closest(".pos-titlebar")).toBe(titlebar);
    await finishAnimation(animations[0]);
    expect(location.pathname).toBe("/new-sale");
    expect(element(".milon-pos")).toBe(pos);
    expect(element(".pos-titlebar")).toBe(titlebar);
    await advanceClock(280);
    expect(animate).toHaveBeenCalledTimes(1);
    expect(animations[0].cancel).toHaveBeenCalledTimes(1);
    assertChromeIsNotAnimated();
  });

  it("POS own exit goes inline to the launcher without an alternate shell Return or outgoing till animation", async () => {
    await render();
    await navigate("/sales");
    await navigate("/new-sale");
    const pos = element(".milon-pos");
    const titlebar = element(".pos-titlebar");
    const body = element(".milon-pos > .pos-main");
    expect(container.querySelector(".xm-page-return, .pearl-header-back, .xm-dock")).toBeNull();
    expect(container.querySelector(".xm-page-context-rail, .xm-dock")).toBeNull();
    expect(element(".pearl-topbar").hasAttribute("inert")).toBe(true);
    expect(container.querySelector(".tp-shortcuts, .xm-group-route")).toBeNull();
    await explicitBack("/dashboard", element('[data-testid="pos-own-exit"]'));
    expect(pos.isConnected).toBe(false);
    expect(titlebar.isConnected).toBe(false);
    expect(body.isConnected).toBe(false);
    expect(container.querySelector(".milon-pos, .pos-titlebar, .pos-main")).toBeNull();
    expect(animate).toHaveBeenCalledTimes(1);
    assertReturnedContentZoom();
    expect(animations.some(record => [pos, titlebar, body].includes(record.target as HTMLElement))).toBe(false);
  });
});

/** Shared fixture matrix; production App, Wouter history and permission guards stay real. */
describe.each(["entry", "return"] as const)("%s readiness and interaction safety", (direction) => {
  async function start(boundary: ReadinessBoundary) {
    await render();
    if (direction === "return") {
      await navigate("/sales");
      await navigate("/inventory");
    }
    const release = holdSalesBoundary(boundary);
    if (direction === "entry") await click(tile());
    else await explicitBack("/sales");
    expect(location.pathname).toBe("/sales");
    assertSalesPending(boundary);
    return release;
  }
  function assertMotion() {
    expect(animate).toHaveBeenCalledTimes(1);
    if (direction === "entry") assertSingleContentZoom();
    else assertReturnedContentZoom();
  }

  it.each(["fixed", "dialog", "alertdialog", "native dialog"] as const)("an already-open %s on the destination skips motion and does not restart after dismissal", async (overlay) => {
    await render();
    if (direction === "return") {
      await navigate("/sales");
      await navigate("/inventory");
    }
    state.salesOverlay = overlay;
    if (direction === "entry") await click(tile());
    else await explicitBack("/sales");
    expect(element('[data-testid="sales-page"]')).not.toBeNull();
    expect(element('[data-testid="synthetic-destination-overlay"]')).not.toBeNull();
    expect(animate).not.toHaveBeenCalled();
    state.salesOverlay = null;
    await render();
    expect(container.querySelector('[data-testid="synthetic-destination-overlay"]')).toBeNull();
    await advanceClock(280);
    expect(location.pathname).toBe("/sales");
    expect(animate).not.toHaveBeenCalled();
    assertChromeIsNotAnimated();
  });

  describe.each(["route", "data", "permission"] as const)("%s boundary", (boundary) => {
    it("may zoom when readiness settles promptly at 79ms from the actual intent", async () => {
      const release = await start(boundary);
      await advanceClock(79);
      assertSalesPending(boundary);
      await release();
      expect(element('[data-testid="sales-page"]')).not.toBeNull();
      assertMotion();
      await render();
      await flushFrames();
      expect(animate).toHaveBeenCalledTimes(1);
    });

    it.each([81, 120, 200])("genuinely pending content ready at %ims zooms at its first commit without delaying the route", async (delay) => {
      const release = await start(boundary);
      await advanceClock(delay);
      assertSalesPending(boundary);
      expect(location.pathname).toBe("/sales");
      await release();
      expect(element('[data-testid="sales-page"]')).not.toBeNull();
      assertMotion();
      await render(); await flushFrames();
      expect(animate).toHaveBeenCalledTimes(1);
      assertChromeIsNotAnimated();
    });

    it.each([350, 449])("a late %ims pending arrival gets diminished motion that ends by 450ms from the action", async (delay) => {
      const release = await start(boundary);
      await advanceClock(delay);
      assertSalesPending(boundary);
      await release();
      expect(animate).toHaveBeenCalledTimes(1);
      const record = animations[0];
      expect(record.target).toBe(element('[data-testid="sales-page"]'));
      const initial = Number(String(record.keyframes[0].transform).match(/scale\(([^)]+)\)/)?.[1]);
      expect(initial).toBe(direction === "entry" ? (delay === 350 ? 0.984 : 0.99) : (delay === 350 ? 1.014 : 1.0088));
      expect(record.keyframes[1].transform).toBe("scale(1)");
      expect(record.options.duration).toBe(450 - delay);
      expect(record.options.delay ?? 0).toBe(0);
      await advanceClock(450 - delay);
      expect(record.cancel).toHaveBeenCalledTimes(1);
      await render(); expect(animate).toHaveBeenCalledTimes(1);
      expect(location.pathname).toBe("/sales"); assertChromeIsNotAnimated();
    });

    // Intentional readiness-specific policy change: the old 81ms negative
    // remains valid for already-painted content below, not a real skeleton.
    it.each([450, 600])("a %ims pending delay reveals the destination without zoom or navigation replay", async (delay) => {
      const release = await start(boundary);
      await advanceClock(delay);
      assertSalesPending(boundary);
      await release();
      expect(location.pathname).toBe("/sales");
      expect(element('[data-testid="sales-page"]')).not.toBeNull();
      expect(container.querySelector("[data-launcher-route-pending], [data-launcher-page-pending]")).toBeNull();
      await flushFrames();
      await render();
      await advanceClock(280);
      expect(location.pathname).toBe("/sales");
      expect(animate).not.toHaveBeenCalled();
      assertChromeIsNotAnimated();
    });

    it.each(["click", "keydown"] as const)("%s while loading revokes intent before a dialog handler, even if ready within budget", async (type) => {
      const release = await start(boundary);
      await advanceClock(20);
      const main = element("#milon-workspace-content");
      const dialog = document.createElement("div");
      dialog.setAttribute("role", "dialog");
      dialog.textContent = "Synthetic local overlay";
      const handler = vi.fn(() => { document.body.appendChild(dialog); });
      main.addEventListener(type, handler, { once: true });
      const event = type === "keydown"
        ? new KeyboardEvent(type, { key: "Enter", bubbles: true, cancelable: true })
        : new MouseEvent(type, { button: 0, bubbles: true, cancelable: true });
      try {
        await act(async () => { main.dispatchEvent(event); });
        expect(handler).toHaveBeenCalledTimes(1);
        expect(event.defaultPrevented).toBe(false);
        dialog.remove(); // Dismiss before data resolves: cancellation must persist.
        await release();
        expect(element('[data-testid="sales-page"]')).not.toBeNull();
        await render();
        await advanceClock(280);
        expect(location.pathname).toBe("/sales");
        expect(animate).not.toHaveBeenCalled();
      } finally { dialog.remove(); }
    });

    it("reduced motion toggled during loading revokes intent even if toggled off before readiness", async () => {
      const release = await start(boundary);
      await advanceClock(20);
      await changeReducedMotion(true);
      await changeReducedMotion(false);
      await release();
      expect(element('[data-testid="sales-page"]')).not.toBeNull();
      expect(animate).not.toHaveBeenCalled();
      await advanceClock(280);
      expect(animate).not.toHaveBeenCalled();
    });

    it("popstate while loading discards intent and cannot zoom a later revisit", async () => {
      const release = await start(boundary);
      await advanceClock(20);
      await navigate("/inventory", true);
      await release();
      expect(element('[data-testid="inventory-page"]')).not.toBeNull();
      await navigate("/sales");
      expect(element('[data-testid="sales-page"]')).not.toBeNull();
      await advanceClock(280);
      expect(location.pathname).toBe("/sales");
      expect(animate).not.toHaveBeenCalled();
    });
  });

  it("already-ready content keeps the strict 80ms cutoff from the event, not a later React commit", async () => {
    await render();
    if (direction === "return") {
      await navigate("/sales");
      await navigate("/inventory");
    }
    const trigger = direction === "entry" ? tile() : element(".xm-page-return");
    const nativeBack = vi.spyOn(history, "back");
    const popped = direction === "return" ? new Promise<void>(resolve => window.addEventListener("popstate", () => resolve(), { once: true })) : undefined;
    await act(async () => {
      nativeHistoryTask(() => trigger.dispatchEvent(new MouseEvent("click", { button: 0, bubbles: true, cancelable: true })));
      if (direction === "entry") expect(location.pathname).toBe("/sales");
      else expect(nativeBack).toHaveBeenCalledTimes(1);
      // Busy stack before native traversal/React commit must exhaust the original event budget.
      vi.advanceTimersByTime(81);
      if (popped) await popped;
    });
    nativeBack.mockRestore();
    await settleImports();
    expect(element('[data-testid="sales-page"]')).not.toBeNull();
    expect(animate).not.toHaveBeenCalled();
    await advanceClock(280);
    expect(location.pathname).toBe("/sales");
    expect(animate).not.toHaveBeenCalled();
  });

  it.each(["click", "keydown"] as const)("active zoom is cancelled in capture before a %s dialog handler", async (type) => {
    await render();
    if (direction === "entry") await click(tile());
    else {
      await navigate("/sales");
      await navigate("/inventory");
      await explicitBack("/sales");
    }
    assertMotion();
    const record = animations[0];
    const stale = staleCallbacks(record);
    const surface = element('[data-counter-page="sales"]');
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    const handler = vi.fn(() => {
      expect(record.cancel).toHaveBeenCalledTimes(1);
      expect(record.onfinish).toBeNull();
      expect(record.oncancel).toBeNull();
      document.body.appendChild(dialog);
    });
    surface.addEventListener(type, handler, { once: true });
    try {
      await act(async () => { surface.dispatchEvent(new Event("pointerdown", { bubbles: true })); });
      expect(record.cancel).toHaveBeenCalledTimes(1); // Pointer interaction cancels before the later handler too.
      const event = type === "keydown"
        ? new KeyboardEvent(type, { key: "Enter", bubbles: true, cancelable: true })
        : new MouseEvent(type, { button: 0, bubbles: true, cancelable: true });
      await act(async () => { surface.dispatchEvent(event); });
      expect(handler).toHaveBeenCalledTimes(1);
      expect(event.defaultPrevented).toBe(false);
      dialog.remove();
      const storeHistory = nativeHistorySnapshot();
      await stale();
      await advanceClock(280);
      expect(location.pathname).toBe("/sales");
      expect(nativeHistorySnapshot()).toBe(storeHistory);
      expect(animate).toHaveBeenCalledTimes(1);
    } finally { dialog.remove(); }
  });
});

describe("returned destination security and outgoing-page eligibility", () => {
  async function visitTwoSections() {
    await render();
    await navigate("/sales");
    await navigate("/inventory");
    expect(animate).not.toHaveBeenCalled();
  }

  it("a revoked previous route redirects through the real guard without motion on the launcher or later allowed visit", async () => {
    await visitTwoSections();
    state.permissions = { ...state.permissions, salesView: false };
    await explicitBack("/sales"); // The explicit previous route, before guard effects.
    expect(location.pathname).toBe("/dashboard");
    expect(container.querySelector('[data-testid="sales-page"]')).toBeNull();
    expect(container.querySelector('a.launcher-tile[href="/sales"]')).toBeNull();
    expect(animate).not.toHaveBeenCalled();
    state.permissions = { ...state.permissions, salesView: true };
    await render();
    await navigate("/sales");
    expect(element('[data-testid="sales-page"]')).not.toBeNull();
    expect(animate).not.toHaveBeenCalled();
  });

  it("an error on the returned permission guard is blocked, never readiness or a later retry zoom", async () => {
    await visitTwoSections();
    state.permissionsErrorFor = "/sales";
    await explicitBack("/sales");
    expect(element('[data-launcher-route-blocked] [role="alert"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="sales-page"]')).toBeNull();
    expect(animate).not.toHaveBeenCalled();
    state.permissionsErrorFor = null;
    await render();
    expect(element('[data-testid="sales-page"]')).not.toBeNull();
    expect(animate).not.toHaveBeenCalled();
  });

  it.each(["dialog", "alertdialog", "native dialog"] as const)("an open %s on the leaving page prevents arming motion without delaying Back", async (kind) => {
    await visitTwoSections();
    const dialog = document.createElement(kind === "native dialog" ? "dialog" : "div");
    if (kind === "native dialog") dialog.setAttribute("open", "");
    else dialog.setAttribute("role", kind);
    document.body.appendChild(dialog);
    try {
      await explicitBack("/sales");
      expect(element('[data-testid="sales-page"]')).not.toBeNull();
      expect(animate).not.toHaveBeenCalled();
      dialog.remove();
      await render();
      await advanceClock(280);
      expect(location.pathname).toBe("/sales");
      expect(animate).not.toHaveBeenCalled();
    } finally { dialog.remove(); }
  });
});
