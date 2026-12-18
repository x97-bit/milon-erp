/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  locale: "ar" as "ar" | "en" | "ckb",
  fullSession: null as any,
  operatorSession: null as any,
  isAdmin: true,
  permissions: {} as Record<string, boolean>,
  gate: { state: "stale", sessionDate: "2026-12-17", today: "2026-12-18", openedBy: "Operator", openedAt: null } as any,
  deposit: vi.fn(), withdraw: vi.fn(), close: vi.fn(), open: vi.fn(),
}));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({
  locale: state.locale, language: state.locale === "en" ? "en" : "ar", isRtl: state.locale !== "en",
  text: (ar: string, en: string) => state.locale === "en" ? en : ar,
}) }));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ isAdmin: state.isAdmin, permissions: state.permissions }) }));
vi.mock("@/components/sales/pos/PosPresentation", () => ({ usePosPresentation: () => ({ queryFailure: (_error: any, fallback: string) => fallback }) }));
vi.mock("@/lib/trpc", () => ({ trpc: {
  useUtils: () => ({ cashRegister: { invalidate: vi.fn() } }),
  cashRegister: {
    activeSession: { useQuery: () => ({ data: state.fullSession, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() }) },
    tillStatus: { useQuery: () => ({ data: { session: state.operatorSession, lastClose: null, today: "2026-12-18" }, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() }) },
    transactions: { useQuery: () => ({ data: [], isLoading: false, isFetching: false, isError: false, refetch: vi.fn() }) },
    history: { useQuery: () => ({ data: [], isLoading: false, isFetching: false, isError: false, refetch: vi.fn() }) },
    salesGate: { useQuery: () => ({ data: state.gate, isLoading: false, isError: false, refetch: vi.fn(async () => undefined) }) },
    openSession: { useMutation: () => ({ mutate: state.open, isPending: false }) },
    closeSession: { useMutation: () => ({ mutate: state.close, isPending: false }) },
    deposit: { useMutation: () => ({ mutate: state.deposit, isPending: false }) },
    withdraw: { useMutation: () => ({ mutate: state.withdraw, isPending: false }) },
  },
} }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("wouter", () => ({ Link: ({ href, className, children }: any) => createElement("a", { href, className }, children) }));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: any) => open ? createElement("section", { "data-test-dialog": true }, children) : null,
  DialogContent: ({ children, showCloseButton: _unused, ...props }: any) => createElement("div", { role: "dialog", ...props }, children),
  DialogHeader: ({ children, ...props }: any) => createElement("div", props, children),
  DialogFooter: ({ children, ...props }: any) => createElement("div", props, children),
  DialogTitle: ({ children, ...props }: any) => createElement("h2", props, children),
  DialogDescription: ({ children, ...props }: any) => createElement("p", props, children),
}));
vi.mock("@/components/ui/input", () => ({ Input: (props: any) => createElement("input", props) }));
vi.mock("@/components/ui/textarea", () => ({ Textarea: (props: any) => createElement("textarea", props) }));

import CashRegister from "@/pages/CashRegister";
import { SalesTillBar, useSalesTillGate } from "@/components/sales/SalesTillBar";

let root: Root | undefined;
let container: HTMLDivElement;
const row = (date = "2026-12-18") => ({ id: "till-test", sessionDate: date, status: "open", openedBy: "Operator", openedAt: null,
  openingBalanceIQD: 1_000, openingBalanceUSD: "0", expectedIQD: 1_000, expectedUSD: 0, totalInIQD: 0, totalOutIQD: 0 });
