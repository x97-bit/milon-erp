/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SpinWheelModal } from "@/components/SpinWheelModal";

const reads = vi.hoisted(() => ({ prizes: vi.fn(), sales: vi.fn(), inventory: vi.fn() }));
vi.mock("@/lib/trpc", () => ({ trpc: { useUtils: () => ({
  loyalty: { wheel: { prizes: { fetch: reads.prizes } } },
  sales: { invalidate: reads.sales }, inventory: { invalidate: reads.inventory },
}) } }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ text: (_ar: string, en: string) => en }) }));
vi.mock("framer-motion", async () => {
  const R = await import("react");
  const element = (tag: string) => ({ children, initial, animate, exit, transition, whileTap, ...props }: any) => R.createElement(tag, props, children);
  return { AnimatePresence: ({ children }: any) => children, motion: { div: element("div"), span: element("span") } };
});

let el: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("No network in reward UI tests"); }));
  reads.prizes.mockReset().mockResolvedValue([{ id: 9, nameAr: "Fresh prize", color: "#265edd" }]);
  reads.sales.mockReset().mockResolvedValue(undefined);
  reads.inventory.mockReset().mockResolvedValue(undefined);
  el = document.createElement("div"); document.body.appendChild(el); root = createRoot(el);
});
afterEach(() => {
  act(() => root.unmount()); el.remove();
  expect(fetch).not.toHaveBeenCalled(); vi.unstubAllGlobals();
});
function render(onSpin: () => Promise<any>) {
  act(() => root.render(h(SpinWheelModal, { isOpen: true, onClose: vi.fn(), onSpin, invoiceTotal: 100000 })));
  return el.querySelector<HTMLButtonElement>('button[aria-busy]')!;
}

describe("invoice reward rejection recovery", () => {
  it("shows the conflict, refreshes reads, and never offers a stale retry or false prize", async () => {
    const spin = vi.fn().mockRejectedValue(new Error("Synthetic reservation conflict"));
    const button = render(spin);
    await act(async () => { button.click(); await Promise.resolve(); });
    expect(el.querySelector('[role="alert"]')?.textContent).toContain("Synthetic reservation conflict");
    expect(el.querySelector('[role="alert"]')?.textContent).toContain("No prize was confirmed");
    expect(button.disabled).toBe(true);
    expect(reads.prizes).toHaveBeenCalledTimes(1);
    expect(reads.sales).toHaveBeenCalledTimes(1);
    expect(reads.inventory).toHaveBeenCalledTimes(1);
    await act(async () => { button.click(); await Promise.resolve(); });
    expect(spin).toHaveBeenCalledTimes(1);
    expect(el.textContent).not.toContain("ربحت");
  });

  it("blocks same-turn duplicate submissions while awaiting a mutation and refresh", async () => {
    let reject!: (error: Error) => void;
    const spin = vi.fn(() => new Promise((_resolve, rejectPromise) => { reject = rejectPromise; }));
    const button = render(spin);
    act(() => { button.click(); button.click(); });
    expect(spin).toHaveBeenCalledTimes(1);
    expect(button.disabled).toBe(true);
    await act(async () => { reject(new Error("Conflict")); await Promise.resolve(); });
    expect(button.disabled).toBe(true);
    expect(spin).toHaveBeenCalledTimes(1);
  });

  it("keeps retry blocked and exposes failed read recovery without resubmitting", async () => {
    reads.prizes.mockRejectedValue(new Error("Offline"));
    const spin = vi.fn().mockRejectedValue(new Error("Conflict"));
    const button = render(spin);
    await act(async () => { button.click(); await Promise.resolve(); });
    expect(el.querySelector('[role="alert"]')?.textContent).toContain("Could not refresh the data");
    expect(button.disabled).toBe(true);
    expect(spin).toHaveBeenCalledTimes(1);
  });
});
