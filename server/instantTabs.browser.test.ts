/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement as h, type ComponentType } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStoreRoute } from "../client/src/lib/instantStoreRoute";
import { __resetRouteRegistryForTests, lazyRoute, prefetchRoute, prefetchRoutesWhenIdle } from "../client/src/lib/lazyRoute";
import { predictWorkspaceTabs, useSearchPrediction } from "../client/src/lib/workspacePrediction";

const routes = ["/dashboard", "/inventory", "/new-sale", "/sales", "/suppliers", "/purchases", "/account-statements", "/debts", "/installments", "/maintenance", "/accounting", "/reports", "/cash-register"];
const make = (label: string) => ({default: () => h("p", null, label)});
const pending = vi.fn(() => h("span", { role: "status" }, "pending"));
const register = createStoreRoute(pending);
let host: HTMLDivElement;
let root: Root;
function deferred() {
  let finish!: (page: {default: ComponentType}) => void;
  const promise = new Promise<{default: ComponentType}>(resolve => { finish = resolve; });
  return { promise, finish };
}
function Search({ href }: { href?: string }) { useSearchPrediction(href); return null; }
function visible(state: string) { Object.defineProperty(document, "visibilityState", { value: state, configurable: true }); }
beforeEach(() => {
  (globalThis as {IS_REACT_ACT_ENVIRONMENT?: boolean}).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("React", React);
  vi.useFakeTimers();
  pending.mockClear();
  visible("visible");
  __resetRouteRegistryForTests();
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("workspace predictions", () => {
  it.each([
    ["/dashboard", "/new-sale"], ["/sales", "/new-sale"], ["/inventory", "/new-sale"],
    ["/purchases", "/suppliers"], ["/suppliers", "/purchases"], ["/maintenance", "/account-statements"],
    ["/debts", "/account-statements"], ["/installments", "/account-statements"], ["/account-statements", "/debts"],
    ["/reports", "/sales"], ["/cash-register", "/accounting"], ["/accounting", "/account-statements"],
  ])("%s only selects a permitted neighbour", (from, target) => {
    expect(predictWorkspaceTabs(from, routes)[0]).toBe(target);
    expect(predictWorkspaceTabs(from, routes)).toHaveLength(from === "/dashboard" ? 2 : 1);
    expect(predictWorkspaceTabs(from, routes.filter(x => x !== target))).not.toContain(target);
    expect(predictWorkspaceTabs(from, routes.filter(x => x !== from))).toEqual([]);
  });
  it("favours the recent workflow without exposing a removed or unknown path", () => {
    expect(predictWorkspaceTabs("/dashboard", routes, "/debts")).toEqual(["/account-statements", "/installments"]);
    expect(predictWorkspaceTabs("/dashboard", ["/dashboard", "/sales"], "/debts")).toEqual(["/sales"]);
    expect(predictWorkspaceTabs("/sales", ["/sales", "/inventory", "/new-sale"], "/new-sale")).toEqual(["/inventory"]);
    for (const path of ["/new-sale", "/login", "/admin", "/sales/other", "/sales?x=1"]) expect(predictWorkspaceTabs(path, [...routes, path])).toEqual([]);
  });
  it("only prepares the settled search result, cancelling changes and unmounts", async () => {
    const a = vi.fn(async () => make("a")), b = vi.fn(async () => make("b"));
    register(a, ["/sales"]); register(b, ["/inventory"]);
    act(() => root.render(h(Search, { href: "/sales" })));
    await vi.advanceTimersByTimeAsync(80);
    act(() => root.render(h(Search, { href: "/inventory" })));
    await vi.advanceTimersByTimeAsync(120);
    expect(a).not.toHaveBeenCalled(); expect(b).toHaveBeenCalledTimes(1);
    act(() => root.render(h(Search, { href: "/sales" })));
    act(() => root.render(null)); await vi.advanceTimersByTimeAsync(300);
    expect(a).not.toHaveBeenCalled();
  });
  it("does not start another idle import across a route change, but intent takes priority", async () => {
    const slow = deferred(); const next = vi.fn(async () => make("next")); const intent = vi.fn(async () => make("intent"));
    lazyRoute(() => slow.promise, ["/slow"]); lazyRoute(next, ["/next"]); lazyRoute(intent, ["/intent"]);
    const cancel = prefetchRoutesWhenIdle(["/slow"]); await vi.advanceTimersByTimeAsync(300); cancel();
    const stop = prefetchRoutesWhenIdle(["/next"]); await vi.advanceTimersByTimeAsync(600);
    expect(next).not.toHaveBeenCalled(); prefetchRoute("/intent"); expect(intent).toHaveBeenCalledOnce();
    slow.finish(make("slow")); await vi.advanceTimersByTimeAsync(4000); expect(next).toHaveBeenCalledOnce(); stop();
  });
});

describe("instant store routes", () => {
  it("does not mount the page or call its hooks during prediction and has no warmed placeholder", async () => {
    const render = vi.fn(() => h("p", null, "inventory"));
    const load = vi.fn(async () => ({default: render}));
    const Page = register(load, ["/inventory"]);
    prefetchRoute("/inventory?tab=stock"); prefetchRoute("/inventory"); await vi.advanceTimersByTimeAsync(0);
    expect(render).not.toHaveBeenCalled(); expect(load).toHaveBeenCalledOnce();
    act(() => root.render(h(Page))); expect(host.textContent).toBe("inventory"); expect(pending).not.toHaveBeenCalled();
  });
  it("replaces the previous page immediately and reveals new content without advancing timers", async () => {
    const slow = deferred(); const load = vi.fn(() => slow.promise); const Page = register(load, ["/sales"]);
    act(() => root.render(h("p", null, "old row"))); prefetchRoute("/sales");
    act(() => root.render(h(Page))); expect(host.textContent).toBe("pending"); expect(load).toHaveBeenCalledOnce();
    await act(async () => { slow.finish(make("sales")); }); expect(host.textContent).toBe("sales");
  });
  it("a late first import cannot replace the last selection", async () => {
    const slow = deferred(); const A = register(() => slow.promise, ["/sales"]); const B = register(async () => make("B"), ["/debts"]);
    act(() => root.render(h(A))); await act(async () => { root.render(h(B)); });
    await act(async () => { slow.finish(make("A")); }); expect(host.textContent).toBe("B");
  });
  it("retries failed speculation when the real route is opened", async () => {
    const loader = vi.fn().mockRejectedValueOnce(new Error("no network")).mockResolvedValue(make("ready"));
    const Page = register(loader, ["/sales"]); prefetchRoute("/sales"); await vi.advanceTimersByTimeAsync(0);
    await act(async () => { root.render(h(Page)); }); expect(loader).toHaveBeenCalledTimes(2); expect(host.textContent).toBe("ready");
  });
  it("skips hidden intent, without blocking actual navigation on a constrained connection", async () => {
    const load = vi.fn(async () => make("page")); const Page = register(load, ["/sales"]);
    visible("hidden"); prefetchRoute("/sales"); expect(load).not.toHaveBeenCalled(); visible("visible");
    Object.defineProperty(navigator, "connection", {configurable: true, value:{saveData:true}});
    try {
      prefetchRoute("/sales"); expect(load).not.toHaveBeenCalled(); await act(async () => {root.render(h(Page));}); expect(host.textContent).toBe("page");
    } finally { Object.defineProperty(navigator, "connection", {configurable:true,value:undefined}); }
  });
});
