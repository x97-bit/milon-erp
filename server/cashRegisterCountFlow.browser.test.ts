/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  session: { data: null as unknown, isLoading: false, isFetching: false, isError: false, refetch: () => undefined },
  history: { data: [] as unknown, isLoading: false, isFetching: false, isError: false, refetch: () => undefined },
  tillStatus: { data: undefined as unknown, isLoading: false, isFetching: false, isError: false, refetch: () => undefined },
  gate: { data: undefined as unknown, isLoading: false, isError: false, refetch: () => Promise.resolve() },
  perms: { isAdmin: true, permissions: { accountingManage: true } as Record<string, boolean> },
  openMutate: (() => undefined) as (input: unknown) => void,
  closeMutate: (() => undefined) as (input: unknown) => void,
  closeOptions: null as null | { onSuccess?: (result: unknown) => void },
  toastError: (() => undefined) as (message: string) => void,
}));

vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({ cashRegister: { invalidate: () => undefined } }),
    cashRegister: {
      activeSession: { useQuery: () => state.session },
      transactions: { useQuery: () => ({ data: [], isLoading: false, isFetching: false, isError: false, refetch: () => undefined }) },
      history: { useQuery: () => state.history },
      tillStatus: { useQuery: () => state.tillStatus },
      salesGate: { useQuery: () => state.gate },
      openSession: { useMutation: () => ({ mutate: (input: unknown) => state.openMutate(input), isPending: false }) },
      closeSession: {
        useMutation: (options: { onSuccess?: (result: unknown) => void }) => {
          state.closeOptions = options;
          return { mutate: (input: unknown) => state.closeMutate(input), isPending: false };
        },
      },
      deposit: { useMutation: () => ({ mutate: () => undefined, isPending: false }) },
      withdraw: { useMutation: () => ({ mutate: () => undefined, isPending: false }) },
    },
  },
}));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => state.perms }));
vi.mock("sonner", () => ({ toast: { success: () => undefined, error: (message: string) => state.toastError(message) } }));
vi.mock("wouter", () => ({ Link: ({ href, children, className }: any) => React.createElement("a", { href, className }, children) }));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: any) => (open ? React.createElement("div", null, children) : null),
  DialogContent: ({ children, showCloseButton: _s, ...props }: any) => React.createElement("div", { role: "dialog", ...props }, children),
  DialogDescription: ({ children }: any) => React.createElement("p", null, children),
  DialogFooter: ({ children }: any) => React.createElement("div", null, children),
  DialogHeader: ({ children }: any) => React.createElement("div", null, children),
  DialogTitle: ({ children }: any) => React.createElement("h2", null, children),
}));
vi.mock("@/components/ui/input", () => ({ Input: (props: any) => React.createElement("input", props) }));
vi.mock("@/components/ui/textarea", () => ({ Textarea: (props: any) => React.createElement("textarea", props) }));

import CashRegister from "@/pages/CashRegister";
import { SalesTillBar, useSalesTillGate } from "@/components/sales/SalesTillBar";

let root: Root | undefined;
let container: HTMLDivElement | undefined;

async function render(element: React.ReactElement) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root?.render(element));
}
const text = () => container?.textContent ?? "";
function button(label: string) {
  const found = Array.from(container?.querySelectorAll("button") ?? []).find((b) => (b.textContent ?? "").includes(label) || b.getAttribute("aria-label") === label);
  expect(found, `button ${label}`).toBeDefined();
  return found as HTMLButtonElement;
}
function field(id: string) {
  const found = container?.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#${id}`);
  expect(found, `#${id}`).toBeTruthy();
  return found as HTMLInputElement;
}
async function type(id: string, value: string) {
  const element = field(id);
  const proto = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const click = async (el: HTMLElement) => act(async () => el.click());

const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Baghdad", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const openSession = (patch: Record<string, unknown> = {}) => ({
  id: "cs-1", status: "open", sessionDate: today, openedBy: "سارة", openedAt: new Date(),
  openingBalanceIQD: 100_000, openingBalanceUSD: "0", expectedIQD: 612_500, expectedUSD: 0, totalInIQD: 512_500, totalOutIQD: 0, ...patch,
});

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  state.session = { data: null, isLoading: false, isFetching: false, isError: false, refetch: () => undefined };
  state.history = { data: [], isLoading: false, isFetching: false, isError: false, refetch: () => undefined };
  state.tillStatus = { data: undefined, isLoading: false, isFetching: false, isError: false, refetch: () => undefined };
  state.gate = { data: undefined, isLoading: false, isError: false, refetch: () => Promise.resolve() };
  state.perms = { isAdmin: true, permissions: { accountingManage: true } };
  state.openMutate = vi.fn();
  state.closeMutate = vi.fn();
  state.closeOptions = null;
  state.toastError = vi.fn();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  vi.unstubAllGlobals();
});

