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
import { WorkspaceLocaleProvider, WORKSPACE_LOCALE_KEY, SHARED_LOCALE_EVENT } from "@/contexts/WorkspaceLocale";
import { loadSorani } from "@/lib/sorani";

let host: HTMLDivElement | null = null;
let root: Root | null = null;

const manualAccount = (id: string) => ({
  id, customerName: `Synthetic ${id}`, customerPhone: "000", direction: "receivable" as const,
  currency: "IQD" as const, remainingAmount: "50", status: "active",
});
function ManualPicker(props: Partial<React.ComponentProps<typeof ExistingDebtAccountPicker>>) {
  const [value, setValue] = React.useState("");
  return createElement(ExistingDebtAccountPicker, {
    direction: "receivable", currency: "IQD", scope: "manual-adjustment", ...props,
    value, onChange: (id, account) => {
      setValue(id);
      if (account) props.onChange?.(id, account);
      else props.onChange?.(id);
    },
  });
}
async function searchFor(value: string, settle = true) {
  const input = host!.querySelector<HTMLInputElement>("#existing-debt-account-search")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  if (settle) await act(async () => { await new Promise(resolve => setTimeout(resolve, 300)); });
}
async function chooseAccount(id: string) {
  const select = host!.querySelector<HTMLSelectElement>("#existing-debt-account-select")!;
  await act(async () => { select.value = id; select.dispatchEvent(new Event("change", { bubbles: true })); });
}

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
  window.localStorage.clear();
});

