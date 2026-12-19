/* @vitest-environment jsdom */
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const state = vi.hoisted(() => ({
  language: "ar" as "ar" | "en",
  previewPending: false,
  preview: vi.fn(),
  execute: vi.fn(),
  invoice: vi.fn(),
  onOpenChange: undefined as undefined | ((open: boolean) => void),
}));
vi.mock("@/contexts/WorkspaceLocale", () => ({
  useWorkspaceLanguage: () => ({
    language: state.language,
    isRtl: state.language === "ar",
    setLanguage: vi.fn(),
    text: (ar: string, en: string) => (state.language === "ar" ? ar : en),
  }),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/components/ui/button", () => ({
  Button: ({ children, variant: _variant, ...props }: any) =>
    React.createElement("button", props, children),
}));
vi.mock("@/components/ui/input", () => ({
  Input: (props: any) => React.createElement("input", props),
}));
vi.mock("@/components/ui/label", () => ({
  Label: (props: any) => React.createElement("label", props),
}));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, onOpenChange, children }: any) => {
    state.onOpenChange = onOpenChange;
    return open
      ? React.createElement("div", { role: "dialog" }, children)
      : null;
  },
  DialogContent: ({
    showCloseButton: _showCloseButton,
    onEscapeKeyDown: _onEscapeKeyDown,
    onPointerDownOutside: _onPointerDownOutside,
    ...props
  }: any) => React.createElement("div", props),
  DialogHeader: (props: any) => React.createElement("header", props),
  DialogTitle: (props: any) => React.createElement("h2", props),
  DialogDescription: (props: any) => React.createElement("p", props),
}));
vi.mock("@/components/ui/select", () => ({
  Select: ({ value, onValueChange, disabled, children }: any) =>
    React.createElement(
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
  SelectItem: ({ children, value }: any) =>
    React.createElement("option", { value }, children),
}));
import { MaintenanceCustomerAccountWorkspace } from "@/components/maintenance/MaintenanceCustomerAccountWorkspace";

// Synthetic fixtures are confined to this test; product components use their original server APIs.
const customerKey = {
  kind: "phone" as const,
  normalizedPhone: "9647700000000",
};
const review = { required: false, reasons: [] };
const account = {
  customerKey,
  displayName: "Test account",
  displayPhone: "07700000000",
  review,
  capabilities: {
    canView: true,
    canViewLinkedDebt: true,
    canSettleReady: true,
    canCollectDeliveredCredit: true,
    canReadInvoice: true,
  },
  projectionRevision: "a".repeat(64),
  totals: {
    deviceCount: 3,
    readyToSettleDeviceCount: 1,
    deliveredCreditDeviceCount: 1,
    serviceTotalIqd: 80000,
    statementPaidIqd: 10000,
    statementRemainingIqd: null,
  },
};
const devices = [
  {
    maintenanceId: "ready",
    deviceModel: "Device ready",
    status: "completed",
    financialState: "ready_to_settle",
    originalPaymentMethod: null,
    chargeAmountIqd: 40000,
    deliveryDueIqd: 40000,
    confirmedRemainingIqd: null,
    review,
  },
  {
    maintenanceId: "debt",
    deviceModel: "Device debt",
    status: "delivered",
    financialState: "credit_account_aggregate_only",
    originalPaymentMethod: "credit",
    linkedDebtId: "aggregate-debt",
    chargeAmountIqd: 30000,
    deliveryDueIqd: null,
    confirmedRemainingIqd: null,
    review,
  },
  {
    maintenanceId: "paid",
    deviceModel: "Device paid",
    status: "delivered",
    financialState: "settled",
    originalPaymentMethod: "cash",
    chargeAmountIqd: 10000,
    deliveryDueIqd: null,
    confirmedRemainingIqd: 0,
    review,
  },
];
const api: any = {
  list: {
    useQuery: () => ({
      data: { items: [account], nextCursor: null, complete: true },
      refetch: vi.fn(),
    }),
  },
  get: {
    useQuery: () => ({
      data: { account, devices, devicesComplete: true, nextDeviceCursor: null },
      refetch: vi.fn(),
    }),
  },
  receiptStatus: { useQuery: () => ({ refetch: vi.fn() }) },
  previewSettlement: {
    useMutation: () => ({
      isPending: state.previewPending,
      mutateAsync: state.preview,
    }),
  },
  previewDebtPayment: {
    useMutation: () => ({
      isPending: state.previewPending,
      mutateAsync: state.preview,
    }),
  },
  executeSettlement: { useMutation: () => ({ mutateAsync: state.execute }) },
  executeDebtPayment: { useMutation: () => ({ mutateAsync: state.execute }) },
};
let root: Root;
let container: HTMLDivElement;
const props = {
  api,
  canView: true,
  canSettle: true,
  canCollectDebt: true,
  onOpenDevice: vi.fn(),
  onInvalidateFinancialEffects: async () => undefined,
  onExportInvoice: state.invoice,
  onPrintInvoice: state.invoice,
};
async function render() {
  await act(async () =>
    root.render(React.createElement(MaintenanceCustomerAccountWorkspace, props))
  );
}
async function click(text: string) {
  const button = Array.from(container.querySelectorAll("button")).find(node =>
    node.textContent?.trim().startsWith(text)
  );
  if (!button) throw new Error(`Missing button: ${text}`);
  await act(async () => button.click());
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  state.language = "ar";
  state.previewPending = false;
  vi.clearAllMocks();
  state.preview.mockResolvedValue({
    previewRevision: "a".repeat(64),
    plan: {
      customerKey,
      selectionMode: "all_remaining",
      paymentMethod: "cash",
      maintenanceIds: ["ready"],
      allocations: [],
      totalIqd: 40000,
      review,
    },
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("Pearl maintenance presentation", () => {
  it("renders device task and financial actions as siblings, with distinct repair and money labels", async () => {
    await render();
    await click("Test account");
    expect(
      container.querySelector(".pearl-account-task > .pearl-account-devices")
    ).not.toBeNull();
    expect(
      container.querySelector(
        ".pearl-account-task > aside.pearl-account-actions"
      )
    ).not.toBeNull();
    const rows = container.querySelectorAll(".pearl-device-row");
    expect(rows).toHaveLength(3);
    expect(
      rows[0].querySelector('[data-status="completed"]')?.textContent
    ).toContain("الإصلاح");
    expect(
      rows[0].querySelector('[data-financial-state="ready_to_settle"]')
        ?.textContent
    ).toContain("المال");
    expect(
      rows[1].querySelector(".pearl-financial-choice")?.textContent
    ).toContain("ليس مبلغاً خاصاً بالجهاز");
    expect(rows[2].querySelector(".pearl-invoice-choice")).not.toBeNull();
    expect(rows[2].querySelector(".pearl-financial-choice")).toBeNull();
    expect(
      container.querySelector("[data-account-totals]")?.textContent
    ).toContain("يحتاج مراجعة");
  });
  it("invoice selection never previews or executes a settlement", async () => {
    await render();
    await click("Test account");
    const input = container.querySelectorAll<HTMLInputElement>(
      ".pearl-invoice-choice input"
    )[2];
    await act(async () => input.click());
    await click("تنزيل فاتورة مجمعة");
    expect(state.invoice).toHaveBeenCalledWith(customerKey, {
      maintenanceIds: ["paid"],
    });
    expect(state.preview).not.toHaveBeenCalled();
    expect(state.execute).not.toHaveBeenCalled();
    expect(
      container.querySelector('.pearl-device-row[data-invoice-selected="true"]')
        ?.textContent
    ).toContain("Device paid");
  });
  it("presents English account task and LTR receipt without forcing RTL", async () => {
    state.language = "en";
    await render();
    await click("Test account");
    expect(container.textContent).toContain("Repair total");
    expect(container.textContent).toContain("Select for invoice");
    expect(container.textContent).toContain("Account balance only");
    await click("Review all ready devices");
    expect(
      container.querySelector(".pearl-receipt-dialog")?.getAttribute("dir")
    ).toBe("ltr");
    expect(container.textContent).toContain("All remaining — server-derived");
    expect(container.textContent).toContain(
      "delivered-device debts are not included"
    );
  });
  it("freezes payment method, cancellation and dialog close while preview is pending", async () => {
    await render();
    await click("Test account");
    await click("مراجعة كل الجاهز");
    state.previewPending = true;
    await render();
    expect(container.querySelector<HTMLSelectElement>("select")?.disabled).toBe(
      true
    );
    expect(
      container
        .querySelector(".pearl-receipt-dialog")
        ?.getAttribute("aria-busy")
    ).toBe("true");
    const cancel = Array.from(
      container.querySelectorAll<HTMLButtonElement>("button")
    ).find(node => node.textContent === "إلغاء");
    expect(cancel?.disabled).toBe(true);
    await act(async () => state.onOpenChange?.(false));
    expect(container.querySelector('[role="dialog"]')).not.toBeNull();
  });
  it("keeps original locks, idempotent plans, spare-part filter and privacy contracts in source", () => {
    const page = readFileSync(
      resolve("client/src/pages/ExternalMaintenanceTab.tsx"),
      "utf8"
    );
    const accountSource = readFileSync(
      resolve(
        "client/src/components/maintenance/MaintenanceCustomerAccountWorkspace.tsx"
      ),
      "utf8"
    );
    const form = readFileSync(
      resolve("client/src/components/maintenance/SimpleMaintenanceForm.tsx"),
      "utf8"
    );
    for (const marker of [
      'part.productType === "spare_part"',
      "submitLock.current = true",
      "actionLock.current = true",
      "clientRequestId: requestId",
      "generateSimpleMaintenanceReceipt(",
    ])
      expect(page).toContain(marker);
    for (const marker of [
      "requestId: preview.requestId",
      "previewRevision: preview.previewRevision",
      "plan: preview.plan",
      "isMaintenanceCustomerUnknownWriteResult(error)",
      "submittedRef.current === preview.requestId",
      "await receiptStatus.refetch()",
      "!busy && !busyRef.current",
    ])
      expect(accountSource).toContain(marker);
    expect(form).toContain('name="privacyAcknowledged"');
    expect(form).toContain("لم يطلب أو يخزن رمز القفل أو كلمة مرور الحساب");
    const css = readFileSync(
      resolve("client/src/styles/pearl-06-maintenance.css"),
      "utf8"
    );
    expect(css).toContain("env(safe-area-inset-bottom)");
    expect(css).toContain("border-inline-start");
    expect(css).toContain("prefers-reduced-motion");
    expect(css).not.toMatch(/#(?:8e451c|f97316|fb923c)/i);
  });
});
