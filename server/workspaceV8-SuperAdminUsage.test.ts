/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UsagePage } from "./superAdminUsage";

const state = vi.hoisted(() => ({
  query: {
    data: undefined as UsagePage | undefined,
    isLoading: false,
    isFetching: false,
    isError: false,
    refetch: vi.fn(),
  },
  inputs: [] as unknown[],
}));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    superAdmin: {
      getUsageStats: {
        useQuery: (input: unknown) => {
          state.inputs.push(input);
          return state.query;
        },
      },
    },
  },
}));

import SuperAdminUsage from "@/pages/SuperAdminUsage";
import { WorkspaceLocaleProvider } from "@/contexts/WorkspaceLocale";

let root: Root;
let host: HTMLDivElement;
// This is a bounded server page, not the old complete collection. Totals,
// maxima and ranks are supplied by the server before matching/pagination.
const fixture: UsagePage = {
  stores: [
    { storeId: "synthetic-a", storeName: "Alpha", sales: 1000, inventory: 100, users: 3, rank: 1 },
    { storeId: "synthetic-b", storeName: "Beta", sales: 100, inventory: 10, users: 1, rank: 2 },
  ],
  totals: { stores: 2, sales: 1100, inventory: 110, users: 4 },
  maxima: { sales: 1000, inventory: 100 },
  matchedCount: 2,
  page: 1,
  pageSize: 25,
  updatedAt: "2026-11-21T21:00:00.000Z",
};
const betaPage: UsagePage = { ...fixture, stores: [fixture.stores[1]], matchedCount: 1 };
async function render() {
  await act(async () => root.render(createElement(WorkspaceLocaleProvider, null, createElement(SuperAdminUsage))));
}
async function search(value: string) {
  const input = host.querySelector<HTMLInputElement>("#usage-store-search")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function settleSearch() {
  await act(async () => vi.advanceTimersByTime(250));
}
function button(label: string) {
  const found = [...host.querySelectorAll<HTMLButtonElement>("button")].find(node => node.textContent?.trim() === label);
  expect(found, label).toBeDefined();
  return found!;
}
function deferred() {
  let reject!: (error: Error) => void;
  const promise = new Promise<unknown>((_resolve, no) => { reject = no; });
  return { promise, reject };
}
function statuses() {
  return [...host.querySelectorAll('[role="status"]')].map(node => node.textContent).join(" ");
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("React", React);
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { callback(0); return 1; });
  vi.stubGlobal("scrollTo", vi.fn());
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  state.query.refetch.mockReset();
  state.inputs.length = 0;
  Object.assign(state.query, { data: undefined, isLoading: false, isFetching: false, isError: false });
  localStorage.setItem("milon-workspace-locale", "en");
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Workspace v8 SuperAdminUsage presentation", () => {
  it("awaits a read retry, blocks duplicate clicks and keeps failure distinct from zero/empty after rejection", async () => {
    state.query.isError = true;
    const pending = deferred();
    state.query.refetch.mockReturnValue(pending.promise);
    await render();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("could not be loaded");
    expect(host.querySelector("table")).toBeNull();
    expect(host.querySelector(".milon-v8-number")).toBeNull();
    const retry = button("Retry");
    await act(async () => { retry.click(); retry.click(); });
    expect(state.query.refetch).toHaveBeenCalledTimes(1);
    expect(state.query.refetch).toHaveBeenCalledWith();
    expect(button("Retrying…").disabled).toBe(true);
    expect(button("Refreshing…").disabled).toBe(true);
    expect(host.querySelector("table")).toBeNull();
    await act(async () => pending.reject(new Error("Synthetic read failure")));
    expect(button("Retry").disabled).toBe(false);
    expect(button("Refresh reading").disabled).toBe(false);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("could not be loaded");
    expect(host.textContent).not.toContain("No store data");
    expect(state.inputs.length).toBeGreaterThan(0);
    for (const input of state.inputs) expect(input).toEqual({ search: "", page: 1, pageSize: 25 });
  });

  it("preserves server-search draft and focus through background refresh/rejection without changing global ranks, totals or bar maxima", async () => {
    state.query.data = fixture;
    await render();
    await search("Beta");
    await act(async () => vi.advanceTimersByTime(249));
    expect(state.inputs.at(-1)).toEqual({ search: "", page: 1, pageSize: 25 });
    expect(host.querySelectorAll("tbody tr")).toHaveLength(2);
    await act(async () => vi.advanceTimersByTime(1));
    expect(state.inputs.at(-1)).toEqual({ search: "Beta", page: 1, pageSize: 25 });
    // The transport completes the matching server read; the client must not
    // recompute Beta's global rank or denominators from this single row.
    state.query.data = betaPage;
    await render();
    const input = host.querySelector<HTMLInputElement>("#usage-store-search")!;
    input.focus();
    const row = host.querySelector("tbody tr")!;
    expect(row.textContent).toContain("Beta");
    expect(row.querySelector("td bdi")?.textContent).toBe("2");
    const bars = [...row.querySelectorAll<HTMLElement>('[style*="width"]')];
    expect(bars.map(bar => bar.style.width)).toEqual(["10%", "10%"]);
    expect(host.textContent).toContain("1,100");
    expect(statuses()).toContain("Showing 1 of 1 matching stores");
    const timestamp = host.querySelector("time")!;
    expect(timestamp.dateTime).toBe(fixture.updatedAt);
    expect(timestamp.textContent).toBe(new Date(fixture.updatedAt).toLocaleString("en-US", { timeZone: "Asia/Baghdad" }));
    Object.assign(state.query, { isFetching: true });
    await render();
    expect(host.querySelector("#usage-store-search")).toBe(input);
    expect(input.value).toBe("Beta");
    expect(document.activeElement).toBe(input);
    expect(statuses()).toContain("last successful read");
    Object.assign(state.query, { isFetching: false, isError: true });
    await render();
    expect(input.value).toBe("Beta");
    expect(document.activeElement).toBe(input);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("update failed");
    const pending = deferred();
    state.query.refetch.mockReturnValue(pending.promise);
    const inputsBeforeRetry = state.inputs.length;
    await act(async () => button("Retry").click());
    expect(button("Retrying…").disabled).toBe(true);
    expect(input.value).toBe("Beta");
    await act(async () => pending.reject(new Error("Synthetic refresh failure")));
    expect(input.value).toBe("Beta");
    expect(host.querySelector("tbody tr")?.textContent).toContain("Beta");
    expect(host.querySelector("time")).toBe(timestamp);
    expect(timestamp.dateTime).toBe(fixture.updatedAt);
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
    for (const sent of state.inputs.slice(inputsBeforeRetry)) expect(sent).toEqual({ search: "Beta", page: 1, pageSize: 25 });
    await act(async () => button("Clear search").click());
    expect(input.value).toBe("");
    expect(document.activeElement).toBe(input);
    await settleSearch();
    expect(state.inputs.at(-1)).toEqual({ search: "", page: 1, pageSize: 25 });
    state.query.data = fixture;
    await render();
    expect(host.querySelectorAll("tbody tr")).toHaveLength(2);
  });

  it("separates a server-unmatched search, an out-of-range page, a successful empty database and initial loading", async () => {
    state.query.isLoading = true;
    await render();
    expect(statuses()).toContain("Loading");
    expect(host.querySelector(".milon-v8-number")).toBeNull();
    Object.assign(state.query, { data: fixture, isLoading: false });
    await render();
    await search("missing");
    await settleSearch();
    expect(state.inputs.at(-1)).toEqual({ search: "missing", page: 1, pageSize: 25 });
    state.query.data = { ...fixture, stores: [], matchedCount: 0 };
    await render();
    expect(host.textContent).toContain("No stores match your search");
    expect(host.textContent).not.toContain("No store data in this read");
    expect(host.textContent).toContain("1,100");
    state.query.data = { ...fixture, matchedCount: 26, totals: { ...fixture.totals, stores: 26 }, stores: Array.from({ length: 25 }, (_, index) => ({ storeId: `synthetic-match-${index + 1}`, storeName: `missing ${index + 1}`, sales: 0, inventory: 0, users: 0, rank: index + 1 })) };
    await render();
    await act(async () => button("Last page").click());
    expect(state.inputs.at(-1)).toEqual({ search: "missing", page: 2, pageSize: 25 });
    // A subsequent read can shrink the matched set while page 2 stays selected.
    state.query.data = { ...fixture, stores: [], matchedCount: 2, page: 2 };
    await render();
    expect(host.textContent).toContain("This page is empty; go to the last available page");
    expect(host.textContent).not.toContain("No stores match your search");
    state.query.data = { ...fixture, stores: [], matchedCount: 0, page: 2, totals: { stores: 0, sales: 0, inventory: 0, users: 0 }, maxima: { sales: 0, inventory: 0 } };
    await render();
    expect(host.textContent).toContain("No store data in this read");
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.querySelectorAll("th[scope=col]")).toHaveLength(5);
    expect(host.querySelector("td")?.getAttribute("colspan")).toBe("5");
  });

  it("preserves the server order, page and global summaries when only the last zero-activity store is returned", async () => {
    const firstPage: UsagePage = {
      ...fixture,
      stores: [...fixture.stores, ...Array.from({ length: 23 }, (_, index) => ({
        storeId: `synthetic-zero-${String(index + 3).padStart(2, "0")}`,
        storeName: `Zero activity ${index + 3}`,
        sales: 0, inventory: 0, users: 0, rank: index + 3,
      }))],
      matchedCount: 26,
      totals: { ...fixture.totals, stores: 26 },
    };
    state.query.data = firstPage;
    await render();
    expect(host.querySelectorAll("tbody tr")).toHaveLength(25);
    expect([...host.querySelectorAll("tbody tr td:first-child")].map(cell => cell.textContent)).toEqual(firstPage.stores.map(store => String(store.rank)));
    await act(async () => button("Last page").click());
    expect(state.inputs.at(-1)).toEqual({ search: "", page: 2, pageSize: 25 });
    state.query.data = { ...firstPage, page: 2, stores: [{ storeId: "synthetic-zero-26", storeName: "Zero activity 26", sales: 0, inventory: 0, users: 0, rank: 26 }] };
    await render();
    expect(host.querySelector("tbody tr td bdi")?.textContent).toBe("26");
    expect(host.querySelectorAll("tbody tr")).toHaveLength(1);
    expect(statuses()).toContain("Showing 1 of 26 matching stores");
    expect(host.textContent).toContain("1,100");
    expect([...host.querySelectorAll<HTMLElement>('tbody [style*="width"]')].map(bar => bar.style.width)).toEqual(["0%", "0%"]);
    expect(button("Next").disabled).toBe(true);
    expect(button("Last page").disabled).toBe(true);
    await search("Zero");
    await settleSearch();
    expect(state.inputs.at(-1)).toEqual({ search: "Zero", page: 1, pageSize: 25 });
  });

  it.each(["ar", "en"] as const)("uses the existing %s locale and a named keyboard-focusable scroll region", async language => {
    localStorage.setItem("milon-workspace-locale", language);
    state.query.data = fixture;
    await render();
    const page = host.querySelector('[data-milon-page="SuperAdminUsage"]')!;
    expect(page.getAttribute("lang")).toBe(language);
    expect(page.getAttribute("dir")).toBe(language === "ar" ? "rtl" : "ltr");
    expect(host.querySelector('label[for="usage-store-search"]')?.textContent).toBe(language === "ar" ? "البحث باسم المتجر" : "Search by store name");
    const region = host.querySelector<HTMLElement>('[role="region"]')!;
    expect(region.getAttribute("tabindex")).toBe("0");
    expect(region.getAttribute("aria-label")).toBe(language === "ar" ? "جدول مقارنة استخدام المتاجر" : "Store usage comparison table");
    expect(region.getAttribute("aria-describedby")).toBe("usage-comparison-description usage-scroll-hint");
    region.focus();
    expect(document.activeElement).toBe(region);
    expect(host.querySelector("th[scope=row] bdi")?.getAttribute("dir")).toBe("auto");
    expect(host.querySelector(".milon-v8-number")?.textContent).toBe(new Intl.NumberFormat(language === "ar" ? "ar-IQ" : "en-US").format(2));
    expect(host.textContent).toContain(language === "ar" ? "لا يمثل حصة اشتراك" : "not a subscription quota");
    expect(host.textContent).toContain(language === "ar" ? "تقييماً مالياً" : "financial rating");
    expect(host.querySelector("time")?.textContent).toBe(new Date(fixture.updatedAt).toLocaleString(language === "ar" ? "ar-IQ" : "en-US", { timeZone: "Asia/Baghdad" }));
  });
});
