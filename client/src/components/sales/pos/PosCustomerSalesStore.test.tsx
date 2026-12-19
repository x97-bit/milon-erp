/* @vitest-environment jsdom */
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  payloads: [] as any[],
  sales: [] as any[],
  result: {
    id: "synthetic-sale",
    invoiceNumber: "SNTEST",
    spinEligible: false,
    loyaltyPointsEarned: 0,
  },
}));
vi.mock("@/hooks/usePermissions", () => ({
  usePermissions: () => ({ canView: () => false }),
}));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({
      sales: { list: { invalidate: vi.fn() } },
      inventory: { list: { invalidate: vi.fn() } },
    }),
    sales: {
      list: {
        useQuery: () => ({
          data: { items: state.sales },
          isLoading: false,
          isFetching: false,
          isError: false,
          refetch: vi.fn(),
        }),
      },
      create: {
        useMutation: () => ({
          mutate: (data: any) => state.payloads.push(data),
          mutateAsync: async (data: any) => {
            state.payloads.push(data);
            return state.result;
          },
        }),
      },
      update: {
        useMutation: () => ({ mutate: vi.fn(), mutateAsync: vi.fn() }),
      },
      updateItem: { useMutation: () => ({ mutateAsync: vi.fn() }) },
      delete: { useMutation: () => ({ mutateAsync: vi.fn() }) },
      deleteItem: { useMutation: () => ({ mutate: vi.fn() }) },
      bulkDelete: { useMutation: () => ({ mutateAsync: vi.fn() }) },
    },
  },
}));
import { useSalesStore } from "@/hooks/useSalesStore";
import type { SalesFormData } from "@/types/sales";
let root: Root | undefined;
let host: HTMLDivElement | undefined;
let store: ReturnType<typeof useSalesStore>;
function Harness() {
  store = useSalesStore();
  return null;
}
async function render() {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(React.createElement(Harness)));
}
const sale: SalesFormData = {
  sellerName: "Synthetic cashier",
  customerName: "Same Name",
  customerPhone: "07000001234",
  customerProfileId: "profile-b",
  item: "Synthetic charger",
  color: "",
  imei: "",
  priceDinar: 25000,
  priceUSD: 0,
  saleDate: "2026-12-11",
  saleType: "partial",
  paidNow: 10000,
  existingDebtId: "unowned-legacy-account",
  items: [
    {
      inventoryId: "stock-1",
      name: "Synthetic charger",
      productType: "accessory",
      quantity: 1,
      priceDinar: 25000,
      priceUSD: 0,
    },
  ],
};
beforeEach(() => {
  Object.assign(globalThis, { React, IS_REACT_ACT_ENVIRONMENT: true });
  state.payloads = [];
  state.sales = [];
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
});

describe("Customer profile sales store forwarding", () => {
  it("forwards the chosen ID on awaited and optimistic creation, omitting unowned debt linkage", async () => {
    await render();
    expect(await store.addEntryAsync(sale)).toBe(state.result);
    const optimistic = store.addEntry(sale);
    expect(optimistic.customerProfileId).toBe("profile-b");
    expect(state.payloads).toHaveLength(2);
    for (const payload of state.payloads)
      expect(payload).toMatchObject({
        customerProfileId: "profile-b",
        existingDebtId: undefined,
        saleType: "partial",
        paidNow: 10000,
      });
  });
  it("omits profile identity for a guest without guessing from a shared phone", async () => {
    await render();
    await store.addEntryAsync({
      ...sale,
      saleType: "cash",
      customerProfileId: undefined,
    });
    expect(state.payloads[0]).toMatchObject({
      customerProfileId: undefined,
      existingDebtId: undefined,
      paidNow: undefined,
      customerPhone: "07000001234",
    });
  });
  it("preserves the server profile ID in register snapshots without exposing unrelated balances", async () => {
    state.sales = [
      {
        id: "synthetic-sale",
        invoiceNumber: "SNTEST",
        sellerName: "Synthetic cashier",
        customerName: "Same Name",
        customerProfileId: "profile-b",
        customerPhone: null,
        saleDate: "2026-12-11",
        createdAt: new Date(),
        items: [],
        totalPriceDinar: 25000,
        accountBalance: 999000,
      },
    ];
    await render();
    expect(store.entries[0].customerProfileId).toBe("profile-b");
    expect(store.entries[0]).not.toHaveProperty("accountBalance");
  });
});
