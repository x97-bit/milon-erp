// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  canViewDebts: true,
  canManageDebts: true,
  query: {
    data: [] as Array<{
      id: string;
      customerName: string;
      customerPhone: string | null;
      direction: string;
      currency: string;
      remainingAmount: string;
      status: string;
      customerProfileId?: string | null;
      publicCode?: string | null;
    }>,
    isLoading: false,
    isFetching: false,
    isError: false,
  },
  queryCalls: [] as Array<{ input: unknown; enabled: boolean }>,
}));

vi.mock("@/hooks/usePermissions", () => ({
  usePermissions: () => ({
    canView: (page: string) => page === "debts" && state.canViewDebts,
    canManage: (page: string) => page === "debts" && state.canManageDebts,
  }),
}));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    debts: {
      accountOptions: {
        useQuery: (input: unknown, options: { enabled: boolean }) => {
          state.queryCalls.push({ input, enabled: options.enabled });
          return state.query;
        },
      },
    },
  },
}));

import { ExistingDebtAccountPicker } from "@/components/debts/ExistingDebtAccountPicker";
import { buildSalesCreatePayload } from "@/hooks/useSalesStore";
import type { SalesFormData } from "@/types/sales";

let host: HTMLDivElement | null = null;
let root: Root | null = null;

async function render(node: React.ReactNode) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root?.render(node));
  return host;
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  state.canViewDebts = true;
  state.canManageDebts = true;
  state.query = {
    data: [],
    isLoading: false,
    isFetching: false,
    isError: false,
  };
  state.queryCalls = [];
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("ExistingDebtAccountPicker", () => {
  it("retains the exact default query input shape and excludes unexpected profile-owned responses", async () => {
    state.query.data = [{ id: "profile", customerName: "Shared name", customerPhone: "000", direction: "receivable", currency: "IQD", remainingAmount: "1", status: "active", customerProfileId: "profile-a", publicCode: "C-00000-0000A" }];
    const onChange = vi.fn();
    const view = await render(createElement(ExistingDebtAccountPicker, { value: "", onChange, direction: "receivable", currency: "IQD" }));
    expect(state.queryCalls.at(-1)).toEqual({ input: { direction: "receivable", currency: "IQD" }, enabled: false });
    expect(view.querySelectorAll("#existing-debt-account-select option")).toHaveLength(1);
    expect(view.textContent).not.toContain("C-00000-0000A");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("does not render or enable the manual scope for a debt-view-only caller", async () => {
    state.canManageDebts = false;
    const view = await render(createElement(ExistingDebtAccountPicker, { value: "", onChange: vi.fn(), direction: "receivable", currency: "IQD", scope: "manual-adjustment" }));
    expect(view.textContent).toBe("");
    expect(state.queryCalls.at(-1)?.enabled).toBe(false);
  });

  it("preserves view-only legacy use without requesting manage authority", async () => {
    state.canManageDebts = false;
    const view = await render(createElement(ExistingDebtAccountPicker, { value: "", onChange: vi.fn(), direction: "receivable", currency: "IQD" }));
    expect(view.querySelector("#existing-debt-account-select")).toBeTruthy();
    expect(state.queryCalls.at(-1)?.input).not.toHaveProperty("scope");
  });

  it("does not offer a profile with no full public distinguishing code in manual scope", async () => {
    state.query.data = [{ id: "unlabelled", customerName: "Shared name", customerPhone: "000", direction: "receivable", currency: "IQD", remainingAmount: "1", status: "active", customerProfileId: "profile-a", publicCode: null }];
    const view = await render(createElement(ExistingDebtAccountPicker, { value: "", onChange: vi.fn(), direction: "receivable", currency: "IQD", scope: "manual-adjustment" }));
    expect(view.querySelectorAll("#existing-debt-account-select option")).toHaveLength(1);
  });

  it("requires explicit selection, copies no identity by itself, and returns the chosen account", async () => {
    const selected = {
      id: "debt-a",
      customerName: "أحمد علي",
      customerPhone: "07701234567",
      direction: "receivable",
      currency: "IQD",
      remainingAmount: "12000",
      status: "active",
    };
    state.query.data = [selected];
    const onChange = vi.fn();
    const view = await render(
      createElement(ExistingDebtAccountPicker, {
        value: "",
        onChange: onChange,
        direction: "receivable",
        currency: "IQD",
      })
    );
    expect(onChange).not.toHaveBeenCalled();
    const select = view.querySelector<HTMLSelectElement>(
      "#existing-debt-account-select"
    )!;
    await act(async () => {
      select.value = "debt-a";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(onChange).toHaveBeenCalledWith("debt-a", selected);
  });

  it("fails closed while an existing choice is loading and lets the caller keep new-account selection", async () => {
    state.query = {
      data: [],
      isLoading: true,
      isFetching: false,
      isError: false,
    };
    const onValidityChange = vi.fn();
    const view = await render(
      createElement(ExistingDebtAccountPicker, {
        value: "debt-a",
        onChange: vi.fn(),
        direction: "receivable",
        currency: "IQD",
        onValidityChange: onValidityChange,
      })
    );
    expect(view.querySelector("[role=alert]")?.textContent).toContain(
      "غير متحقق"
    );
    expect(onValidityChange).toHaveBeenLastCalledWith(false);
  });

  it("does not render or enable an account query without debt-view permission", async () => {
    state.canViewDebts = false;
    const view = await render(
      createElement(ExistingDebtAccountPicker, {
        value: "",
        onChange: vi.fn(),
        direction: "receivable",
        currency: "IQD",
      })
    );
    expect(view.textContent).toBe("");
    expect(state.queryCalls).toHaveLength(1);
    expect(state.queryCalls[0]?.enabled).toBe(false);
  });

  it("rejects an account for a different immutable target phone even if the name matches", async () => {
    state.query.data = [
      {
        id: "debt-other-phone",
        customerName: "أحمد علي",
        customerPhone: "07709999999",
        direction: "receivable",
        currency: "IQD",
        remainingAmount: "50",
        status: "active",
      },
    ];
    const onChange = vi.fn();
    const view = await render(
      createElement(ExistingDebtAccountPicker, {
        value: "",
        onChange: onChange,
        direction: "receivable",
        currency: "IQD",
        customerName: "أحمد علي",
        customerPhone: "07701234567",
      })
    );
    // Identity filtering removes the different-phone candidate, so no linkage
    // can happen from an account belonging to another person.
    expect(
      view.querySelectorAll("#existing-debt-account-select option")
    ).toHaveLength(1);
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("buildSalesCreatePayload", () => {
  const base: SalesFormData = {
    sellerName: "Seller",
    customerName: "Customer",
    item: "Phone",
    color: "Black",
    imei: "IMEI",
    priceDinar: 100,
    priceUSD: 0,
    saleDate: "2026-10-23",
    items: [],
  };

  it("sends existingDebtId only for credit sales", () => {
    expect(
      buildSalesCreatePayload({
        ...base,
        saleType: "credit",
        existingDebtId: "debt-a",
      }).existingDebtId
    ).toBe("debt-a");
    expect(
      buildSalesCreatePayload({
        ...base,
        saleType: "cash",
        existingDebtId: "debt-a",
      }).existingDebtId
    ).toBeUndefined();
  });
});