afterEach(async () => {
  await act(async () => {
    window.localStorage.clear();
    window.dispatchEvent(new CustomEvent(SHARED_LOCALE_EVENT, { detail: null }));
  });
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
  it.each([
    ["ar", "rtl", "التالي", "السابق", "نافذة تسجيل الدين واختر ملف الزبون"],
    ["en", "ltr", "Next", "Previous", "Record debt dialog and choose the customer profile"],
    ["ckb", "rtl", "دواتر", "پێشوو", "پرۆفایلی کڕیار هەڵبژێرە"],
  ])("keeps manual search, server paging and first-debt guidance localized in %s", async (locale, direction, next, previous, guidance) => {
    if (locale === "ckb") await loadSorani();
    window.localStorage.setItem(WORKSPACE_LOCALE_KEY, locale);
    await render(createElement(WorkspaceLocaleProvider, null, createElement(ManualPicker, {})));
    await searchFor("A-SYNTHETIC");
    expect(host!.querySelector("section")!.getAttribute("dir")).toBe(direction);
    expect(host!.querySelector("nav")!.textContent).toContain(next);
    expect(host!.querySelector("nav")!.textContent).toContain(previous);
    expect(host!.querySelector<HTMLInputElement>("input")!.placeholder).toContain("A-");
    expect(host!.textContent).toContain(guidance);
    expect(state.queryCalls.at(-1)?.input).toMatchObject({ search: "A-SYNTHETIC", scope: "manual-adjustment" });
  });

  it("fetches the next 50 from the server, clears a prior explicit selection, and resets search to page one", async () => {
    const onChange = vi.fn(), validity = vi.fn();
    state.query.data = Array.from({ length: 50 }, (_, index) => manualAccount(`page-one-${index}`));
    await render(createElement(ManualPicker, { onChange, onValidityChange: validity }));
    await searchFor("Synthetic");
    expect(state.queryCalls.at(-1)).toEqual({ input: { search: "Synthetic", direction: "receivable", currency: "IQD", scope: "manual-adjustment" }, enabled: true });
    expect(onChange).not.toHaveBeenCalled();
    await chooseAccount("page-one-0");
    expect(onChange).toHaveBeenLastCalledWith("page-one-0", state.query.data[0]);
    expect(host!.querySelector('[data-testid="existing-debt-account-summary"]')?.textContent).toContain("Synthetic page-one-0");
    state.query.data = [manualAccount("page-two-50")];
    const next = [...host!.querySelectorAll("nav button")].find(button => button.textContent === "التالي") as HTMLButtonElement;
    expect(next.disabled).toBe(false);
    await act(async () => next.click());
    expect(state.queryCalls.at(-1)).toEqual({ input: { search: "Synthetic", direction: "receivable", currency: "IQD", scope: "manual-adjustment", offset: 50 }, enabled: true });
    expect(onChange).toHaveBeenLastCalledWith("");
    expect(host!.querySelector<HTMLSelectElement>("select")!.value).toBe("");
    expect(host!.querySelector('[data-testid="existing-debt-account-summary"]')).toBeNull();
    expect(host!.querySelector("select")!.textContent).toContain("page-two-50");
    expect(host!.querySelector("select")!.textContent).not.toContain("page-one-0");
    expect((host!.querySelectorAll("nav button")[1] as HTMLButtonElement).disabled).toBe(true);
    await chooseAccount("page-two-50");
    await searchFor("New current phone", false);
    expect(onChange).toHaveBeenLastCalledWith("");
    expect(host!.querySelector<HTMLSelectElement>("select")!.disabled).toBe(true);
    expect(state.queryCalls.at(-1)?.enabled).toBe(false);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 300)); });
    expect(state.queryCalls.at(-1)?.input).toEqual({ search: "New current phone", direction: "receivable", currency: "IQD", scope: "manual-adjustment" });
    expect(host!.querySelector("nav")!.textContent).toContain("الصفحة 1");
  });

  it("can return from an empty server page without ever reusing its previous selection", async () => {
    state.query.data = Array.from({ length: 50 }, (_, index) => manualAccount(`debt-${index}`));
    const onChange = vi.fn();
    await render(createElement(ManualPicker, { onChange }));
    await searchFor("Synthetic");
    state.query.data = [];
    await act(async () => (host!.querySelectorAll("nav button")[1] as HTMLButtonElement).click());
    expect(host!.textContent).toContain("لتسجيل أول دين");
    expect(host!.textContent).toContain("نافذة تسجيل الدين واختر ملف الزبون");
    const previous = host!.querySelector("nav button") as HTMLButtonElement;
    expect(previous.disabled).toBe(false);
    state.query.data = [manualAccount("debt-0")];
    await act(async () => previous.click());
    expect(state.queryCalls.at(-1)?.input).not.toHaveProperty("offset");
    expect(onChange).not.toHaveBeenCalled();
  });

  it.each([{ currency: "USD" as const }, { direction: "payable" as const }])("clears selection and page on a manual currency/direction switch %j", async nextScope => {
    state.query.data = Array.from({ length: 50 }, (_, index) => manualAccount(`debt-${index}`));
    const onChange = vi.fn();
    await render(createElement(ManualPicker, { onChange }));
    await searchFor("Synthetic");
    await act(async () => (host!.querySelectorAll("nav button")[1] as HTMLButtonElement).click());
    await chooseAccount("debt-0");
    await act(async () => root!.render(createElement(ManualPicker, { onChange, ...nextScope })));
    expect(onChange).toHaveBeenLastCalledWith("");
    expect(state.queryCalls.at(-1)?.input).toEqual({ search: "Synthetic", direction: "receivable", currency: "IQD", scope: "manual-adjustment", ...nextScope });
    expect(host!.querySelector("select")!.textContent).not.toContain("Synthetic debt-0");
    expect(host!.querySelector('[data-testid="existing-debt-account-summary"]')).toBeNull();
  });

  it("manual results cannot be selected during debounce, loading, failure or disabled state", async () => {
    const onChange = vi.fn();
    state.query.data = [manualAccount("debt-0")];
    await render(createElement(ManualPicker, { onChange }));
    expect(host!.querySelector<HTMLSelectElement>("select")!.disabled).toBe(true);
    await searchFor("Synthetic", false);
    expect(host!.querySelectorAll("select option")).toHaveLength(1);
    await chooseAccount("debt-0");
    expect(onChange).toHaveBeenLastCalledWith("");
    onChange.mockClear();
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 300)); });
    for (const flags of [{ isFetching: true }, { isError: true }, { isLoading: true }]) {
      Object.assign(state.query, { isFetching: false, isError: false, isLoading: false }, flags);
      await act(async () => root!.render(createElement(ManualPicker, { onChange })));
      expect(host!.querySelector<HTMLSelectElement>("select")!.disabled).toBe(true);
      await chooseAccount("debt-0");
      expect(onChange).not.toHaveBeenCalled();
    }
    Object.assign(state.query, { isFetching: false, isError: false, isLoading: false });
    await act(async () => root!.render(createElement(ManualPicker, { onChange, disabled: true })));
    await chooseAccount("debt-0");
    expect(onChange).not.toHaveBeenCalled();
  });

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
