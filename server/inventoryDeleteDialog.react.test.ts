/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ data: { allowed: true, reason: null, purchaseId: null, retentionDays: 30 } as any, loading: false, failed: false, refetch: vi.fn() }));
vi.mock("@/lib/trpc", () => ({ trpc: { inventory: { deletionInfo: { useQuery: () => ({ data: state.data, isLoading: state.loading, isFetching: state.loading, isError: state.failed, refetch: state.refetch }) } } } }));
vi.mock("wouter", () => ({ Link: ({ href, children }: any) => createElement("a", { href }, children) }));
import { InventoryDeleteDialog } from "@/components/inventory/InventoryDeleteDialog";
let root: Root;
let container: HTMLDivElement;
const close = vi.fn();
const remove = vi.fn();
async function render(canViewPurchases = true) { await act(async () => root.render(createElement(InventoryDeleteDialog, { id: "item-a", onClose: close, onDelete: remove, restoreFocusTo: () => null, canViewPurchases }))); }
function button(label: string) { return Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(node => node.textContent === label)!; }
beforeEach(() => {
  vi.stubGlobal("React", React); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.data = { allowed: true, reason: null, purchaseId: null, retentionDays: 30 }; state.loading = false; state.failed = false;
  close.mockReset(); remove.mockReset(); state.refetch.mockReset().mockResolvedValue({});
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });
describe("truthful smart inventory delete", () => {
  it("waits for server acceptance, prevents double submit, retains failure and retries", async () => {
    let reject!: (reason: Error) => void;
    remove.mockReturnValueOnce(new Promise<void>((_, no) => { reject = no; })).mockResolvedValueOnce(undefined);
    await render();
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain("30");
    await act(async () => button("نقل إلى سلة المحذوفات").click());
    expect(remove).toHaveBeenCalledTimes(1); expect(close).not.toHaveBeenCalled();
    expect(button("جارٍ الحذف…").disabled).toBe(true);
    await act(async () => reject(new Error("purchase protected")));
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("purchase protected");
    expect(close).not.toHaveBeenCalled(); expect(state.refetch).toHaveBeenCalledTimes(1);
    await act(async () => button("نقل إلى سلة المحذوفات").click());
    expect(remove).toHaveBeenCalledTimes(2); expect(close).toHaveBeenCalledTimes(1);
  });
  it("does not offer delete for a protected purchase and shows the actual purchase reference", async () => {
    state.data = { allowed: false, reason: "purchase", purchaseId: "purchase-a", retentionDays: 30 };
    await render();
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain("مرتبط بشراء");
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain("purchase-a");
    expect(document.querySelector('a[href="/purchases?purchaseId=purchase-a"]')).not.toBeNull();
    expect(button("نقل إلى سلة المحذوفات")).toBeUndefined(); expect(remove).not.toHaveBeenCalled();
  });
  it("encodes the exact reference and respects purchase view access", async () => {
    state.data = { allowed: false, reason: "purchase", purchaseId: "purchase /?&+# العربية", retentionDays: 30 };
    await render();
    expect(document.querySelector("a")?.getAttribute("href")).toBe(`/purchases?purchaseId=${encodeURIComponent(state.data.purchaseId)}`);
    expect(remove).not.toHaveBeenCalled();
    await render(false);
    expect(document.querySelector("a")).toBeNull();
    expect(remove).not.toHaveBeenCalled();
  });
  it("routes existing stock to manual history without offering the supplier register", async () => {
    state.data = { allowed: false, manualStock: true, reason: "purchase", purchaseId: "manual-1", retentionDays: 30 };
    await render();
    expect(document.querySelector("a")).toBeNull();
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain("«السجل»");
    expect(button("نقل إلى سلة المحذوفات")).toBeUndefined();
    expect(remove).not.toHaveBeenCalled();
  });
  it("query failure never offers deletion or claims success", async () => {
    state.data = undefined; state.failed = true;
    await render(); expect(button("نقل إلى سلة المحذوفات")).toBeUndefined();
    await act(async () => button("إعادة التحقق").click());
    expect(state.refetch).toHaveBeenCalledTimes(1); expect(remove).not.toHaveBeenCalled();
  });
});
