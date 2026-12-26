/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { v4statementFixture } from "./v4statementFixtures";
import SupplierAccountStatement from "@/pages/SupplierAccountStatement";

const state = vi.hoisted(() => ({
  language: "en" as "ar" | "en",
  suppliersLoading: false,
  suppliersFetching: false,
  suppliersError: false,
  statementLoading: false,
  statementFetching: false,
  statementError: false,
  statementQuery: vi.fn(),
  statementPages: undefined as any,
}));

const supplier = { id: "synthetic-supplier", name: "Synthetic, supplier طويل" };
const statement = v4statementFixture({
  entries: [{ id: "purchase-synthetic-transaction", referenceId: "synthetic-transaction", type: "purchase", date: "2026-11-01", description: "Synthetic description, with a comma", currency: "IQD", debit: 100, credit: 0, quantity: 1, runningBalance: 0 }],
  totalsByCurrency: { IQD: { opening: 0, closing: 0, current: 0 }, USD: { opening: 0, closing: -25, current: -25 } },
  summary: {
    purchaseCount: 1,
    totalPurchasesUSD: 0,
    totalPurchasesIQD: 100,
    totalPaidUSD: 25,
    totalPaidIQD: 100,
    remainingBalanceUSD: -25,
    remainingBalanceIQD: 0,
    openingBalanceUSD: 0,
    openingBalanceIQD: 0,
    closingBalanceUSD: -25,
    closingBalanceIQD: 0,
    totalReversedUSD: 0,
    totalReversedIQD: 0,
    netPaidUSD: 25,
    netPaidIQD: 100,
    storedBalanceUSD: -30,
    storedBalanceIQD: 0,
    currentBalanceUSD: -25,
    currentBalanceIQD: 0,
    reconciliationDifferenceUSD: -5,
    reconciliationDifferenceIQD: 0,
  },
  timeline: [
    {
      id: "synthetic-transaction",
      type: "purchase",
      date: "2026-11-01",
      description: "Synthetic description, with a comma",
      currency: "IQD",
      amountUSD: 0,
      amountIQD: 100,
      runningBalanceUSD: -25,
      runningBalanceIQD: 0,
      runningBalance: 0,
    },
  ],
}, supplier);

