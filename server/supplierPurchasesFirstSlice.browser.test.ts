/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  purchase: { data: { items: [] as any[], pagination: { page: 1, limit: 50, totalPages: 1, total: 0, hasNext: false, hasPrev: false } }, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() },
  suppliers: { data: [] as any[], isLoading: false, isFetching: false, isError: false, refetch: vi.fn() },
  payments: { data: [] as any[], isLoading: false, isFetching: false, isError: false, refetch: vi.fn() },
  technicians: { data: [] as any[], isLoading: false, isFetching: false, isError: false, refetch: vi.fn() },
  purchaseQuery: vi.fn(),
  grants: { data: {} as Record<string, boolean>, isLoading: false, isError: false, refetch: vi.fn() },
  mutate: vi.fn(),
  updateOptions: {} as any,
}));

const mutation = () => ({ mutate: mocks.mutate, isPending: false });
function mockRouter(list?: { useQuery: (...args: any[]) => unknown }) {
  return new Proxy({}, { get: (_target, key: string) => key === "list" && list ? list : { useMutation: (options: any) => { if (key === "update") mocks.updateOptions = options; return mutation(); } } });
}
vi.mock("@/lib/trpc", () => ({ trpc: {
  useUtils: () => ({ inventory: { invalidate: vi.fn() }, trash: { invalidate: vi.fn() } }),
  // Exercise the real usePermissions hook with an explicit accepted owner fixture.
  permissions: { get: { useQuery: () => mocks.grants } },
  supplierPurchases: mockRouter({ useQuery: (input: unknown) => { mocks.purchaseQuery(input); return mocks.purchase; } }),
  suppliers: mockRouter({ useQuery: () => mocks.suppliers }),
  supplierPayments: mockRouter({ useQuery: () => mocks.payments }),
  maintenance: { technicians: { useQuery: () => mocks.technicians } },
} }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

// Keep availability-filter interactions deterministic while exercising the real page state and callbacks.
vi.mock("@/components/ui/select", () => {
  const SelectContext = React.createContext<{ value?: string; onValueChange?: (value: string) => void }>({});
  return {
    Select: ({ value, onValueChange, children }: any) => createElement(SelectContext.Provider, { value: { value, onValueChange } }, createElement("div", { "data-select-value": value }, children)),
    SelectContent: ({ children }: any) => createElement("div", null, children),
    SelectItem: ({ value, children }: any) => {
      const context = React.useContext(SelectContext);
      return createElement("button", { type: "button", role: "option", "data-value": value, "aria-selected": context.value === value, onClick: () => context.onValueChange?.(value) }, children);
    },
    SelectTrigger: ({ children, ...props }: any) => createElement("button", { type: "button", "aria-label": props["aria-label"] }, children),
    SelectValue: () => null,
  };
});

import SupplierPurchases from "@/pages/SupplierPurchases";
let root: Root | undefined;
let container: HTMLDivElement | undefined;
async function render() {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root?.render(createElement(SupplierPurchases)));
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => undefined;
  Element.prototype.releasePointerCapture ??= () => undefined;
  sessionStorage.clear();
  sessionStorage.setItem("authOpenId", "synthetic-purchase-owner");
  sessionStorage.setItem("authRole", "store_admin");
  mocks.grants.data = { purchasesView: true, purchasesManage: true, suppliersView: true, suppliersManage: true };
  mocks.grants.isLoading = mocks.grants.isError = false;
  mocks.mutate.mockClear();
  mocks.purchase.data = { items: [], pagination: { page: 1, limit: 50, totalPages: 1, total: 0, hasNext: false, hasPrev: false } };
  mocks.purchase.isLoading = mocks.purchase.isFetching = mocks.purchase.isError = false;
  mocks.suppliers.data = [];
  mocks.suppliers.isLoading = mocks.suppliers.isFetching = mocks.suppliers.isError = false;
  mocks.payments.data = [];
  mocks.payments.isLoading = mocks.payments.isFetching = mocks.payments.isError = false;
  mocks.technicians.data = [];
  mocks.technicians.isLoading = mocks.technicians.isFetching = mocks.technicians.isError = false;
  mocks.purchase.refetch = vi.fn();
  mocks.suppliers.refetch = vi.fn();
  mocks.payments.refetch = vi.fn();
  mocks.purchaseQuery.mockClear();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove(); root = undefined; container = undefined;
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

const trustedAvailability = (availableQuantity = 2, recordedQuantity = availableQuantity, linkedInventoryCount = 1) => ({
  state: "available" as const,
  recordedQuantity,
  availableQuantity,
  linkedInventoryCount,
});

const samplePurchase = {
  id: "purchase-synthetic", name: "جراب اصطناعي", model: "جراب اصطناعي", productType: "accessory",
  purchaseCurrency: "IQD", priceOriginal: 5000, quantity: 2, status: "in_inventory",
  purchaseDate: "2026-10-04", supplierId: "supplier-synthetic", inventoryAvailability: trustedAvailability(),
};

const statusBadges = () => Array.from(container?.querySelectorAll(".counter-status") || []).map((badge) => badge.textContent?.trim());
const statusBadgeCount = (text: string) => statusBadges().filter((badge) => badge === text).length;
const selectOption = (value: string) => container?.querySelector(`button[role="option"][data-value="${value}"]`) as HTMLButtonElement | null;

async function selectStatus(value: string) {
  await act(async () => selectOption(value)?.click());
}

describe("unified purchases screen", () => {
  it("submits dated correction from the real editor with stable identity and guards a double submit", async () => {
    mocks.purchase.data.items = [{ ...samplePurchase, correctionCount: 2 }];
    mocks.suppliers.data = [{ id: "supplier-synthetic", name: "مورد اختبار", preferredCurrency: "IQD" }];
    await render();
    const edit = document.querySelector<HTMLButtonElement>('button[aria-label="تعديل سعر جراب اصطناعي"]')!;
    await act(async () => edit.click());
    expect(document.body.textContent).toContain("يحفظ أصل الشراء");
    const setInput = async (id: string, value: string) => act(async () => {
      const input = document.getElementById(id)!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await setInput("milon-v8-edit-purchase-price", "6000");
    await setInput("supplier-correction-reason", "فرق مورد موثق");
    await setInput("supplier-correction-date", "2026-12-24");
    const form = document.getElementById("supplier-correction-reason")!.closest("form")!;
    await act(async () => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    const sent = mocks.mutate.mock.calls[0][0];
    expect(sent).toMatchObject({ id: samplePurchase.id, requestId: expect.any(String), expectedCorrectionCount: 2, correctionDate: "2026-12-24", correctionReason: "فرق مورد موثق", data: { priceOriginal: 6000, purchaseCurrency: "IQD" } });
    await act(async () => mocks.updateOptions.onError(Object.assign(new Error("lost response"), { data: { code: "INTERNAL_SERVER_ERROR" } })));
    expect(document.body.textContent).toContain("نتيجة التصحيح غير مؤكدة");
    expect((document.getElementById("supplier-correction-reason") as HTMLInputElement).disabled).toBe(true);
    await act(async () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(mocks.mutate).toHaveBeenCalledTimes(2); expect(mocks.mutate.mock.calls[1][0]).toEqual(sent);
    await act(async () => mocks.updateOptions.onSuccess());
    expect(mocks.purchase.refetch).toHaveBeenCalledOnce(); expect(mocks.suppliers.refetch).toHaveBeenCalledOnce();
    expect(document.getElementById("supplier-correction-reason")).toBeNull();
  });

  it("blocks stale purchase/supplier amounts and offers retry on primary query failure", async () => {
    mocks.purchase.data.items = [samplePurchase];
    mocks.purchase.isError = true;
    await render();
    expect(container?.textContent).toContain("تعذر تحميل المشتريات أو الموردين");
    expect(container?.textContent).not.toContain("جراب اصطناعي");
    const retry = Array.from(container?.querySelectorAll("button") || []).find((button) => button.textContent?.includes("إعادة المحاولة"));
    await act(async () => retry?.click());
    expect(mocks.purchase.refetch).toHaveBeenCalledTimes(1);
    expect(mocks.suppliers.refetch).toHaveBeenCalledTimes(1);
  });

  it("labels page-only figures, counts only confirmed available stock, and keeps edit and secondary actions on both layouts", async () => {
    mocks.purchase.data.items = [samplePurchase];
    mocks.purchase.data.pagination.total = 1;
    mocks.suppliers.data = [{ id: "supplier-synthetic", name: "مورد اختبار", preferredCurrency: "IQD" }];
    await render();
    expect(container?.querySelector('[aria-label="مؤشرات صفحة المشتريات الحالية"]')?.children).toHaveLength(5);
    expect(container?.textContent).toContain("أصناف متوفرة");
    expect(container?.textContent).toContain("10,000");
    expect(statusBadgeCount("متوفر بالمخزون (2)")).toBe(2);
    expect(container?.querySelectorAll('button[aria-label="تعديل سعر جراب اصطناعي"]')).toHaveLength(2);
    expect(container?.querySelectorAll('button[aria-label="إجراءات جراب اصطناعي"]')).toHaveLength(2);
  });

  it("keeps confirmed stock and prices readable but denies mutation controls to a purchases viewer on both layouts", async () => {
    sessionStorage.setItem("authRole", "user");
    mocks.grants.data = { purchasesView: true, suppliersView: true, purchasesManage: false, suppliersManage: false };
    mocks.purchase.data.items = [samplePurchase, { ...samplePurchase, id: "pending-viewer", name: "شراء بانتظار الصيانة", status: "pending_maintenance", inventoryAvailability: undefined }];
    mocks.suppliers.data = [{ id: "supplier-synthetic", name: "مورد اختبار", preferredCurrency: "IQD" }];
    await render();
    expect(statusBadgeCount("متوفر بالمخزون (2)")).toBe(2);
    expect(statusBadgeCount("بانتظار الصيانة")).toBe(2);
    expect(container?.textContent).toContain("10,000");
    expect(container?.querySelectorAll('button[aria-label="تعديل سعر جراب اصطناعي"]')).toHaveLength(0);
    expect(container?.querySelectorAll('button[aria-label="إجراءات جراب اصطناعي"]')).toHaveLength(0);
    expect(container?.querySelectorAll('button[aria-label="إجراءات شراء بانتظار الصيانة"]')).toHaveLength(0);
    expect(Array.from(container?.querySelectorAll("button") || []).some(button => button.textContent?.includes("تسديد مورد"))).toBe(false);
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("renders synthetic orphan, final-used zero, partial, and unavailable stock truthfully in mobile and desktop rows", async () => {
    mocks.purchase.data.items = [
      {
        ...samplePurchase,
        id: "tecnosynthetic-orphan", name: "Tecno Spark 20 synthetic orphan", status: "in_stock",
        inventoryAvailability: { state: "unlinked", recordedQuantity: null, availableQuantity: null, linkedInventoryCount: 0 },
      },
      {
        ...samplePurchase,
        id: "tecnosynthetic-final-used", name: "Tecno Spark 20 synthetic final used", status: "in_inventory",
        inventoryAvailability: { state: "depleted", recordedQuantity: 0, availableQuantity: 0, linkedInventoryCount: 1 },
      },
      {
        ...samplePurchase,
        id: "partial-synthetic", name: "قطعة جزئية اصطناعية", status: "in_stock",
        inventoryAvailability: trustedAvailability(3, 5, 2),
      },
      {
        ...samplePurchase,
        id: "reserved-synthetic", name: "قطعة محجوزة اصطناعية", status: "in_inventory",
        inventoryAvailability: { state: "unavailable", recordedQuantity: 1, availableQuantity: 0, linkedInventoryCount: 1 },
      },
    ];
    await render();

    expect(statusBadgeCount("لا يوجد رصيد مخزن مرتبط")).toBe(2);
    expect(statusBadgeCount("نفد من المخزون")).toBe(2);
    expect(statusBadgeCount("متوفر بالمخزون (3)")).toBe(2);
    expect(statusBadgeCount("محجوز أو غير متاح")).toBe(2);
    expect(statusBadges()).not.toContain("مباع");
    expect(statusBadges()).not.toContain("في المخزون");
  });

  it("retains independent USD and IQD calculations while counting confirmed availability only", async () => {
    mocks.purchase.data.items = [
      samplePurchase,
      {
        ...samplePurchase,
        id: "usd-synthetic", name: "هاتف دولار اصطناعي", status: "in_stock", purchaseCurrency: "USD", priceOriginal: 50, quantity: 3,
        inventoryAvailability: trustedAvailability(1),
      },
      {
        ...samplePurchase,
        id: "unlinked-iqd-synthetic", name: "رصيد غير مرتبط اصطناعي", quantity: 8,
        inventoryAvailability: { state: "unlinked", recordedQuantity: null, availableQuantity: null, linkedInventoryCount: 0 },
      },
    ];
    await render();

    expect(container?.textContent).toContain("$150");
    expect(container?.textContent).toContain("50,000");
    const summaryNumbers = Array.from(container?.querySelectorAll('[aria-label="مؤشرات صفحة المشتريات الحالية"] .counter-num') || []).map((node) => node.textContent?.trim());
    expect(summaryNumbers).toEqual(["0", "0", "2", "$150", "50,000"]);
  });

  it("keeps pending-maintenance and sold action guards independent of availability display", async () => {
    mocks.purchase.data.items = [
      { ...samplePurchase, id: "pending-synthetic", name: "شراء بانتظار الصيانة", status: "pending_maintenance", inventoryAvailability: undefined },
      { ...samplePurchase, id: "sold-synthetic", name: "شراء مباع", status: "sold", inventoryAvailability: undefined },
    ];
    await render();

    expect(statusBadgeCount("بانتظار الصيانة")).toBe(2);
    expect(statusBadgeCount("مباع")).toBe(2);
    expect(container?.querySelectorAll('button[aria-label="إجراءات شراء بانتظار الصيانة"]')).toHaveLength(2);
    expect(container?.querySelectorAll('button[aria-label="إجراءات شراء مباع"]')).toHaveLength(0);
    expect(container?.querySelectorAll('button[aria-label="تعديل سعر شراء مباع"]')).toHaveLength(2);
  });

  it("sends missing or malformed availability to review and filters only by derived availability while resetting the page", async () => {
    mocks.purchase.data.items = [
      { ...samplePurchase, id: "available-in-inventory", name: "متوفر inventory", inventoryAvailability: trustedAvailability(4) },
      { ...samplePurchase, id: "available-in-stock", name: "متوفر stock", status: "in_stock", inventoryAvailability: trustedAvailability(1) },
      { ...samplePurchase, id: "missing-availability", name: "رصيد مفقود", status: "in_stock", inventoryAvailability: undefined },
      {
        ...samplePurchase,
        id: "malformed-availability", name: "رصيد تالف", status: "in_inventory",
        inventoryAvailability: { state: "available", recordedQuantity: 2, availableQuantity: -1, linkedInventoryCount: 1 },
      },
      {
        ...samplePurchase,
        id: "depleted-availability", name: "رصيد نافد", status: "in_stock",
        inventoryAvailability: { state: "depleted", recordedQuantity: 0, availableQuantity: 0, linkedInventoryCount: 1 },
      },
    ];
    mocks.purchase.data.pagination = { page: 1, limit: 50, total: 100, totalPages: 2, hasNext: true, hasPrev: false };
    await render();

    expect(statusBadgeCount("الرصيد يحتاج مراجعة")).toBe(4);
    expect(statusBadges()).not.toContain("متوفر بالمخزون (0)");
    expect(["depleted", "unavailable", "unlinked", "review"]).toEqual(expect.arrayContaining(
      Array.from(container?.querySelectorAll('button[role="option"]') || [])
        .map((option) => option.getAttribute("data-value"))
        .filter((value): value is string => ["depleted", "unavailable", "unlinked", "review"].includes(value || "")),
    ));

    const paginationButtons = Array.from(container?.querySelectorAll("button") || []).filter((button) => button.className.includes("h-8 w-8"));
    expect(paginationButtons).toHaveLength(2);
    await act(async () => paginationButtons[1]?.click());
    expect(mocks.purchaseQuery).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 }));

    await selectStatus("review");
    expect(mocks.purchaseQuery).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1 }));
    expect(container?.textContent).toContain("2 سجل");
    expect(container?.textContent).toContain("رصيد مفقود");
    expect(container?.textContent).toContain("رصيد تالف");
    expect(container?.textContent).not.toContain("متوفر inventory");

    await selectStatus("in_inventory");
    expect(container?.textContent).toContain("2 سجل");
    expect(container?.textContent).toContain("متوفر inventory");
    expect(container?.textContent).toContain("متوفر stock");
    expect(container?.textContent).not.toContain("رصيد مفقود");
  });

  it("rejects fractional and internally contradictory availability instead of claiming stock or depletion", async () => {
    mocks.purchase.data.items = [
      { ...samplePurchase, id: "fractional", inventoryAvailability: { state: "available", recordedQuantity: 2, availableQuantity: 1.5, linkedInventoryCount: 1 } },
      { ...samplePurchase, id: "over-available", inventoryAvailability: { state: "available", recordedQuantity: 1, availableQuantity: 2, linkedInventoryCount: 1 } },
      { ...samplePurchase, id: "false-depletion", inventoryAvailability: { state: "depleted", recordedQuantity: 1, availableQuantity: 0, linkedInventoryCount: 1 } },
    ];
    await render();
    expect(statusBadgeCount("الرصيد يحتاج مراجعة")).toBe(6);
    expect(statusBadges().some(text => text.includes("متوفر بالمخزون") || text.includes("نفد من المخزون"))).toBe(false);
  });

  it("shows a payment-history failure without claiming no payments and disables supplier settlement", async () => {
    mocks.payments.isError = true;
    await render();
    expect(container?.textContent).toContain("تعذر التحقق من سجل دفعات الموردين");
    const paymentButton = Array.from(container?.querySelectorAll("button") || []).find((button) => button.textContent?.includes("تسديد مورد"));
    expect(paymentButton?.disabled).toBe(true);
  });
});
