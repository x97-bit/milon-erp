/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
const lab = vi.hoisted(() => ({ search: "", canManage: true, canRead: true, add: vi.fn(), update: vi.fn(), createPayload: vi.fn(), updatePayload: vi.fn(), saving: false, entries: [] as any[] }));
vi.mock("@/lib/trpc", () => ({ trpc: {
  useUtils: () => ({ suppliers: { list: { invalidate: vi.fn() } } }),
  suppliers: {
    list: { useQuery: () => ({ data: lab.entries, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() }) },
    create: { useMutation: () => ({ mutateAsync: lab.createPayload, isPending: false }) },
    update: { useMutation: () => ({ mutateAsync: lab.updatePayload, isPending: false }) },
    delete: { useMutation: () => ({ mutateAsync: vi.fn(), isPending: false }) },
  },
} }));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ permissions: { suppliersManage: lab.canManage, purchasesView: lab.canRead } }) }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ text: (_ar: string, en: string) => en, isRtl: false, language: "en" }) }));
vi.mock("wouter", () => ({ useSearch: () => lab.search, Link: ({ href, children, ...props }: any) => createElement("a", { href, ...props }, children) }));
vi.mock("@/lib/scanSounds", () => ({ playPageFlipOpenSound: vi.fn(), playPageFlipCloseSound: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
import Suppliers from "../client/src/pages/Suppliers";
import { useSuppliersStore } from "../client/src/hooks/useSuppliersStore";
let root: Root, container: HTMLDivElement;
const button = (label: string) => Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(node => node.textContent?.trim() === label)!;
async function input(id: string, value: string) { await act(async () => { const node = document.getElementById(id)!; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(node, value); node.dispatchEvent(new Event("input", { bubbles: true })); }); }
async function render() { await act(async () => root.render(createElement(Suppliers))); }
async function submit() { await act(async () => document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))); }
beforeEach(() => {
  vi.stubGlobal("React", React); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Element.prototype.hasPointerCapture ??= () => false; Element.prototype.setPointerCapture ??= () => undefined; Element.prototype.releasePointerCapture ??= () => undefined;
  lab.search = ""; lab.canManage = true; lab.canRead = true;
  lab.entries = [{ id: "supplier /?& العربية", name: "Synthetic supplier", preferredCurrency: "IQD", email: "synthetic@example.invalid", createdAt: new Date("2026-12-01") }];
  lab.createPayload.mockReset(); lab.createPayload.mockResolvedValue({ id: "new-supplier" }); lab.updatePayload.mockReset(); lab.updatePayload.mockResolvedValue({ success: true });
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });
describe("supplier directory contract matches embedded supplier editing", () => {
  it.each(["IQD", "USD"])("creates %s supplier with optional blank phone, explicit currency and email", async currency => {
    await render(); await act(async () => button("Add supplier").click());
    await input("pearl05-supplier-name", "Synthetic new supplier"); await input("pearl05-supplier-email", "synthetic@example.invalid");
    expect((document.getElementById("pearl05-supplier-phone") as HTMLInputElement).required).toBe(false);
    await act(async () => { const select = document.getElementById("pearl05-supplier-currency") as HTMLSelectElement; select.value = currency; select.dispatchEvent(new Event("change", { bubbles: true })); });
    await submit(); expect(lab.createPayload).toHaveBeenCalledWith(expect.objectContaining({ preferredCurrency: currency, phone: "", email: "synthetic@example.invalid", name: "Synthetic new supplier" }));
  });
  it("keeps IQD preference when only name is edited", async () => {
    await render(); await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Edit supplier Synthetic supplier"]')!.click());
    expect((document.getElementById("pearl05-supplier-currency") as HTMLSelectElement).value).toBe("IQD");
    await input("pearl05-supplier-name", "Renamed synthetic supplier"); await submit();
    expect(lab.updatePayload).toHaveBeenCalledWith({ id: lab.entries[0].id, data: expect.objectContaining({ preferredCurrency: "IQD", name: "Renamed synthetic supplier" }) });
  });
  it("builds encoded context links without accountingView and preserves directory search on return", async () => {
    lab.canManage = false; lab.search = "search=Synthetic"; await render();
    const links = Array.from(container.querySelectorAll<HTMLAnchorElement>("a"));
    const statement = links.find(link => link.textContent === "Statement")!; const purchase = links.find(link => link.textContent === "Supplier purchases")!;
    expect(new URL(statement.href).searchParams.get("supplierId")).toBe(lab.entries[0].id);
    expect(new URL(statement.href).searchParams.get("returnSearch")).toBe("Synthetic"); expect(new URL(purchase.href).searchParams.get("supplierId")).toBe(lab.entries[0].id);
    expect(lab.createPayload).not.toHaveBeenCalled(); expect(lab.updatePayload).not.toHaveBeenCalled();
  });
  it("hides read links without purchasesView", async () => {
    lab.canRead = false; await render(); expect(Array.from(container.querySelectorAll("a")).some(node => node.textContent === "Statement")).toBe(false);
  });
  it("hook omits currency on a name-only partial edit instead of resetting it", async () => {
    let store: ReturnType<typeof useSuppliersStore>;
    function Probe() { store = useSuppliersStore(); return null; }
    await act(async () => root.render(createElement(Probe)));
    await act(async () => { await store!.updateSupplier("supplier-a", { name: "Rename" }); });
    expect(lab.updatePayload).toHaveBeenCalledWith({ id: "supplier-a", data: expect.objectContaining({ name: "Rename", preferredCurrency: undefined }) });
    expect(store!.suppliers[0].preferredCurrency).toBe("IQD");
  });
});
