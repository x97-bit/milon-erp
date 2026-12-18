/* @vitest-environment jsdom */
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
const state = vi.hoisted(() => ({
  success: vi.fn(), error: vi.fn(), invalidate: vi.fn(), create: vi.fn(), close: vi.fn(), clipboard: vi.fn(), language: "ar",
  grants: { data: {} as Record<string, boolean>, isLoading: false, isError: false, refetch: vi.fn() },
  otherMutation: vi.fn(), addPoints: vi.fn(), deductPoints: vi.fn(), historyQuery: vi.fn(),
  history: { data: [] as any[], isLoading: false, isError: false, refetch: vi.fn() },
  settings: { data: undefined as any, isLoading: false, isError: false, refetch: vi.fn() },
  stats: { data: undefined as any, isLoading: false, isError: false, refetch: vi.fn() },
  customers: { data: [] as any[], isLoading: false, isError: false, refetch: vi.fn() },
  contests: [] as any[], raffles: [] as any[], items: [] as any[],
}));
vi.mock("sonner", () => ({ toast: { success: state.success, error: state.error } }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ language: state.language, isRtl: state.language === "ar", text: (ar: string, en: string) => state.language === "ar" ? ar : en }) }));
vi.mock("@/components/counter/CounterPage", () => ({
  CounterPage: ({ children, className }: any) => React.createElement("div", { className }, children),
  CounterPageHeader: ({ title, subtitle }: any) => React.createElement("header", null, React.createElement("h1", null, title), subtitle),
  CounterPanel: ({ children, title, actions }: any) => React.createElement("section", null, React.createElement("h2", null, title), actions, children),
  CounterToolbar: ({ children, label }: any) => React.createElement("div", { "aria-label": label }, children),
}));
vi.mock("@/components/ui/button", () => ({ Button: ({ children, variant: _variant, size: _size, ...props }: any) => React.createElement("button", props, children) }));
vi.mock("@/components/ui/input", () => ({ Input: React.forwardRef((props: any, ref: any) => React.createElement("input", { ...props, ref })) }));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ children, open, onOpenChange }: any) => open ? React.createElement("div", null, children, React.createElement("button", { "data-dismiss": true, onClick: () => onOpenChange(false) }, "Dismiss")) : null,
  DialogContent: ({ children, showCloseButton: _close, onEscapeKeyDown: _escape, onInteractOutside: _outside, onOpenAutoFocus: _openFocus, onCloseAutoFocus: _closeFocus, ...props }: any) => React.createElement("div", { role: "dialog", ...props }, children),
  DialogHeader: ({ children }: any) => React.createElement("header", null, children),
  DialogTitle: ({ children }: any) => React.createElement("h2", null, children),
  DialogDescription: ({ children }: any) => React.createElement("p", null, children),
  DialogFooter: ({ children }: any) => React.createElement("footer", null, children),
}));
vi.mock("framer-motion", () => ({ useReducedMotion: () => true, motion: { div: ({ children, initial: _initial, animate: _animate, ...props }: any) => React.createElement("div", props, children) } }));
vi.mock("@/lib/trpc", () => {
  const query = (data: () => any) => ({ useQuery: () => ({ data: data(), isLoading: false, isError: false, refetch: vi.fn() }) });
  const operation = (call: any) => ({ useMutation: (options: any) => {
    const [pending, setPending] = React.useState(false);
    const run = async (payload: any) => { setPending(true); try { const result = await call(payload); options.onSuccess?.(result); return result; } catch (error) { options.onError?.(error); throw error; } finally { setPending(false); } };
    return { isPending: pending, mutate: (payload: any) => { void run(payload).catch(() => {}); }, mutateAsync: run };
  } });
  const none = operation(state.otherMutation);
  const utils = new Proxy({}, { get: () => new Proxy({}, { get: () => ({ invalidate: state.invalidate }) }) });
  return { trpc: { permissions: { get: { useQuery: () => state.grants } }, useUtils: () => ({ loyalty: utils }), inventory: { listAvailable: query(() => []) }, loyalty: {
    settings: { get: { useQuery: () => state.settings }, getGameLink: query(() => ({ token: null })), update: none, generateGameLink: none },
    stats: { overview: { useQuery: () => state.stats } }, customers: { list: { useQuery: () => state.customers },
      history: { useQuery: (identity: any) => { state.historyQuery(identity); return state.history; } },
      addPoints: operation(state.addPoints), deductPoints: operation(state.deductPoints),
    },
    wheel: { prizes: query(() => []), inventoryForPrizes: query(() => state.items), addPrize: none, updatePrize: none, deletePrize: none },
    raffles: { list: query(() => state.raffles), create: operation(state.create), draw: none, generateLink: none },
    predictions: { list: query(() => state.contests), create: operation(state.create), close: operation(state.close), delete: none, getEntries: query(() => []) },
  } } };
});
import Loyalty from "@/pages/Loyalty";
import { RaffleDrawGame } from "@/components/RaffleDrawGame";
import { InventoryProductPicker } from "@/components/InventoryProductPicker";
let container: HTMLDivElement, root: Root;
const button = (label: string) => { const node = [...container.querySelectorAll("button")].find(n => n.textContent?.trim() === label); expect(node).toBeTruthy(); return node as HTMLButtonElement; };
const click = async (node: HTMLElement) => { await act(async () => node.click()); };
const render = async (node = React.createElement(Loyalty)) => { await act(async () => root.render(node)); };
const type = async (node: HTMLInputElement, value: string) => { expect(node).toBeTruthy(); await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(node, value); node.dispatchEvent(new Event("input", { bubbles: true })); }); };
const field = (label: string) => { const node = [...container.querySelectorAll("label")].find(n => n.textContent === label); expect(node?.htmlFor).toBeTruthy(); return container.querySelector(`#${node!.htmlFor}`) as HTMLInputElement; };
function deferred<T>() { let resolve!: (v: T) => void, reject!: (e: Error) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
beforeEach(() => {
  vi.stubGlobal("React", React); (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  vi.clearAllMocks(); state.language = "ar";
  sessionStorage.clear();
  sessionStorage.setItem("authOpenId", "synthetic-loyalty-owner");
  sessionStorage.setItem("authRole", "store_admin");
  Object.assign(state.grants, { data: { loyaltyView: true, loyaltyManage: true }, isLoading: false, isError: false });
  state.otherMutation.mockResolvedValue({}); state.addPoints.mockResolvedValue({}); state.deductPoints.mockResolvedValue({});
  state.history.data = [{ id: 1, pointsAdded: 100, pointsDeducted: 0, reason: "purchase", notes: "profile-only history" }]; state.history.isError = false; state.history.isLoading = false;
  state.settings.data = { isActive: true, pointsPer1000Iqd: 1, pointsFor1000Discount: 8, maxDiscountPct: "0.03", minInvoiceForSpin: 25000, raffleBudgetPct: "0.05", maxLoyaltyCostPct: "0.4", gameEnabled: false };
  state.settings.isError = false; state.stats.data = { totalCustomers: 2, pointsDistributed: 1, spinsCount: 1, leaderboard: [] }; state.stats.isError = false;
  state.customers.data = [{ id: "c1", name: "عميل", phone: "07700000000", totalPoints: 1 }];
  state.raffles = [{ id: 1, title: "سحب الاختبار", status: "active", raffleToken: "TEST" }];
  state.contests = [{ id: 1, title: "مسابقة أولى", options: '["أ","ب"]', status: "active", deadline: "2026-12-01" }, { id: 2, title: "مسابقة ثانية", options: '["ج","د"]', status: "active", deadline: "2026-12-01" }];
  state.items = [{ id: "i1", name: "منتج", productType: "phone", quantity: 1, salePriceDinar: 5000 }];
  state.create.mockResolvedValue({}); state.close.mockResolvedValue({ winnersCount: 1, totalEntries: 2 });
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: state.clipboard } });
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); sessionStorage.clear(); vi.useRealTimers(); vi.unstubAllGlobals(); });


