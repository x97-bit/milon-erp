/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider, keepPreviousData, useQuery } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PartyCard } from "./partyBrowse";

const h = vi.hoisted(() => ({
  locale: "en",
  grants: ["debts"] as string[],
  reads: vi.fn(),
  write: vi.fn(),
  replies: new Map<string, unknown>(),
}));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ locale: h.locale }) }));
vi.mock("@/hooks/usePermissions", () => ({
  usePermissions: () => ({ canView: (key: string) => h.grants.includes(key), permissions: {} }),
}));
vi.mock("@/components/statements/PartyPanel", () => ({
  PartyPanel: ({ item }: any) => createElement("div", { "data-selected-account": item.key }, item.name),
}));
vi.mock("@/components/statements/PartyEditor", () => ({ NewParty: () => null }));
vi.mock("@/components/statements/GlobalPartySelector", () => ({ GlobalPartySelector: () => null }));
vi.mock("@/components/statements/UnifiedReview", () => ({ UnifiedReview: () => null }));
vi.mock("@/components/statements/UnifiedEditor", () => ({ UnifiedEditor: () => null }));
vi.mock("@/components/statements/UnifiedReportView", () => ({ UnifiedReportView: () => null }));
vi.mock("@/components/statements/DirectStatement", () => ({ DirectStatement: () => null }));
vi.mock("@/lib/trpc", () => {
  const preferences = { version: 0, settings: { stars: [], recent: [], list: false }, unified: { enabled: false } };
  function node(path = ""): any {
    return new Proxy(() => undefined, { get(_, prop) {
      const key = String(prop);
      if (key === "useQuery") return (input: any, options: any = {}) => useQuery({
        ...options,
        queryKey: [path, input],
        queryFn: async () => {
          if (path === "partyDirectory.preferences") return preferences;
          if (path !== "partyBrowse.list") throw new Error(`Unexpected query: ${path}`);
          h.reads(input);
          const reply = h.replies.get(`${input.filter}:${input.q}`);
          if (reply instanceof Error) throw reply;
          return await (reply ?? { items: [], total: 0, more: false });
        },
      });
      if (key === "useMutation") return () => ({ mutateAsync: h.write });
      if (key === "useUtils") return () => ({
        partyDirectory: { preferences: { setData: vi.fn() } },
        partyBrowse: { invalidate: vi.fn() },
      });
      return node(path ? `${path}.${key}` : key);
    } });
  }
  return { trpc: node() };
});
import { Hub } from "@/components/statements/Hub";

