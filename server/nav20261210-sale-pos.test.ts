import * as React from "react";
import { act } from "react";
import { JSDOM } from "jsdom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  stock: [] as any[], gate: { state: "open", canSell: true, refetch: vi.fn() } as any,
  navigate: vi.fn(), admin: true, permissions: { salesAdd: true } as any,
}));
vi.mock("@/lib/trpc", () => ({ trpc: {
  inventory: { listAvailable: { useQuery: () => ({ data: state.stock, isLoading: false, isError: false, refetch: vi.fn() }) } },
  delivery: { listCompanies: { useQuery: () => ({ data: [], refetch: vi.fn() }) }, createCompany: { useMutation: () => ({ mutate: vi.fn(), isPending: false }) } },
} }));
vi.mock("@/components/sales/SalesTillBar", () => ({ useSalesTillGate: () => state.gate, SalesTillBar: () => null }));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ isAdmin: state.admin, permissions: state.permissions, isLoading: false, canView: () => true }) }));
vi.mock("@/contexts/WorkspaceLocale", () => { const text = (_ar: string, en: string) => en; return { useWorkspaceLanguage: () => ({ text, isRtl: false, language: "en" }) }; });
vi.mock("@/lib/scanSounds", () => ({ playSuccessSound: vi.fn(), playErrorSound: vi.fn(), playInfoSound: vi.fn() }));
vi.mock("wouter", () => ({ useLocation: () => ["/new-sale", state.navigate] }));
vi.mock("@/components/InvoiceModal", () => ({ InvoiceModal: () => null }));
// Test the owner's close/auto-focus handlers; Radix itself is not replaced in production.
vi.mock("@/components/ui/dialog", () => {
  const C = React.createContext<any>(null);
  return {
    Dialog: ({ open, onOpenChange, children }: any) => open ? React.createElement(C.Provider, { value: onOpenChange }, children) : null,
    DialogContent: ({ children, showCloseButton: _s, onOpenAutoFocus, onCloseAutoFocus, ...props }: any) => {
      const close = React.useContext(C);
      const latest = React.useRef(onCloseAutoFocus); latest.current = onCloseAutoFocus;
      React.useEffect(() => { onOpenAutoFocus?.({ preventDefault() {} }); return () => latest.current?.({ preventDefault() {} }); }, []);
      return React.createElement("div", { ...props, role: "dialog", onKeyDown: (e: any) => { if (e.key === "Escape") { e.preventDefault(); close(false); } } }, children);
    },
    DialogTitle: ({ children }: any) => React.createElement("h2", null, children),
    DialogClose: ({ children, ...props }: any) => { const close = React.useContext(C); return React.createElement("button", { ...props, onClick: () => close(false) }, children); },
  };
});

let dom: JSDOM, root: any, host: HTMLDivElement, SalesForm: any, installGuard: any, disposeGuard: (() => void) | undefined;
beforeAll(async () => {
  dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "https://sale.invalid/new-sale", pretendToBeVisual: true });
  for (const name of ["window", "document", "navigator", "HTMLElement", "Element", "HTMLInputElement", "HTMLSelectElement", "KeyboardEvent", "MouseEvent", "Event", "MutationObserver", "getComputedStyle", "sessionStorage", "localStorage"]) vi.stubGlobal(name, (dom.window as any)[name]);
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  ({ SalesForm } = await import("@/components/SalesForm"));
  ({ installWorkspaceLeaveGuard: installGuard } = await import("@/lib/navigationLeaveGuard"));
});
beforeEach(async () => {
  state.stock = [
    { id: "cable", name: "Cable", productType: "accessory", quantity: 5, reservedQuantity: 1, barcode: "11111", salePriceDinar: 2500, purchasePriceDinar: 1000 },
    { id: "cover", name: "Cover", productType: "accessory", quantity: 3, reservedQuantity: 0, barcode: "22222", salePriceDinar: 4000, purchasePriceDinar: 1000 },
  ];
  state.navigate.mockReset(); state.admin = true; state.gate = { state: "open", canSell: true, refetch: vi.fn() };
  host = document.createElement("div"); document.body.append(host);
  const { createRoot } = await import("react-dom/client"); root = createRoot(host);
});
afterEach(async () => { disposeGuard?.(); disposeGuard = undefined; await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); });
const q = (s: string) => document.querySelector<HTMLElement>(s)!;
const rows = () => Array.from(document.querySelectorAll<HTMLTableRowElement>("[data-pos-row]"));
const button = (label: string, scope: ParentNode = document) => {
  const b = Array.from(scope.querySelectorAll<HTMLButtonElement>("button")).find(b => b.getAttribute("aria-label") === label || b.textContent?.trim().startsWith(label));
  expect(b, label).toBeDefined(); return b!;
};
async function click(b: HTMLElement) { await act(async () => b.click()); }
async function focus(b: HTMLElement) { await act(async () => b.focus()); }
async function key(b: HTMLElement, k: string) { await act(async () => b.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }))); }
async function type(id: string, value: string) { await act(async () => { const input = q(id) as HTMLInputElement; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })); }); }
async function render(submit = vi.fn(), close = () => state.navigate("/sales")) { await act(async () => root.render(React.createElement(SalesForm, { isOpen: true, onSubmit: submit, onClose: close }))); return submit; }
async function add(code: string) { await type("#pos-q", code); await key(q("#pos-q"), "Enter"); }
async function populated() { await render(); await add("11111"); await add("22222"); }
async function flushFocus() { await act(async () => { await new Promise(r => setTimeout(r, 10)); }); }

