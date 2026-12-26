/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  purchase: {
    data: {
      items: [] as any[],
      pagination: { page: 1, limit: 50, totalPages: 1, total: 0 },
    },
    isLoading: false,
    isFetching: false,
    isError: false,
    refetch: vi.fn(),
  },
  suppliers: {
    data: [] as any[],
    isLoading: false,
    isFetching: false,
    isError: false,
    refetch: vi.fn(),
  },
  payments: {
    data: [] as any[],
    isLoading: false,
    isFetching: false,
    isError: false,
    refetch: vi.fn(),
  },
  technicians: {
    data: [] as any[],
    isLoading: false,
    isFetching: false,
    isError: false,
    refetch: vi.fn(),
  },
  statement: {
    data: undefined as any,
    isLoading: false,
    isFetching: false,
    isError: false,
    refetch: vi.fn(),
  },
  addSupplier: vi.fn(),
  updateSupplier: vi.fn(),
  deleteSupplier: vi.fn(),
  purchaseQuery: vi.fn(),
  createPayment: vi.fn(),
  sendMaintenance: vi.fn(),
  createPurchaseAsync: vi.fn(),
}));
function mutation() {
  return { mutate: vi.fn(), isPending: false };
}
function router(list: () => unknown) {
  return new Proxy(
    {},
    {
      get: (_target, key: string) =>
        key === "list" ? { useQuery: list } : { useMutation: mutation },
    }
  );
}
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ permissions: { purchasesManage: true, suppliersManage: true, purchasesView: true, debtsManage: true } }) }));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({ inventory: { invalidate: vi.fn() }, trash: { invalidate: vi.fn() } }),
    unified: {
      capabilities: { useQuery: () => ({ data: { enabled: false, roles: [], visible: [] }, isError: false }) },
      search: { useQuery: (_input: unknown, options: any) => {
        expect(options.enabled).toBe(false);
        return { data: { items: [], more: false }, isError: false, isFetching: false };
      } },
    },
  // SupplierPurchases now reads grants for its «عرض التقرير» link (no grants by default).
  permissions: { get: { useQuery: () => ({ data: undefined, isLoading: false, isError: false, refetch: () => undefined }) } },
    supplierPurchases: new Proxy(
      {},
      {
        get: (_target, key: string) =>
          key === "list"
            ? {
                useQuery: (input: unknown) => {
                  mock.purchaseQuery(input);
                  return mock.purchase;
                },
              }
            : key === "sendToMaintenance"
              ? {
                  useMutation: () => ({
                    mutate: mock.sendMaintenance,
                    isPending: false,
                  }),
                }
              : key === "create"
                ? {
                    useMutation: (options: any) => ({
                      mutate: vi.fn(),
                      isPending: false,
                      mutateAsync: async (input: unknown) => {
                        try {
                          const result = await mock.createPurchaseAsync(input);
                          options.onSuccess?.(result);
                          return result;
                        } catch (error) {
                          options.onError?.(error);
                          throw error;
                        }
                      },
                    }),
                  }
              : { useMutation: mutation },
      }
    ),
    suppliers: router(() => mock.suppliers),
    supplierPayments: {
      list: { useQuery: () => mock.payments },
      accountStatement: { useQuery: () => mock.statement },
      create: {
        useMutation: () => ({ mutate: mock.createPayment, isPending: false }),
      },
    },
    maintenance: { technicians: { useQuery: () => mock.technicians } },
  },
}));
vi.mock("@/hooks/useSuppliersStore", () => ({
  useSuppliersStore: () => ({
    suppliers: mock.suppliers.data,
    addSupplier: mock.addSupplier,
    updateSupplier: mock.updateSupplier,
    deleteSupplier: mock.deleteSupplier,
  }),
}));
vi.mock("@/lib/scanSounds", () => ({
  playPageFlipOpenSound: vi.fn(),
  playPageFlipCloseSound: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("framer-motion", () => {
  const Div = ({
    children,
    initial,
    animate,
    exit,
    transition,
    ...props
  }: any) => createElement("div", props, children);
  return {
    motion: { div: Div },
    AnimatePresence: ({ children }: any) => children,
  };
});
vi.mock("@/components/SupplierCombobox", () => ({
  SupplierCombobox: ({ value, onValueChange, suppliers }: any) =>
    createElement(
      "select",
      {
        "aria-label": "Supplier fixture selector",
        value,
        onChange: (event: any) => onValueChange(event.target.value),
      },
      createElement("option", { value: "" }, "Select"),
      ...suppliers.map((s: any) =>
        createElement("option", { key: s.id, value: s.id }, s.name)
      )
    ),
}));
vi.mock("@/components/ModelCombobox", () => ({
  ModelCombobox: ({ value, onValueChange }: any) => createElement("input", {
    "data-fixture": "model", value,
    onChange: (event: any) => onValueChange(event.target.value),
  }),
}));
vi.mock("@/components/ColorCombobox", () => ({
  ColorCombobox: ({ value, onValueChange }: any) => createElement("input", {
    "data-fixture": "color", value,
    onChange: (event: any) => onValueChange(event.target.value),
  }),
}));
vi.mock("@/components/ui/select", () => {
  const Context = React.createContext<any>({});
  return {
    Select: ({ value, onValueChange, children }: any) =>
      createElement(
        Context.Provider,
        { value: { value, onValueChange } },
        createElement("div", null, children)
      ),
    SelectContent: ({ children }: any) => createElement("div", null, children),
    SelectItem: ({ value, children }: any) => {
      const context = React.useContext(Context);
      return createElement(
        "button",
        {
          type: "button",
          role: "option",
          "data-value": value,
          onClick: () => context.onValueChange(value),
        },
        children
      );
    },
    SelectTrigger: ({ children, ...props }: any) =>
      createElement(
        "button",
        {
          type: "button",
          id: props.id,
          "aria-label": props["aria-label"],
          disabled: props.disabled,
        },
        children
      ),
    SelectValue: () => null,
  };
});

import Suppliers from "@/pages/Suppliers";
import SupplierPurchases from "@/pages/SupplierPurchases";
import SupplierAccountStatement from "@/pages/SupplierAccountStatement";
import { WorkspaceLocaleProvider } from "@/contexts/WorkspaceLocale";

let root: Root | undefined;
let container: HTMLDivElement | undefined;
const fixtureSupplier = {
  id: "test-supplier",
  name: "TEST supplier",
  phone: "07000000000",
  email: "fixture@example.invalid",
  address: "TEST address",
  notes: "TEST notes",
  preferredCurrency: "IQD",
  balanceIQD: 9000,
  balanceUSD: 0,
};
const fixturePurchase = {
  id: "test-purchase",
  name: "TEST accessory",
  productType: "accessory",
  purchaseDate: "2026-11-20",
  supplierId: "test-supplier",
  status: "in_stock",
  purchaseCurrency: "IQD",
  priceOriginal: 1000,
  quantity: 10,
  inventoryAvailability: {
    state: "available",
    recordedQuantity: 6,
    availableQuantity: 3,
    linkedInventoryCount: 1,
  },
};
const fixtureStatement = {
  supplier: fixtureSupplier,
  paging: {page:0,nextPage:null,incomplete:false},
  entries:[{id:"test-entry"}],
  totalsByCurrency:{IQD:{opening:0},USD:{opening:25}},
  periodTotalsByCurrency:{IQD:{entryCount:1},USD:{entryCount:0}},
  summary: {
    purchaseCount: 1,
    totalPurchasesUSD: 25,
    totalPurchasesIQD: 10000,
    totalPaidUSD: 0,
    totalPaidIQD: 1000,
    remainingBalanceUSD: 25,
    remainingBalanceIQD: 9000,
  },
  timeline: [
    {
      id: "test-entry",
      type: "purchase",
      date: "2026-11-20",
      description: "TEST transaction description",
      currency: "IQD",
      amountIQD: 10000,
      amountUSD: 0,
      runningBalanceUSD: 25,
      runningBalanceIQD: 9000,
    },
  ],
};

async function render(component: React.ComponentType, english = false) {
  if (english) localStorage.setItem("milon-workspace-locale", "en");
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () =>
    root?.render(
      createElement(WorkspaceLocaleProvider, null, createElement(component))
    )
  );
}
const findButton = (text: string) =>
  Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(
    button => button.textContent?.trim() === text
  );
async function selectSupplier() {
  const input = container?.querySelector<HTMLSelectElement>(
    'select[aria-label="Supplier fixture selector"]'
  );
  if (!input) throw new Error("Missing statement supplier selector");
  await act(async () => {
    input.value = fixtureSupplier.id;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => undefined;
  Element.prototype.releasePointerCapture ??= () => undefined;
  localStorage.clear();
  mock.purchase.data.items = [];
  mock.suppliers.data = [fixtureSupplier];
  mock.payments.data = [];
  mock.technicians.data = [];
  for (const query of [
    mock.purchase,
    mock.suppliers,
    mock.payments,
    mock.technicians,
    mock.statement,
  ]) {
    query.isError = query.isLoading = query.isFetching = false;
    query.refetch.mockClear();
  }
  mock.statement.data = undefined;
  vi.clearAllMocks();
  mock.createPurchaseAsync.mockReset();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe("Pearl supplier and purchase presentation", () => {
  it("v7 preserves the same search node on background refresh and hides stale money and row actions", async () => {
    mock.purchase.data.items = [fixturePurchase];
    await render(SupplierPurchases, true);
    const input = container!.querySelector<HTMLInputElement>('input[aria-label="Search purchases"]')!;
    input.focus();
    mock.purchase.isFetching = true;
    await act(async () => root!.render(createElement(WorkspaceLocaleProvider, null, createElement(SupplierPurchases))));
    expect(container!.querySelector('input[aria-label="Search purchases"]')).toBe(input);
    expect(document.activeElement).toBe(input);
    expect(container!.querySelector(".pearl05-page-summary")).toBeNull();
    expect(container!.querySelector('[data-availability-state="available"]')).toBeNull();
    expect(container!.textContent).toContain("Updating purchases");
    expect(findButton("Add product")?.disabled).toBe(true);
  });

  it("v7 uses the system Dialog for new purchases and keeps its original fields and cancel action", async () => {
    await render(SupplierPurchases, true);
    await act(async () => findButton("Add product")?.click());
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.classList.contains("workspace-v7-purchase-dialog")).toBe(true);
    expect(dialog?.getAttribute("aria-labelledby")).toBe("pearl05-add-purchase-title");
    expect(dialog?.getAttribute("aria-describedby")).toBe("v7-purchase-description");
    expect(dialog?.querySelector("fieldset")).not.toBeNull();
    expect(dialog?.textContent).toContain("Supplier and date");
    expect(dialog?.querySelector('[data-slot="dialog-title"]')?.textContent).toBe("Add new product");
  });

  it("keeps an uncertain bulk draft locked, allows register review, and starts a clean draft only after explicit confirmation without resending", async () => {
    mock.createPurchaseAsync.mockResolvedValueOnce({ id: "saved-first" }).mockRejectedValueOnce(new Error("Unconfirmed response"));
    await render(SupplierPurchases, true);
    await act(async () => findButton("Add product")?.click());
    const dialog = () => document.querySelector(".workspace-v7-purchase-dialog")!;
    const setInput = async (input: HTMLInputElement, value: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    const supplier = dialog().querySelector<HTMLSelectElement>('select[aria-label="Supplier fixture selector"]')!;
    await act(async () => {
      supplier.value = fixtureSupplier.id;
      supplier.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await setInput(dialog().querySelector<HTMLInputElement>("#v7-purchase-2")!, "1000");
    await setInput(dialog().querySelector<HTMLInputElement>('[data-fixture="model"]')!, "TEST phone");
    await act(async () => dialog().querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await setInput(dialog().querySelector<HTMLInputElement>('.pearl05-bulk-item [data-fixture="color"]')!, "Blue");
    await setInput(dialog().querySelector<HTMLInputElement>('.pearl05-bulk-item input[placeholder="IMEI"]')!, "111111111111111");
    await act(async () => findButton("Add")?.click());
    const second = dialog().querySelectorAll(".pearl05-bulk-item")[1];
    await setInput(second.querySelector<HTMLInputElement>('[data-fixture="color"]')!, "Black");
    await setInput(second.querySelector<HTMLInputElement>('input[placeholder="IMEI"]')!, "222222222222222");
    const submit = async () => act(async () => { dialog().querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await submit();
    expect(mock.createPurchaseAsync).toHaveBeenCalledTimes(2);
    expect(mock.createPurchaseAsync.mock.calls.map(([input]) => input.imei)).toEqual(["111111111111111", "222222222222222"]);
    expect(dialog().querySelectorAll(".pearl05-bulk-item")).toHaveLength(1);
    expect(dialog().querySelector<HTMLInputElement>('input[placeholder="IMEI"]')?.value).toBe("222222222222222");
    expect(dialog().querySelector("fieldset")?.disabled).toBe(true);
    await submit();
    expect(mock.createPurchaseAsync).toHaveBeenCalledTimes(2);
    await act(async () => findButton("Review register and keep draft")?.click());
    expect(document.querySelector(".workspace-v7-purchase-dialog")).toBeNull();
    expect(mock.purchase.refetch).toHaveBeenCalled();
    await act(async () => findButton("Add product")?.click());
    expect(dialog().querySelector<HTMLInputElement>('input[placeholder="IMEI"]')?.value).toBe("222222222222222");
    await act(async () => findButton("Discard draft and start a new purchase")?.click());
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain("may already have been saved");
    await act(async () => findButton("Return to draft")?.click());
    expect(dialog().querySelectorAll(".pearl05-bulk-item")).toHaveLength(1);
    await act(async () => findButton("Discard draft and start a new purchase")?.click());
    await act(async () => findButton("Register reviewed — start a new draft")?.click());
    expect(dialog().querySelector("fieldset")?.disabled).toBe(false);
    expect(dialog().querySelectorAll(".pearl05-bulk-item")).toHaveLength(0);
    expect(dialog().querySelector<HTMLInputElement>("#v7-purchase-2")?.value).toBe("");
    expect(mock.createPurchaseAsync).toHaveBeenCalledTimes(2);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it("separates purchased quantity from enrichment availability on English mobile and desktop rows", async () => {
    mock.purchase.data.items = [fixturePurchase];
    await render(SupplierPurchases, true);
    expect(container?.querySelector("h1")?.textContent).toBe(
      "Supplier purchases"
    );
    expect(
      container?.querySelectorAll('[data-availability-state="available"]')
    ).toHaveLength(2);
    expect(
      container?.querySelector('[data-availability-state="available"]')
        ?.textContent
    ).toBe("Available in inventory (3)");
    expect(
      container?.querySelector(".pearl05-purchased-quantity")?.textContent
    ).toContain("Purchased quantity: 10");
    expect(
      container?.querySelector("#pearl05-stock-note")?.textContent
    ).toContain("historical records, not current stock");
    expect(
      container?.querySelector(".pearl05-supplier-context")?.textContent
    ).toContain("TEST supplier");
    expect(
      container?.querySelector(".pearl05-row-actions")?.getAttribute("dir")
    ).toBe("ltr");
    expect(mock.purchaseQuery).toHaveBeenLastCalledWith({
      page: 1,
      limit: 50,
      search: undefined,
    });
  });

  it("does not substitute historical quantity for a missing or contradictory current balance", async () => {
    mock.purchase.data.items = [
      { ...fixturePurchase, inventoryAvailability: undefined },
      {
        ...fixturePurchase,
        id: "test-invalid",
        inventoryAvailability: {
          state: "available",
          recordedQuantity: 1,
          availableQuantity: 8,
          linkedInventoryCount: 1,
        },
      },
    ];
    await render(SupplierPurchases, true);
    expect(
      container?.querySelectorAll('[data-availability-state="review"]')
    ).toHaveLength(4);
    expect(
      container?.querySelectorAll('[data-availability-state="available"]')
    ).toHaveLength(0);
    expect(container?.textContent).toContain("Balance needs review");
  });

  it("keeps payment and technician dependency errors closed to writes in English", async () => {
    mock.payments.isError = true;
    mock.technicians.isError = true;
    mock.purchase.data.items = [
      { ...fixturePurchase, status: "pending_maintenance" },
    ];
    await render(SupplierPurchases, true);
    expect(findButton("Settle supplier")?.disabled).toBe(true);
    expect(container?.textContent).toContain(
      "Unable to verify supplier payment history"
    );
    expect(mock.createPayment).not.toHaveBeenCalled();
    expect(mock.sendMaintenance).not.toHaveBeenCalled();
  });

  it("renders all existing contact fields in readable mobile and table directories", async () => {
    await render(Suppliers, true);
    const mobile = container?.querySelector(".pearl05-supplier-mobile");
    const desktop = container?.querySelector(".pearl05-supplier-desktop");
    for (const region of [mobile, desktop])
      for (const value of [
        fixtureSupplier.name,
        fixtureSupplier.phone,
        fixtureSupplier.email,
        fixtureSupplier.address,
        fixtureSupplier.notes,
      ])
        expect(region?.textContent).toContain(value);
    expect(
      container?.querySelectorAll(
        'button[aria-label="Edit supplier TEST supplier"]'
      )
    ).toHaveLength(2);
    await act(async () => findButton("Add supplier")?.click());
    const dialog = document.querySelector(
      '[role="dialog"][aria-labelledby="pearl05-supplier-title"]'
    );
    expect(dialog?.getAttribute("dir")).toBe("ltr");
    expect(
      dialog?.querySelector('label[for="pearl05-supplier-phone"]')?.textContent
    ).toContain("Phone number");
    expect(dialog?.querySelectorAll("input")).toHaveLength(5);
    expect(dialog?.querySelectorAll("input[required]")).toHaveLength(1);
    expect(dialog?.querySelector<HTMLInputElement>("#pearl05-supplier-name")?.required).toBe(true);
    expect(dialog?.querySelector<HTMLInputElement>("#pearl05-supplier-phone")?.required).toBe(false);
    expect(dialog?.querySelector('label[for="pearl05-supplier-phone"]')?.textContent).toContain("optional");
    const form = dialog?.querySelector("form");
    await act(async () =>
      form?.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true })
      )
    );
    expect(mock.addSupplier).not.toHaveBeenCalled();
    const name = dialog!.querySelector<HTMLInputElement>("#pearl05-supplier-name")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, "Synthetic optional-phone supplier");
      name.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(mock.addSupplier).toHaveBeenCalledTimes(1);
    expect(mock.addSupplier).toHaveBeenCalledWith(expect.objectContaining({ name: "Synthetic optional-phone supplier", phone: "", preferredCurrency: "USD" }));
  });

  it("shows separate statement balances and wraps transaction descriptions in English", async () => {
    mock.statement.data = fixtureStatement;
    await render(SupplierAccountStatement, true);
    await selectSupplier();
    expect(container?.querySelector("h1")?.textContent).toBe(
      "Supplier account statement"
    );
    expect(
      container?.querySelector(".pearl05-statement-summary")?.textContent
    ).toContain("$25");
    expect(
      container?.querySelector(".pearl05-statement-summary")?.textContent
    ).toContain("9,000 IQD");
    expect(
      container?.querySelector(".pearl05-statement-description")?.textContent
    ).toBe("TEST transaction description");
    expect(
      container?.querySelector(".pearl05-statement-description")?.className
    ).not.toContain("truncate");
    expect(findButton("Export CSV")).toBeDefined();
  });

  it("suppresses cached statement amounts and export during an error and provides retry", async () => {
    mock.statement.data = fixtureStatement;
    mock.statement.isError = true;
    await render(SupplierAccountStatement, true);
    await selectSupplier();
    expect(container?.textContent).toContain(
      "Unable to load supplier statement"
    );
    expect(container?.textContent).not.toContain(
      "TEST transaction description"
    );
    expect(container?.querySelector(".pearl05-statement-summary")).toBeNull();
    expect(findButton("Export CSV")).toBeUndefined();
    const retry = Array.from(container?.querySelectorAll("button") || []).find(
      button =>
        button.textContent?.includes("إعادة المحاولة") ||
        button.textContent?.includes("Retry")
    );
    await act(async () => retry?.click());
    expect(mock.statement.refetch).toHaveBeenCalledTimes(1);
  });

  it("keeps financial validation, optional technician, unsaved-change and row action gates in real source", () => {
    const source = readFileSync(
      resolve(process.cwd(), "client/src/pages/SupplierPurchases.tsx"),
      "utf8"
    ).replace(/\s+/g, " ");
    expect(source).toContain('paymentCurrency: currency as "USD" | "IQD"');
    expect(source).toContain("paymentFormData.amountOriginal > outstanding");
    expect(source).toContain(
      'paymentFormData.paymentMethod === "bank_transfer" && paymentFormData.reference.trim().length < 3'
    );
    expect(source).toContain(
      "technicianEmployeeId: maintenanceForm.technicianEmployeeId || undefined"
    );
    expect(source).toContain(
      'canSendToMaintenance={canManagePurchases && purchase.status === "pending_maintenance"}'
    );
    expect(source).toContain('canDelete={canManagePurchases && purchase.status !== "sold"}');
    expect(source).toContain("onChange={() => addFormUnsaved.markDirty()}");
    expect(source).toContain("addFormUnsaved.confirmClose");
    expect(source).toContain('from "@/hooks/v5containerPurchaseModel"');
    expect(source).toContain('purchaseStats(purchases)');
    const model = readFileSync(resolve(process.cwd(), "client/src/hooks/v5containerPurchaseModel.ts"), "utf8");
    expect(model).toContain("totalUSD += priceOriginal * qty");
    expect(model).toContain("totalIQD += priceOriginal * qty");
    const css = readFileSync(
      resolve(process.cwd(), "client/src/styles/pearl-05-purchases.css"),
      "utf8"
    );
    expect(css).toContain("env(safe-area-inset-bottom)");
    expect(css).toContain("prefers-reduced-motion");
    expect(css).toContain("inset-inline-start");
    expect(css).not.toMatch(/#(?:b65422|c9c3b8|fbfaf7|112b4f)/i);
  });
});