describe("cash register: open by counting", () => {
  it("does not open the till before the cash is counted, then sends the counted banknotes", async () => {
    await render(createElement(CashRegister));
    await click(button("فتح القاصة"));
    const submit = button("فتح القاصة بـ");
    await click(submit);
    expect(state.openMutate).not.toHaveBeenCalled();
    expect(state.toastError).toHaveBeenCalledWith(expect.stringContaining("عُدّ النقد"));

    await type("open-note-25000", "4");
    await type("open-note-250", "2");
    expect(text()).toContain("100,500 IQD");
    await click(button("فتح القاصة بـ"));
    expect(state.openMutate).toHaveBeenCalledWith(expect.objectContaining({
      openingBalanceIQD: 100_500,
      openingBalanceUSD: 0,
      notes: expect.stringContaining("25,000×4 + 250×2 = 100,500 IQD"),
    }));
  });

  it("requires a reason when the opening count differs from the last closing count", async () => {
    state.history.data = [{ id: "old", status: "closed", sessionDate: "2026-10-16", openedBy: "سارة", closedBy: "سارة", closingBalanceIQD: 250_000, closingBalanceUSD: "0", expectedBalanceIQD: 250_000, differenceIQD: 0, differenceUSD: "0" }];
    await render(createElement(CashRegister));
    expect(text()).toContain("آخر إغلاق");
    await click(button("فتح القاصة"));
    await click(button("إدخال المجموع"));
    await type("open-total-iqd", "150000");
    expect(text()).toContain("عجز 100,000 IQD");
    expect(button("فتح القاصة بـ").disabled).toBe(true);
    await click(button("سحب المالك جزءاً من النقد بعد الإغلاق"));
    await click(button("فتح القاصة بـ"));
    expect(state.openMutate).toHaveBeenCalledWith(expect.objectContaining({
      openingBalanceIQD: 150_000,
      notes: "سحب المالك جزءاً من النقد بعد الإغلاق",
    }));
  });

  it("hides open/close actions from staff who cannot operate the till", async () => {
    state.perms = { isAdmin: false, permissions: { accountingManage: false } };
    await render(createElement(CashRegister));
    expect(container?.querySelector('button[aria-label="فتح القاصة"]')).toBeNull();
    expect(text()).toContain("من صلاحية المسؤول فقط");
  });
});

describe("cash register: blind close", () => {
  it("never shows the expected balance before the count is confirmed, then shows the result", async () => {
    state.session.data = openSession();
    await render(createElement(CashRegister));
    expect(text()).toContain("قواعد القاصة للموظفين");
    await click(button("إغلاق القاصة"));
    const dialog = container!.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).not.toContain("612,500");
    expect(dialog.textContent).not.toContain("612500");
    expect(dialog.textContent).not.toContain("الفرق:");

    await type("close-note-50000", "12");
    await type("close-note-10000", "1");
    await click(button("تأكيد العدّ وإغلاق القاصة"));
    expect(state.closeMutate).not.toHaveBeenCalled();

    const confirm = dialog.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    await click(confirm);
    await click(button("تأكيد العدّ وإغلاق القاصة"));
    expect(state.closeMutate).toHaveBeenCalledWith(expect.objectContaining({ closingBalanceIQD: 610_000, closingBalanceUSD: 0 }));

    await act(async () => state.closeOptions?.onSuccess?.({
      sessionId: "cs-1", sessionDate: today, expectedIQD: 612_500, expectedUSD: 0, actualIQD: 610_000, actualUSD: 0, differenceIQD: -2_500, differenceUSD: 0,
    }));
    const result = container!.querySelector('[data-testid="cash-close-result"]')!;
    expect(result.textContent).toContain("612,500");
    expect(result.textContent).toContain("610,000");
    expect(result.textContent).toContain("عجز 2,500 IQD");
    expect(result.textContent).toContain("صاحب المتجر");
  });

  it("warns that a till from an earlier day is still open and blocks sales", async () => {
    state.session.data = openSession({ sessionDate: "2026-01-02" });
    await render(createElement(CashRegister));
    const banner = container!.querySelector('[data-testid="cash-stale-banner"]');
    expect(banner?.textContent).toContain("2026-01-02");
    expect(banner?.textContent).toContain("لا قبض أو صرف نقدي جديد");
    expect(banner?.textContent).toContain("العرض والعدّ والإغلاق متاحة");
    expect(button("إغلاق قاصة يوم سابق")).toBeDefined();
  });
});

