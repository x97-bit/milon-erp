/* @vitest-environment jsdom */
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ sales: [] as any[], queryInput: null as unknown, payloads: [] as unknown[], result: {} as any }));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ canView: () => false }) }));
vi.mock("@/lib/trpc", () => ({ trpc: {
  useUtils: () => ({ sales: { list: { invalidate: vi.fn() } }, inventory: { list: { invalidate: vi.fn() } } }),
  sales: {
    list: { useQuery: (input: unknown) => { state.queryInput = input; return { data: { items: state.sales, pagination: { page: 1, limit: 50, total: state.sales.length, totalPages: 1, hasPrev: false, hasNext: false } }, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() }; } },
    create: { useMutation: () => ({ mutate: (data: unknown) => state.payloads.push(data), mutateAsync: async (data: unknown) => { state.payloads.push(data); return state.result; } }) },
    update: { useMutation: () => ({ mutate: vi.fn(), mutateAsync: vi.fn() }) },
    updateItem: { useMutation: () => ({ mutateAsync: vi.fn() }) },
    delete: { useMutation: () => ({ mutateAsync: vi.fn() }) },
    deleteItem: { useMutation: () => ({ mutate: vi.fn() }) },
    bulkDelete: { useMutation: () => ({ mutateAsync: vi.fn() }) },
  },
} }));
import { useSalesStore } from "@/hooks/useSalesStore";
import type { SalesFormData } from "@/types/sales";
let value: ReturnType<typeof useSalesStore>;
let root: Root | undefined;
let host: HTMLDivElement | undefined;
function Harness() { value = useSalesStore({ page: 1, limit: 50 }); return null; }
async function render() {
  if (!host) { host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host); }
  await act(async () => root?.render(React.createElement(Harness)));
}
beforeEach(() => {
  Object.assign(globalThis, { React, IS_REACT_ACT_ENVIRONMENT: true });
  state.sales = []; state.payloads = []; state.result = {}; state.queryInput = null;
});
afterEach(async () => { await act(async () => root?.unmount()); host?.remove(); root = undefined; host = undefined; });
const sale = (patch = {}) => ({ id: "partial-1", invoiceNumber: "SNTEST", sellerName: "Cashier", customerName: "Customer", saleDate: "2026-11-25", createdAt: new Date(), saleType: "partial", paymentMethod: "cash", totalPriceDinar: 25000, totalPriceUSD: "0", paidNowDinar: 10000, remainingDinar: 15000, linkedDebtId: "shared-account", items: [{ id: "item-1", inventoryId: "stock-1", name: "Item", productType: "accessory", quantity: 1, priceDinar: 25000, priceUSD: "0" }], ...patch });
describe("Partial sale store adapter", () => {
  it("maps canonical partial metadata without interpreting account collections as invoice payments", async () => {
    state.sales = [sale({ accountPaidAmount: 70000, accountRemainingAmount: 9000 })]; await render();
    expect(state.queryInput).toEqual({ page: 1, limit: 50, status: "posted" });
    expect(value.entries[0]).toMatchObject({ saleType: "partial", paymentMethod: "cash", linkedDebtId: "shared-account", priceDinar: 25000, paidNowDinar: 10000, remainingDinar: 15000 });
    state.sales = [sale({ remainingDinar: 12000, accountPaidAmount: 99000 })]; await render();
    expect(value.entries[0].paidNowDinar).toBe(10000);
    expect(value.entries[0].remainingDinar).toBe(12000); // invoice-linked return adjustment supplied by API
  });
  it("preserves zero net charge and omits unknown legacy partial fields rather than fabricate them", async () => {
    state.sales = [sale({ remainingDinar: 0 }), sale({ id: "legacy", paidNowDinar: null, remainingDinar: null })]; await render();
    expect(value.entries[0].remainingDinar).toBe(0);
    expect(value.entries[1].paidNowDinar).toBeUndefined(); expect(value.entries[1].remainingDinar).toBeUndefined();
  });
  it("never supplies checkout defaults to historical rows without payment evidence", async () => {
    state.sales = [sale({ saleType: null, paymentMethod: null, paidNowDinar: null, remainingDinar: null, status: "voided" })];
    await render();
    expect(value.entries[0].saleType).toBeUndefined();
    expect(value.entries[0].paymentMethod).toBeUndefined();
    expect(value.entries[0].status).toBe("voided");
  });
  it("returns canonical create fields and uses the exact shared partial-only input adapter", async () => {
    state.result = { id: "created-1", invoiceNumber: "SNNEW", spinEligible: false, loyaltyPointsEarned: 0, totalPriceDinar: 25000, paidNowDinar: 10000, remainingDinar: 15000, linkedDebtId: "shared-account" };
    await render();
    const data: SalesFormData = { sellerName: "Cashier", customerName: "Customer", item: "Item", color: "", imei: "", priceDinar: 25000, priceUSD: 0, saleDate: "2026-11-25", saleType: "partial", paymentMethod: "cash", paidNow: 10000, existingDebtId: "shared-account", items: [{ inventoryId: "stock-1", name: "Item", priceDinar: 25000, priceUSD: 0 }] };
    const result = await value.addEntryAsync(data);
    expect(result).toBe(state.result);
    expect(state.payloads[0]).toMatchObject({ saleType: "partial", paidNow: 10000, existingDebtId: "shared-account" });
    await value.addEntryAsync({ ...data, saleType: "cash" });
    expect(state.payloads[1]).toMatchObject({ saleType: "cash", paidNow: undefined, existingDebtId: undefined });
  });
});
