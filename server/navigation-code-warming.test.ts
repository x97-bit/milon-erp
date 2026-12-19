/* @vitest-environment jsdom */
import * as React from "react";
import { renderToString } from "react-dom/server";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  __resetRouteRegistryForTests, hasRegisteredRoute, lazyRoute,
  prefetchRoute, prefetchRoutesWhenIdle, shouldSkipBackgroundPrefetch,
} from "../client/src/lib/lazyRoute";

const spies = vi.hoisted(() => ({ layoutImport: vi.fn(), layoutRender: vi.fn(), businessData: vi.fn() }));
vi.mock("../client/src/components/AppLayout", () => {
  spies.layoutImport();
  return { AppLayout: () => { spies.layoutRender(); return null; } };
});
// Any regression to global data-prefetch imports fails before mounting.
vi.mock("../client/src/lib/trpc", () => { throw new Error("Code warming must not import business data utilities"); });
import { warmProtectedRouteCode } from "../client/src/lib/routeWarming";
import { GlobalPrefetcher } from "../client/src/components/GlobalPrefetcher";

const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
const module = () => ({ default: () => null });
function network(connection: { saveData?: boolean; effectiveType?: string } | undefined) {
  Object.defineProperty(navigator, "connection", { configurable: true, value: connection });
}
beforeEach(() => {
  __resetRouteRegistryForTests();
  vi.useFakeTimers();
  network(undefined);
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("code-only authorization warming", () => {
  it("starts the shared layout and exact page imports without mounting or data", async () => {
    const pageRender = vi.fn(() => { spies.businessData(); return null; });
    const loader = vi.fn(async () => ({ default: pageRender }));
    const Page = lazyRoute(loader, ["/sales"]);
    warmProtectedRouteCode("/sales/?tab=all#row");
    warmProtectedRouteCode("/sales");
    const pending = Page.preload();
    await pending;
    await flush();
    expect(loader).toHaveBeenCalledTimes(1);
    expect(spies.layoutImport).toHaveBeenCalledTimes(1);
    expect(spies.layoutRender).not.toHaveBeenCalled();
    expect(pageRender).not.toHaveBeenCalled();
    expect(spies.businessData).not.toHaveBeenCalled();
  });
  it.each(["/login", "/attendance/enroll/token", "/inventory/unknown", "/super-admin", "/sales-extra", "https://elsewhere.test/sales"])("does not warm unregistered or public path %s", async pathname => {
    const loader = vi.fn(async () => module());
    lazyRoute(loader, ["/attendance", "/inventory", "/sales"]);
    warmProtectedRouteCode(pathname);
    await flush();
    expect(loader).not.toHaveBeenCalled();
  });
  it("global prefetch only warms the selected chunk and never imports tRPC", async () => {
    const loader = vi.fn(async () => module());
    lazyRoute(loader, ["/dashboard"]);
    window.history.replaceState(null, "", "/dashboard");
    const container = document.createElement("div");
    const root = createRoot(container);
    try {
      await React.act(async () => { root.render(React.createElement(GlobalPrefetcher)); });
      expect(loader).toHaveBeenCalledTimes(1);
      expect(container.innerHTML).toBe("");
    } finally {
      await React.act(async () => root.unmount());
      window.history.replaceState(null, "", "/");
    }
  });
});

describe("shared lazy loaders", () => {
  it("deduplicates hover, aliases and real lazy rendering, with synchronous warmed rendering", async () => {
    const loader = vi.fn(async () => ({ default: () => React.createElement("span", null, "ready") }));
    const Page = lazyRoute(loader, ["/sales", "/alias/"]);
    prefetchRoute("/sales?x=1");
    prefetchRoute("/alias/#details");
    const first = Page.preload();
    expect(Page.preload()).toBe(first);
    await first;
    expect(loader).toHaveBeenCalledTimes(1);
    const html = renderToString(React.createElement(React.Suspense, { fallback: "loading" }, React.createElement(Page)));
    expect(html).toContain("ready");
    expect(html).not.toContain("loading");
    expect(loader).toHaveBeenCalledTimes(1);
    expect(hasRegisteredRoute("/alias///?tab=x")).toBe(true);
  });
  it("retries an asynchronously rejected preload on the actual navigation", async () => {
    const loader = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(module());
    const Page = lazyRoute(loader, ["/retry"]);
    prefetchRoute("/retry");
    await flush();
    await expect(Page.preload()).resolves.toHaveProperty("default");
    expect(loader).toHaveBeenCalledTimes(2);
  });
  it("swallows synchronous loader failures and allows retry", async () => {
    let fails = true;
    const loader = vi.fn(() => { if (fails) throw new Error("sync"); return Promise.resolve(module()); });
    const Page = lazyRoute(loader, ["/retry"]);
    expect(() => prefetchRoute("/retry")).not.toThrow();
    await flush();
    fails = false;
    await expect(Page.preload()).resolves.toHaveProperty("default");
    expect(loader).toHaveBeenCalledTimes(2);
  });
  it.each([{ saveData: true }, { effectiveType: "2g" }, { effectiveType: "slow-2g" }])("skips all optional warming on constrained connection %j, not actual navigation", async connection => {
    const loader = vi.fn(async () => module());
    const Page = lazyRoute(loader, ["/sales"]);
    network(connection);
    expect(shouldSkipBackgroundPrefetch()).toBe(true);
    prefetchRoute("/sales");
    warmProtectedRouteCode("/sales");
    prefetchRoutesWhenIdle(["/sales"]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(loader).not.toHaveBeenCalled();
    await Page.preload();
    expect(loader).toHaveBeenCalledTimes(1);
  });
});

describe("bounded idle warming", () => {
  it("prioritizes intent ahead of a deduplicated two-route idle budget", async () => {
    const order: string[] = [];
    for (const path of ["/a", "/b", "/c", "/intent"]) lazyRoute(async () => { order.push(path); return module(); }, [path]);
    const cancel = prefetchRoutesWhenIdle(["/a", "/a?x", "/b", "/c"]);
    prefetchRoute("/intent");
    await vi.advanceTimersByTimeAsync(300);
    expect(order).toEqual(["/intent"]);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(order).toEqual(["/intent", "/a", "/b"]);
    cancel();
  });
  it("waits for a slow intent import beyond the quiet window", async () => {
    let resolve!: (value: ReturnType<typeof module>) => void;
    lazyRoute(() => new Promise<ReturnType<typeof module>>(done => { resolve = done; }), ["/intent"]);
    const idleLoader = vi.fn(async () => module());
    lazyRoute(idleLoader, ["/idle"]);
    const cancel = prefetchRoutesWhenIdle(["/idle"]);
    prefetchRoute("/intent");
    await vi.advanceTimersByTimeAsync(5_000);
    expect(idleLoader).not.toHaveBeenCalled();
    resolve(module());
    await vi.advanceTimersByTimeAsync(2_000);
    expect(idleLoader).toHaveBeenCalledTimes(1);
    cancel();
  });
  it("shares in-flight idle/intent imports", async () => {
    let resolve!: (value: ReturnType<typeof module>) => void;
    const loader = vi.fn(() => new Promise<ReturnType<typeof module>>(done => { resolve = done; }));
    lazyRoute(loader, ["/a"]);
    const cancel = prefetchRoutesWhenIdle(["/a"]);
    await vi.advanceTimersByTimeAsync(300);
    prefetchRoute("/a");
    await flush();
    expect(loader).toHaveBeenCalledTimes(1);
    resolve(module());
    await flush();
    cancel();
  });
  it("rechecks network constraints before dispatching queued work", async () => {
    const loader = vi.fn(async () => module());
    lazyRoute(loader, ["/a"]);
    const cancel = prefetchRoutesWhenIdle(["/a"]);
    network({ saveData: true });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(loader).not.toHaveBeenCalled();
    cancel();
  });
  it("does not import in a hidden tab and cancels its retry", async () => {
    const loader = vi.fn(async () => module());
    lazyRoute(loader, ["/a"]);
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    const cancel = prefetchRoutesWhenIdle(["/a"]);
    await vi.advanceTimersByTimeAsync(300);
    expect(loader).not.toHaveBeenCalled();
    cancel();
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(loader).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