// Same display name deliberately does NOT mean the same person or obligation.
const profile: PartyCard = {
  key: "customer:profile23", kind: "customer", name: "Shared fixture name", code: "PROFILE-23",
  metric: "debts", iqd: 0, usd: 0,
};
const debt: PartyCard = {
  key: "debt:independent23", kind: "debt", name: "Shared fixture name", code: "DEBT-23",
  metric: "receivable", iqd: 2500, usd: 0, review: true, debtCurrency: "IQD", debtCount: 1,
};
function result(items: PartyCard[], extra: Record<string, unknown> = {}) {
  return { items, total: items.length, more: false, ...extra };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
let root: Root | undefined;
let container: HTMLDivElement;
let client: QueryClient;
async function flush(ms = 0) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}
async function render() {
  if (!root) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  }
  await act(async () => root!.render(createElement(QueryClientProvider, { client }, createElement(Hub))));
  await flush();
}
async function type(value: string) {
  const input = container.querySelector<HTMLInputElement>('input[type="search"]')!;
  expect(input).not.toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function click(selector: string) {
  const button = container.querySelector<HTMLButtonElement>(selector);
  expect(button, selector).not.toBeNull();
  await act(async () => button!.click());
  await flush();
}
const text = () => container.textContent ?? "";
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("React", React);
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Network forbidden in discovery fixture"); }));
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  h.locale = "en";
  h.grants = ["debts"];
  h.reads.mockReset();
  h.write.mockReset().mockImplementation(async ({ settings }) => ({ settings, version: 1 }));
  h.replies.clear();
  sessionStorage.clear();
  localStorage.clear();
  window.history.replaceState(null, "", "/account-statements?keep=fixture23");
  // Exercise previous-key placeholders rather than using a static hook stub.
  client = new QueryClient({ defaultOptions: { queries: {
    retry: false, gcTime: Infinity, placeholderData: keepPreviousData,
  } } });
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  client.clear();
  container?.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("statement discovery 23 · real query observer, synthetic fixture", () => {
  it.each([
    ["en", "ltr", "Independent debt · Not linked to a verified customer"],
    ["ar", "rtl", "دين مستقل · بلا ارتباط موثّق بزبون"],
    ["ckb", "rtl", "قەرزی سەربەخۆ · بە کڕیارێکەوە نەبەستراوەی پشتڕاستکراو"],
  ])("keeps one default directory and separate identities in %s", async (locale, dir, source) => {
    h.locale = locale;
    h.replies.set("all:", result([profile, debt], { unlinkedCount: 1 }));
    await render();
    expect(h.reads).toHaveBeenCalledTimes(1);
    expect(h.reads).toHaveBeenCalledWith({ filter: "all", q: "", offset: 0, includeUnlinked: true });
    expect(container.querySelector(".sh-root")?.getAttribute("dir")).toBe(dir);
    expect(container.querySelectorAll(".sh-card")).toHaveLength(2);
    expect(container.querySelector('.sh-card[data-kind="debt"]')?.textContent).toContain(source);
    expect(container.querySelector('.sh-card[data-kind="customer"]')?.textContent).not.toContain(source);
    expect(container.querySelector(".sh-search b[aria-live]")?.textContent).toBe("2");
    expect(container.querySelectorAll('[data-open-review], .pc-warn')).toHaveLength(0);
    expect(container.querySelectorAll('[data-filter="review"]')).toHaveLength(1);
    expect(container.querySelector('[data-filter="review"]')?.textContent).toContain(" · 1");
    expect(container.querySelector('details.sh-filters')?.hasAttribute('open')).toBe(false);
    expect(container.querySelectorAll('.sh-identity bdi[dir="ltr"]')).toHaveLength(2);
    expect(fetch).not.toHaveBeenCalled();
    expect(h.write).not.toHaveBeenCalled();
    await click('.sh-card[data-kind="debt"] .sh-pick');
    expect(container.querySelector("[data-selected-account]")?.getAttribute("data-selected-account")).toBe(debt.key);
    expect(container.querySelector('.sh-card[data-kind="customer"]')?.getAttribute("data-active")).toBe("false");
  });

  it("reports no customer, not no debt; returns to all with the same local search", async () => {
    h.replies.set("all:", result([profile, debt]));
    h.replies.set("all:DEBT-23", result([debt], { unlinkedCount: 1 }));
    h.replies.set("customer:DEBT-23", result([], { unlinkedCount: 1 }));
    await render();
    await type("DEBT-23");
    await flush(220);
    await flush();
    await click('[data-filter="customer"]');
    expect(text()).toContain("No matching customers in this filter");
    expect(text()).not.toContain("No matching debts");
    expect(text()).not.toContain("Matches found only in review");
    expect(container.querySelector('[data-filter="all"]')?.textContent).toContain("same search");
    const historyLength = window.history.length;
    await click('[data-filter="all"]');
    expect(container.querySelector<HTMLInputElement>('input[type="search"]')?.value).toBe("DEBT-23");
    expect(h.reads.mock.calls.some(([input]) => input.filter === "all" && input.q === "DEBT-23" && input.includeUnlinked === true)).toBe(true);
    expect(container.querySelectorAll('.sh-card[data-kind="debt"]')).toHaveLength(1);
    expect(window.location.search).not.toContain("DEBT-23");
    expect(new URLSearchParams(window.location.search).get("keep")).toBe("fixture23");
    expect(window.history.length).toBe(historyLength);
    expect(h.write).not.toHaveBeenCalled();
  });

  it("does not turn an empty debt filter into a claim about customer identity or hidden data", async () => {
    h.grants = ["debts"];
    h.replies.set("all:", result([profile]));
    h.replies.set("debt:", result([], { unlinkedCount: 0 }));
    await render();
    await click('[data-filter="debt"]');
    expect(text()).toContain("No matching debts in this filter");
    expect(text()).not.toContain("No matching customers");
    expect(container.querySelector('[data-filter="employee"]')).toBeNull();
    expect(container.querySelector('[data-filter="delivery"]')).toBeNull();
    expect(text()).not.toMatch(/hidden|unauthorized|restricted records/i);
    expect(container.querySelector('[data-open-review]')).toBeNull();
    expect(h.reads.mock.calls.every(([input]) => !["employee", "delivery"].includes(input.filter))).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("clears selection immediately and rejects stale placeholders and late previous responses", async () => {
    const first = deferred<ReturnType<typeof result>>();
    const second = deferred<ReturnType<typeof result>>();
    h.replies.set("all:", result([profile]));
    h.replies.set("all:first", first.promise);
    h.replies.set("all:second", second.promise);
    await render();
    await click(".sh-pick");
    expect(container.querySelector("[data-selected-account]")).not.toBeNull();
    await type("first");
    expect(container.querySelector("[data-selected-account]")).toBeNull();
    expect(container.querySelectorAll(".sh-card")).toHaveLength(0);
    expect(text()).toContain("Loading accounts");
    await flush(220);
    await type("second");
    await flush(220);
    await act(async () => first.resolve(result([{ ...profile, name: "STALE FIRST RESPONSE" }])));
    await flush();
    expect(text()).not.toContain("STALE FIRST RESPONSE");
    expect(text()).not.toContain("No matching accounts");
    expect(container.querySelector(".sh-search b[aria-live]")?.textContent).toBe("…");
    await act(async () => second.resolve(result([debt])));
    await flush();
    expect(text()).not.toContain("Loading accounts");
    expect(container.querySelector('.sh-card[data-kind="debt"]')).not.toBeNull();
    expect(h.reads.mock.calls.map(([input]) => input.q)).toEqual(["", "first", "second"]);
  });

  it("retries a failed lookup only through the existing action, without a false empty state", async () => {
    h.replies.set("all:", new Error("synthetic unavailable"));
    await render();
    expect(text()).toContain("Accounts unavailable");
    const retry = deferred<ReturnType<typeof result>>();
    h.replies.set("all:", retry.promise);
    await click('[role="alert"] button');
    expect(text()).toContain("Loading accounts");
    expect(text()).not.toContain("Accounts unavailable");
    expect(text()).not.toContain("No matching accounts");
    expect(container.querySelector(".sh-scope")).toBeNull();
    await act(async () => retry.resolve(result([debt])));
    await flush();
    expect(container.querySelectorAll(".sh-card")).toHaveLength(1);
    expect(text()).not.toContain("Loading accounts");
    expect(h.reads).toHaveBeenCalledTimes(2);
    expect(fetch).not.toHaveBeenCalled();
    expect(h.write).not.toHaveBeenCalled();
  });

  it("keeps failure distinct from empty and from the next search's debounce", async () => {
    h.replies.set("all:", new Error("synthetic unavailable"));
    h.replies.set("all:next", result([]));
    await render();
    expect(text()).toContain("Accounts unavailable");
    expect(text()).not.toContain("No matching accounts");
    expect(container.querySelector(".sh-search b[aria-live]")?.textContent).toBe("—");
    await type("next");
    expect(text()).toContain("Loading accounts");
    expect(text()).not.toContain("Accounts unavailable");
    expect(container.querySelector('[role="alert"]')).toBeNull();
    await flush(220);
    await flush();
    expect(text()).toContain("No matching accounts");
    expect(text()).not.toContain("Accounts unavailable");
    expect(container.querySelector(".sh-search b[aria-live]")?.textContent).toBe("0");
    expect(h.reads).toHaveBeenCalledTimes(2);
    expect(fetch).not.toHaveBeenCalled();
    expect(h.write).not.toHaveBeenCalled();
  });
});