describe("SALE-01,03,04: cashier target and draft navigation", () => {
  it("Tab focus selects its own row; + and Delete affect only that row", async () => {
    await populated(); await focus(rows()[0].querySelector(".nmbtn")!);
    expect(rows().map(r => r.getAttribute("aria-selected"))).toEqual(["true", "false"]);
    await key(q("[data-pos-row='0'] .nmbtn"), "+");
    expect(rows().map(r => r.querySelector(".qty")?.textContent)).toEqual(["2", "1"]);
    expect(q(".target").textContent).toContain("Cable");
    await key(q("[data-pos-row='0'] .nmbtn"), "Delete"); await flushFocus();
    expect(rows().map(r => r.getAttribute("data-pos-line"))).toEqual(["cover"]);
    expect(document.activeElement).toBe(q("[data-pos-row='0'] .nmbtn"));
    expect(q("[data-testid='pos-net']").textContent).toBe("4,000");
  });
  it("keyboard commands follow the dispatch row even if a non-focusing pointer selects a different line", async () => {
    await populated(); const first = q("[data-pos-row='0'] .nmbtn"); const other = q("[data-pos-row='1'] td.qty");
    await focus(first); await click(other); expect(document.activeElement).toBe(first); expect(rows()[1].getAttribute("aria-selected")).toBe("true");
    await key(first, "+"); expect(rows().map(r => r.querySelector(".qty")?.textContent)).toEqual(["2", "1"]);
    await click(other); await key(first, "-"); expect(rows().map(r => r.querySelector(".qty")?.textContent)).toEqual(["1", "1"]);
    await click(other); await key(first, "Delete"); await flushFocus(); expect(rows().map(r => r.getAttribute("data-pos-line"))).toEqual(["cover"]);
  });
  it("row arrows transfer visible focus; exit/keypad arrows do not silently change rows", async () => {
    await populated(); await focus(q("[data-pos-row='0'] .nmbtn")); await key(document.activeElement as HTMLElement, "ArrowDown");
    expect(document.activeElement).toBe(q("[data-pos-row='1'] .nmbtn"));
    await focus(button("Exit")); await key(document.activeElement as HTMLElement, "ArrowUp"); await key(document.activeElement as HTMLElement, "Delete"); await key(document.activeElement as HTMLElement, "+");
    expect(rows().length).toBe(2); expect(rows()[1].getAttribute("aria-selected")).toBe("true");
    await key(button("1"), "ArrowUp"); expect(rows()[1].getAttribute("aria-selected")).toBe("true");
  });
  it("deleting the last line returns focus to search, including editor deletion", async () => {
    await render(); await add("11111"); await focus(button("Remove Cable")); await click(button("Remove Cable")); await flushFocus();
    expect(document.activeElement).toBe(q("#pos-q")); expect(rows()).toHaveLength(0);
    await add("22222"); await click(q("[data-pos-row='0'] .nmbtn")); await click(button("Remove line", q("[data-testid='pos-line-editor']"))); await flushFocus();
    expect(document.activeElement).toBe(q("#pos-q")); expect(rows()).toHaveLength(0);
  });
  it("shell logo cancellation keeps the cart; approval and modified clicks stay native", async () => {
    await populated(); disposeGuard = installGuard(window);
    const logo = document.createElement("a"); logo.href = "/dashboard"; logo.textContent = "Logo"; host.prepend(logo);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    let event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }); logo.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true); expect(rows()).toHaveLength(2);
    confirm.mockReturnValue(true); event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    // Avoid JSDOM following the synthetic link after the capture guard.
    logo.addEventListener("click", e => e.preventDefault(), { once: true }); logo.dispatchEvent(event); expect(confirm).toHaveBeenCalledTimes(2);
    event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ctrlKey: true }); logo.addEventListener("click", e => e.preventDefault(), { once: true }); logo.dispatchEvent(event); expect(confirm).toHaveBeenCalledTimes(2);
  });
  it("existing local confirmation cancels safely and approved exit does not ask again", async () => {
    await populated(); disposeGuard = installGuard(window); const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await click(button("Exit")); await click(button("No", q("[data-testid='pos-confirm-dialog']"))); expect(rows()).toHaveLength(2); expect(state.navigate).not.toHaveBeenCalled();
    await click(button("Exit")); await click(button("Yes, leave", q("[data-testid='pos-confirm-dialog']")));
    expect(state.navigate).toHaveBeenCalledWith("/sales"); expect(confirm).not.toHaveBeenCalled();
  });
  it("stock-reserved limit, till gate and exact separate-discount payload survive keyboard changes", async () => {
    const submit = await render(vi.fn(async () => false)); await add("11111"); await focus(q("[data-pos-row='0'] .nmbtn"));
    for (let n = 0; n < 5; n++) await key(document.activeElement as HTMLElement, "+");
    expect(rows()[0].querySelector(".qty")?.textContent).toBe("4");
    await type("#pos-cust", "Synthetic customer"); await type("#pos-seller", "Synthetic seller"); await type("#pos-disc", "333");
    state.gate.canSell = false; await render(submit); await key(q("#pos-q"), "F9"); expect(submit).not.toHaveBeenCalled();
    state.gate.canSell = true; await render(submit); await key(q("#pos-q"), "F9"); await click(button("Confirm and save sale"));
    expect(submit).toHaveBeenCalledTimes(1); expect(submit.mock.calls[0][0]).toMatchObject({ priceDinar: 9667, subtotalDinar: 10000, discountAmount: 333, items: [{ inventoryId: "cable", quantity: 4, priceDinar: 2500 }] });
    expect(rows()).toHaveLength(1);
  });
  it("double click before a React render submits only once and rejection preserves the cart", async () => {
    let reject: (reason: unknown) => void = () => {}; const submit = vi.fn(() => new Promise<boolean>((_resolve, fail) => { reject = fail; }));
    await render(submit); await add("11111"); await type("#pos-cust", "Synthetic customer"); await type("#pos-seller", "Synthetic seller"); await key(q("#pos-q"), "F9");
    const save = button("Confirm and save sale"); await act(async () => { save.click(); save.click(); }); expect(submit).toHaveBeenCalledTimes(1);
    await act(async () => reject(Object.assign(new Error("Synthetic refusal"), { data: { code: "CONFLICT" } }))); expect(rows()).toHaveLength(1); expect(q("[data-testid='pos-review-dialog']")).toBeTruthy();
    expect(q("[data-testid='pos-review-dialog'] [role='alert']").textContent).toContain("your cart is preserved");
    expect(q("[data-testid='pos-pending-recovery']")).toBeNull();
  });
  it("an unconfirmed response preserves the cart but prevents a fresh checkout or clearing", async () => {
    const submit = vi.fn(async () => false);
    await render(submit); await add("11111"); await type("#pos-cust", "Synthetic customer"); await type("#pos-seller", "Synthetic seller");
    await key(q("#pos-q"), "F9"); await click(button("Confirm and save sale"));
    expect(rows()).toHaveLength(1); expect(q("[data-testid='pos-success-dialog']")).toBeNull();
    expect(q("[data-testid='pos-pending-recovery']").textContent).toContain("pending sale attempt is saved");
    expect(q("[data-testid='pos-screen']").parentElement?.hasAttribute("inert")).toBe(true);
    await key(q("#pos-q"), "F9"); await key(q("#pos-q"), "F2"); await key(q("#pos-q"), "Escape");
    expect(submit).toHaveBeenCalledTimes(1); expect(rows()).toHaveLength(1);
    expect(q("[data-testid='pos-confirm-dialog']")).toBeNull();
  });
});
