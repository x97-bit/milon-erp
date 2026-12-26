/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockState = vi.hoisted(() => ({
  list: { data: [] as unknown[], isLoading: false, isFetching: false, isError: false, refetch: vi.fn() },
  stats: { data: { weeklyIn: 0, weeklyOut: 0 }, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() },
  writeOff: vi.fn(),
}));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    permissions: { get: { useQuery: () => ({ data: { inventoryView: true, inventoryManage: false }, isLoading: false, isError: false, refetch: vi.fn() }) } },
    inventory: { writeOff: { useMutation: () => ({ mutate: mockState.writeOff, isPending: false }) } },
    inventoryMovements: {
      ledger: { useQuery: () => ({ data: undefined, isFetching: false, isError: false, refetch: vi.fn() }) },
      list: { useQuery: () => mockState.list },
      stats: { useQuery: () => mockState.stats },
    },
  },
}));

import InventoryMovements from "@/pages/InventoryMovements";

let root: Root | undefined;
let container: HTMLDivElement | undefined;
async function render() {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root?.render(createElement(InventoryMovements)));
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  mockState.list = { data: [], isLoading: false, isFetching: false, isError: false, refetch: vi.fn() };
  mockState.stats = { data: { weeklyIn: 0, weeklyOut: 0 }, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() };
  mockState.writeOff.mockClear();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  expect(mockState.writeOff).not.toHaveBeenCalled();
  container?.remove();
  root = undefined;
  container = undefined;
  vi.unstubAllGlobals();
});

describe("inventory movement request truth", () => {
  it("shows a retryable failure without claiming that movement history is empty", async () => {
    mockState.list.isError = true;
    await render();
    expect(container?.textContent).toContain("تعذر تحميل سجل حركات المخزون");
    expect(container?.textContent).not.toContain("لا توجد حركات مسجلة");
    const retry = Array.from(container?.querySelectorAll("button") || []).find((button) => button.textContent?.includes("إعادة المحاولة"));
    expect(retry).toBeDefined();
    await act(async () => retry?.click());
    expect(mockState.list.refetch).toHaveBeenCalledTimes(1);
  });

  it("does not label failed weekly indicators as zero while the history query succeeds", async () => {
    mockState.stats.isError = true;
    await render();
    expect(container?.textContent).toContain("تعذر تحميل مؤشرات الحركات");
    expect(container?.textContent).toContain("لا توجد حركات مسجلة");
  });

  it("only announces an empty log after successful reads", async () => {
    await render();
    expect(container?.textContent).toContain("لا توجد حركات مسجلة");
    expect(container?.textContent).toContain("دخول (آخر 7 أيام)");
    expect(container?.querySelectorAll('[data-operational-query-state="error"]')).toHaveLength(0);
  });

  it("conceals previously cached movement rows during a fresh server request", async () => {
    const cachedProduct = "منتج السجل التجريبي المخزن مؤقتاً 104";
    mockState.list.data = [{ id: "synthetic", productName: cachedProduct, movementDate: "2026-10-04", movementType: "in", quantity: 1 }];
    mockState.list.isFetching = true;
    await render();
    expect(container?.textContent).not.toContain(cachedProduct);
    expect(container?.textContent).not.toContain("لا توجد حركات مسجلة");
    expect(container?.textContent).toContain("جارٍ تحديث سجل الحركات");

    mockState.list.isFetching = false;
    await act(async () => root?.render(createElement(InventoryMovements)));
    expect(container?.textContent).toContain(cachedProduct);
    expect(container?.querySelectorAll('tbody tr')).toHaveLength(1);
    expect(container?.querySelector('td[data-label="الكمية"] bdi')?.textContent).toBe("+1");
    expect(container?.textContent).not.toContain("لا توجد حركات مسجلة");
  });
});
