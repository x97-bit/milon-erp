/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockState = vi.hoisted(() => ({
  session: { data: null as unknown, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() },
  transactions: { data: [] as unknown, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() },
  history: { data: [] as unknown, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() },
}));

vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({ cashRegister: { invalidate: vi.fn() } }),
    cashRegister: {
      activeSession: { useQuery: () => mockState.session },
      transactions: { useQuery: () => mockState.transactions },
      history: { useQuery: () => mockState.history },
      tillStatus: { useQuery: () => ({ data: undefined, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() }) },
      openSession: { useMutation: () => ({ mutate: vi.fn(), isPending: false }) },
      closeSession: { useMutation: () => ({ mutate: vi.fn(), isPending: false }) },
      deposit: { useMutation: () => ({ mutate: vi.fn(), isPending: false }) },
      withdraw: { useMutation: () => ({ mutate: vi.fn(), isPending: false }) },
    },
  },
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/hooks/usePermissions", () => ({
  usePermissions: () => ({ isAdmin: true, permissions: { accountingManage: true }, isLoading: false, refetch: vi.fn(), canView: () => true, canManage: () => true }),
}));

import CashRegister from "@/pages/CashRegister";

let root: Root | undefined;
let container: HTMLDivElement | undefined;
async function render() {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root?.render(createElement(CashRegister)));
}
async function clickRetry() {
  const retry = Array.from(container?.querySelectorAll("button") || []).find((button) => button.textContent?.includes("إعادة المحاولة"));
  expect(retry).toBeDefined();
  await act(async () => retry?.click());
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  mockState.session = { data: null, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() };
  mockState.transactions = { data: [], isLoading: false, isFetching: false, isError: false, refetch: vi.fn() };
  mockState.history = { data: [], isLoading: false, isFetching: false, isError: false, refetch: vi.fn() };
});
afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  vi.unstubAllGlobals();
});

describe("cash register fetch truth", () => {
  it("never offers to open a register while active-session status is unknown", async () => {
    mockState.session.isLoading = true;
    await render();
    expect(container?.textContent).toContain("جارٍ التحقق من جلسة القاصة");
    expect(container?.textContent).not.toContain("القاصة مغلقة");
    expect(container?.querySelector('button[aria-label="فتح القاصة"]')).toBeNull();
  });

  it("shows a retryable active-session failure instead of a closed cash register", async () => {
    mockState.session.isError = true;
    await render();
    expect(container?.textContent).toContain("تعذر التحقق من حالة القاصة");
    expect(container?.textContent).not.toContain("القاصة مغلقة");
    await clickRetry();
    expect(mockState.session.refetch).toHaveBeenCalledTimes(1);
  });

  it("hides a previously cached open balance during background verification", async () => {
    mockState.session.data = { id: 1, status: "open", expectedIQD: 9234000 };
    mockState.session.isFetching = true;
    await render();
    expect(container?.textContent).toContain("جارٍ التحقق من جلسة القاصة");
    // Background verification retains the surface so a count dialog is not
    // unmounted. Stale balances are removed from visibility and accessibility.
    const retained = container?.querySelector<HTMLElement>("div[hidden]");
    expect(retained?.textContent).toContain("9,234,000");
    const visible = container?.cloneNode(true) as HTMLElement;
    visible.querySelectorAll("[hidden]").forEach(node => node.remove());
    expect(visible.textContent).not.toContain("9,234,000");
    expect(visible.querySelector('button[aria-label="فتح القاصة"]')).toBeNull();
  });

  it("shows independent failure panels for transactions and history instead of empty ledgers", async () => {
    mockState.session.data = { id: 1, status: "open", sessionDate: "2026-10-04", expectedIQD: 100, expectedUSD: 0 };
    mockState.transactions.isError = true;
    mockState.history.isError = true;
    await render();
    expect(container?.textContent).toContain("تعذر تحميل حركات اليوم");
    expect(container?.textContent).toContain("تعذر تحميل سجل القاصات");
    expect(container?.textContent).not.toContain("لا توجد حركات بعد");
    expect(container?.textContent).not.toContain("لا يوجد سجل سابق");
  });

  it("uses the closed state only after a successful query, and preserves a real empty history", async () => {
    await render();
    expect(container?.textContent).toContain("القاصة مغلقة");
    expect(container?.textContent).toContain("لا يوجد سجل سابق");
  });
});
