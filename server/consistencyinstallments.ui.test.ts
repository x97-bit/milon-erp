/* @vitest-environment jsdom */
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  accounts: [] as any[], profiles: [] as any[], inputs: [] as any[],
  loading: false, fetching: false, placeholder: false, error: false,
  emptyNext: false, rtl: false, selected: vi.fn(), clear: vi.fn(), options: [] as any[],
}));
vi.mock("@/lib/trpc", () => ({ trpc: {
  customerDirectory: { search: { useQuery: (input: any, options: any) => {
    h.inputs.push(input); h.options.push(options);
    const offset = input.offset || 0, accountOffset = input.unlinkedOffset || 0;
    return { data: {
      items: h.profiles.slice(offset, offset + 20), hasMore: offset + 20 < h.profiles.length, exactNameCount: 0,
      unlinked: h.emptyNext && accountOffset ? [] : h.accounts.slice(accountOffset, accountOffset + 6),
      unlinkedHasMore: !h.emptyNext && accountOffset + 6 < h.accounts.length,
    }, isLoading: h.loading, isFetching: h.fetching, isError: h.error, isPlaceholderData: h.placeholder, refetch: vi.fn() };
  } } },
} }));
vi.mock("@/components/sales/pos/UseAccountAsCustomer", () => ({ UseAccountAsCustomer: ({ card, close }: any) => React.createElement("div", { "data-testid": "account-confirm", "data-id": card.id }, React.createElement("button", { onClick: close }, "Close confirmation")) }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ text: (ar: string, en: string) => h.rtl ? ar : en, isRtl: h.rtl }) }));
vi.mock("@/hooks/useMobile", () => ({ useIsMobile: () => false }));
import { PosCustomerPicker } from "@/components/sales/pos/PosCustomerPicker";

