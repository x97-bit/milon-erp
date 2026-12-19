/* @vitest-environment jsdom */
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
const state = vi.hoisted(() => ({
  success: vi.fn(), error: vi.fn(), invalidate: vi.fn(), create: vi.fn(), close: vi.fn(), clipboard: vi.fn(), language: "ar",
  grants: { data: {} as Record<string, boolean>, isLoading: false, isError: false, refetch: vi.fn() },
  otherMutation: vi.fn(),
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
    stats: { overview: { useQuery: () => state.stats } }, customers: { list: { useQuery: () => state.customers } },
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
  state.otherMutation.mockResolvedValue({});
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

describe("Workspace v8 Loyalty focused UI", () => {
  it("denies unresolved or absent loyalty view grants and keeps an explicit viewer read-only in every section", async () => {
    sessionStorage.setItem("authRole", "user");
    state.grants.data = {};
    await render();
    expect(container.textContent).toContain("عرض الولاء غير متاح");
    expect(container.querySelectorAll("button")).toHaveLength(0);
    state.grants.isLoading = true;
    await render();
    expect(container.textContent).toContain("جارٍ التحقق من الصلاحيات");
    state.grants.isLoading = false;
    state.grants.data = { loyaltyView: true, loyaltyManage: false };
    await render();
    expect(container.textContent).toContain("نظام الولاء والمكافآت");
    const labels = () => [...container.querySelectorAll("button")].map(node => node.textContent?.trim());
    await click(button("أعضاء الولاء"));
    expect(button("أعضاء الولاء").getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelector("#loyalty-section")?.getAttribute("aria-label")).toBe("أعضاء الولاء");
    expect(container.textContent).toContain("07700000000");
    await click(button("عجلة الحظ"));
    expect(labels()).not.toContain("إضافة جائزة");
    await click(button("السحوبات"));
    expect(container.textContent).toContain("سحب الاختبار");
    expect(labels()).not.toContain("سحب جديد");
    expect(labels()).not.toContain("ابدأ السحب");
    await click(button("التوقعات"));
    expect(container.textContent).toContain("مسابقة أولى");
    expect(labels()).not.toContain("مسابقة جديدة");
    expect(labels()).not.toContain("إغلاق");
    await click(button("الإعدادات"));
    expect(container.querySelector("fieldset")?.disabled).toBe(true);
    expect(labels()).not.toContain("حفظ الإعدادات");
    expect(state.create).not.toHaveBeenCalled();
    expect(state.close).not.toHaveBeenCalled();
    expect(state.otherMutation).not.toHaveBeenCalled();
  });

  it("keeps manual raffle description editable after the first letter, awaits and retains rejected draft with unchanged payload", async () => {
    const pending = deferred<any>(); state.create.mockReturnValueOnce(pending.promise);
    await render(); await click(button("السحوبات")); await click(button("سحب جديد"));
    await type(field("عنوان السحب"), "مسودة");
    const prize = field("جائزة السحب"); await type(prize, "ج"); expect(field("جائزة السحب")).toBe(prize); await type(prize, "جائزة كاملة");
    await click(button("إنشاء"));
    expect(state.create).toHaveBeenCalledTimes(1); expect(state.create).toHaveBeenCalledWith({ title: "مسودة", prizeDescription: "جائزة كاملة", prizeCost: 0, inventoryId: undefined, drawDate: null });
    expect(button("إنشاء").disabled).toBe(true); expect(prize.closest("fieldset")?.disabled).toBe(true);
    await click(container.querySelector("[data-dismiss]") as HTMLElement); expect(container.querySelector('[role="dialog"]')).toBeTruthy(); expect(state.success).not.toHaveBeenCalled();
    await act(async () => pending.reject(new Error("رفض الحفظ")));
    expect(field("جائزة السحب").value).toBe("جائزة كاملة"); expect(field("عنوان السحب").value).toBe("مسودة"); expect(state.error).toHaveBeenCalledWith("رفض الحفظ"); expect(state.success).not.toHaveBeenCalled();
  });
  it("keeps manual prediction description editable and sends the original prediction payload", async () => {
    state.create.mockRejectedValueOnce(new Error("رفض المسابقة"));
    await render(); await click(button("التوقعات")); await click(button("مسابقة جديدة"));
    await type(field("عنوان المسابقة"), "توقع"); const prize = field("الجائزة"); await type(prize, "ج"); expect(field("الجائزة")).toBe(prize); await type(prize, "الجائزة اليدوية");
    await type(container.querySelector('[aria-label="الخيار 1"]') as HTMLInputElement, "نعم"); await type(container.querySelector('[aria-label="الخيار 2"]') as HTMLInputElement, "لا");
    await type(field("الموعد النهائي"), "2026-12-01T12:00"); await click(button("إنشاء"));
    expect(state.create).toHaveBeenCalledTimes(1); expect(state.create).toHaveBeenCalledWith({ title: "توقع", description: undefined, options: ["نعم", "لا"], prizeDescription: "الجائزة اليدوية", prizeCost: 0, inventoryId: undefined, deadline: new Date("2026-12-01T12:00").getTime() });
    expect(field("الجائزة").value).toBe("الجائزة اليدوية"); expect(state.success).not.toHaveBeenCalled();
  });
  it("resets the correct option on each contest opening and locks rejected pending close context", async () => {
    const pending = deferred<any>(); state.close.mockReturnValueOnce(pending.promise);
    await render(); await click(button("التوقعات"));
    const closeButtons = () => [...container.querySelectorAll("button")].filter(n => n.textContent?.trim() === "إغلاق");
    await click(closeButtons()[0]); await click(button("أ")); await click(button("إلغاء"));
    await click(closeButtons()[1]); expect(button("تأكيد وإغلاق").disabled).toBe(true);
    await click(button("ج")); expect(button("ج").getAttribute("aria-pressed")).toBe("true"); await click(button("تأكيد وإغلاق"));
    expect(state.close).toHaveBeenCalledTimes(1); expect(state.close).toHaveBeenCalledWith({ contestId: 2, correctOption: "ج" });
    await click(container.querySelector("[data-dismiss]") as HTMLElement); expect(container.querySelector('[role="dialog"]')).toBeTruthy(); expect(button("ج").disabled).toBe(true);
    await act(async () => pending.reject(new Error("رفض الإغلاق"))); expect(button("ج").getAttribute("aria-pressed")).toBe("true"); expect(state.success).not.toHaveBeenCalled();
  });
  it("announces clipboard success only after confirmation, and no success on rejection", async () => {
    const pending = deferred<void>(); state.clipboard.mockReturnValueOnce(pending.promise);
    await render(); await click(button("السحوبات")); await click(container.querySelector('[aria-label="نسخ رابط السحب"]') as HTMLElement);
    expect(state.success).not.toHaveBeenCalled(); await act(async () => pending.reject(new Error("denied"))); expect(state.success).not.toHaveBeenCalled(); expect(state.error).toHaveBeenCalled();
    state.clipboard.mockResolvedValueOnce(undefined); await click(container.querySelector('[aria-label="نسخ رابط السحب"]') as HTMLElement); expect(state.success).toHaveBeenCalledTimes(1); expect(state.success).toHaveBeenCalledWith("تم نسخ الرابط");
  });
  it("distinguishes unresolved overview, settings rejection and a search mismatch", async () => {
    state.stats.data = undefined; state.settings.data = undefined; await render(); expect(container.textContent).toContain("جارٍ تحميل بيانات الولاء"); expect(container.textContent).not.toContain("معطّل");
    state.settings.isError = true; await click(button("الإعدادات")); expect(container.textContent).toContain("تعذر تحميل الإعدادات المحفوظة"); expect(container.querySelector("input")).toBeNull();
    await click(button("أعضاء الولاء")); await type(container.querySelector("#loyalty-customer-search") as HTMLInputElement, "not-found"); expect(container.textContent).toContain("لا توجد نتائج مطابقة"); expect(container.textContent).not.toContain("لا يوجد عملاء بعد");
    await click(button("مسح البحث")); expect(container.textContent).toContain("عميل");
  });
  it("uses the existing English locale and direction for page and customer UI", async () => {
    state.language = "en"; await render(); expect(container.querySelector('[data-milon-page="Loyalty"]')?.getAttribute("dir")).toBe("ltr"); await click(button("Loyalty members")); expect(button("Loyalty members").getAttribute("aria-pressed")).toBe("true"); expect(container.querySelector("#loyalty-section")?.getAttribute("aria-label")).toBe("Loyalty members"); expect(container.textContent).toContain("Total spent"); expect(container.querySelector("table caption")).toBeTruthy();
  });
  it("draws only the awaited server result, blocks dismissal in both busy phases and preserves errors", async () => {
    vi.useFakeTimers(); const pending = deferred<any>(); const onDraw = vi.fn().mockReturnValue(pending.promise); const onClose = vi.fn();
    await render(React.createElement(RaffleDrawGame, { isOpen: true, onClose, onDraw, raffleTitle: "سحب", participantCount: 2 })); await click(button("ابدأ السحب"));
    expect(onDraw).toHaveBeenCalledTimes(1); expect(container.textContent).not.toContain("تم تحديد الفائز"); await click(container.querySelector("[data-dismiss]") as HTMLElement); expect(onClose).not.toHaveBeenCalled();
    await act(async () => pending.resolve({ winnerName: "فائز الخادم", winnerPhone: "077", prize: "الجائزة" }));
    await act(async () => vi.advanceTimersByTime(2500)); await click(container.querySelector("[data-dismiss]") as HTMLElement); expect(onClose).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTime(1000)); expect(container.textContent).toContain("فائز الخادم"); expect(container.textContent).toContain("تم تحديد الفائز"); await click(button("إغلاق")); expect(onClose).toHaveBeenCalledTimes(1);
  });
  it("cancels a pending picker selection on dismissal without altering the selected item", async () => {
    vi.useFakeTimers(); const onSelect = vi.fn(), onClose = vi.fn(); await render(React.createElement(InventoryProductPicker, { isOpen: true, onSelect, onClose }));
    await click(container.querySelector('button[aria-pressed="false"].milon-v8-panel') as HTMLElement); await click(button("إلغاء")); await act(async () => vi.advanceTimersByTime(300)); expect(onSelect).not.toHaveBeenCalled(); expect(onClose).toHaveBeenCalledTimes(1);
  });
  it("shows a rejected draw as an error, never as a fabricated winner or success", async () => {
    const onDraw = vi.fn().mockRejectedValueOnce(new Error("رفض الخادم السحب")), onClose = vi.fn();
    await render(React.createElement(RaffleDrawGame, { isOpen: true, onClose, onDraw, raffleTitle: "سحب", participantCount: 2 }));
    await click(button("ابدأ السحب"));
    expect(onDraw).toHaveBeenCalledTimes(1); expect(container.querySelector('[role="alert"]')?.textContent).toContain("رفض الخادم السحب");
    expect(container.textContent).not.toContain("تم تحديد الفائز"); expect(state.success).not.toHaveBeenCalled(); expect(onClose).not.toHaveBeenCalled();
  });
  it("selects the original inventory item once after the existing 300ms feedback", async () => {
    vi.useFakeTimers(); const onSelect = vi.fn(), onClose = vi.fn();
    await render(React.createElement(InventoryProductPicker, { isOpen: true, onSelect, onClose }));
    await click(container.querySelector('button[aria-pressed="false"].milon-v8-panel') as HTMLElement);
    expect(onSelect).not.toHaveBeenCalled(); expect(container.querySelector('button.milon-v8-panel')?.getAttribute("aria-pressed")).toBe("true");
    await act(async () => vi.advanceTimersByTime(300)); expect(onSelect).toHaveBeenCalledTimes(1); expect(onSelect).toHaveBeenCalledWith(state.items[0]);
  });
});