const profiles = () => [
  { id: 1, customerProfileId: "profile-a", publicCode: "CODE-A-FULL", name: "نفس الاسم", phone: "077111", totalPoints: 100, profileNote: "first-person" },
  { id: 2, customerProfileId: "profile-b", publicCode: "CODE-B-FULL", name: "نفس الاسم", phone: "077111", totalPoints: 200, profileNote: "second-person" },
  { id: 3, customerProfileId: null, name: "نفس الاسم", phone: "077111", totalPoints: 777 },
];
const rows = () => [...container.querySelectorAll("tbody tr")];
describe("release loyalty mounted exact-identity UI", () => {
  it("shared names/phones show full profile codes, note and explicitly separate legacy row", async () => {
    state.customers.data = profiles(); await render(); await click(button("أعضاء الولاء"));
    expect(container.textContent).toContain("CODE-A-FULL"); expect(container.textContent).toContain("CODE-B-FULL");
    expect(container.textContent).toContain("حساب هاتفي تاريخي — ليس ملفاً مؤكداً");
    expect(container.textContent).toContain("first-person"); expect(container.textContent).toContain("second-person");
    await type(container.querySelector("#loyalty-customer-search")!, "CODE-B-FULL");
    expect(rows()).toHaveLength(1); expect(rows()[0].textContent).toContain("CODE-B-FULL");
  });
  it("explicit second profile sends only stable profile ID for history/add/deduct, never shared phone", async () => {
    state.customers.data = profiles(); await render(); await click(button("أعضاء الولاء"));
    await click(rows()[1].querySelector("button")!);
    expect(state.historyQuery).toHaveBeenLastCalledWith({ customerProfileId: "profile-b" });
    expect(container.querySelector('[role="dialog"]')?.textContent).toContain("CODE-B-FULL");
    await type(field("عدد النقاط"), "11"); await type(field("سبب التعديل"), "verified adjustment");
    await click(button("إضافة نقاط"));
    expect(state.addPoints).toHaveBeenCalledWith({ customerProfileId: "profile-b", points: 11, reason: "verified adjustment" });
    await type(field("عدد النقاط"), "7"); await type(field("سبب التعديل"), "verified deduction"); await click(button("خصم نقاط"));
    expect(state.deductPoints).toHaveBeenCalledWith({ customerProfileId: "profile-b", points: 7, reason: "verified deduction" });
    expect(state.invalidate).toHaveBeenCalled();
  });
  it("viewer can read selected history but cannot manage or trigger a mutation", async () => {
    sessionStorage.setItem("authRole", "user"); state.grants.data = { loyaltyView: true, loyaltyManage: false };
    state.customers.data = profiles(); await render(); await click(button("أعضاء الولاء")); await click(rows()[0].querySelector("button")!);
    expect(state.historyQuery).toHaveBeenLastCalledWith({ customerProfileId: "profile-a" });
    expect(container.textContent).toContain("profile-only history");
    expect(container.querySelector("#loyalty-adjust-points")).toBeNull(); expect(state.addPoints).not.toHaveBeenCalled();
  });
  it("legacy row remains explicitly phone-only; absent profile phone never becomes empty-phone identity", async () => {
    state.customers.data = [...profiles(), { id: 4, customerProfileId: "no-phone", publicCode: "NO-PHONE-CODE", name: "نفس الاسم", phone: "", totalPoints: 10 }];
    await render(); await click(button("أعضاء الولاء")); await click(rows()[2].querySelector("button")!);
    expect(state.historyQuery).toHaveBeenLastCalledWith({ phone: "077111" }); await click(button("إغلاق"));
    await click(rows()[3].querySelector("button")!); expect(state.historyQuery).toHaveBeenLastCalledWith({ customerProfileId: "no-phone" });
  });
  it("server rejection retains selected identity and unsaved adjustment rather than silently clearing it", async () => {
    state.customers.data = profiles(); state.addPoints.mockRejectedValue(new Error("synthetic save failed"));
    await render(); await click(button("أعضاء الولاء")); await click(rows()[0].querySelector("button")!);
    await type(field("عدد النقاط"), "5"); await type(field("سبب التعديل"), "reason"); await click(button("إضافة نقاط"));
    expect(state.error).toHaveBeenCalledWith("synthetic save failed"); expect(field("عدد النقاط").value).toBe("5");
    expect(container.querySelector('[role="dialog"]')?.textContent).toContain("CODE-A-FULL");
  });
  it("failed history is explicit and offers retry; no placeholder history is presented as empty", async () => {
    state.customers.data = profiles(); state.history.isError = true;
    await render(); await click(button("أعضاء الولاء")); await click(rows()[0].querySelector("button")!);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("تعذر تحميل سجل النقاط");
    await click(button("إعادة المحاولة")); expect(state.history.refetch).toHaveBeenCalled();
  });
});
