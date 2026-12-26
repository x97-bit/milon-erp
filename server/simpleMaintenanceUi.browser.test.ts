/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSimpleMaintenanceSnapshot } from "../shared/simpleMaintenance";
const state = vi.hoisted(() => ({
  permissions: {} as Record<string, boolean>,
  items: [] as any[],
  error: false,
  receive: vi.fn(),
  update: vi.fn(),
  start: vi.fn(),
  complete: vi.fn(),
  cancel: vi.fn(),
  deliver: vi.fn(),
  success: vi.fn(),
  failure: vi.fn(),
  list: vi.fn(),
  invalidate: vi.fn(),
  parts: [] as any[],
  partsError: false,
  partsLoading: false,
  partsFetching: false,
  partQuery: vi.fn(),
  partRetry: vi.fn(),
}));
vi.mock("@/hooks/usePermissions", () => ({
  usePermissions: () => ({ permissions: state.permissions }),
}));
vi.mock("@/hooks/useBusinessSettings", () => ({
  useBusinessSettings: () => ({
    settings: {
      storeNameArabic: "متجر اختبار",
      phone: "",
      address: "",
      logoUrl: "",
    },
  }),
}));
vi.mock("sonner", () => ({
  toast: { success: state.success, error: state.failure, warning: vi.fn() },
}));
vi.mock("@/components/CustomerAutocomplete", () => ({
  CustomerAutocomplete: (props: any) =>
    createElement("input", {
      ...props,
      onChange: (event: any) => props.onChange(event.target.value),
    }),
}));
vi.mock("@/pages/LegacyExternalMaintenanceTab", () => ({
  default: () => createElement("p", null, "الطلبات السابقة فقط"),
}));
vi.mock("@/components/ui/dialog", () => ({
  useDialogComposition: () => undefined,
  Dialog: ({ open, children }: any) =>
    open ? createElement("div", null, children) : null,
  DialogContent: ({ children }: any) =>
    createElement("div", { role: "dialog" }, children),
  DialogHeader: ({ children }: any) => createElement("div", null, children),
  DialogTitle: ({ children }: any) => createElement("h2", null, children),
  DialogDescription: ({ children }: any) => createElement("p", null, children),
}));
vi.mock("@/components/ui/alert-dialog", () => ({
  AlertDialog: ({ open, children }: any) =>
    open ? createElement("div", null, children) : null,
  AlertDialogContent: ({ children }: any) =>
    createElement("div", { role: "alertdialog" }, children),
  AlertDialogHeader: ({ children }: any) =>
    createElement("div", null, children),
  AlertDialogTitle: ({ children }: any) => createElement("h2", null, children),
  AlertDialogDescription: ({ children }: any) =>
    createElement("p", null, children),
  AlertDialogFooter: ({ children }: any) =>
    createElement("div", null, children),
  AlertDialogCancel: ({ children, ...props }: any) =>
    createElement("button", props, children),
  AlertDialogAction: ({ children, ...props }: any) =>
    createElement("button", props, children),
}));
vi.mock("@/components/ui/select", () => ({
  Select: ({ value, onValueChange, children, disabled }: any) =>
    createElement(
      "select",
      {
        value,
        disabled,
        onChange: (event: any) => onValueChange(event.target.value),
      },
      children
    ),
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: ({ children }: any) => children,
  SelectItem: ({ children, ...props }: any) =>
    createElement("option", props, children),
}));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({
      externalMaintenance: { invalidate: state.invalidate },
      inventory: { invalidate: state.invalidate },
    }),
    externalMaintenance: {
      getById: { useQuery: () => ({ data: undefined, isLoading: false, isError: false, refetch: vi.fn() }) },
      list: {
        useQuery: (input: any) => {
          state.list(input);
          return {
            data: {
              items: state.items,
              pagination: {
                page: 1,
                limit: 50,
                total: state.items.length,
                totalPages: 1,
                hasNext: false,
                hasPrev: false,
              },
            },
            isError: state.error,
            isLoading: false,
            error: { message: "خطأ اختبار" },
            refetch: vi.fn(),
          };
        },
      },
      partInventoryOptions: {
        useQuery: (input: any, options: any) => {
          state.partQuery(input, options);
          return {
            data: state.parts,
            isError: state.partsError,
            isLoading: state.partsLoading,
            isFetching: state.partsFetching,
            refetch: state.partRetry,
          };
        },
      },
      cancellationParts: { useQuery: () => ({ data: [], isSuccess: true, isFetching: false }) },
      simpleReceive: {
        useMutation: () => ({ mutateAsync: state.receive, isPending: false }),
      },
      simpleUpdate: {
        useMutation: () => ({ mutateAsync: state.update, isPending: false }),
      },
      simpleStart: { useMutation: () => ({ mutateAsync: state.start }) },
      simpleComplete: { useMutation: () => ({ mutateAsync: state.complete }) },
      simpleCancel: { useMutation: () => ({ mutateAsync: state.cancel }) },
      deliver: { useMutation: () => ({ mutateAsync: state.deliver }) },
    },
  },
}));
import ExternalMaintenanceTab from "@/pages/ExternalMaintenanceTab";
let root: Root | undefined, container: HTMLDivElement | undefined;
function record(status = "received", simple = true) {
  return {
    id: "1fe393da-92df-4e0a-9985-03a0ff9722af",
    storeId: "lab",
    userId: "owner",
    customerName: "زبون اختبار",
    deviceModel: "هاتف اختبار",
    customerPhone: "",
    issueDescription: "تبديل شاشة",
    chargeAmount: 50000,
    status,
    receivedDate: "2026-10-23",
    workflowTemplateSnapshot: simple
      ? JSON.stringify(
          createSimpleMaintenanceSnapshot({
            partSource: "manual",
            partDescription: "شاشة",
            quantity: 1,
            partCharge: 30000,
            laborCharge: 20000,
            chargeAmount: 50000,
            actualPartCost: null,
            actualLaborCost: 0,
          })
        )
      : null,
  };
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  vi.clearAllMocks();
  state.permissions = {
    maintenanceView: true,
    maintenanceReceive: true,
    maintenanceDiagnose: true,
    maintenancePrice: true,
    maintenanceParts: true,
    maintenanceComplete: true,
    maintenanceCancel: true,
    maintenanceFinancialDelivery: true,
  };
  state.items = [record()];
  state.error = false;
  state.parts = [
    {
      id: "stock-screen",
      name: "شاشة من المخزون",
      model: "iPhone 13",
      productType: "spare_part",
      availableQuantity: 3,
    },
  ];
  state.partsError = false;
  state.partsLoading = false;
  state.partsFetching = false;
  for (const fn of [
    state.receive,
    state.update,
    state.start,
    state.complete,
    state.cancel,
    state.deliver,
    state.invalidate,
  ])
    fn.mockResolvedValue({ success: true });
});
afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  vi.unstubAllGlobals();
});
async function render() {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root?.render(createElement(ExternalMaintenanceTab)));
}
async function input(id: string, value: string) {
  const field = document.getElementById(id) as HTMLInputElement;
  if (!field) throw new Error(`Missing ${id}`);
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function click(label: string) {
  const button = Array.from(document.querySelectorAll("button")).find(
    node => node.textContent?.trim() === label
  );
  if (!button) throw new Error(`Missing button ${label}`);
  await act(async () => button.click());
}
async function fillReceive() {
  await input("simple-repair-customer", "زبون جديد");
  await input("simple-repair-device", "هاتف جديد");
  await input("simple-repair-issue", "عطل شاشة");
  await input("simple-repair-part", "شاشة");
  await input("simple-repair-part-charge", "٣٠٠٠٠");
  await input("simple-repair-labor-charge", "٢٠٠٠٠");
  await act(async () =>
    (
      document.querySelector('[name="privacyAcknowledged"]') as HTMLInputElement
    ).click()
  );
}
async function submit() {
  await act(async () =>
    document
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
  );
}
async function selectStock(id = "stock-screen") {
  await click("قطعة غيار من المخزون");
  const field = Array.from(document.querySelectorAll("select")).find(select =>
    select.querySelector(`option[value="${id}"]`)
  );
  if (!field) throw new Error("Missing stock selector");
  await act(async () => {
    field.value = id;
    field.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
describe("simple maintenance daily interface", () => {
  it("shows one quick form and server totals, no diagnosis, approvals or QA controls", async () => {
    await render();
    expect(document.querySelectorAll("form")).toHaveLength(1);
    expect(container?.textContent).toContain("سعر القطعة للزبون");
    expect(container?.textContent).toContain("أجرة العمل");
    expect(container?.textContent).not.toContain("إدخال التشخيص");
    expect(container?.textContent).not.toContain("QA");
    expect(state.list).toHaveBeenCalledWith(
      expect.objectContaining({ status: "active", page: 1 })
    );
    expect(container?.querySelectorAll("details")).toHaveLength(2);
  });
  it("saves the accepted 30k+20k customer prices to the simple API, not as expenses", async () => {
    await render();
    await fillReceive();
    await submit();
    expect(state.receive).toHaveBeenCalledTimes(1);
    const payload = state.receive.mock.calls[0][0];
    expect(payload.clientRequestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(payload.privacyAcknowledged).toBe(true);
    expect(payload.pricing).toMatchObject({
      partCharge: 30000,
      laborCharge: 20000,
      actualPartCost: null,
      actualLaborCost: 0,
    });
    expect(payload).not.toHaveProperty("chargeAmount");
    expect(payload).not.toHaveProperty("laborCost");
    expect(state.success).toHaveBeenCalled();
  });
  it("keeps the form and request UUID after a server failure so retry cannot duplicate it", async () => {
    state.receive.mockRejectedValueOnce(new Error("فشل اختبار"));
    await render();
    await fillReceive();
    await submit();
    expect(
      (document.getElementById("simple-repair-customer") as HTMLInputElement)
        .value
    ).toBe("زبون جديد");
    expect(state.success).not.toHaveBeenCalled();
    expect(state.failure).toHaveBeenCalledWith("فشل اختبار");
    await submit();
    expect(state.receive.mock.calls[0][0].clientRequestId).toBe(
      state.receive.mock.calls[1][0].clientRequestId
    );
  });
  it("read-only staff cannot receive, price, complete, cancel or collect", async () => {
    state.permissions = { maintenanceView: true };
    await render();
    expect(container?.querySelector("form")).toBeNull();
    for (const label of [
      "بدء العمل",
      "جاهز للتسليم",
      "تسليم وتحصيل",
      "حفظ واستلام الجهاز",
      "تعديل",
    ])
      expect(
        Array.from(document.querySelectorAll("button")).some(
          node => node.textContent?.trim() === label
        )
      ).toBe(false);
  });
  it("receiving-only staff have read-only zero prices and no hidden expense editing", async () => {
    state.permissions = { maintenanceView: true, maintenanceReceive: true };
    await render();
    expect(
      (document.getElementById("simple-repair-part-charge") as HTMLInputElement)
        .readOnly
    ).toBe(true);
    expect(document.getElementById("simple-repair-actual-part")).toBeNull();
    await input("simple-repair-customer", "زبون");
    await input("simple-repair-device", "هاتف");
    await input("simple-repair-issue", "شحن");
    await act(async () =>
      (
        document.querySelector(
          '[name="privacyAcknowledged"]'
        ) as HTMLInputElement
      ).click()
    );
    await submit();
    expect(state.receive.mock.calls[0][0].pricing).toMatchObject({
      partSource: "none",
      partCharge: 0,
      laborCharge: 0,
    });
  });
  it("makes a record ready with only its ID; it does not fabricate QA or collect cash", async () => {
    state.items = [record("in_progress")];
    await render();
    await click("جاهز للتسليم");
    await click("نعم، جاهز للتسليم");
    expect(state.complete).toHaveBeenCalledWith({ id: state.items[0].id });
    expect(state.deliver).not.toHaveBeenCalled();
    expect(state.complete.mock.calls[0][0]).not.toHaveProperty("qaStatus");
  });
  it("records cash only in the independent confirmed delivery action", async () => {
    state.items = [record("completed")];
    await render();
    await click("تسليم وتحصيل");
    expect(state.deliver).not.toHaveBeenCalled();
    await click("تأكيد التسليم");
    expect(state.deliver).toHaveBeenCalledWith({
      id: state.items[0].id,
      paymentMethod: "cash",
    });
  });
  it("does not falsely close or claim success when financial delivery fails", async () => {
    state.items = [record("completed")];
    state.deliver.mockRejectedValueOnce(new Error("القاصة غير مفتوحة"));
    await render();
    await click("تسليم وتحصيل");
    await click("تأكيد التسليم");
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
    expect(state.failure).toHaveBeenCalledWith("القاصة غير مفتوحة");
    expect(state.success).not.toHaveBeenCalled();
  });
  it("keeps old requests available but does not move them through the simple completion API", async () => {
    state.items = [record("received", false)];
    await render();
    expect(container?.textContent).toContain("طلب سابق");
    await click("متابعة الطلب السابق");
    expect(container?.textContent).toContain("الطلبات السابقة فقط");
    expect(state.complete).not.toHaveBeenCalled();
  });
  it("shows explicit retry on a failed list instead of silently presenting stale rows", async () => {
    state.error = true;
    await render();
    expect(container?.textContent).toContain("تعذر تحميل سجل الصيانة");
    expect(container?.querySelector("table")).toBeNull();
  });
  it("exposes stock selection directly, preserves the customer price and sends quantity with the existing intake API", async () => {
    await render();
    const button = Array.from(document.querySelectorAll("button")).find(
      node => node.textContent?.trim() === "قطعة غيار من المخزون"
    );
    expect(button?.closest("details")).toBeNull();
    expect(state.partQuery.mock.calls.at(-1)?.[1].enabled).toBe(false);
    await fillReceive();
    await selectStock();
    await input("simple-repair-quantity", "٢");
    expect(container?.textContent).toContain("المتاح الآن: 3");
    expect(container?.textContent).toContain("المتبقي بعد استخدامها: 1");
    expect(
      (document.getElementById("simple-repair-part") as HTMLInputElement)
        .readOnly
    ).toBe(true);
    expect(state.partQuery.mock.calls.at(-1)?.[0].selectedId).toBe(
      "stock-screen"
    );
    await submit();
    expect(state.receive).toHaveBeenCalledTimes(1);
    expect(state.receive.mock.calls[0][0].pricing).toMatchObject({
      partSource: "inventory",
      inventoryId: "stock-screen",
      quantity: 2,
      partDescription: "شاشة من المخزون",
      partCharge: 30000,
      laborCharge: 20000,
      actualPartCost: null,
    });
    expect(state.complete).not.toHaveBeenCalled();
  });
  it("blocks an over-quantity selection and does not post a forged form submit", async () => {
    await render();
    await fillReceive();
    await selectStock();
    await input("simple-repair-quantity", "4");
    expect(container?.textContent).toContain("الكمية المطلوبة أكبر من المتاح");
    await submit();
    expect(state.receive).not.toHaveBeenCalled();
    expect(state.failure).toHaveBeenCalledWith(
      expect.stringContaining("أكبر من المتاح")
    );
  });
  it("shows spare parts only even when a cached response contains accessories or phones", async () => {
    state.parts.push(
      {
        id: "accessory-cover",
        name: "غطاء إكسسوار",
        productType: "accessory",
        availableQuantity: 5,
      },
      {
        id: "phone-item",
        name: "هاتف للبيع",
        productType: "phone",
        availableQuantity: 1,
      }
    );
    await render();
    await selectStock();
    expect(
      document.querySelector('option[value="stock-screen"]')
    ).not.toBeNull();
    expect(
      document.querySelector('option[value="accessory-cover"]')
    ).toBeNull();
    expect(document.querySelector('option[value="phone-item"]')).toBeNull();
    expect(container?.textContent).toContain("البحث في قطع الغيار فقط");
  });
  it("keeps historical accessory details but blocks saving them as a newly selected repair part", async () => {
    const previous = record();
    previous.workflowTemplateSnapshot = JSON.stringify(
      createSimpleMaintenanceSnapshot({
        partSource: "inventory",
        inventoryId: "accessory-cover",
        partDescription: "غطاء إكسسوار قديم",
        quantity: 1,
        partCharge: 30000,
        laborCharge: 20000,
        chargeAmount: 50000,
        actualPartCost: null,
        actualLaborCost: 0,
      })
    );
    state.items = [previous];
    state.parts.push({
      id: "accessory-cover",
      name: "غطاء إكسسوار قديم",
      productType: "accessory",
      availableQuantity: 5,
    });
    await render();
    await click("تعديل");
    expect(
      (document.getElementById("simple-repair-part") as HTMLInputElement).value
    ).toBe("غطاء إكسسوار قديم");
    expect(
      document.querySelector('option[value="accessory-cover"]')
    ).toBeNull();
    await submit();
    expect(state.update).not.toHaveBeenCalled();
    expect(state.failure).toHaveBeenCalledWith(
      expect.stringContaining("اختر قطعة غيار")
    );
  });
  it("fails closed on stale stock or a failed refetch, keeps the selection and exposes retry", async () => {
    await render();
    await fillReceive();
    await selectStock();
    state.partsError = true;
    await act(async () => root?.render(createElement(ExternalMaintenanceTab)));
    await submit();
    expect(state.receive).not.toHaveBeenCalled();
    expect(state.failure).toHaveBeenCalledWith(
      expect.stringContaining("أعد تحميلها")
    );
    await click("إعادة المحاولة");
    expect(state.partRetry).toHaveBeenCalled();
    state.partsError = false;
    state.partsFetching = true;
    await act(async () => root?.render(createElement(ExternalMaintenanceTab)));
    await submit();
    expect(state.receive).not.toHaveBeenCalled();
    expect(container?.textContent).toContain("جاري التحقق");
  });
  it("does not expose stock use without parts permission and refuses a revoked grant during editing", async () => {
    state.permissions.maintenanceParts = false;
    await render();
    expect(
      Array.from(document.querySelectorAll("button")).some(
        node => node.textContent?.trim() === "قطعة غيار من المخزون"
      )
    ).toBe(false);
    expect(state.partQuery.mock.calls.at(-1)?.[1].enabled).toBe(false);
    state.permissions.maintenanceParts = true;
    await act(async () => root?.render(createElement(ExternalMaintenanceTab)));
    await fillReceive();
    await selectStock();
    state.permissions.maintenanceParts = false;
    await act(async () => root?.render(createElement(ExternalMaintenanceTab)));
    await submit();
    expect(state.receive).not.toHaveBeenCalled();
    expect(state.failure).toHaveBeenCalledWith(
      expect.stringContaining("صلاحية")
    );
  });
  it("shows the exact stock quantity before confirming completion and sends only the repair ID", async () => {
    const row = record("in_progress");
    row.workflowTemplateSnapshot = JSON.stringify(
      createSimpleMaintenanceSnapshot({
        partSource: "inventory",
        inventoryId: "stock-screen",
        partDescription: "شاشة من المخزون",
        quantity: 2,
        partCharge: 30000,
        laborCharge: 20000,
        chargeAmount: 50000,
        actualPartCost: null,
        actualLaborCost: 0,
      })
    );
    state.items = [row];
    await render();
    await click("جاهز للتسليم");
    const summary = document.querySelector(
      '[role="alertdialog"] [data-maintenance-stock-summary]'
    );
    expect(summary?.textContent).toContain("شاشة من المخزون");
    expect(summary?.textContent).toContain("الكمية التي ستُسحب: 2");
    expect(state.complete).not.toHaveBeenCalled();
    await click("نعم، جاهز للتسليم");
    expect(state.complete).toHaveBeenCalledWith({ id: row.id });
    expect(state.deliver).not.toHaveBeenCalled();
  });
  it("debounces server search and retains the selected ID while searching another model", async () => {
    await render();
    await selectStock();
    await input("simple-repair-part-search", "بطارية");
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 280));
    });
    expect(state.partQuery.mock.calls.at(-1)?.[0]).toEqual({
      search: "بطارية",
      selectedId: "stock-screen",
    });
  });
});
