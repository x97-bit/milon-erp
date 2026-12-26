/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UnifiedHit } from "../shared/unified";

const fixture = { id: "synthetic-supplier-existing", name: "SYNTHETIC supplier", preferredCurrency: "USD" };
const linked = { id: "synthetic-supplier-linked", name: "SYNTHETIC linked supplier", preferredCurrency: "IQD" };
const party: UnifiedHit = {
  id: "synthetic-party-not-a-supplier-id", name: "SYNTHETIC party", code: "SYN-1", phone: null,
  kind: "person", version: 1,
  links: [{ role: "supplier", sourceKey: `supplier:${linked.id}`, name: linked.name }],
};
const mock = vi.hoisted(() => {
  const query = (data: unknown) => ({ data, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() });
  return {
    purchases: query({ items: [], pagination: { page: 1, limit: 50, totalPages: 1, total: 0 } }),
    suppliers: query([] as unknown[]), payments: query([]), technicians: query([]),
    write: vi.fn(), enabled: true,
    grants: { purchasesManage: true, suppliersManage: true, purchasesView: true, suppliersView: true, debtsManage: true },
    selector: null as null | { role: string; disabled?: boolean; onSelect: (id: string, hit: UnifiedHit) => void },
  };
});
function mutation() {return { mutate: mock.write, mutateAsync: mock.write, isPending: false };}
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ permissions: mock.grants }) }));
vi.mock("@/lib/trpc", () => ({ trpc: {
  useUtils: () => ({ inventory: { invalidate: vi.fn() }, trash: { invalidate: vi.fn() } }),
  supplierPurchases: {
    list: { useQuery: () => mock.purchases }, create: { useMutation: mutation }, update: { useMutation: mutation },
    delete: { useMutation: mutation }, sendToMaintenance: { useMutation: mutation },
  },
  suppliers: { list: { useQuery: () => mock.suppliers }, create: { useMutation: mutation }, update: { useMutation: mutation }, delete: { useMutation: mutation } },
  supplierPayments: { list: { useQuery: () => mock.payments }, create: { useMutation: mutation } },
  maintenance: { technicians: { useQuery: () => mock.technicians } },
} }));
vi.mock("@/components/statements/GlobalPartySelector", () => ({
  GlobalPartySelector: (props: NonNullable<typeof mock.selector>) => {
    mock.selector = props;
    return mock.enabled ? createElement("button", { type: "button", "data-unified-buy": props.role, disabled: props.disabled }, "SYNTHETIC unified selector") : null;
  },
}));
vi.mock("@/components/SupplierCombobox", () => ({
  SupplierCombobox: ({ value, onValueChange }: { value: string; onValueChange: (id: string) => void }) =>
    createElement("button", { type: "button", "data-legacy-supplier": value, onClick: () => onValueChange(fixture.id) }, "SYNTHETIC legacy supplier"),
}));
vi.mock("@/components/ModelCombobox", () => ({
  ModelCombobox: ({ value, onValueChange }: { value: string; onValueChange: (model: string) => void }) =>
    createElement("button", { type: "button", "data-model": value, onClick: () => onValueChange("SYNTHETIC edited model") }, "SYNTHETIC model"),
}));
vi.mock("@/lib/scanSounds", () => ({ playPageFlipOpenSound: vi.fn(), playPageFlipCloseSound: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("framer-motion", () => ({
  motion: { div: ({ children, initial, animate, exit, transition, ...props }: any) => createElement("div", props, children) },
  AnimatePresence: ({ children }: any) => children,
}));

import SupplierPurchases from "@/pages/SupplierPurchases";
import { WorkspaceLocaleProvider } from "@/contexts/WorkspaceLocale";
import { toast } from "sonner";

let root: Root;
let container: HTMLDivElement;
const dialog = () => document.querySelector<HTMLElement>(".workspace-v7-purchase-dialog");
const button = (label: string, parent: ParentNode = document) =>
  Array.from(parent.querySelectorAll<HTMLButtonElement>("button")).find(item => item.textContent?.trim() === label)!;
const selected = () => dialog()?.querySelector("[data-legacy-supplier]")?.getAttribute("data-legacy-supplier");
async function render() {
  await act(async () => root.render(createElement(WorkspaceLocaleProvider, null, createElement(SupplierPurchases))));
}
async function click(element: HTMLElement) { await act(async () => element.click()); }
async function open() { await render(); await click(button("Add product")); }
function deferred() {
  let resolve!: (result: { data?: typeof fixture[]; isError: boolean; isSuccess: boolean }) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<{ data?: typeof fixture[]; isError: boolean; isSuccess: boolean }>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
async function select(id = linked.id) { await act(async () => { mock.selector!.onSelect(id, party); }); }

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => undefined;
  Element.prototype.releasePointerCapture ??= () => undefined;
  localStorage.clear(); sessionStorage.clear();
  localStorage.setItem("milon-workspace-locale", "en");
  vi.clearAllMocks();
  mock.enabled = true; mock.selector = null;
  mock.grants.purchasesManage = mock.grants.suppliersManage = true;
  mock.suppliers.data = [fixture];
  mock.suppliers.refetch.mockReset().mockResolvedValue({ data: [fixture, linked], isError: false, isSuccess: true });
  for (const query of [mock.purchases, mock.suppliers, mock.payments, mock.technicians]) query.isError = query.isLoading = query.isFetching = false;
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount()); container.remove();
  localStorage.clear(); sessionStorage.clear(); vi.unstubAllGlobals();
});

describe("Buy unified supplier integration (synthetic, no database)", () => {
  it("retains the old selector when the self-gated selector is off, without any writes", async () => {
    mock.enabled = false;
    await open();
    expect(dialog()?.querySelector("[data-unified-buy]")).toBeNull();
    await click(dialog()!.querySelector<HTMLElement>("[data-legacy-supplier]")!);
    expect(selected()).toBe(fixture.id);
    expect(mock.suppliers.refetch).not.toHaveBeenCalled();
    expect(mock.write).not.toHaveBeenCalled();
  });

  it("uses the operational ID from a refreshed typed supplier lookup, preserving later draft edits", async () => {
    const pending = deferred(); mock.suppliers.refetch.mockReturnValue(pending.promise);
    await open();
    expect(mock.selector?.role).toBe("supplier");
    await select();
    await click(dialog()!.querySelector<HTMLElement>("[data-model]")!);
    await act(async () => pending.resolve({ data: [fixture, linked], isError: false, isSuccess: true }));
    expect(selected()).toBe(linked.id);
    expect(selected()).not.toBe(party.id);
    expect(dialog()?.querySelector("[data-model]")?.getAttribute("data-model")).toBe("SYNTHETIC edited model");
    expect(dialog()?.textContent).toContain("IQD");
    expect(mock.write).not.toHaveBeenCalled();
    await click(button("Cancel", dialog()!));
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
  });

  it("does not let a delayed unified result override a newer legacy supplier choice", async () => {
    const pending = deferred(); mock.suppliers.refetch.mockReturnValue(pending.promise);
    await open(); await select();
    await click(dialog()!.querySelector<HTMLElement>("[data-legacy-supplier]")!);
    await act(async () => pending.resolve({ data: [fixture, linked], isError: false, isSuccess: true }));
    expect(selected()).toBe(fixture.id);
    expect(mock.write).not.toHaveBeenCalled();
  });

  it("keeps the newest unified choice when requests complete out of order", async () => {
    const first = deferred(); const second = deferred();
    mock.suppliers.refetch.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    await open(); await select(); await select(fixture.id);
    await act(async () => second.resolve({ data: [fixture, linked], isError: false, isSuccess: true }));
    await act(async () => first.resolve({ data: [fixture, linked], isError: false, isSuccess: true }));
    expect(selected()).toBe(fixture.id);
    expect(mock.write).not.toHaveBeenCalled();
  });

  it("discards results after the purchase dialog closes and reopens", async () => {
    const pending = deferred(); mock.suppliers.refetch.mockReturnValue(pending.promise);
    await open(); await select();
    await click(button("Cancel", dialog()!));
    expect(dialog()).toBeNull();
    await click(button("Add product"));
    await act(async () => pending.resolve({ data: [fixture, linked], isError: false, isSuccess: true }));
    expect(selected()).toBe("");
    expect(mock.write).not.toHaveBeenCalled();
  });

  it("discards an in-flight supplier result when purchase permission is revoked", async () => {
    const pending = deferred(); mock.suppliers.refetch.mockReturnValue(pending.promise);
    await open(); await select();
    mock.grants.purchasesManage = false; await render();
    await act(async () => pending.resolve({ data: [fixture, linked], isError: false, isSuccess: true }));
    mock.grants.purchasesManage = true; await render();
    expect(selected()).toBe("");
    expect(mock.write).not.toHaveBeenCalled();
  });

  it.each(["missing", "error", "reject"])("rejects an unverified supplier (%s) without changing the draft or writing", async mode => {
    if (mode === "reject") mock.suppliers.refetch.mockRejectedValue(new Error("SYNTHETIC read failure"));
    else mock.suppliers.refetch.mockResolvedValue({ data: mode === "error" ? [linked] : [fixture], isError: mode === "error", isSuccess: mode !== "error" });
    await open(); await select();
    expect(selected()).toBe("");
    expect(toast.error).toHaveBeenCalled();
    expect(mock.write).not.toHaveBeenCalled();
  });
});
