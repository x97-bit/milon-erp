/* @vitest-environment jsdom */
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  listInputs: [] as any[],
  getInputs: [] as any[],
  previewSettlement: vi.fn(),
  executeSettlement: vi.fn(),
  readReceipt: vi.fn(),
  previewDebt: vi.fn(),
  executeDebt: vi.fn(),
  invalidate: vi.fn(),
  invoice: vi.fn(),
  getById: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  warning: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { success: state.success, error: state.error, warning: state.warning },
}));
vi.mock("@/components/ui/button", () => ({
  Button: ({ children, ...props }: any) =>
    React.createElement("button", props, children),
}));
vi.mock("@/components/ui/input", () => ({
  Input: (props: any) => React.createElement("input", props),
}));
vi.mock("@/components/ui/label", () => ({
  Label: ({ children, ...props }: any) =>
    React.createElement("label", props, children),
}));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: any) =>
    open ? React.createElement("div", { role: "dialog" }, children) : null,
  DialogContent: ({ children }: any) =>
    React.createElement("div", null, children),
  DialogHeader: ({ children }: any) =>
    React.createElement("div", null, children),
  DialogTitle: ({ children }: any) => React.createElement("h2", null, children),
  DialogDescription: ({ children }: any) =>
    React.createElement("p", null, children),
}));
vi.mock("@/components/ui/select", () => ({
  Select: ({ value, onValueChange, children }: any) =>
    React.createElement(
      "select",
      { value, onChange: (event: any) => onValueChange(event.target.value) },
      children
    ),
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: ({ children }: any) => children,
  SelectItem: ({ value, children }: any) =>
    React.createElement("option", { value }, children),
}));
vi.mock("@/components/maintenance/SimpleMaintenanceForm", () => ({
  SimpleMaintenanceForm: () =>
    React.createElement("form", { "data-simple-intake": true }),
}));
vi.mock("@/components/maintenance/MaintenanceWorkspaceUi", () => ({
  MaintenanceListState: ({ title }: any) =>
    React.createElement("p", null, title),
}));
vi.mock("@/components/debts/ExistingDebtAccountPicker", () => ({
  ExistingDebtAccountPicker: () => null,
}));
vi.mock("@/components/DataPagination", () => ({ DataPagination: () => null }));
vi.mock("@/components/UnsavedChangesDialog", () => ({
  UnsavedChangesDialog: () => null,
}));
vi.mock("@/hooks/useUnsavedChanges", () => ({
  useUnsavedChanges: () => ({
    isDirty: false,
    markDirty: vi.fn(),
    resetDirty: vi.fn(),
    confirmClose: (fn: () => void) => fn(),
    showDialog: false,
    handleConfirmClose: vi.fn(),
    handleCancelClose: vi.fn(),
  }),
}));
vi.mock("@/hooks/usePermissions", () => ({
  usePermissions: () => ({
    permissions: {
      maintenanceView: true,
      maintenanceReceive: true,
      maintenanceDiagnose: true,
      maintenancePrice: true,
      maintenanceParts: true,
      maintenanceComplete: true,
      maintenanceCancel: true,
      maintenanceFinancialDelivery: true,
      debtsManage: true,
    },
    canView: () => true,
  }),
}));
vi.mock("@/hooks/useBusinessSettings", () => ({
  useBusinessSettings: () => ({
    settings: { businessName: "متجر الاختبار", logoUrl: null },
  }),
}));
vi.mock("@/pages/LegacyExternalMaintenanceTab", () => ({
  default: () => null,
}));
vi.mock("@/utils/maintenanceInvoiceTemplates", () => ({
  generateSimpleMaintenanceReceipt: () => "",
}));
vi.mock("@/utils/maintenanceCustomerInvoiceExports", () => ({
  collectMaintenanceCustomerInvoicePages: vi.fn(),
  exportMaintenanceCustomerInvoicePdf: vi.fn(),
  printMaintenanceCustomerInvoice: vi.fn(),
}));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({
      externalMaintenance: {
        invalidate: state.invalidate,
        getById: { fetch: state.getById },
        customerAccounts: {
          invalidate: state.invalidate,
          invoice: { fetch: state.invoice },
        },
      },
      inventory: { invalidate: state.invalidate },
      debts: { invalidate: state.invalidate },
      cashRegister: { invalidate: state.invalidate },
      accounting: {
        overview: { invalidate: state.invalidate },
        reports: { invalidate: state.invalidate },
        receivables: { invalidate: state.invalidate },
      },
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
          data: { items: [], pagination: { total: 0 } },
          isLoading: false,
          isError: false,
          refetch: vi.fn(),
        }),
      },
      partInventoryOptions: {
        useQuery: () => ({
          data: [],
          isLoading: false,
          isFetching: false,
          isError: false,
          refetch: vi.fn(),
        }),
      },
      cancellationParts: { useQuery: () => ({ data: [], isSuccess: true, isFetching: false }) },
      simpleReceive: {
        useMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
      },
      simpleUpdate: {
        useMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
      },
      simpleStart: { useMutation: () => ({ mutateAsync: vi.fn() }) },
      simpleComplete: { useMutation: () => ({ mutateAsync: vi.fn() }) },
      simpleCancel: { useMutation: () => ({ mutateAsync: vi.fn() }) },
      deliver: { useMutation: () => ({ mutateAsync: vi.fn() }) },
      customerAccounts: {
        receiptStatus: {
          useQuery: (input: unknown, options: any) => {
            expect(options).toMatchObject({ enabled: false, retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false });
            return { refetch: () => state.readReceipt(input) };
          },
        },
        list: {
          useQuery: (input: any) => {
            state.listInputs.push(input);
            return {
              data: { items: [group()], nextCursor: null, complete: true },
              isLoading: false,
              isFetching: false,
              isError: false,
              refetch: vi.fn(),
            };
          },
        },
        get: {
          useQuery: (input: any) => {
            state.getInputs.push(input);
            return {
              data: accountPage(input.deviceCursor),
              isLoading: false,
              isFetching: false,
              isError: false,
              refetch: vi.fn(),
            };
          },
        },
        previewSettlement: {
          useMutation: () => ({
            mutateAsync: state.previewSettlement,
            isPending: false,
          }),
        },
        executeSettlement: {
          useMutation: () => ({
            mutateAsync: state.executeSettlement,
            isPending: false,
          }),
        },
        previewDebtPayment: {
          useMutation: () => ({
            mutateAsync: state.previewDebt,
            isPending: false,
          }),
        },
        executeDebtPayment: {
          useMutation: () => ({
            mutateAsync: state.executeDebt,
            isPending: false,
          }),
        },
      },
    },
  },
}));