describe("cash register: till operator (open/close only)", () => {
  const operatorPerms = { isAdmin: false, permissions: { cashRegisterOperate: true, accountingView: false, accountingManage: false } };

  it("opens by count with the last closing count but shows no history or ledger", async () => {
    state.perms = operatorPerms;
    state.tillStatus.data = { session: null, lastClose: { sessionDate: "2026-10-19", iqd: 250_000, usd: 0, closedBy: "مالك", closedAt: null }, today };
    // Data the operator must never see, even if a cache held it.
    state.history.data = [{ id: "old", status: "closed", sessionDate: "2026-10-19", openedBy: "مالك", closedBy: "مالك", closingBalanceIQD: 999_999, closingBalanceUSD: "0", expectedBalanceIQD: 888_888, differenceIQD: 111_111, differenceUSD: "0" }];
    await render(createElement(CashRegister));
    expect(text()).not.toContain("سجل القاصات السابقة");
    expect(text()).not.toContain("888,888");
    expect(text()).toContain("250,000");
    await click(button("فتح القاصة"));
    await click(button("إدخال المجموع"));
    await type("open-total-iqd", "250000");
    await click(button("فتح القاصة بـ"));
    expect(state.openMutate).toHaveBeenCalledWith(expect.objectContaining({ openingBalanceIQD: 250_000 }));
  });

  it("shows the open till without balances, offers no deposit or withdrawal, and closes blind", async () => {
    state.perms = operatorPerms;
    // A full session in the accounting query must not leak into the operator view.
    state.session.data = openSession();
    state.tillStatus.data = { session: { id: "cs-1", sessionDate: today, openedBy: "سارة", openedAt: new Date(), isStale: false }, lastClose: null, today };
    await render(createElement(CashRegister));
    expect(container!.querySelector('[data-testid="cash-operator-status"]')).toBeTruthy();
    expect(text()).not.toContain("612,500");
    expect(text()).not.toContain("حركات النقد في هذه القاصة");
    const labels = Array.from(container!.querySelectorAll("button")).map((b) => b.textContent ?? "");
    expect(labels.some((label) => label.includes("إيداع"))).toBe(false);
    expect(labels.some((label) => label === "سحب" || label.endsWith("سحب"))).toBe(false);

    await click(button("إغلاق القاصة"));
    await click(button("إدخال المجموع"));
    await type("close-total-iqd", "610000");
    await click(container!.querySelector<HTMLInputElement>('[role="dialog"] input[type="checkbox"]')!);
    await click(button("تأكيد العدّ وإغلاق القاصة"));
    expect(state.closeMutate).toHaveBeenCalledWith(expect.objectContaining({ closingBalanceIQD: 610_000 }));
    await act(async () => state.closeOptions?.onSuccess?.({
      sessionId: "cs-1", sessionDate: today, actualIQD: 610_000, actualUSD: 0,
      expectedIQD: null, expectedUSD: null, differenceIQD: null, differenceUSD: null, balancesHidden: true,
    }));
    const result = container!.querySelector('[data-testid="cash-close-result"]')!;
    expect(result.textContent).toContain("610,000");
    expect(result.textContent).not.toContain("المتوقع");
    expect(result.textContent).not.toContain("الفرق");
    expect(result.querySelector('[data-testid="cash-close-result-hidden"]')?.textContent).toContain("صاحب المتجر");
  });
});

function GateProbe() {
  const gate = useSalesTillGate();
  return createElement("div", null,
    createElement(SalesTillBar, { gate }),
    createElement("span", { "data-testid": "can-sell" }, String(gate.canSell)),
  );
}

describe("sales screen till bar", () => {
  const canSell = () => container?.querySelector('[data-testid="can-sell"]')?.textContent;
  const bar = () => container?.querySelector('[data-testid="sales-till-bar"]');

  it("never allows a sale while the till status is unknown or failed", async () => {
    state.gate = { data: undefined, isLoading: true, isError: false, refetch: () => Promise.resolve() };
    await render(createElement(GateProbe));
    expect(bar()?.getAttribute("data-state")).toBe("loading");
    expect(canSell()).toBe("false");
    await act(async () => root?.unmount());
    container?.remove();

    state.gate = { data: undefined, isLoading: false, isError: true, refetch: () => Promise.resolve() };
    await render(createElement(GateProbe));
    expect(bar()?.getAttribute("data-state")).toBe("error");
    expect(canSell()).toBe("false");
  });

  it("blocks a closed till and tells sellers to ask the manager", async () => {
    state.perms = { isAdmin: false, permissions: { accountingManage: false } };
    state.gate = { data: { state: "closed", sessionDate: null, openedBy: null, openedAt: null, today }, isLoading: false, isError: false, refetch: () => Promise.resolve() };
    await render(createElement(GateProbe));
    expect(bar()?.getAttribute("data-state")).toBe("closed");
    expect(canSell()).toBe("false");
    expect(text()).toContain("اطلب من المسؤول");
    expect(container?.querySelector('a[href="/cash-register"]')).toBeNull();
  });

  it("gives managers a link to close an earlier day's till", async () => {
    state.gate = { data: { state: "stale", sessionDate: "2026-10-16", openedBy: "سارة", openedAt: null, today }, isLoading: false, isError: false, refetch: () => Promise.resolve() };
    await render(createElement(GateProbe));
    expect(canSell()).toBe("false");
    expect(text()).toContain("2026-10-16");
    expect(container?.querySelector('a[href="/cash-register"]')?.textContent).toBe("عدّ وإغلاق القاصة السابقة");
  });

  it("allows selling only when today's till is confirmed open", async () => {
    state.gate = { data: { state: "open", sessionDate: today, openedBy: "سارة", openedAt: "2026-10-17T06:05:00Z", today }, isLoading: false, isError: false, refetch: () => Promise.resolve() };
    await render(createElement(GateProbe));
    expect(bar()?.getAttribute("data-state")).toBe("open");
    expect(canSell()).toBe("true");
    expect(text()).toContain("فتحها سارة الساعة 09:05");
  });
});