let root: ReturnType<typeof createRoot>;
let host: HTMLDivElement;
const account = (n: number) => ({ id: `a-${n}`, name: `Account ${n}`, code: `A-${n}`, phone: null, version: 1 });
const profile = (n: number) => ({ id: `c-${n}`, name: `Profile ${n}`, publicCode: `C-${n}`, phone: null });
const lastInput = () => h.inputs.at(-1);
const button = (label: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find(x => x.textContent === label);
const suggestions = () => [...host.querySelectorAll<HTMLButtonElement>("button")].filter(x => x.textContent?.includes(h.rtl ? "استخدام الحساب كزبون" : "Use account as customer"));
async function click(element: HTMLElement) { await act(async () => element.click()); }
// Capture the actual old React callback: a DOM node may be reused with NEW props.
function capturedClick(element: HTMLElement) {
  const key = Object.keys(element).find(x => x.startsWith("__reactProps$"))!;
  const callback = (element as any)[key].onClick;
  return async () => { await act(async () => callback()); };
}
async function render(patch: Record<string, unknown> = {}) {
  await act(async () => root.render(React.createElement(PosCustomerPicker, { name: "Account", phone: "", selected: null, scope: "installment", onSelect: h.selected, onClear: h.clear, ...patch })));
}
async function open(patch: Record<string, unknown> = {}) {
  await render(patch);
  await act(async () => host.querySelector("input")!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
}
async function changeQuery(value: string) {
  await act(async () => {
    const input = host.querySelector<HTMLInputElement>("input")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
beforeEach(() => {
  Object.assign(globalThis, { React, IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  h.accounts = Array.from({ length: 7 }, (_, n) => account(n + 1)); h.profiles = [];
  h.inputs = []; h.options = []; h.loading = false; h.fetching = false; h.placeholder = false; h.error = false; h.emptyNext = false; h.rtl = false;
  h.selected.mockReset(); h.clear.mockReset();
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers(); });

describe("B4 unlinked picker continuation on the real CustomerCombobox", () => {
  it("shows More accounts with items empty, reaches the seventh, and does not select automatically", async () => {
    await open();
    expect(suggestions()).toHaveLength(6); expect(button("More results")).toBeUndefined();
    await click(button("More accounts")!);
    expect(lastInput()).toEqual({ query: "Account", scope: "installment", unlinkedOffset: 6 });
    expect(suggestions()).toHaveLength(1); expect(suggestions()[0].textContent).toContain("Account 7");
    expect(button("More accounts")).toBeUndefined(); expect(h.selected).not.toHaveBeenCalled();
    await click(suggestions()[0]);
    expect(host.querySelector("[data-testid=account-confirm]")?.getAttribute("data-id")).toBe("a-7");
    expect(h.selected).not.toHaveBeenCalled();
  });

  it("blocks double paging and stale account callbacks before and after the next page renders", async () => {
    await open();
    const key = (element: HTMLElement) => Object.keys(element).find(x => x.startsWith("__reactProps$"))!;
    const more = button("More accounts")!, firstAccount = suggestions()[0];
    const oldMore = (more as any)[key(more)].onClick, oldAccount = (firstAccount as any)[key(firstAccount)].onClick;
    await act(async () => { oldMore(); oldMore(); oldAccount(); });
    expect(lastInput()).toEqual({ query: "Account", scope: "installment", unlinkedOffset: 6 });
    expect(host.querySelector("[data-testid=account-confirm]")).toBeNull();
    expect(suggestions()[0].textContent).toContain("Account 7");
    await act(async () => { oldMore(); oldAccount(); });
    expect(lastInput().unlinkedOffset).toBe(6);
    expect(host.querySelector("[data-testid=account-confirm]")).toBeNull();
    await click(suggestions()[0]);
    expect(host.querySelector("[data-testid=account-confirm]")?.getAttribute("data-id")).toBe("a-7");
    expect(h.selected).not.toHaveBeenCalled();
  });

  it("keeps account and profile pages independent in a mixed result", async () => {
    h.profiles = Array.from({ length: 41 }, (_, n) => profile(n + 1));
    await open(); await click(button("More results")!);
    expect(lastInput()).toEqual({ query: "Account", scope: "installment", offset: 20 });
    expect(suggestions()).toHaveLength(6);
    expect(host.querySelector("[role=option]")?.textContent).toContain("Profile 21");
    await click(button("More accounts")!);
    expect(lastInput()).toEqual({ query: "Account", scope: "installment", offset: 20, unlinkedOffset: 6 });
    expect(host.querySelectorAll("[role=option]")).toHaveLength(20);
    expect(host.querySelector("[role=option]")?.textContent).toContain("Profile 21");
    expect(suggestions()[0].textContent).toContain("Account 7");
    await click(button("More results")!);
    expect(lastInput()).toEqual({ query: "Account", scope: "installment", offset: 40, unlinkedOffset: 6 });
    expect(host.querySelectorAll("[role=option]")).toHaveLength(1);
    await click(button("First accounts")!);
    expect(lastInput()).toEqual({ query: "Account", scope: "installment", offset: 40 });
    expect(suggestions()).toHaveLength(6);
    await click(button("First results")!);
    expect(lastInput()).toEqual({ query: "Account", scope: "installment" });
  });

  it.each([0, 6])("does not invent continuation for %i unlinked results", async count => {
    h.accounts = h.accounts.slice(0, count); await open();
    expect(suggestions()).toHaveLength(count); expect(button("More accounts")).toBeUndefined();
    expect(h.selected).not.toHaveBeenCalled();
  });

  it("lets an empty continued account page return to the first page without touching profile offset", async () => {
    h.profiles = Array.from({ length: 21 }, (_, n) => profile(n + 1));
    await open(); await click(button("More results")!); await click(button("More accounts")!);
    h.emptyNext = true; await render();
    expect(suggestions()).toHaveLength(0); expect(button("First accounts")).toBeDefined();
    await click(button("First accounts")!);
    expect(lastInput()).toEqual({ query: "Account", scope: "installment", offset: 20 });
    expect(suggestions()).toHaveLength(6); expect(host.querySelector("[role=option]")?.textContent).toContain("Profile 21");
  });

  it.each(["loading", "fetching", "placeholder", "error"] as const)("hides stale suggestions/continuation and rejects captured actions while %s", async state => {
    await open(); const staleAccount = capturedClick(suggestions()[0]), staleMore = capturedClick(button("More accounts")!);
    h[state] = true; await render();
    expect(suggestions()).toHaveLength(0); expect(button("More accounts")).toBeUndefined();
    await staleAccount(); await staleMore();
    expect(lastInput().unlinkedOffset).toBeUndefined(); expect(host.querySelector("[data-testid=account-confirm]")).toBeNull();
    expect(h.selected).not.toHaveBeenCalled();
    h[state] = false; await render(); expect(button("More accounts")).toBeDefined();
  });

  it("resets both offsets on a new query, rejects old handlers during debounce, and preserves fast keyed query options", async () => {
    h.profiles = Array.from({ length: 21 }, (_, n) => profile(n + 1));
    await open(); await click(button("More results")!); await click(button("More accounts")!);
    const staleAccount = capturedClick(suggestions()[0]), staleFirst = capturedClick(button("First accounts")!);
    await changeQuery("New search");
    expect(suggestions()).toHaveLength(0); await staleAccount(); await staleFirst();
    expect(host.querySelector("[data-testid=account-confirm]")).toBeNull();
    await act(async () => vi.advanceTimersByTime(200));
    expect(lastInput()).toEqual({ query: "New search", scope: "installment" });
    expect(h.options.at(-1)).toMatchObject({ placeholderData: undefined, staleTime: 0, gcTime: 0, refetchOnWindowFocus: true, refetchOnReconnect: true });
  });

  it("guards detached handlers across scope, disabled, and a new selected profile", async () => {
    await open(); const staleMore = capturedClick(button("More accounts")!), staleAccount = capturedClick(suggestions()[0]);
    await render({ scope: "debt" }); await staleMore(); await staleAccount();
    expect(lastInput()).toEqual({ query: "Account", scope: "debt" });
    expect(host.querySelector("[data-testid=account-confirm]")).toBeNull();
    await render({ disabled: true }); await staleMore(); await staleAccount();
    expect(host.querySelector("[data-testid=account-confirm]")).toBeNull(); expect(h.options.at(-1).enabled).toBe(false);
    await render({ selected: profile(1) }); await staleMore(); await staleAccount();
    expect(host.querySelector("[data-testid=account-confirm]")).toBeNull(); expect(h.selected).not.toHaveBeenCalled();
  });

  it("keeps Arabic RTL labels and account-code direction on both pages", async () => {
    h.rtl = true; await open();
    expect(host.querySelector("section")?.getAttribute("dir")).toBe("rtl");
    expect(suggestions()[0].querySelector("bdi")?.getAttribute("dir")).toBe("ltr");
    await click(button("حسابات إضافية")!);
    expect(suggestions()[0].textContent).toContain("Account 7"); expect(button("أول الحسابات")).toBeDefined();
  });
});