import { MaintenanceCustomerAccountWorkspace } from "@/components/maintenance/MaintenanceCustomerAccountWorkspace";
import ExternalMaintenanceTab from "@/pages/ExternalMaintenanceTab";
import { isMaintenanceCustomerUnknownWriteResult } from "@/lib/maintenanceCustomerAccount";

const revision = "a".repeat(64);
const phoneKey = { kind: "phone" as const, normalizedPhone: "9647700000000" };
const review = { required: false, reasons: [] as any[] };
function group() {
  return {
    customerKey: phoneKey,
    displayName: "زبون الحساب",
    displayPhone: "07700000000",
    capabilities: {
      canView: true,
      canViewLinkedDebt: true,
      canSettleReady: true,
      canCollectDeliveredCredit: true,
      canReadInvoice: true,
    },
    review,
    projectionRevision: revision,
    totals: {
      currency: "IQD" as const,
      deviceCount: 3,
      readyToSettleDeviceCount: 1,
      deliveredCreditDeviceCount: 2,
      settledDeviceCount: 0,
      reviewDeviceCount: 0,
      serviceTotalIqd: 300000,
      statementPaidIqd: 0,
      statementRemainingIqd: 300000,
      settledIqd: 0,
      readyToSettleIqd: 100000,
      creditChargedIqd: 200000,
      creditPaidAllocatedIqd: 0,
      creditRemainingExactIqd: 200000,
      creditRemainingGroupAggregateIqd: null,
      allRemainingCollectibleIqd: null,
      unconfirmedIqd: null,
    },
  };
}
function device(
  id: string,
  stateName: "ready_to_settle" | "credit_collectible_exact",
  debtId: string | null = null
) {
  return {
    maintenanceId: id,
    customerKey: phoneKey,
    customerName: "زبون الحساب",
    customerPhone: "07700000000",
    normalizedCustomerPhone: "9647700000000",
    deviceModel: `جهاز ${id}`,
    deviceImei: null,
    issueDescription: "عطل",
    receivedDate: "2026-10-28",
    completedDate: "2026-10-28",
    deliveredAt:
      stateName === "credit_collectible_exact"
        ? "2026-10-28T10:00:00.000Z"
        : null,
    status:
      stateName === "ready_to_settle"
        ? ("completed" as const)
        : ("delivered" as const),
    chargeAmountIqd: 100000,
    depositAppliedIqd: 0,
    deliveryDueIqd: stateName === "ready_to_settle" ? 100000 : null,
    originalPaymentMethod:
      stateName === "credit_collectible_exact" ? ("credit" as const) : null,
    linkedDebtId: debtId,
    sourceDebtTransactionId: debtId ? `source-${id}` : null,
    creditSourceAmountIqd: debtId ? 100000 : null,
    historicallyAllocatedPaidIqd: debtId ? 0 : null,
    confirmedRemainingIqd: debtId ? 100000 : null,
    financialState: stateName,
    receiptAllocations: [],
    review,
  };
}
function accountPage(cursor?: string) {
  const devices = cursor
    ? [device("credit-2", "credit_collectible_exact", "debt-2")]
    : [
        device("ready-1", "ready_to_settle"),
        device("credit-1", "credit_collectible_exact", "debt-1"),
      ];
  return {
    account: {
      ...group(),
      customerNameVariants: ["زبون الحساب"],
      debtAccounts: [],
    },
    devices,
    nextDeviceCursor: cursor ? null : "next-dev",
    devicesComplete: Boolean(cursor),
  };
}
function settlementPlan(selectionMode: "selected" | "all_remaining") {
  return {
    customerKey: phoneKey,
    selectionMode,
    paymentMethod: "cash" as const,
    existingDebtId: null,
    maintenanceIds: ["ready-1"],
    allocations: [
      { maintenanceId: "ready-1", amountIqd: 100000, debtId: null },
    ],
    totalIqd: 100000,
    review,
  };
}
function debtPlan(selectionMode: "selected" | "all_remaining") {
  return {
    customerKey: phoneKey,
    selectionMode,
    paymentMethod: "cash" as const,
    allocations: [
      {
        target: "repair" as const,
        maintenanceId: "credit-1",
        debtId: "debt-1",
        amountIqd: 100000,
      },
    ],
    totalIqd: 100000,
    review,
  };
}

