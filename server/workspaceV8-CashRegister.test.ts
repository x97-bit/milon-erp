/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { businessDate } from "@shared/businessDate";

const state = vi.hoisted(() => ({
  language: "ar",
  session: null as any,
  permissions: { isAdmin: true, permissions: {} as Record<string, boolean> },
  history: [] as any[],
  transactions: [] as any[],
  options: {} as Record<string, any>,
  pending: {} as Record<string, boolean>,
  errors: {} as Record<string, Error | null>,
  calls: { openSession: vi.fn(), closeSession: vi.fn(), deposit: vi.fn(), withdraw: vi.fn() },
  success: vi.fn(),
  error: vi.fn(),
  invalidate: vi.fn(),
}));
vi.mock("@/contexts/WorkspaceLocale", () => ({
  useWorkspaceLanguage: () => ({
    isRtl: state.language === "ar",
    text: (ar: string, en: string) => state.language === "ar" ? ar : en,
  }),
}));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => state.permissions }));
vi.mock("sonner", () => ({ toast: { success: state.success, error: state.error } }));
vi.mock("@/lib/trpc", () => {
  const query = (data: unknown) => ({ data, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() });
  const mutation = (name: keyof typeof state.calls) => ({
    useMutation: (options: any) => {
      state.options[name] = options;
      return { mutate: state.calls[name], isPending: Boolean(state.pending[name]), error: state.errors[name] };
    },
  });
  return { trpc: {
    useUtils: () => ({ cashRegister: { invalidate: state.invalidate } }),
    cashRegister: {
      activeSession: { useQuery: () => query(state.session) },
      tillStatus: { useQuery: () => query({ session: state.session, lastClose: null }) },
      transactions: { useQuery: () => query(state.transactions) },
      history: { useQuery: () => query(state.history) },
      openSession: mutation("openSession"), closeSession: mutation("closeSession"),
      deposit: mutation("deposit"), withdraw: mutation("withdraw"),
    },
  } };
});
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, onOpenChange, children }: any) => open ? createElement("div", null,
    createElement("button", { onClick: () => onOpenChange(false), "data-dismiss": true }, "Dismiss draft"), children) : null,
  DialogContent: ({ children, showCloseButton: _unused, ...props }: any) => createElement("div", { role: "dialog", ...props }, children),
  DialogHeader: ({ children, ...props }: any) => createElement("div", props, children),
  DialogFooter: ({ children, ...props }: any) => createElement("div", props, children),
  DialogTitle: ({ children, ...props }: any) => createElement("h2", props, children),
  DialogDescription: ({ children, ...props }: any) => createElement("p", props, children),
}));
vi.mock("@/components/ui/input", () => ({ Input: (props: any) => createElement("input", props) }));
vi.mock("@/components/ui/textarea", () => ({ Textarea: (props: any) => createElement("textarea", props) }));
import CashRegister from "@/pages/CashRegister";

