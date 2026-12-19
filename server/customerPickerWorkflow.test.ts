/* @vitest-environment jsdom */
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ query: "", error: false, create: vi.fn(), selected: vi.fn(), clear: vi.fn() }));
vi.mock("@/lib/trpc", () => ({ trpc: {
  useUtils: () => ({ customerDirectory: { invalidate: vi.fn() } }),
  customerDirectory: {
    search: { useQuery: (input: any) => ({ data: { items: input.query ? [{ id: "a", name: "Ali", publicCode: "C-12345-ABCDE", phone: "07701234567", note: "PRIVATE" }] : [], exactNameCount: 3, hasMore: false }, isError: state.error, isLoading: false, isFetching: false, refetch: vi.fn() }) },
    create: { useMutation: () => ({ mutateAsync: state.create }) },
    update: { useMutation: () => ({ mutateAsync: vi.fn() }) },
    exactPhone: { useQuery: () => ({ data: { items: [], total: 0 }, isError: false, isLoading: false, isFetching: false }) },
  },
} }));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ children }: any) => React.createElement("div", null, children),
  DialogContent: ({ children }: any) => React.createElement("div", { role: "dialog" }, children),
  DialogTitle: ({ children }: any) => React.createElement("h2", null, children),
}));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ text: (_ar: string, en: string) => en, isRtl: false }) }));
import { PosCustomerPicker } from "../client/src/components/sales/pos/PosCustomerPicker";
let root: ReturnType<typeof createRoot>;
let host: HTMLDivElement;
const q = (selector: string) => document.querySelector<HTMLElement>(selector)!;
async function render(patch: Record<string, unknown> = {}) {
  await act(async () => root.render(React.createElement(PosCustomerPicker, { name: "Ali", phone: "", selected: null, onSelect: state.selected, onClear: state.clear, ...patch })));
}
async function key(value: string) { await act(async () => q("input[role=combobox]").dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true }))); }
beforeEach(() => {
  Object.assign(globalThis, { React, IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers(); state.selected.mockReset(); state.clear.mockReset(); state.create.mockReset(); state.error = false;
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers(); });
describe("new customer combobox synthetic UI", () => {
  it("requires highlighted explicit selection and never renders private notes in suggestions", async () => {
    await render(); await key("ArrowDown");
    expect(q("[role=option]").textContent).toContain("C-12345-ABCDE");
    expect(q("[role=option]").textContent).toContain("•••• 4567");
    expect(q("[role=option]").textContent).not.toContain("PRIVATE");
    await key("Escape"); await key("Enter"); expect(state.selected).not.toHaveBeenCalled();
    await key("ArrowDown"); await key("Enter"); expect(state.selected).toHaveBeenCalledTimes(1);
  });
  it("does not mistake lookup failure for no match", async () => {
    state.error = true; await render(); await key("ArrowDown");
    expect(q("[role=status]").textContent).toContain("Results are unknown");
    expect(document.querySelector("[role=option]")).toBeNull();
    await key("Enter"); expect(state.selected).not.toHaveBeenCalled();
  });
  it("isolates sale custom shortcuts from the debt picker", async () => {
    await render({ scope: "debt" });
    await act(async () => window.dispatchEvent(new CustomEvent("xm:customer-create")));
    expect(document.querySelector("[role=dialog]")).toBeNull();
    await render({ scope: "sale" });
    await act(async () => window.dispatchEvent(new CustomEvent("xm:customer-create")));
    expect(document.querySelector("[role=dialog]")).not.toBeNull();
  });
  it("never prefills an apparent public code into the name field", async () => {
    await render({ name: "C-12345-ABCDE" });
    await act(async () => q("[data-testid=pos-customer-create]").click());
    const name = document.querySelector<HTMLInputElement>("[role=dialog] input")!;
    expect(name.value).toBe("");
    expect(document.querySelector<HTMLButtonElement>("[data-testid=pos-customer-create-confirm]")!.disabled).toBe(true);
  });
  it("routes the off-workflow option to the preserved legacy UI", async () => {
    await render({ legacy: true });
    expect(document.querySelector("[role=combobox]")).toBeNull();
    expect(q("[data-testid=pos-customer-picker]").textContent).toContain("Search by phone or code");
  });
});