let root: Root | undefined;
let container: HTMLDivElement | undefined;
async function renderWorkspace(
  overrides: Partial<
    React.ComponentProps<typeof MaintenanceCustomerAccountWorkspace>
  > = {}
) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  const api = (await import("@/lib/trpc")).trpc.externalMaintenance
    .customerAccounts as any;
  await act(async () =>
    root?.render(
      React.createElement(MaintenanceCustomerAccountWorkspace, {
        api,
        canView: true,
        canSettle: true,
        canCollectDebt: true,
        onOpenDevice: vi.fn(),
        onInvalidateFinancialEffects: async () => undefined,
        onExportInvoice: async () => undefined,
        onPrintInvoice: async () => undefined,
        ...overrides,
      })
    )
  );
}
async function clickText(text: string) {
  const node = Array.from(document.querySelectorAll("button")).find(button =>
    button.textContent?.trim().startsWith(text)
  );
  if (!node) throw new Error(`Missing button ${text}`);
  await act(async () => node.click());
}
async function clickCheckbox(text: string) {
  const label = Array.from(document.querySelectorAll("label")).find(node =>
    node.textContent?.includes(text)
  );
  const node = label?.querySelector<HTMLInputElement>('input[type="checkbox"]');
  if (!node) throw new Error(`Missing checkbox ${text}`);
  await act(async () => node.click());
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  vi.clearAllMocks();
  window.sessionStorage.clear();
  state.readReceipt.mockReset();
  state.listInputs = [];
  state.getInputs = [];
  state.getById.mockReset();
  state.previewSettlement.mockImplementation(async (input: any) => ({
    previewRevision: revision,
    plan: settlementPlan(input.selectionMode),
  }));
  state.previewDebt.mockImplementation(async (input: any) => ({
    previewRevision: revision,
    plan: debtPlan(input.selectionMode),
  }));
  state.executeSettlement.mockResolvedValue({
    receiptId: "receipt-ready",
    alreadyApplied: false,
  });
  state.executeDebt.mockResolvedValue({
    receiptId: "receipt-debt",
    alreadyApplied: false,
  });
});
afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  vi.unstubAllGlobals();
});

