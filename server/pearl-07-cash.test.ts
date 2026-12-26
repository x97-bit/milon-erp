/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

const state = vi.hoisted(() => ({
  language: "ar",
  session: { data: null as any, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() },
  till: {
    data: { session: null, lastClose: null } as any,
    isLoading: false,
    isFetching: false,
    isError: false,
    refetch: vi.fn(),
  },
  history: { data: [] as any[], isLoading: false, isFetching: false, isError: false, refetch: vi.fn() },
  transactions: { data: [] as any[], isLoading: false, isFetching: false, isError: false, refetch: vi.fn() },
  permissions: { isAdmin: true, permissions: {} as Record<string, boolean> },
  enabled: {} as Record<string, boolean>,
  open: vi.fn(),
  close: vi.fn(),
  deposit: vi.fn(),
  withdraw: vi.fn(),
  invalidate: vi.fn(),
  pending: false,
  closeOptions: null as null | { onSuccess: (result: any) => void },
}));
vi.mock("@/contexts/WorkspaceLocale", () => ({
  useWorkspaceLanguage: () => ({
    language: state.language,
    isRtl: state.language === "ar",
    setLanguage: vi.fn(),
    text: (ar: string, en: string) => (state.language === "ar" ? ar : en),
  }),
}));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => state.permissions }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({ cashRegister: { invalidate: state.invalidate } }),
    cashRegister: {
      activeSession: {
        useQuery: (_input: any, options: any) => {
          state.enabled.full = options.enabled;
          return state.session;
        },
      },
      tillStatus: {
        useQuery: (_input: any, options: any) => {
          state.enabled.till = options.enabled;
          return state.till;
        },
      },
      transactions: {
        useQuery: (_input: any, options: any) => {
          state.enabled.transactions = options.enabled;
          return state.transactions;
        },
      },
      history: {
        useQuery: (_input: any, options: any) => {
          state.enabled.history = options.enabled;
          return state.history;
        },
      },
      openSession: { useMutation: () => ({ mutate: state.open, isPending: state.pending }) },
      closeSession: {
        useMutation: (options: any) => {
          state.closeOptions = options;
          return { mutate: state.close, isPending: state.pending };
        },
      },
      deposit: { useMutation: () => ({ mutate: state.deposit, isPending: state.pending }) },
      withdraw: { useMutation: () => ({ mutate: state.withdraw, isPending: state.pending }) },
    },
  },
}));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: any) => (open ? createElement("div", null, children) : null),
  DialogContent: ({ children, showCloseButton: _unused, ...props }: any) =>
    createElement("div", { role: "dialog", ...props }, children),
  DialogHeader: ({ children, ...props }: any) => createElement("div", props, children),
  DialogFooter: ({ children, ...props }: any) => createElement("div", props, children),
  DialogTitle: ({ children, ...props }: any) => createElement("h2", props, children),
  DialogDescription: ({ children, ...props }: any) => createElement("p", props, children),
}));
vi.mock("@/components/ui/input", () => ({ Input: (props: any) => createElement("input", props) }));
vi.mock("@/components/ui/textarea", () => ({ Textarea: (props: any) => createElement("textarea", props) }));
import CashRegister from "@/pages/CashRegister";
import { CashCountFields } from "@/components/cash/CashCountFields";
import { emptyCashCount, IQD_DENOMINATIONS } from "@/lib/cashCount";
import { businessDate } from "@shared/businessDate";

let root: Root | undefined;
let container: HTMLDivElement;
async function render(element = createElement(CashRegister)) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root?.render(element));
}
function button(label: string) {
  const found = Array.from(container.querySelectorAll("button")).find(
    el => el.textContent?.includes(label) || el.getAttribute("aria-label") === label
  );
  expect(found, label).toBeDefined();
  return found as HTMLButtonElement;
}
const click = async (el: HTMLElement) => act(async () => el.click());
async function type(id: string, value: string) {
  const el = container.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#${id}`)!;
  expect(el).toBeTruthy();
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
function activeTill() {
  return {
    id: "TEST-TILL",
    status: "open",
    sessionDate: businessDate(),
    openedBy: "Test operator",
    openedAt: null,
    openingBalanceIQD: 100,
    openingBalanceUSD: "2",
    expectedIQD: 9234000,
    expectedUSD: 123.45,
    totalInIQD: 23,
    totalOutIQD: 2,
  };
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  state.language = "ar";
  state.permissions = { isAdmin: true, permissions: {} };
  state.session = { data: null, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() };
  state.till = {
    data: { session: null, lastClose: null },
    isLoading: false,
    isFetching: false,
    isError: false,
    refetch: vi.fn(),
  };
  state.history.data = [];
  state.transactions.data = [];
  state.enabled = {};
  state.pending = false;
  state.closeOptions = null;
  vi.clearAllMocks();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  vi.unstubAllGlobals();
});

