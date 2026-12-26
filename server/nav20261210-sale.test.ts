import * as React from "react";
import { businessDate } from "../shared/businessDate";
import { act } from "react";
import { JSDOM } from "jsdom";
import { beforeAll, beforeEach, afterEach, describe, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({
  admin: true, loading: false, view: true, manage: true, permissions: { salesAdd: true, accountingManage: true, accountingView: true } as any,
  session: { data: undefined as any, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() },
  settings: {} as any, returnPending: false, returnMutation: vi.fn(), returnOptions: null as any, closeMutation: vi.fn(),
  prizeMutation: vi.fn(), deliveryMutation: vi.fn(),
  quote: { data: { maximumRefund: 900, maximumPayout: 900 } as any, isFetching: false, isError: false }, quoteInputs: [] as any[], replacementInputs: [] as any[],
}));
vi.mock("@/contexts/WorkspaceLocale", () => { const text = (_ar: string, en: string) => en; return { useWorkspaceLanguage: () => ({ text, isRtl: false, language: "en" }) }; });
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ isAdmin: state.admin, permissions: state.permissions, isLoading: state.loading, canView: () => state.view, canManage: () => state.manage }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/RaffleDrawGame", () => ({ RaffleDrawGame: () => null }));
vi.mock("@/components/InventoryProductPicker", () => ({ InventoryProductPicker: () => null }));
vi.mock("@/components/ui/dialog", () => {
  const C = React.createContext<any>(null);
  const div = ({ children, ...props }: any) => React.createElement("div", props, children);
  return {
    useDialogComposition: () => ({ isComposing: () => false, setComposing: () => {}, onCompositionStart: () => {}, onCompositionEnd: () => {} }),
    Dialog: ({ open, onOpenChange, children }: any) => open ? React.createElement(C.Provider, { value: onOpenChange }, children) : null,
    DialogContent: ({ children, showCloseButton = true, onEscapeKeyDown, onPointerDownOutside, ...props }: any) => {
      const close = React.useContext(C);
      return React.createElement("div", { role: "dialog", ...props, onKeyDown: (e: any) => { if (e.key === "Escape") { onEscapeKeyDown?.(e); if (!e.defaultPrevented) close(false); } }, onPointerDown: (e: any) => { if (e.target === e.currentTarget) { onPointerDownOutside?.(e); if (!e.defaultPrevented) close(false); } } },
        showCloseButton && React.createElement("button", { "aria-label": "Close dialog", onClick: () => close(false) }, "X"), children);
    }, DialogHeader: div, DialogFooter: div, DialogDescription: div, DialogTitle: ({ children }: any) => React.createElement("h2", null, children),
  };
});
vi.mock("@/components/ui/select", () => ({ Select: ({ children }: any) => React.createElement("div", null, children), SelectContent: ({ children }: any) => React.createElement("div", null, children), SelectItem: ({ children }: any) => React.createElement("span", null, children), SelectTrigger: ({ children }: any) => React.createElement("button", null, children), SelectValue: () => null }));
vi.mock("@/lib/trpc", () => {
  const query = (data: any) => ({ data, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() });
  const mutation = (fn = vi.fn()) => ({ mutate: fn, mutateAsync: fn, isPending: false, reset: vi.fn() });
  const invalidation: any = new Proxy(() => {}, { get: (_t, key) => key === "invalidate" ? vi.fn() : invalidation });
  return { trpc: {
    useUtils: () => invalidation,
    inventory: { list: { useQuery: () => query([]) }, listReplacements: { useQuery: (input: any, options: any) => { state.replacementInputs.push({ input, options }); return query({ items: [], pagination: { page: 1, totalPages: 0 } }); } } },
    returns: { refundQuote: { useQuery: (input: any, options: any) => { state.quoteInputs.push({ input, options }); return state.quote; } }, create: { useMutation: (options: any) => { state.returnOptions = options; return { ...mutation(state.returnMutation), isPending: state.returnPending }; } } },
    exchanges: { create: { useMutation: () => mutation() } },
    cashRegister: {
      activeSession: { useQuery: () => state.session }, tillStatus: { useQuery: () => query({ session: state.session.data }) }, transactions: { useQuery: () => query([]) }, history: { useQuery: () => query([]) },
      openSession: { useMutation: () => mutation() }, closeSession: { useMutation: () => mutation(state.closeMutation) }, deposit: { useMutation: () => mutation() }, withdraw: { useMutation: () => mutation() },
    },
    delivery: { listCompanies: { useQuery: () => query([{ id: "co", name: "Synthetic delivery", pendingBalanceDinar: 1000 }]) }, stats: { useQuery: () => query({ totalPending: 1000 }) }, createCompany: { useMutation: () => mutation(state.deliveryMutation) }, recordSettlement: { useMutation: () => mutation(state.deliveryMutation) } },
    loyalty: {
      settings: { get: { useQuery: () => query(state.settings) }, getGameLink: { useQuery: () => query({ token: "synthetic" }) }, update: { useMutation: () => mutation(state.prizeMutation) }, generateGameLink: { useMutation: () => mutation(state.prizeMutation) } },
      stats: { overview: { useQuery: () => query({ totalCustomers: 1, leaderboard: [] }) } }, customers: { list: { useQuery: () => query([{ id: "customer", name: "Synthetic", phone: "000", totalPoints: 1 }]) } },
      wheel: { prizes: { useQuery: () => query([{ id: 1, nameAr: "Synthetic prize", prizeType: "discount", probability: "1", realCost: "100", isActive: true }]) }, addPrize: { useMutation: () => mutation(state.prizeMutation) }, updatePrize: { useMutation: () => mutation(state.prizeMutation) }, deletePrize: { useMutation: () => mutation(state.prizeMutation) } },
      raffles: { list: { useQuery: () => query([{ id: 1, title: "Synthetic raffle", status: "active", raffleToken: "synthetic" }]) }, create: { useMutation: () => mutation(state.prizeMutation) }, draw: { useMutation: () => mutation(state.prizeMutation) }, generateLink: { useMutation: () => mutation(state.prizeMutation) } },
      predictions: { list: { useQuery: () => query([{ id: 1, title: "Synthetic prediction", options: '["A","B"]', status: "active", deadline: "2026-12-10", contestToken: "synthetic" }]) }, entries: { useQuery: () => query([]) }, create: { useMutation: () => mutation(state.prizeMutation) }, close: { useMutation: () => mutation(state.prizeMutation) }, delete: { useMutation: () => mutation(state.prizeMutation) } },
    },
  } };
});
let root: any, host: HTMLDivElement, Loyalty: any, CashRegister: any, Delivery: any, ReturnExchangeModal: any;
beforeAll(async () => {
  const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "https://sale.invalid/loyalty", pretendToBeVisual: true });
  for (const name of ["window", "document", "navigator", "HTMLElement", "HTMLInputElement", "HTMLTextAreaElement", "Element", "Event", "MouseEvent", "KeyboardEvent", "getComputedStyle", "sessionStorage", "localStorage"]) vi.stubGlobal(name, (dom.window as any)[name]);
  vi.stubGlobal("React", React); vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Loyalty = (await import("@/pages/Loyalty")).default; CashRegister = (await import("@/pages/CashRegister")).default; Delivery = (await import("@/pages/Delivery")).default; ({ ReturnExchangeModal } = await import("@/components/ReturnExchangeModal"));
});
beforeEach(async () => {
  state.admin = true; state.loading = false; state.view = true; state.manage = true; state.permissions = { salesAdd: true, accountingManage: true, accountingView: true };
  state.settings = { pointsPer1000Iqd: 1, pointsFor1000Discount: 8, maxDiscountPct: "0.0300", minInvoiceForSpin: 25000, raffleBudgetPct: "0.0500", maxLoyaltyCostPct: "0.4000", isActive: true, gameEnabled: true, gameDisabledMessage: "", spinLimitPerDay: 1 };
  state.returnPending = false; state.returnMutation.mockReset(); state.prizeMutation.mockReset(); state.deliveryMutation.mockReset(); state.closeMutation.mockReset();
  state.session = { data: undefined, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() };
  state.quote = { data: { maximumRefund: 900, maximumPayout: 900 }, isFetching: false, isError: false }; state.quoteInputs = []; state.replacementInputs = [];
  host = document.createElement("div"); document.body.append(host); const { createRoot } = await import("react-dom/client"); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); });