async function render(element = createElement(CashRegister)) {
  container = document.createElement("div"); document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root!.render(element));
}
const button = (label: string) => {
  const found = [...container.querySelectorAll("button")].find(node => node.textContent?.trim() === label);
  expect(found, label).toBeTruthy();
  return found as HTMLButtonElement;
};
const click = async (node: HTMLElement) => act(async () => node.click());
function GateProbe() {
  const gate = useSalesTillGate();
  return createElement("div", { "data-can-sell": gate.canSell }, createElement(SalesTillBar, { gate }));
}
beforeEach(() => {
  vi.stubGlobal("React", React); (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-18T12:00:00Z"));
  state.locale = "ar"; state.fullSession = null; state.operatorSession = null;
  state.isAdmin = true; state.permissions = {};
  state.gate = { state: "stale", sessionDate: "2026-12-17", today: "2026-12-18", openedBy: "Operator", openedAt: null };
  vi.clearAllMocks();
});
afterEach(async () => {
  await act(async () => root?.unmount()); container?.remove(); root = undefined;
  vi.useRealTimers(); vi.unstubAllGlobals();
});

describe("cash day UI is explicit without reopening or dropping drafts", () => {
  it("blocks deposit/withdrawal in a prior-day till while leaving counting/closing available", async () => {
    state.fullSession = row("2026-12-17"); await render();
    const banner = container.querySelector('[data-testid="cash-stale-banner"]')!;
    expect(banner.textContent).toContain("2026-12-17");
    expect(banner.textContent).toContain("2026-12-18");
    expect(banner.textContent).toContain("لا قبض أو صرف نقدي جديد");
    expect(banner.textContent).toContain("العرض والعدّ والإغلاق متاحة");
    expect(button("إيداع").disabled).toBe(true); expect(button("سحب").disabled).toBe(true);
    expect(button("إغلاق قاصة يوم سابق").disabled).toBe(false);
    await click(button("إغلاق قاصة يوم سابق"));
    expect(container.querySelector('[role="dialog"] #close-note-50000')).toBeTruthy();
    expect(state.close).not.toHaveBeenCalled(); expect(state.deposit).not.toHaveBeenCalled(); expect(state.withdraw).not.toHaveBeenCalled();
  });

  it("offers no manual cash action before opening a closed till", async () => {
    await render();
    expect(container.textContent).toContain("القاصة مغلقة");
    expect([...container.querySelectorAll("button")].some(node => node.textContent?.trim() === "إيداع")).toBe(false);
    expect(container.querySelector('button[aria-label="فتح القاصة"]')).toBeTruthy();
    expect(state.open).not.toHaveBeenCalled();
  });

  it("allows manual cash dialogs for today's till", async () => {
    state.fullSession = row(); await render();
    expect(button("إيداع").disabled).toBe(false); expect(button("سحب").disabled).toBe(false);
    await click(button("إيداع"));
    expect(container.querySelector("#dep-iqd")).toBeTruthy();
    expect(state.deposit).not.toHaveBeenCalled();
  });

  it("rechecks the date after Baghdad midnight even if the cash dialog is already open", async () => {
    vi.setSystemTime(new Date("2026-12-17T20:59:59Z"));
    state.fullSession = row("2026-12-17"); await render();
    await click(button("إيداع"));
    vi.setSystemTime(new Date("2026-12-17T21:00:00Z"));
    await act(async () => root!.render(createElement(CashRegister)));
    const dialog = container.querySelector('[role="dialog"]')!;
    expect(dialog.querySelector('[role="alert"]')?.textContent).toContain("لا قبض أو صرف نقدي جديد");
    expect(button("تأكيد الإيداع").disabled).toBe(true);
    expect(dialog.querySelector("#dep-iqd")).toBeTruthy();
    expect(state.deposit).not.toHaveBeenCalled();
  });

  it("keeps stale operator count access but never exposes accounting cash actions or cached balances", async () => {
    state.isAdmin = false; state.permissions = { cashRegisterOperate: true };
    state.operatorSession = row("2026-12-17"); state.fullSession = { ...row(), expectedIQD: 987_654 };
    await render();
    expect(container.querySelector('[data-testid="cash-operator-status"]')).toBeTruthy();
    expect(container.textContent).not.toContain("987,654");
    expect([...container.querySelectorAll("button")].some(node => node.textContent?.trim() === "إيداع")).toBe(false);
    await click(button("إغلاق قاصة يوم سابق"));
    expect(container.querySelector("#close-note-50000")).toBeTruthy();
  });

  it.each(["en", "ckb"] as const)("makes the prior/current date and next step clear in %s", async locale => {
    state.locale = locale; state.fullSession = row("2026-12-17"); await render();
    const text = container.querySelector('[data-testid="cash-stale-banner"]')!.textContent!;
    expect(text).toContain("2026-12-17"); expect(text).toContain("2026-12-18");
    expect(text).toContain(locale === "en" ? "viewing, counting and closing remain available" : "بینین و ژماردن و داخستن بەردەستن");
  });
});

describe("sales till bar prior-date handoff", () => {
  it.each(["ar", "en", "ckb"] as const)("blocks selling and links to the count/close step in %s", async locale => {
    state.locale = locale; await render(createElement(GateProbe));
    expect(container.querySelector('[data-can-sell="false"]')).toBeTruthy();
    expect(container.textContent).toContain("2026-12-17"); expect(container.textContent).toContain("2026-12-18");
    const link = container.querySelector('a[href="/cash-register"]')!;
    expect(link.textContent).toBe(locale === "ar" ? "عدّ وإغلاق القاصة السابقة" : locale === "en" ? "Count and close previous till" : "ژماردن و داخستنی قاسەی پێشوو");
  });

  it("does not offer till operations to unauthorized sellers", async () => {
    state.isAdmin = false; state.permissions = { salesAdd: true };
    await render(createElement(GateProbe));
    expect(container.textContent).toContain("اطلب من المسؤول");
    expect(container.querySelector('a[href="/cash-register"]')).toBeNull();
  });
});