vi.mock("@/contexts/WorkspaceLocale", () => ({
  useWorkspaceLanguage: () => ({
    text: (ar: string, en: string) => (state.language === "ar" ? ar : en),
    isRtl: state.language === "ar",
  }),
}));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    suppliers: {
      list: {
        useQuery: () => ({
          data: [supplier],
          isLoading: state.suppliersLoading,
          isFetching: state.suppliersFetching,
          isError: state.suppliersError,
          refetch: vi.fn(),
        }),
      },
    },
    supplierPayments: {
      accountStatement: {
        useQuery: (input: unknown, options: { enabled: boolean }) => {
          state.statementQuery(input, options);
          return {
            data: options.enabled ? state.statementPages?.[(input as any).page] ?? statement : undefined,
            isLoading: state.statementLoading,
            isFetching: state.statementFetching,
            isError: state.statementError,
            refetch: vi.fn(),
          };
        },
      },
    },
  },
}));
// The shared combobox is outside this item's ownership; exercise only its existing callback contract.
vi.mock("@/components/SupplierCombobox", () => ({
  SupplierCombobox: ({
    onValueChange,
    value,
  }: {
    onValueChange: (value: string) => void;
    value: string;
  }) =>
    createElement(
      "button",
      {
        type: "button",
        role: "combobox",
        onClick: () => onValueChange(supplier.id),
      },
      value || "Select supplier"
    ),
}));
vi.mock("@/components/OperationalQueryState", () => ({
  OperationalQueryState: ({
    title,
    description,
  }: {
    title: string;
    description?: string;
  }) => createElement("div", { role: "alert" }, title, description),
}));
vi.mock("wouter", () => ({
  useSearch: () => "",
  Link: ({ href, children }: { href: string; children: React.ReactNode }) =>
    createElement("a", { href }, children),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));

let root: Root;
let container: HTMLDivElement;
async function render() {
  await act(async () => root.render(createElement(SupplierAccountStatement)));
}
async function selectSupplier() {
  await act(async () =>
    container.querySelector<HTMLButtonElement>('[role="combobox"]')!.click()
  );
}
function exportButton() {
  return [...container.querySelectorAll("button")].find(button =>
    button.textContent?.includes("Export CSV")
  );
}

beforeEach(() => {
  state.language = "en";
  state.suppliersLoading =
    state.suppliersFetching =
    state.suppliersError =
      false;
  state.statementLoading =
    state.statementFetching =
    state.statementError =
      false;
  state.statementPages = undefined;
  sessionStorage.clear();
  state.statementQuery.mockClear();
  vi.stubGlobal("React", React);
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("Workspace v8 supplier statement presentation", () => {
  it("loads supplier movements only on demand, carries historical page metadata and blocks partial export", async () => {
    const totals = { ...statement.periodTotalsByCurrency, IQD: { ...statement.periodTotalsByCurrency.IQD, entryCount: 2 } };
    const first = { ...statement, periodTotalsByCurrency: totals, paging: { ...statement.paging, nextPage: 1 } };
    const second = { ...first, entries: [{ ...first.entries[0], id: "purchase-second", referenceId: "second", description: "SECOND-SUPPLIER-PAGE" }], timeline: [{ ...first.timeline[0], id: "second", description: "SECOND-SUPPLIER-PAGE", runningBalance: 10 }], paging: { ...first.paging, page: 1, nextPage: null } };
    state.statementPages = [first, second];
    await render(); await selectSupplier();
    expect(state.statementQuery.mock.lastCall?.[0]).toMatchObject({ page: 0 });
    expect(exportButton()).toBeUndefined(); expect(container.textContent).toContain("Statement incomplete");
    const next = [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === "Load next movement page");
    expect(next).toBeDefined(); await act(async () => next!.click());
    expect(state.statementQuery.mock.lastCall?.[0]).toMatchObject({ page: 1 });
    expect(container.textContent).toContain("Synthetic description, with a comma");
    expect(container.textContent).toContain("SECOND-SUPPLIER-PAGE"); expect(exportButton()).toBeDefined();
  });
  it("shows signed and zero amounts for both currencies without deriving a new balance", async () => {
    await render();
    expect(state.statementQuery).toHaveBeenLastCalledWith(
      { supplierId: "", dateFrom: undefined, dateTo: undefined, page: 0 },
      { enabled: false }
    );
    await selectSupplier();
    const summary = container.querySelector(".pearl05-statement-summary")!;
    expect(
      [...summary.querySelectorAll('bdi[dir="ltr"]')].map(
        node => node.textContent
      )
    ).toEqual(["0 USD", "0 IQD", "$0 USD", "100 IQD", "$25 USD", "100 IQD", "0 USD / 0 IQD", "25 USD / 100 IQD", "$-25 USD", "0 IQD"]);
    expect(container.textContent).toContain("USD: -30 / -25 / -5");
    expect(container.textContent).toContain("IQD: 0 / 0 / 0");
    expect(container.textContent).toContain("not an approved opening balance");
    expect(summary.textContent).toContain("No outstanding debt");
    expect(
      container.querySelector('[data-milon-page="SupplierAccountStatement"]')
    ).not.toBeNull();
    expect(
      container.querySelector("table")?.getAttribute("aria-label")
    ).toContain(supplier.name);
    expect(container.querySelector("caption")?.textContent).toContain(
      "All periods"
    );
    expect(container.querySelectorAll("thead th")).toHaveLength(6);
  });

  it("keeps supplier/date context while awaiting a read and hides cached results on rejection", async () => {
    await render();
    await selectSupplier();
    const date = container.querySelector<HTMLInputElement>(
      "#pearl05-statement-from"
    )!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )!.set!.call(date, "2026-11-01");
      date.dispatchEvent(new Event("input", { bubbles: true }));
      date.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(state.statementQuery).toHaveBeenLastCalledWith(
      { supplierId: supplier.id, dateFrom: "2026-11-01", dateTo: undefined, page: 0 },
      { enabled: true }
    );
    expect(exportButton()).toBeDefined();
    state.statementFetching = true;
    await render();
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(container.querySelector(".pearl05-statement-summary")).toBeNull();
    expect(exportButton()).toBeUndefined();
    expect(
      container.querySelector<HTMLInputElement>("#pearl05-statement-from")
        ?.value
    ).toBe("2026-11-01");
    expect(container.querySelector('[role="combobox"]')?.textContent).toBe(
      supplier.id
    );
    state.statementFetching = false;
    state.statementError = true;
    await render();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "Unable to load supplier statement"
    );
    expect(container.querySelector(".pearl05-statement-summary")).toBeNull();
    expect(exportButton()).toBeUndefined();
    expect(
      container.querySelector<HTMLInputElement>("#pearl05-statement-from")
        ?.value
    ).toBe("2026-11-01");
  });

  it("localizes page-level list loading and clear-date copy without changing handlers", async () => {
    state.language = "ar";
    state.suppliersLoading = true;
    await render();
    expect(container.querySelector('[role="status"]')?.textContent).toContain(
      "جارٍ تحميل قائمة الموردين"
    );
    expect(container.textContent).toContain("مسح الفترة");
    state.language = "en";
    state.suppliersLoading = false;
    state.suppliersFetching = true;
    await render();
    expect(container.querySelector('[role="status"]')?.textContent).toContain(
      "Updating the supplier list"
    );
    expect(container.textContent).toContain("Clear dates");
  });
});