describe("Pearl cash presentation preserves operational contracts", () => {
  it("keeps operator queries limited and never exposes cached accounting data or a non-hidden result", async () => {
    state.permissions = {
      isAdmin: false,
      permissions: { cashRegisterOperate: true, accountingView: false, accountingManage: false },
    };
    state.session.data = activeTill();
    state.till.data.session = {
      id: "TEST-TILL",
      sessionDate: businessDate(),
      openedBy: "Test operator",
      openedAt: null,
    };
    state.transactions.data = [{ id: "LEAK", description: "SECRET-LEDGER", amountIQD: 999, amountUSD: 0 }];
    state.history.data = [{ id: "SECRET-HISTORY", status: "closed", closingBalanceIQD: 888888 }];
    await render();
    expect(state.enabled).toEqual({ full: false, till: true, transactions: false, history: false });
    expect(container.textContent).not.toContain("9,234,000");
    expect(container.textContent).not.toContain("SECRET-LEDGER");
    expect(container.querySelector(".pearl-cash-metrics")).toBeNull();
    expect(container.querySelector(".pearl-cash-ledger")).toBeNull();
    expect(container.querySelector('[data-testid="cash-operator-status"]')).toBeTruthy();
    await click(button("بدء عدّ الإغلاق"));
    await act(async () =>
      state.closeOptions?.onSuccess({
        sessionDate: businessDate(),
        actualIQD: 200,
        actualUSD: 5,
        expectedIQD: 9234000,
        expectedUSD: 123.45,
        differenceIQD: -9233800,
        differenceUSD: -118.45,
      })
    );
    const result = container.querySelector('[data-testid="cash-close-result"]')!;
    expect(result.textContent).toContain("200");
    expect(result.textContent).not.toContain("المتوقع");
    expect(result.textContent).not.toContain("9,234,000");
    expect(result.querySelector('[data-testid="cash-close-result-hidden"]')).toBeTruthy();
  });

  it("renders an English blind close with exact banknote/USD payload and no balance in the count dialog", async () => {
    state.language = "en";
    state.session.data = activeTill();
    await render();
    expect(container.textContent).toContain("Closing the daily till is not an accounting-period close");
    await click(button("Start closing count"));
    const dialog = container.querySelector('[role="dialog"]')!;
    expect(dialog.getAttribute("dir")).toBe("ltr");
    expect(dialog.textContent).not.toContain("9,234,000");
    expect(dialog.textContent).not.toContain("123.45");
    expect(dialog.querySelector('[data-testid="close-count"]')!.textContent).not.toContain("Expected");
    await type("close-note-25000", "3");
    await type("close-note-250", "2");
    await type("close-usd", "7.25");
    await type("close-notes", "Test note");
    expect(button("Confirm count and close till").disabled).toBe(true);
    await click(dialog.querySelector<HTMLInputElement>('input[type="checkbox"]')!);
    await click(button("Confirm count and close till"));
    expect(state.close).toHaveBeenCalledTimes(1);
    expect(state.close).toHaveBeenCalledWith({
      closingBalanceIQD: 75500,
      closingBalanceUSD: 7.25,
      notes: "Test note\nعدّ إغلاق: 25,000×3 + 250×2 = 75,500 IQD\nدولار إغلاق: 7.25 USD",
    });
    expect(state.invalidate).not.toHaveBeenCalled();
  });

  it("keeps opening discrepancy reason values and audit contracts while translating their labels", async () => {
    state.language = "en";
    state.history.data = [
      {
        id: "TEST-OLD",
        status: "closed",
        sessionDate: "2026-01-01",
        closingBalanceIQD: 100000,
        closingBalanceUSD: "0",
        differenceIQD: 0,
        differenceUSD: "0",
      },
    ];
    await render();
    await click(button("Start opening count"));
    await click(button("Enter total"));
    await type("open-total-iqd", "50000");
    expect(button("Open till with").disabled).toBe(true);
    await click(button("Owner withdrew cash after close"));
    await click(button("Open till with"));
    expect(state.open).toHaveBeenCalledTimes(1);
    expect(state.open).toHaveBeenCalledWith({
      openingBalanceIQD: 50000,
      openingBalanceUSD: 0,
      notes: "سحب المالك جزءاً من النقد بعد الإغلاق",
    });
  });

  it("keeps no-operation grants without launching counting, deposit or withdrawal", async () => {
    state.permissions = {
      isAdmin: false,
      permissions: { accountingView: true, accountingManage: false, cashRegisterOperate: false },
    };
    state.session.data = activeTill();
    await render();
    expect(container.querySelector(".pearl-cash-count-launch")).toBeNull();
    expect(container.querySelector('button[aria-label="فتح القاصة"]')).toBeNull();
    expect(state.enabled.full).toBe(true);
    expect(container.textContent).toContain("من صلاحية المسؤول فقط");
  });

  it("keeps denomination IDs, rejects invalid quantities without stripping them, and supports valid counts and keyboard modes", async () => {
    const onChange = vi.fn();
    function CountHarness() {
      const [count, setCount] = React.useState(emptyCashCount());
      return createElement(CashCountFields, { count, idPrefix: "contract", onChange: next => { onChange(next); setCount(next); } });
    }
    await render(createElement(CountHarness));
    expect(IQD_DENOMINATIONS.map(value => Boolean(container.querySelector(`#contract-note-${value}`)))).toEqual(
      IQD_DENOMINATIONS.map(() => true)
    );
    await type("contract-note-25000", "3x.5");
    expect(onChange).toHaveBeenLastCalledWith({ ...emptyCashCount(), notes: { "25000": "3x.5" } });
    expect(container.querySelector<HTMLInputElement>("#contract-note-25000")!.value).toBe("3x.5");
    expect(container.querySelector("#contract-count-error")?.textContent).toContain("25,000");
    expect(container.querySelector("#contract-note-25000")?.getAttribute("aria-invalid")).toBe("true");
    expect(container.querySelector(".pearl-cash-count-total")?.textContent).not.toContain("875,000");
    await type("contract-note-25000", "٣");
    expect(onChange).toHaveBeenLastCalledWith({ ...emptyCashCount(), notes: { "25000": "3" } });
    expect(container.querySelector("#contract-count-error")).toBeNull();
    expect(container.querySelector("#contract-note-25000")?.getAttribute("aria-invalid")).toBe("false");
    expect(container.querySelector(".pearl-cash-count-total")?.textContent).toContain("75,000 IQD");
    const selected = container.querySelector<HTMLButtonElement>('[role="radio"][aria-checked="true"]')!;
    expect(selected.tabIndex).toBe(0);
    await act(async () => selected.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })));
    expect(onChange).toHaveBeenLastCalledWith({ ...emptyCashCount(), notes: { "25000": "3" }, mode: "total" });
    expect(document.activeElement?.getAttribute("data-count-mode")).toBe("total");
  });

  it("locks count inputs and confirm action while a close request is pending", async () => {
    state.session.data = activeTill();
    state.pending = true;
    await render();
    await click(button("بدء عدّ الإغلاق"));
    expect(
      Array.from(container.querySelectorAll('[data-testid="close-count"] input')).every(
        el => (el as HTMLInputElement).disabled
      )
    ).toBe(true);
    expect(button("جارٍ الإغلاق").disabled).toBe(true);
    expect(state.close).not.toHaveBeenCalled();
  });

  it("never passes expected balance or session context into the counting component", () => {
    const source = readFileSync(path.resolve("client/src/components/cash/CashCountFields.tsx"), "utf8");
    expect(source).not.toMatch(/expectedIQD|expectedUSD|differenceIQD|differenceUSD|activeSession|openingGap/);
    const closeForm = readFileSync(path.resolve("client/src/components/cash/CashCloseDialog.tsx"), "utf8");
    expect(closeForm).toContain("open={showClose}");
    expect(closeForm).not.toMatch(/session\.expected|session\.openingBalance|differenceTone|openingGap/);
  });
});
