/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement, Suspense } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  __resetRouteRegistryForTests,
  lazyRoute,
  prefetchRoute,
  prefetchRoutesWhenIdle,
  shouldSkipBackgroundPrefetch,
} from "@/lib/lazyRoute";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function page(text: string) {
  return { default: () => createElement("p", null, text) };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("preloadable route components", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    __resetRouteRegistryForTests();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
    Object.defineProperty(navigator, "connection", { value: undefined, configurable: true });
  });

  it("downloads a page once by its path, ignoring query strings and trailing slashes", async () => {
    const loader = vi.fn(async () => page("المبيعات"));
    lazyRoute(loader, ["/sales"]);
    prefetchRoute("/sales?tab=today");
    prefetchRoute("/sales/");
    prefetchRoute("/unknown");
    await flush();
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it("renders a prefetched page in the same pass, without showing the loader", async () => {
    const Sales = lazyRoute(async () => page("صفحة المبيعات"), ["/sales"]);
    await Sales.preload();
    act(() => {
      root.render(createElement(Suspense, { fallback: createElement("span", null, "جاري فتح الصفحة") }, createElement(Sales)));
    });
    expect(container.textContent).toBe("صفحة المبيعات");
  });

  it("still suspends normally for a page that was not prefetched", async () => {
    let resolve!: (module: ReturnType<typeof page>) => void;
    const Debts = lazyRoute(() => new Promise<ReturnType<typeof page>>((done) => { resolve = done; }), ["/debts"]);
    act(() => {
      root.render(createElement(Suspense, { fallback: createElement("span", null, "جاري فتح الصفحة") }, createElement(Debts)));
    });
    expect(container.textContent).toBe("جاري فتح الصفحة");
    await act(async () => {
      resolve(page("الديون"));
      await flush();
    });
    expect(container.textContent).toBe("الديون");
  });

  it("does not cache a failed download, so the next attempt retries", async () => {
    const loader = vi
      .fn<() => Promise<ReturnType<typeof page>>>()
      .mockRejectedValueOnce(new Error("Failed to fetch dynamically imported module"))
      .mockResolvedValueOnce(page("الجرد"));
    const Inventory = lazyRoute(loader, ["/inventory"]);
    prefetchRoute("/inventory");
    await flush();
    await expect(Inventory.preload()).resolves.toEqual(expect.objectContaining({ default: expect.any(Function) }));
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it("warms permitted pages one at a time and stops when cancelled", async () => {
    vi.useFakeTimers();
    const calls: string[] = [];
    lazyRoute(async () => { calls.push("/sales"); return page("a"); }, ["/sales"]);
    lazyRoute(async () => { calls.push("/debts"); return page("b"); }, ["/debts"]);
    lazyRoute(async () => { calls.push("/hr"); return page("c"); }, ["/hr"]);
    const cancel = prefetchRoutesWhenIdle(["/sales", "/sales", "/not-a-route", "/debts", "/hr"]);
    await vi.advanceTimersByTimeAsync(300);
    expect(calls).toEqual(["/sales"]);
    await vi.advanceTimersByTimeAsync(300);
    expect(calls).toEqual(["/sales", "/debts"]);
    cancel();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(calls).toEqual(["/sales", "/debts"]);
  });

  it("skips background warming on Save-Data and 2G connections", () => {
    const loader = vi.fn(async () => page("x"));
    lazyRoute(loader, ["/stats"]);
    Object.defineProperty(navigator, "connection", { value: { saveData: true }, configurable: true });
    expect(shouldSkipBackgroundPrefetch()).toBe(true);
    prefetchRoutesWhenIdle(["/stats"]);
    Object.defineProperty(navigator, "connection", { value: { effectiveType: "2g" }, configurable: true });
    expect(shouldSkipBackgroundPrefetch()).toBe(true);
    Object.defineProperty(navigator, "connection", { value: { effectiveType: "4g" }, configurable: true });
    expect(shouldSkipBackgroundPrefetch()).toBe(false);
    expect(loader).not.toHaveBeenCalled();
    expect(React.version.startsWith("19")).toBe(true);
  });
});