async function render(Component: any, props = {}) { await act(async () => root.render(React.createElement(Component, props))); }
const q = (s: string) => document.querySelector<HTMLElement>(s)!;
const button = (label: string, scope: ParentNode = document) => { const b = Array.from(scope.querySelectorAll<HTMLButtonElement>("button")).find(b => b.getAttribute("aria-label") === label || b.textContent?.trim() === label); expect(b, label).toBeDefined(); return b!; };
const visibleButtons = () => Array.from(document.querySelectorAll<HTMLButtonElement>("button")).filter(b => !b.closest("[hidden]"));
const hasButton = (label: string) => visibleButtons().some(b => b.textContent?.trim() === label || b.getAttribute("aria-label") === label);
async function click(b: HTMLElement) { await act(async () => b.click()); }
async function type(selector: string, value: string) { await act(async () => { const input = q(selector); const proto = input.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })); }); }
async function escape(dialog: HTMLElement) { await act(async () => dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))); }

describe("SALE-02,07 and delivery reader affordances", () => {
  it("reader retains all six sections but sees no create/edit/delete/draw/save actions", async () => {
    state.admin = false; state.manage = false; state.permissions = {}; await render(Loyalty);
    await click(button("Prize wheel")); expect(hasButton("Add prize")).toBe(false); expect(hasButton("Edit prize Synthetic prize")).toBe(false);
    await click(button("Raffles")); expect(hasButton("New raffle")).toBe(false); expect(hasButton("Draw winner")).toBe(false); expect(hasButton("Regenerate raffle link")).toBe(false);
    await click(button("Predictions")); expect(hasButton("New contest")).toBe(false); expect(hasButton("Close")).toBe(false); expect(hasButton("Delete contest Synthetic prediction")).toBe(false); expect(hasButton("Participants")).toBe(true);
    await click(button("Settings")); expect(hasButton("Save settings")).toBe(false); expect(hasButton("Stop link")).toBe(false); expect((q("#loyalty-field-6") as HTMLInputElement).matches(":disabled")).toBe(true); expect(state.prizeMutation).not.toHaveBeenCalled();
  });
  it("owner can manage while loading/denied identities have no editable sections", async () => {
    await render(Loyalty); await click(button("Prize wheel")); expect(hasButton("Add prize")).toBe(true);
    state.loading = true; await render(Loyalty); expect(host.textContent).toContain("Checking permissions"); expect(hasButton("Add prize")).toBe(false);
    state.loading = false; state.view = false; await render(Loyalty); expect(host.textContent).toContain("Loyalty viewing is unavailable");
  });
  it("settings draft and customer search survive section switches and refreshed settings", async () => {
    await render(Loyalty); await click(button("Settings")); await type("#loyalty-field-6", "9"); await click(button("Loyalty members")); expect(button("Loyalty members").getAttribute("aria-pressed")).toBe("true"); await type("#loyalty-customer-search", "Synthetic");
    await click(button("Settings")); expect((q("#loyalty-field-6") as HTMLInputElement).value).toBe("9");
    state.settings = { ...state.settings, pointsPer1000Iqd: 2 }; await render(Loyalty); expect((q("#loyalty-field-6") as HTMLInputElement).value).toBe("9");
    await click(button("Loyalty members")); expect((q("#loyalty-customer-search") as HTMLInputElement).value).toBe("Synthetic"); expect(state.prizeMutation).not.toHaveBeenCalled();
  });
  it("delivery reader cannot add a company or collect; each granted key enables only its own action", async () => {
    state.admin = false; state.permissions = {}; await render(Delivery); expect(hasButton("Add company")).toBe(false); expect(hasButton("Record collection from Synthetic delivery")).toBe(false);
    state.permissions.salesAdd = true; await render(Delivery); expect(hasButton("Add company")).toBe(true); expect(hasButton("Record collection from Synthetic delivery")).toBe(false);
    state.permissions = { accountingManage: true }; await render(Delivery); expect(hasButton("Add company")).toBe(false); expect(hasButton("Record collection from Synthetic delivery")).toBe(true); expect(state.deliveryMutation).not.toHaveBeenCalled();
  });
});