let root: Root;
let container: HTMLDivElement;
const rerender = () => act(async () => root.render(createElement(CashRegister)));
const click = (element: HTMLElement) => act(async () => element.click());
function button(label: string) {
  const found = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(el => el.textContent?.includes(label));
  expect(found, label).toBeTruthy();
  return found!;
}
function field(id: string) {
  const found = container.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#${id}`);
  expect(found, id).toBeTruthy();
  return found!;
}
async function type(id: string, value: string) {
  const el = field(id);
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const dismiss = () => click(container.querySelector<HTMLButtonElement>("[data-dismiss]")!);
beforeEach(async () => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  state.language = "ar";
  state.permissions = { isAdmin: true, permissions: {} };
  state.session = { id: "SYNTHETIC-TILL", sessionDate: businessDate(), openedBy: "Synthetic owner", openedAt: null,
    openingBalanceIQD: 100, openingBalanceUSD: "1", expectedIQD: 987654, expectedUSD: 654.32, totalInIQD: 0, totalOutIQD: 0 };
  state.history = [];
  state.transactions = [];
  state.pending = {};
  state.errors = {};
  state.options = {};
  vi.clearAllMocks();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await rerender();
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("Workspace v8 CashRegister focused draft and presentation contracts", () => {
  it("does not carry a dismissed deposit into withdrawal, and preserves both independent drafts", async () => {
    await click(button("إيداع"));
    await type("dep-iqd", "1200"); await type("dep-usd", "2.25"); await type("dep-desc", "deposit draft");
    await dismiss();
    await click(button("سحب"));
    expect(field("wd-iqd").value).toBe(""); expect(field("wd-usd").value).toBe(""); expect(field("wd-desc").value).toBe("");
    await type("wd-usd", "4.50"); await type("wd-desc", "withdraw draft");
    await dismiss();
    await click(button("إيداع"));
    expect(field("dep-iqd").value).toBe("1200"); expect(field("dep-usd").value).toBe("2.25"); expect(field("dep-desc").value).toBe("deposit draft");
    await dismiss(); await click(button("سحب"));
    expect(field("wd-usd").value).toBe("4.50"); expect(field("wd-desc").value).toBe("withdraw draft");
    expect(state.calls.deposit).not.toHaveBeenCalled(); expect(state.calls.withdraw).not.toHaveBeenCalled();
  });

  it("waits for deposit acceptance, preserves its rejected draft, and sends the original payload shape", async () => {
    await click(button("إيداع"));
    await type("dep-iqd", "1200"); await type("dep-usd", "2.25"); await type("dep-desc", "  synthetic deposit  ");
    await click(button("تأكيد الإيداع"));
    expect(state.calls.deposit).toHaveBeenCalledTimes(1);
    expect(state.calls.deposit).toHaveBeenCalledWith({ amountIQD: 1200, amountUSD: 2.25, description: "synthetic deposit" });
    expect(state.success).not.toHaveBeenCalled(); expect(state.invalidate).not.toHaveBeenCalled();
    expect(field("dep-usd").getAttribute("aria-describedby")).toBe("dep-help");
    expect(container.querySelector("#dep-help")?.textContent).toContain("3 أحرف");
    state.pending.deposit = true; await rerender();
    expect(field("dep-iqd").disabled).toBe(true); expect(field("dep-desc").disabled).toBe(true);
    await dismiss(); expect(field("dep-iqd").value).toBe("1200");
    state.pending.deposit = false; state.errors.deposit = new Error("Synthetic rejected deposit");
    await act(async () => state.options.deposit.onError(state.errors.deposit)); await rerender();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Synthetic rejected deposit");
    expect(field("dep-usd").value).toBe("2.25"); expect(state.success).not.toHaveBeenCalled();
    await act(async () => state.options.deposit.onSuccess());
    expect(container.querySelector("#dep-iqd")).toBeNull(); expect(state.success).toHaveBeenCalledTimes(1);
    await click(button("إيداع")); expect(field("dep-iqd").value).toBe(""); expect(field("dep-desc").value).toBe("");
  });

  it("withdrawal success clears only withdrawal while retaining a dismissed deposit", async () => {
    await click(button("إيداع")); await type("dep-iqd", "777"); await type("dep-desc", "kept deposit"); await dismiss();
    await click(button("سحب")); await type("wd-usd", "8.25"); await type("wd-desc", "  synthetic withdrawal  ");
    await click(button("تأكيد السحب"));
    expect(state.calls.withdraw).toHaveBeenCalledTimes(1);
    expect(state.calls.withdraw).toHaveBeenCalledWith({ amountIQD: 0, amountUSD: 8.25, description: "synthetic withdrawal" });
    expect(state.success).not.toHaveBeenCalled();
    state.errors.withdraw = new Error("Synthetic rejected withdrawal");
    await act(async () => state.options.withdraw.onError(state.errors.withdraw)); await rerender();
    expect(field("wd-usd").value).toBe("8.25"); expect(state.success).not.toHaveBeenCalled();
    state.pending.withdraw = true; await rerender(); await dismiss();
    expect(field("wd-usd").disabled).toBe(true);
    state.pending.withdraw = false; state.errors.withdraw = null;
    await act(async () => state.options.withdraw.onSuccess());
    await click(button("إيداع")); expect(field("dep-iqd").value).toBe("777"); expect(field("dep-desc").value).toBe("kept deposit");
    await dismiss(); await click(button("سحب")); expect(field("wd-usd").value).toBe("");
  });

  it("keeps a pending and rejected closing count without exposing the expected balance or showing success", async () => {
    state.language = "en"; await rerender(); await click(button("Start closing count"));
    await type("close-note-25000", "2"); await type("close-usd", "7.25"); await type("close-notes", "synthetic note");
    await click(container.querySelector<HTMLInputElement>('[role="dialog"] input[type="checkbox"]')!);
    await click(button("Confirm count and close till"));
    expect(state.calls.closeSession).toHaveBeenCalledTimes(1);
    expect(state.calls.closeSession).toHaveBeenCalledWith({ closingBalanceIQD: 50000, closingBalanceUSD: 7.25,
      notes: "synthetic note\nعدّ إغلاق: 25,000×2 = 50,000 IQD\nدولار إغلاق: 7.25 USD" });
    expect(container.querySelector('[role="dialog"]')?.textContent).not.toContain("987,654");
    expect(container.querySelector('[role="dialog"]')?.textContent).not.toContain("654.32");
    state.pending.closeSession = true; await rerender();
    expect(field("close-notes").disabled).toBe(true);
    expect(container.querySelector<HTMLInputElement>('[role="dialog"] input[type="checkbox"]')?.disabled).toBe(true);
    await dismiss(); expect(field("close-usd").value).toBe("7.25");
    state.pending.closeSession = false; state.errors.closeSession = new Error("Synthetic rejected close");
    await act(async () => state.options.closeSession.onError(state.errors.closeSession)); await rerender();
    expect(field("close-note-25000").value).toBe("2"); expect(field("close-notes").value).toBe("synthetic note");
    expect(container.querySelector('[data-testid="cash-close-result"]')).toBeNull();
    expect(state.success).not.toHaveBeenCalled(); expect(state.invalidate).not.toHaveBeenCalled();
  });

  it("shows an explicit zero IQD and positive USD confirmation and preserves opening payload", async () => {
    state.session = null; state.language = "en"; await rerender(); await click(button("Start opening count"));
    await type("open-usd", "12.50");
    const dialog = container.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain("0 IQD"); expect(dialog.textContent).toContain("12.5 USD");
    await click(button("Open till with"));
    expect(state.calls.openSession).toHaveBeenCalledTimes(1);
    expect(state.calls.openSession).toHaveBeenCalledWith({ openingBalanceIQD: 0, openingBalanceUSD: 12.5,
      notes: "دولار فتح: 12.5 USD" });
    state.pending.openSession = true; await rerender(); await dismiss(); expect(field("open-usd").value).toBe("12.50");
    state.pending.openSession = false; state.errors.openSession = new Error("Synthetic rejected open");
    await act(async () => state.options.openSession.onError(state.errors.openSession)); await rerender();
    expect(field("open-usd").value).toBe("12.50"); expect(state.success).not.toHaveBeenCalled();
  });

  it("labels both history currencies for authorized viewers but never exposes history to a count-only operator", async () => {
    state.history = [{ id: "SYNTHETIC-CLOSED", status: "closed", sessionDate: "2026-01-01", openedBy: "Synthetic owner", closedBy: "Synthetic closer",
      closingBalanceIQD: 250000, expectedBalanceIQD: 250000, closingBalanceUSD: "17.25", expectedBalanceUSD: "18.25", differenceIQD: 0, differenceUSD: "-1" }];
    await rerender();
    const history = container.querySelector('.pearl-cash-history[role="table"]')!;
    expect(history.querySelectorAll('[role="columnheader"]')).toHaveLength(3);
    expect(history.querySelectorAll('[role="cell"]')).toHaveLength(3);
    expect(history.textContent).toContain("17.25 USD"); expect(history.textContent).toContain("18.25 USD");
    state.permissions = { isAdmin: false, permissions: { cashRegisterOperate: true, accountingView: false, accountingManage: false } };
    await rerender(); expect(container.querySelector(".pearl-cash-history")).toBeNull();
    expect(container.querySelector(".pearl-cash-metrics")).toBeNull(); expect(container.querySelector(".pearl-cash-ledger")).toBeNull();
    await act(async () => state.options.closeSession.onSuccess({ sessionDate: businessDate(), actualIQD: 20, actualUSD: 3,
      expectedIQD: 987654, expectedUSD: 654.32, differenceIQD: -987634, differenceUSD: -651.32 }));
    const result = container.querySelector('[data-testid="cash-close-result"]')!;
    expect(result.querySelectorAll('[role="columnheader"]')).toHaveLength(3);
    expect(result.querySelectorAll('[role="rowheader"]')).toHaveLength(1);
    expect(result.textContent).not.toContain("987,654"); expect(result.textContent).not.toContain("654.32");
    expect(result.querySelector('[data-testid="cash-close-result-hidden"]')).toBeTruthy();
  });
});