describe("maintenance customer account workspace", () => {
  it("sends only the exact selected ready row to the server preview", async () => {
    await renderWorkspace();
    await clickText("زبون الحساب");
    await clickCheckbox("اختيار لتسوية الجهاز الجاهز");
    await clickText("مراجعة تسليم الجاهز");
    await clickText("معاينة من الخادم");
    expect(state.previewSettlement).toHaveBeenCalledWith(
      expect.objectContaining({
        selectionMode: "selected",
        maintenanceIds: ["ready-1"],
        paymentMethod: "cash",
      })
    );
    expect(state.previewSettlement.mock.calls[0][0]).not.toHaveProperty(
      "amountIqd"
    );
  });

  it("sends an empty selection for server-derived all remaining", async () => {
    await renderWorkspace();
    await clickText("زبون الحساب");
    await clickText("مراجعة كل الجاهز");
    await clickText("معاينة من الخادم");
    expect(state.previewSettlement).toHaveBeenCalledWith(
      expect.objectContaining({
        selectionMode: "all_remaining",
        maintenanceIds: [],
      })
    );
  });

  it.each(["settlement", "debt_payment"] as const)("checks a lost %s response only by reading its original reference", async operation => {
    const write = operation === "settlement" ? state.executeSettlement : state.executeDebt;
    write.mockRejectedValueOnce(Object.assign(new Error("network timeout"), { data: { code: "TIMEOUT" } }));
    const invalidate = vi.fn().mockResolvedValue(undefined);
    await renderWorkspace({ onInvalidateFinancialEffects: invalidate });
    await clickText("زبون الحساب");
    await clickCheckbox("اختيار لتسوية الجهاز الجاهز");
    await clickCheckbox("اختيار لتسديد دين هذا الجهاز");
    await clickText(operation === "settlement" ? "مراجعة تسليم الجاهز" : "مراجعة تحصيل الدَّين");
    await clickText("معاينة من الخادم");
    await clickText("تأكيد القبض نقداً");
    expect(write).toHaveBeenCalledTimes(1);
    const {requestId, previewRevision} = write.mock.calls[0][0];
    expect(container?.textContent).toContain(requestId);
    expect(container?.textContent).not.toContain("تعديل المعاينة");
    expect(container?.textContent).not.toContain("تأكيد القبض نقداً");
    expect(state.readReceipt).not.toHaveBeenCalled();
    await clickText("إغلاق مع حفظ المتابعة");
    expect(container?.textContent).toContain(requestId);
    await clickText("فتح متابعة الإيصال");
    state.readReceipt.mockResolvedValueOnce({data: {status: "unconfirmed"}})
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({data: {status: "applied", receiptId: "saved-receipt"}});
    for (let i = 1; i <= 3; i++) {
      await clickText("تحقق من نتيجة الإيصال");
      expect(state.readReceipt).toHaveBeenNthCalledWith(i, { operation, requestId, previewRevision });
      expect(write).toHaveBeenCalledTimes(1);
      expect(operation === "settlement" ? state.executeDebt : state.executeSettlement).not.toHaveBeenCalled();
      if (i < 3) {
        expect(invalidate).not.toHaveBeenCalled();
        expect(container?.textContent).toContain(requestId);
        expect(container?.textContent).not.toContain("تأكيد القبض نقداً");
      }
    }
    expect(invalidate).toHaveBeenCalledTimes(1);
    expect(container?.textContent).toContain("تمت استعادة");
    expect(container?.textContent).toContain("لم يشمل");
    expect(container?.textContent).not.toContain("تحقق من نتيجة الإيصال");
  });

  it("a known refusal requires a fresh preview, not a repeat or an uncertain receipt", async () => {
    state.executeSettlement.mockRejectedValueOnce({data: {code: "CONFLICT"}});
    await renderWorkspace();
    await clickText("زبون الحساب");
    await clickCheckbox("اختيار لتسوية الجهاز الجاهز");
    await clickText("مراجعة تسليم الجاهز");
    await clickText("معاينة من الخادم");
    await clickText("تأكيد القبض نقداً");
    expect(container?.textContent).toContain("رُفض الطلب");
    expect(container?.textContent).toContain("معاينة من الخادم");
    expect(container?.textContent).not.toContain("تأكيد القبض نقداً");
    expect(state.executeSettlement).toHaveBeenCalledTimes(1);
    expect(state.readReceipt).not.toHaveBeenCalled();
  });

  it("keeps ready and delivered-credit selections as separate receipt previews", async () => {
    await renderWorkspace();
    await clickText("زبون الحساب");
    await clickCheckbox("اختيار لتسوية الجهاز الجاهز");
    await clickCheckbox("اختيار لتسديد دين هذا الجهاز");
    expect(container?.textContent).toContain("إيصالاً مستقلاً لكل نوع");
    await clickText("مراجعة تحصيل الدَّين");
    await clickText("معاينة من الخادم");
    expect(state.previewDebt).toHaveBeenCalledWith(
      expect.objectContaining({
        targets: [{ target: "repair", maintenanceId: "credit-1" }],
      })
    );
  });

  it("does not expose collection controls without financial permissions", async () => {
    await renderWorkspace({ canSettle: false, canCollectDebt: false });
    await clickText("زبون الحساب");
    const collectionButtons = Array.from(
      document.querySelectorAll("button")
    ).filter(button => /تسديد|مراجعة تسليم|مراجعة تحصيل|مراجعة كل/.test(button.textContent || ""));
    expect(collectionButtons).toHaveLength(0);
    expect(state.previewSettlement).not.toHaveBeenCalled();
    expect(state.previewDebt).not.toHaveBeenCalled();
  });

  it("passes the opaque next device cursor rather than recomputing account totals from a page", async () => {
    await renderWorkspace();
    await clickText("زبون الحساب");
    expect(container?.textContent).toContain("300,000");
    await clickText("المزيد من الأجهزة");
    expect(state.getInputs.at(-1)).toEqual(
      expect.objectContaining({ deviceCursor: "next-dev", deviceLimit: 50 })
    );
    expect(container?.textContent).toContain("300,000");
  });

  it("keeps the main intake form closed when the grouped customer API is present", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () =>
      root?.render(React.createElement(ExternalMaintenanceTab))
    );
    expect(container.querySelector("[data-simple-intake]")).toBeNull();
    expect(container.textContent).toContain("استلام جهاز جديد");
    expect(container.textContent).toContain("حسابات الصيانة");
    expect(container.textContent).not.toContain("حسابات زبائن الصيانة");
  });

  it("opens a grouped device through the typed detail route without creating a receipt", async () => {
    state.getById.mockResolvedValue({
      id: "ready-1", customerName: "زبون تفاصيل صناعي", deviceModel: "جهاز تفاصيل صناعي",
      issueDescription: "عطل محفوظ من الخادم", receivedDate: "2026-10-31",
      expectedCompletionDate: null, customerPhone: "", deviceImei: null,
      notes: "ملاحظة تفاصيل محفوظة", cancellationReason: null,
      workflowTemplateSnapshot: null, chargeAmount: 15000, status: "received", paymentMethod: null,
    });
    container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
    await act(async () => root?.render(React.createElement(ExternalMaintenanceTab)));
    await clickText("زبون الحساب"); await clickText("التفاصيل");
    expect(state.getById).toHaveBeenCalledTimes(1);
    expect(state.getById).toHaveBeenCalledWith({ id: "ready-1" });
    expect(container.querySelector('[role="dialog"]')?.textContent).toContain("جهاز تفاصيل صناعي");
    expect(container.textContent).toContain("ملاحظة تفاصيل محفوظة");
    expect(state.executeSettlement).not.toHaveBeenCalled(); expect(state.executeDebt).not.toHaveBeenCalled();
  });

  it("shows a failed detail read without a stale dialog and resets loading for a retry", async () => {
    state.getById.mockRejectedValueOnce(new Error("سجل الصيانة غير موجود في متجرك"));
    container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
    await act(async () => root?.render(React.createElement(ExternalMaintenanceTab)));
    await clickText("زبون الحساب"); await clickText("التفاصيل");
    expect(state.error).toHaveBeenCalledWith("سجل الصيانة غير موجود في متجرك");
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    state.getById.mockRejectedValueOnce(new Error("تعذر القراءة الصناعية"));
    await clickText("التفاصيل"); expect(state.getById).toHaveBeenCalledTimes(2);
    expect(state.executeSettlement).not.toHaveBeenCalled(); expect(state.executeDebt).not.toHaveBeenCalled();
  });

  it("selects an already-paid device for a read-only invoice without creating a financial receipt", async () => {
    const invoice = vi.fn().mockResolvedValue(undefined);
    const base = (await import("@/lib/trpc")).trpc.externalMaintenance
      .customerAccounts as any;
    const paid = {
      ...device("cash-paid", "credit_collectible_exact"),
      financialState: "settled",
      originalPaymentMethod: "cash",
      confirmedRemainingIqd: 0,
    };
    const api = {
      ...base,
      get: {
        useQuery: () => ({
          data: { ...accountPage(), devices: [paid] },
          isLoading: false,
          refetch: vi.fn(),
        }),
      },
    };
    await renderWorkspace({ api, onExportInvoice: invoice });
    await clickText("زبون الحساب");
    await clickCheckbox("اختيار الجهاز للفاتورة");
    await clickText("تنزيل فاتورة مجمعة");
    expect(invoice).toHaveBeenCalledWith(phoneKey, {
      maintenanceIds: ["cash-paid"],
    });
    expect(state.executeSettlement).not.toHaveBeenCalled();
    expect(state.executeDebt).not.toHaveBeenCalled();
  });

  it("uses the full paid source field instead of cash-only settled totals after credit payments", async () => {
    const base = (await import("@/lib/trpc")).trpc.externalMaintenance
      .customerAccounts as any;
    const api = {
      ...base,
      list: {
        useQuery: () => ({
          data: {
            items: [
              {
                ...group(),
                totals: {
                  ...group().totals,
                  statementPaidIqd: 120_000,
                  statementRemainingIqd: 180_000,
                  settledIqd: 10_000,
                },
              },
            ],
            nextCursor: null,
            complete: true,
          },
          refetch: vi.fn(),
        }),
      },
    };
    await renderWorkspace({ api });
    expect(container?.textContent).toContain("120,000");
    expect(container?.textContent).toContain("180,000");
  });

  it("retains the UUID for native/internal errors but accepts typed known pre-write rejection", () => {
    expect(
      isMaintenanceCustomerUnknownWriteResult(new Error("حدث خطأ داخلي"))
    ).toBe(true);
    expect(
      isMaintenanceCustomerUnknownWriteResult(
        Object.assign(new Error("الفترة مقفلة"), { data: { code: "CONFLICT" } })
      )
    ).toBe(false);
    expect(
      isMaintenanceCustomerUnknownWriteResult(
        Object.assign(new Error("server failed"), {
          data: { code: "INTERNAL_SERVER_ERROR" },
        })
      )
    ).toBe(true);
  });
});