describe("SALE-06: cash count surface survives verification", () => {
  it("keeps the same input, focus and count across refetch and cached error while disabling confirmation", async () => {
    state.session.data = { id: "session", status: "open", sessionDate: businessDate(), expectedIQD: 1000, expectedUSD: 0 };
    await render(CashRegister); await click(button("Close till"));
    const input = document.querySelector<HTMLInputElement>("[role='dialog'] input")!; expect(input).toBeTruthy();
    await type("[role='dialog'] input", "2");
    await act(async () => input.focus()); const dialog = q("[role='dialog']");
    state.session.isFetching = true; await render(CashRegister); expect(q("[role='dialog']")).toBe(dialog); expect(document.activeElement).toBe(input); expect(input.value).toBe("2"); expect(button("Confirm count and close till").disabled).toBe(true); expect(host.textContent).toContain("Your count is preserved");
    state.session.isFetching = false; state.session.isError = true; await render(CashRegister); expect(q("[role='dialog']")).toBe(dialog); expect(document.activeElement).toBe(input); expect(input.value).toBe("2"); expect(button("Confirm count and close till").disabled).toBe(true);
    state.session.isError = false; await render(CashRegister); expect(q("[role='dialog']")).toBe(dialog); expect(state.closeMutation).not.toHaveBeenCalled();
  });
  it("initial unknown session has no opening affordance", async () => { state.session.isLoading = true; await render(CashRegister); expect(host.textContent).toContain("Verifying till session"); expect(hasButton("Open till")).toBe(false); });
});

