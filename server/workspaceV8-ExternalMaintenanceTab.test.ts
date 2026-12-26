/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSimpleMaintenanceSnapshot } from "../shared/simpleMaintenance";
import { emptySimpleRepairForm } from "../client/src/lib/simpleMaintenanceForm";

const state = vi.hoisted(() => ({
  items: [] as any[],
  english: false,
  receive: vi.fn(),
  update: vi.fn(),
  start: vi.fn(),
  complete: vi.fn(),
  cancel: vi.fn(),
  deliver: vi.fn(),
  cancellationParts: vi.fn(),
  success: vi.fn(),
  failure: vi.fn(),
  invalidate: vi.fn(),
}));
vi.mock("@/contexts/WorkspaceLocale", () => ({
  useWorkspaceLanguage: () => ({
    text: (ar: string, en: string) => (state.english ? en : ar),
    isRtl: !state.english,
  }),
}));
vi.mock("@/hooks/usePermissions", () => ({
  usePermissions: () => ({
    canView: () => true,
    permissions: {
      maintenanceView: true,
      maintenanceReceive: true,
      maintenanceDiagnose: true,
      maintenancePrice: true,
      maintenanceParts: true,
      maintenanceComplete: true,
      maintenanceCancel: true,
      maintenanceFinancialDelivery: true,
    },
  }),
}));
vi.mock("@/hooks/useBusinessSettings", () => ({
  useBusinessSettings: () => ({ settings: { storeNameArabic: "متجر اختبار" } }),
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
  default: () => null,
}));
vi.mock("@/components/DataPagination", () => ({ DataPagination: () => null }));
vi.mock("@/components/maintenance/MaintenanceCustomerAccountWorkspace", () => ({
  MaintenanceCustomerAccountWorkspace: () => null,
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
      financialHistory: { useQuery: () => ({ data: undefined, isLoading: false }) },
      customerPaymentHistory: { useQuery: () => ({ data: undefined, isLoading: false }) },
      servicePayment: { useMutation: () => ({ isPending: false, mutateAsync: async () => { throw Error("Unexpected payment in read fixture") } }) },
      recordTechnicianObligation: { useMutation: () => ({ isPending: false, mutateAsync: async () => { throw Error("Unexpected payment in read fixture") } }) },
      settleTechnician: { useMutation: () => ({ isPending: false, mutateAsync: async () => { throw Error("Unexpected payment in read fixture") } }) },
      reverseTechnicianPayment: { useMutation: () => ({ isPending: false, mutateAsync: async () => { throw Error("Unexpected payment in read fixture") } }) },
      returnUnrepairedDevice: { useMutation: () => ({ isPending: false, mutateAsync: async () => { throw Error("Unexpected payment in read fixture") } }) },
      getById: {
        useQuery: (_input: any, options: any) => {
          expect(options.enabled).toBe(false);
          return { data: undefined, isLoading: false, isError: false };
        },
      },
      list: {
        useQuery: () => ({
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
          isError: false,
          isLoading: false,
          refetch: vi.fn(),
        }),
      },
      partInventoryOptions: {
        useQuery: () => ({
          data: [],
          isError: false,
          isLoading: false,
          isFetching: false,
          refetch: vi.fn(),
        }),
      },
      cancellationParts: { useQuery: state.cancellationParts },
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
import { SimpleMaintenanceForm } from "@/components/maintenance/SimpleMaintenanceForm";

let root: Root | undefined;
let container: HTMLDivElement | undefined;
const device = (status = "in_progress") => ({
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
  workflowTemplateSnapshot: JSON.stringify(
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
  ),
});
async function render(element = createElement(ExternalMaintenanceTab)) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root?.render(element));
}
async function click(label: string, scope: ParentNode = document) {
  const button = Array.from(scope.querySelectorAll("button")).find(
    node => node.textContent?.trim() === label
  );
  if (!button) throw new Error(`Missing button ${label}`);
  await act(async () => button.click());
}
async function input(id: string, value: string) {
  const field = document.getElementById(id) as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
function deferred() {
  let resolve!: (value: unknown) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  vi.clearAllMocks();
  state.english = false;
  state.items = [device()];
  state.cancellationParts.mockReturnValue({ data: [], isSuccess: true, isFetching: false });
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

describe("ExternalMaintenanceTab v8 bounded UI", () => {
  it("keeps device details until confirmed completion resolves; payload is still ID only", async () => {
    const request = deferred();
    state.complete.mockReturnValueOnce(request.promise);
    await render();
    await click("التفاصيل / الإيصال");
    await click("جاهز للتسليم", document.querySelector('[role="dialog"]')!);
    await click("نعم، جاهز للتسليم");
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
    expect(state.success).not.toHaveBeenCalled();
    expect(state.complete).toHaveBeenCalledTimes(1);
    expect(state.complete).toHaveBeenCalledWith({
      id: state.items[0].id,
    });
    await act(async () => request.resolve({ success: true }));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(state.success).toHaveBeenCalledOnce();
    expect(state.deliver).not.toHaveBeenCalled();
  });
  it("preserves device details and confirmation on rejected completion without claiming success", async () => {
    state.complete.mockRejectedValueOnce(new Error("رفض اختبار"));
    await render();
    await click("التفاصيل / الإيصال");
    await click("جاهز للتسليم", document.querySelector('[role="dialog"]')!);
    await click("نعم، جاهز للتسليم");
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
      "هاتف اختبار"
    );
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
    expect(state.failure).toHaveBeenCalledWith("رفض اختبار");
    expect(state.success).not.toHaveBeenCalled();
    expect(state.invalidate).not.toHaveBeenCalled();
  });
  it("does not discard details on a rejected start, then closes stale details only after successful start", async () => {
    state.items = [device("received")];
    state.start.mockRejectedValueOnce(new Error("تعذر البدء"));
    await render();
    await click("التفاصيل / الإيصال");
    await click("بدء العمل", document.querySelector('[role="dialog"]')!);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(state.success).not.toHaveBeenCalled();
    await click("بدء العمل", document.querySelector('[role="dialog"]')!);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(state.start.mock.calls).toEqual([
      [{ id: state.items[0].id }],
      [{ id: state.items[0].id }],
    ]);
  });
  it("announces the five-character cancellation requirement and preserves its reason after rejection", async () => {
    state.cancel.mockRejectedValueOnce(new Error("رفض إلغاء"));
    await render();
    const cancelButton = document.querySelector(
      '[aria-label="إلغاء صيانة هاتف اختبار"]'
    ) as HTMLButtonElement;
    await act(async () => cancelButton.click());
    await input("simple-repair-cancel-reason", "  س  ");
    const field = document.getElementById(
      "simple-repair-cancel-reason"
    ) as HTMLInputElement;
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(field.getAttribute("aria-describedby")).toContain(
      "simple-repair-cancel-help"
    );
    const confirm = Array.from(document.querySelectorAll("button")).find(
      node => node.textContent === "تأكيد الإلغاء"
    )!;
    expect(confirm.disabled).toBe(true);
    expect(state.cancel).not.toHaveBeenCalled();
    await input("simple-repair-cancel-reason", "  الزبون لا يرغب  ");
    await click("تأكيد الإلغاء");
    expect(state.cancel).toHaveBeenCalledTimes(1);
    expect(state.cancel).toHaveBeenCalledWith({
      id: state.items[0].id,
      reason: "الزبون لا يرغب",
      requestId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i),
      returnedParts: [],
    });
    expect(state.cancellationParts).toHaveBeenLastCalledWith(
      { id: state.items[0].id },
      { enabled: true, staleTime: 0 },
    );
    const payload = state.cancel.mock.calls[0][0];
    expect(field.value).toBe("  الزبون لا يرغب  ");
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
    expect(document.body.textContent).toContain("هاتف اختبار");
    expect(state.failure).toHaveBeenCalledWith("رفض إلغاء");
    expect(state.invalidate).not.toHaveBeenCalled();
    expect(state.success).not.toHaveBeenCalled();
    const retry = deferred();
    state.cancel.mockReturnValueOnce(retry.promise);
    await click("تأكيد الإلغاء");
    const applying = Array.from(document.querySelectorAll("button")).find(
      node => node.textContent?.trim() === "جاري التنفيذ…"
    )!;
    expect(applying.disabled).toBe(true);
    await act(async () => applying.click());
    expect(state.cancel.mock.calls).toEqual([[payload], [payload]]);
    expect(field.value).toBe("  الزبون لا يرغب  ");
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
    expect(state.invalidate).not.toHaveBeenCalled();
    expect(state.success).not.toHaveBeenCalled();
    await act(async () => retry.resolve({ success: true }));
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(document.getElementById("simple-repair-cancel-reason")).toBeNull();
    expect(state.success).toHaveBeenCalledOnce();
    expect(state.invalidate).toHaveBeenCalled();
    expect(state.deliver).not.toHaveBeenCalled();
    expect(state.complete).not.toHaveBeenCalled();
  });
  it("links invalid money to visible English help, retains the draft, and leaves optional unknown cost valid", async () => {
    state.english = true;
    const form = {
      ...emptySimpleRepairForm(),
      customerName: "Draft",
      partCharge: "12.5",
    };
    const onSubmit = vi.fn();
    await render(
      createElement(SimpleMaintenanceForm, {
        form,
        editing: false,
        canPrice: true,
        canParts: true,
        pending: false,
        partOptions: [],
        partsError: false,
        onPartsRetry: vi.fn(),
        onChange: vi.fn(),
        onSubmit,
        onClose: vi.fn(),
      })
    );
    const amount = document.getElementById(
      "simple-repair-part-charge"
    ) as HTMLInputElement;
    expect(amount.value).toBe("12.5");
    expect(amount.getAttribute("aria-invalid")).toBe("true");
    expect(
      document.getElementById(amount.getAttribute("aria-describedby")!)
        ?.textContent
    ).toContain("non-negative whole amount");
    expect(
      document.getElementById("simple-repair-save-help")?.textContent
    ).toContain("Review part and labor charges");
    expect(
      (
        document.getElementById("simple-repair-actual-part") as HTMLInputElement
      ).getAttribute("aria-invalid")
    ).toBe("false");
    const save = Array.from(document.querySelectorAll("button")).find(node =>
      node.textContent?.includes("Save & receive")
    )!;
    expect(save.disabled).toBe(true);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(
      document.querySelector('[lang="ar"][dir="rtl"]')?.textContent
    ).toContain("أقرّ بأن الزبون");
  });
});