describe("SALE-10: pending return is not dismissible or repeatable", () => {
  const sale = { id: "sale", invoiceNumber: "FAKE", items: [] }; const item = { id: "item", name: "Synthetic item", priceDinar: 1000, quantity: 1, priceUSD: 0 };
  it("requires a current refund quote and never substitutes the gross line price", async () => {
    const props = { isOpen: true, sale, item, itemIndex: 0, onClose: vi.fn() };
    state.quote.data = undefined; await render(ReturnExchangeModal, props); await type("#sale-return-reason", "Synthetic reason");
    await click(button("Confirm return")); expect(state.returnMutation).not.toHaveBeenCalled();
    expect(state.quoteInputs.at(-1)).toEqual({ input: { saleId: sale.id, saleItemId: item.id, quantity: 1 }, options: { enabled: true, staleTime: 0, retry: false } });
    expect(state.replacementInputs.at(-1)).toEqual({ input: { page: 1, limit: 25, search: undefined }, options: { enabled: false } });
    state.quote.data = { maximumRefund: 900, maximumPayout: 900 }; state.quote.isFetching = true; await render(ReturnExchangeModal, props);
    await click(button("Confirm return")); expect(state.returnMutation).not.toHaveBeenCalled();
    state.quote.isFetching = false; state.quote.isError = true; await render(ReturnExchangeModal, props);
    await click(button("Confirm return")); expect(state.returnMutation).not.toHaveBeenCalled();
    state.quote.isError = false; await render(ReturnExchangeModal, props);
    expect((q("#sale-refund-iqd") as HTMLInputElement).max).toBe("900");
    await type("#sale-refund-iqd", "1000"); await click(button("Confirm return")); expect(state.returnMutation).not.toHaveBeenCalled();
    await type("#sale-refund-iqd", "0"); await click(button("Confirm return"));
    expect(state.returnMutation).toHaveBeenCalledTimes(1);
    expect(state.returnMutation).toHaveBeenCalledWith({ saleId: sale.id, saleItemId: item.id, returnDate: businessDate(), reason: "Synthetic reason", refundAmountDinar: 0, refundAmountUSD: 0, quantity: 1, notes: "", status: "completed", requestId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i) });
    const firstRequest = state.returnMutation.mock.calls[0][0];
    await act(async () => state.returnOptions.onError({ message: "Synthetic confirmed refusal" }));
    await click(button("Confirm return"));
    expect(state.returnMutation).toHaveBeenCalledTimes(2);
    expect(state.returnMutation.mock.calls[1][0]).toEqual(firstRequest);
  });
  it("double submit records once; Escape/X/outside do not dismiss pending, and rejection preserves reason", async () => {
    const close = vi.fn(); const props = { isOpen: true, sale, item, itemIndex: 0, onClose: close }; await render(ReturnExchangeModal, props); await type("#sale-return-reason", "Synthetic reason");
    const save = button("Confirm return"); await act(async () => { save.click(); save.click(); }); expect(state.returnMutation).toHaveBeenCalledTimes(1);
    await escape(q("[role='dialog']")); expect(close).not.toHaveBeenCalled();
    state.returnPending = true; await render(ReturnExchangeModal, props); expect(hasButton("Close dialog")).toBe(false); await escape(q("[role='dialog']")); await act(async () => q("[role='dialog']").dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true }))); expect(close).not.toHaveBeenCalled();
    state.returnPending = false; state.returnOptions.onError({ message: "Synthetic rejection" }); await render(ReturnExchangeModal, props); expect((q("#sale-return-reason") as HTMLTextAreaElement).value).toBe("Synthetic reason"); await click(button("Cancel")); expect(close).toHaveBeenCalledTimes(1);
  });
  it("Escape and explicit back return to item selection; successful writes use close only", async () => {
    const close = vi.fn(), back = vi.fn(); const props = { isOpen: true, sale, item, itemIndex: 0, onClose: close, onBackToItems: back };
    await render(ReturnExchangeModal, props); await escape(q("[role='dialog']")); expect(back).toHaveBeenCalledTimes(1); expect(close).not.toHaveBeenCalled();
    await click(button("Back to item selection")); expect(back).toHaveBeenCalledTimes(2); state.returnOptions.onSuccess(); expect(close).toHaveBeenCalledTimes(1); expect(back).toHaveBeenCalledTimes(2);
  });
});
