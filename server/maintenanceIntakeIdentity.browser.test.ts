/* @vitest-environment jsdom */
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSimpleMaintenanceSnapshot } from "../shared/simpleMaintenance";

const state = vi.hoisted(() => ({
  permissions: {} as Record<string, boolean>,
  items: [] as any[],
  enabled: true,
  loading: false,
  fetching: false,
  error: false,
  searchError: false,
  locale: "en",
  workflow: vi.fn(),
  search: vi.fn(),
  receive: vi.fn(),
  update: vi.fn(),
  deliver: vi.fn(),
  create: vi.fn(),
  retry: vi.fn(),
  failure: vi.fn(),
  invalidate: vi.fn(),
  debtPicker: vi.fn(),
  markDirty: vi.fn(),
}));
const A = {
  id: "profile-a",
  publicCode: "CUST-000001-A",
  name: "Same Name",
  phone: "07000001234",
  note: "",
};
const B = { ...A, id: "profile-b", publicCode: "CUST-000002-B" };
vi.mock("@/hooks/usePermissions", () => ({
  usePermissions: () => ({
    permissions: state.permissions,
    canView: () => true,
  }),
}));
vi.mock("@/hooks/useBusinessSettings", () => ({
  useBusinessSettings: () => ({ settings: {} }),
}));
vi.mock("@/contexts/WorkspaceLocale", () => ({
  useWorkspaceLanguage: () => ({
    locale: state.locale,
    isRtl: state.locale !== "en",
    text: (ar: string, en: string) => (state.locale === "en" ? en : ar),
  }),
}));
vi.mock("sonner", () => ({
  toast: { error: state.failure, success: vi.fn(), warning: vi.fn() },
}));
vi.mock("@/hooks/useUnsavedChanges", () => ({
  useUnsavedChanges: () => ({
    isDirty: false,
    markDirty: state.markDirty,
    resetDirty: vi.fn(),
    confirmClose: (fn: () => void) => fn(),
  }),
}));
vi.mock("@/components/CustomerAutocomplete", () => ({
  CustomerAutocomplete: (props: any) =>
    React.createElement("input", {
      ...props,
      onChange: (event: any) => props.onChange(event.target.value),
    }),
}));
vi.mock("@/components/maintenance/MaintenanceCustomerAccountWorkspace", () => ({
  MaintenanceCustomerAccountWorkspace: () => null,
}));
vi.mock("@/utils/maintenanceCustomerInvoiceExports", () => ({
  collectMaintenanceCustomerInvoicePages: vi.fn(),
  exportMaintenanceCustomerInvoicePdf: vi.fn(),
  printMaintenanceCustomerInvoice: vi.fn(),
}));
vi.mock("@/components/debts/ExistingDebtAccountPicker", () => ({
  ExistingDebtAccountPicker: (props: any) => {
    state.debtPicker(props);
    return React.createElement(
      "p",
      { "data-legacy-debt-picker": true },
      "Legacy picker",
    );
  },
}));
vi.mock("@/components/ui/dialog", () => ({
  useDialogComposition: () => null,
  Dialog: ({ open, children }: any) =>
    open ? React.createElement("div", { role: "dialog" }, children) : null,
  DialogContent: ({
    children,
    "data-testid": testId,
    "data-customer-scope": scope,
  }: any) =>
    React.createElement(
      "div",
      { "data-testid": testId, "data-customer-scope": scope },
      children,
    ),
  DialogHeader: ({ children }: any) =>
    React.createElement("div", null, children),
  DialogTitle: ({ children }: any) => React.createElement("h2", null, children),
  DialogDescription: ({ children }: any) =>
    React.createElement("p", null, children),
}));
vi.mock("@/components/ui/alert-dialog", () => ({
  AlertDialog: ({ open, children }: any) =>
    open ? React.createElement("div", { role: "alertdialog" }, children) : null,
  AlertDialogContent: ({ children }: any) =>
    React.createElement("div", null, children),
  AlertDialogHeader: ({ children }: any) =>
    React.createElement("div", null, children),
  AlertDialogTitle: ({ children }: any) =>
    React.createElement("h2", null, children),
  AlertDialogDescription: ({ children }: any) =>
    React.createElement("p", null, children),
  AlertDialogFooter: ({ children }: any) =>
    React.createElement("div", null, children),
  AlertDialogCancel: ({ children, ...props }: any) =>
    React.createElement("button", props, children),
  AlertDialogAction: ({ children, ...props }: any) =>
    React.createElement("button", props, children),
}));
vi.mock("@/components/ui/select", () => ({
  Select: ({ value, onValueChange, children, disabled }: any) =>
    React.createElement(
      "select",
      { value, disabled, onChange: (e: any) => onValueChange(e.target.value) },
      children,
    ),
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: ({ children }: any) => children,
  SelectItem: ({ children, ...props }: any) =>
    React.createElement("option", props, children),
}));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    unified: {
      capabilities: { useQuery: () => ({ data: { enabled: false, write: false, visible: [] }, isError: false }) },
      search: { useQuery: (_input: unknown, options: { enabled: boolean }) => {
        if (options.enabled) throw new Error('Unexpected unified search with feature disabled');
        return { data: undefined, isFetching: false };
      } },
    },
    useUtils: () => ({
      customerDirectory: { invalidate: state.invalidate },
      externalMaintenance: { invalidate: state.invalidate },
      inventory: { invalidate: state.invalidate },
      debts: { invalidate: state.invalidate },
    }),
    customerDirectory: {
      workflowAvailability: {
        useQuery: (input: any, options: any) => {
          state.workflow(input, options);
          return {
            data: state.loading
              ? undefined
              : { enabled: state.enabled, required: true },
            isLoading: state.loading,
            isFetching: state.fetching,
            isError: state.error,
            refetch: state.retry,
          };
        },
      },
      search: {
        useQuery: (input: any, options: any) => {
          state.search(input, options);
          return {
            data: {
              items: input.query ? [A, B] : [],
              exactNameCount: 2,
              hasMore: false,
            },
            isLoading: false,
            isFetching: false,
            isError: state.searchError,
            refetch: state.retry,
          };
        },
      },
      exactPhone: {
        useQuery: () => ({
          data: { items: [], total: 0, hasMore: false },
          isLoading: false,
          isFetching: false,
          isError: false,
        }),
      },
      create: { useMutation: () => ({ mutateAsync: state.create }) },
      update: { useMutation: () => ({ mutateAsync: vi.fn() }) },
    },
    externalMaintenance: {
      financialHistory: { useQuery: () => ({ data: undefined, isLoading: false }) },
      customerPaymentHistory: { useQuery: () => ({ data: undefined, isLoading: false }) },
      servicePayment: { useMutation: () => ({ isPending: false, mutateAsync: async () => { throw Error("Unexpected payment in read fixture") } }) },
      recordTechnicianObligation: { useMutation: () => ({ isPending: false, mutateAsync: async () => { throw Error("Unexpected payment in read fixture") } }) },
      settleTechnician: { useMutation: () => ({ isPending: false, mutateAsync: async () => { throw Error("Unexpected payment in read fixture") } }) },
      reverseTechnicianPayment: { useMutation: () => ({ isPending: false, mutateAsync: async () => { throw Error("Unexpected payment in read fixture") } }) },
      returnUnrepairedDevice: { useMutation: () => ({ isPending: false, mutateAsync: async () => { throw Error("Unexpected payment in read fixture") } }) },
      getById: {
        useQuery: () => ({ data: undefined, isLoading: false, isError: false }),
      },
      list: {
        useQuery: () => ({
          data: {
            items: state.items,
            pagination: { total: state.items.length, page: 1, totalPages: 1 },
          },
          isLoading: false,
          isError: false,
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
        useMutation: () => ({ mutateAsync: state.receive, isPending: false }),
      },
      simpleUpdate: {
        useMutation: () => ({ mutateAsync: state.update, isPending: false }),
      },
      simpleStart: { useMutation: () => ({ mutateAsync: vi.fn() }) },
      simpleComplete: { useMutation: () => ({ mutateAsync: vi.fn() }) },
      simpleCancel: { useMutation: () => ({ mutateAsync: vi.fn() }) },
      deliver: { useMutation: () => ({ mutateAsync: state.deliver }) },
    },
  },
}));
import ExternalMaintenanceTab from "@/pages/ExternalMaintenanceTab";
let root: Root | undefined, host: HTMLDivElement | undefined;
const q = <T extends Element = HTMLElement>(selector: string) =>
  document.querySelector<T>(selector)!;
async function render(element = React.createElement(ExternalMaintenanceTab)) {
  if (!host) {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  }
  await act(async () => root!.render(element));
}
async function input(selector: string, value: string) {
  const node = q<HTMLInputElement>(selector);
  expect(node).toBeTruthy();
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(node, value);
    node.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function click(label: string) {
  const node = Array.from(
    document.querySelectorAll<HTMLButtonElement>("button"),
  ).find(
    (b) =>
      b.textContent?.trim() === label || b.getAttribute("aria-label") === label,
  );
  expect(node, label).toBeTruthy();
  await act(async () => node!.click());
}
async function fill() {
  await input("#simple-repair-customer", A.name);
  await input("#simple-repair-phone", A.phone);
  await input("#simple-repair-device", "Synthetic phone");
  await input("#simple-repair-issue", "Synthetic issue");
  await act(async () =>
    q<HTMLInputElement>('[name="privacyAcknowledged"]').click(),
  );
}
async function select(index = 1) {
  await input('[data-testid="pos-customer-search"]', "Same");
  await act(async () => {
    await new Promise((done) => setTimeout(done, 230));
  });
  await act(async () =>
    document
      .querySelectorAll<HTMLButtonElement>(
        '[data-testid="pos-customer-result"]',
      )
      [index].click(),
  );
}
async function submit() {
  await act(async () =>
    q("form").dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    ),
  );
}
function record(customerProfileId: string | null = null, status = "received") {
  return {
    id: "1fe393da-92df-4e0a-9985-03a0ff9722af",
    customerProfileId,
    customerName: A.name,
    customerPhone: A.phone,
    deviceModel: "Saved device",
    issueDescription: "Saved issue",
    receivedDate: "2026-12-01",
    status,
    chargeAmount: 50000,
    workflowTemplateSnapshot: JSON.stringify(
      createSimpleMaintenanceSnapshot({
        partSource: "none",
        quantity: 1,
        partCharge: 0,
        laborCharge: 50000,
        chargeAmount: 50000,
        actualPartCost: null,
        actualLaborCost: 0,
      }),
    ),
  };
}
beforeEach(() => {
  Object.assign(globalThis, { React, IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  Object.assign(state, {
    enabled: true,
    loading: false,
    fetching: false,
    error: false,
    searchError: false,
    locale: "en",
    items: [],
    permissions: {
      maintenanceView: true,
      maintenanceReceive: true,
      maintenanceDiagnose: true,
      maintenanceFinancialDelivery: true,
    },
  });
  state.receive.mockReset().mockResolvedValue({ success: true });
  state.update.mockReset().mockResolvedValue({ success: true });
  state.deliver.mockReset().mockResolvedValue({ success: true });
  state.invalidate.mockResolvedValue(undefined);
  state.create.mockReset().mockResolvedValue(B);
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
  localStorage.clear();
  sessionStorage.clear();
});

describe("maintenance intake identity (synthetic only)", () => {
  it("does not link matching snapshots or require a profile for unassigned intake", async () => {
    await render();
    await fill();
    expect(state.create).not.toHaveBeenCalled();
    expect(
      q('[data-testid="maintenance-intake-identity"]').textContent,
    ).toContain("No profile; never automatically attributed");
    await submit();
    expect(state.receive).toHaveBeenCalledTimes(1);
    expect(state.receive.mock.calls[0][0]).not.toHaveProperty(
      "customerProfileId",
    );
    expect(state.receive.mock.calls[0][0]).toMatchObject({
      customerName: A.name,
      customerPhone: A.phone,
      privacyAcknowledged: true,
    });
    expect(state.deliver).not.toHaveBeenCalled();
  });
  it("uses the explicitly chosen homonym ID and snapshots, never phone/name matching", async () => {
    await render();
    await fill();
    await select();
    expect(q('[data-testid="pos-selected-customer"]').textContent).toContain(
      B.publicCode,
    );
    expect(
      state.search.mock.calls.every(([input]) => input.scope === "maintenance"),
    ).toBe(true);
    expect(state.workflow).toHaveBeenCalledWith(
      { scope: "maintenance" },
      expect.objectContaining({ enabled: true }),
    );
    await submit();
    expect(state.receive.mock.calls[0][0]).toMatchObject({
      customerProfileId: B.id,
      customerName: B.name,
      customerPhone: B.phone,
    });
    expect(q('[data-testid="pos-selected-customer"]')).toBeNull();
    expect(q<HTMLInputElement>("#simple-repair-customer").value).toBe("");
  });
  it.each(["#simple-repair-customer", "#simple-repair-phone"])(
    "clears selection on %s editing and cannot reattach when edited back",
    async (selector) => {
      await render();
      await fill();
      await select();
      await input(selector, "Changed");
      await input(selector, selector.includes("customer") ? A.name : A.phone);
      expect(q('[data-testid="pos-selected-customer"]')).toBeNull();
      await submit();
      expect(state.receive.mock.calls[0][0]).not.toHaveProperty(
        "customerProfileId",
      );
    },
  );
  it("preserves the explicit selection and intake request on retry, then clears on close/reset", async () => {
    state.receive.mockRejectedValueOnce(new Error("Synthetic failure"));
    await render();
    await fill();
    await select();
    await submit();
    expect(q('[data-testid="pos-selected-customer"]').textContent).toContain(
      B.publicCode,
    );
    await submit();
    expect(state.receive.mock.calls[0][0]).toEqual(
      state.receive.mock.calls[1][0],
    );
    await fill();
    await select();
    await click("Close repair form");
    await click("Receive a device");
    expect(q('[data-testid="pos-selected-customer"]')).toBeNull();
  });
  it.each(["error", "loading", "fetching"] as const)(
    "keeps unassigned intake available during directory %s",
    async (flag) => {
      state[flag] = true;
      await render();
      await fill();
      expect(q('[data-testid="pos-customer-picker"]')).toBeNull();
      await submit();
      expect(state.receive).toHaveBeenCalledTimes(1);
      expect(state.receive.mock.calls[0][0]).not.toHaveProperty(
        "customerProfileId",
      );
    },
  );
  it.each(["error", "enabled"] as const)(
    "does not silently downgrade a selected draft when directory %s changes",
    async (flag) => {
      await render();
      await fill();
      await select();
      state[flag] = flag === "error";
      await render();
      await submit();
      expect(state.receive).not.toHaveBeenCalled();
      expect(
        q('[data-testid="maintenance-retained-customer"]').textContent,
      ).toContain(B.publicCode);
      await click("Continue without a profile");
      await submit();
      expect(state.receive.mock.calls[0][0]).not.toHaveProperty(
        "customerProfileId",
      );
    },
  );
  it("retains unassigned intake on search failure without creating or choosing a customer", async () => {
    state.searchError = true;
    await render();
    await fill();
    await input('[data-testid="pos-customer-search"]', "Same");
    await act(async () => {
      await new Promise((done) => setTimeout(done, 230));
    });
    expect(
      document.querySelectorAll('[data-testid="pos-customer-result"]'),
    ).toHaveLength(0);
    await submit();
    expect(state.receive.mock.calls[0][0]).not.toHaveProperty(
      "customerProfileId",
    );
    expect(state.create).not.toHaveBeenCalled();
  });
  it("links an unassigned active repair only by deliberate selection on update", async () => {
    state.items = [record()];
    await render();
    await fill();
    await select(0);
    await click("Edit");
    expect(q('[data-testid="pos-selected-customer"]')).toBeNull();
    await select();
    await submit();
    expect(state.update.mock.calls[0][0]).toMatchObject({
      id: state.items[0].id,
      customerProfileId: B.id,
      customerName: B.name,
      customerPhone: B.phone,
    });
    expect(state.receive).not.toHaveBeenCalled();
  });
  it("keeps an existing linked identity immutable and preserves historical snapshots on edit", async () => {
    state.items = [record(A.id)];
    await render();
    await fill();
    await select();
    await click("Edit");
    expect(q('[data-testid="pos-customer-picker"]')).toBeNull();
    expect(
      q('[data-testid="maintenance-intake-identity"]').textContent,
    ).toContain(A.id);
    await input("#simple-repair-customer", "Another person");
    await input("#simple-repair-phone", "07999999999");
    await input("#simple-repair-device", "Changed device");
    await submit();
    expect(state.update.mock.calls[0][0]).toMatchObject({
      customerName: A.name,
      customerPhone: A.phone,
      deviceModel: "Changed device",
    });
    expect(state.update.mock.calls[0][0]).not.toHaveProperty(
      "customerProfileId",
    );
  });
  it("does not expose new linking to diagnose-only staff or edit delivered repairs", async () => {
    state.permissions.maintenanceReceive = false;
    state.items = [
      record(),
      {
        ...record(null, "delivered"),
        id: "2fe393da-92df-4e0a-9985-03a0ff9722af",
      },
    ];
    await render();
    expect(
      Array.from(document.querySelectorAll("button")).filter(
        (b) => b.textContent?.trim() === "Edit",
      ),
    ).toHaveLength(2);
    await click("Edit");
    expect(q('[data-testid="pos-customer-picker"]')).toBeNull();
    expect(
      state.workflow.mock.calls.every(([, options]) => !options.enabled),
    ).toBe(true);
    await submit();
    expect(state.update.mock.calls[0][0]).not.toHaveProperty(
      "customerProfileId",
    );
  });
  it("sends linked credit delivery to server profile handling without a legacy phone debt picker", async () => {
    state.items = [record(B.id, "completed")];
    await render();
    await click("Deliver & settle");
    const node = q<HTMLSelectElement>('[role="alertdialog"] select');
    await act(async () => {
      node.value = "credit";
      node.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(q("[data-legacy-debt-picker]")).toBeNull();
    expect(state.debtPicker).not.toHaveBeenCalled();
    expect(q('[role="alertdialog"]').textContent).toContain(B.id);
    await click("Confirm delivery");
    expect(state.deliver).toHaveBeenCalledWith({
      id: state.items[0].id,
      paymentMethod: "credit",
    });
    expect(state.deliver.mock.calls[0][0]).not.toHaveProperty("existingDebtId");
  });
  it("preserves legacy debt selection UI for an unassigned credit delivery", async () => {
    state.items = [record(null, "completed")];
    await render();
    await click("Deliver & settle");
    const node = q<HTMLSelectElement>('[role="alertdialog"] select');
    await act(async () => {
      node.value = "credit";
      node.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(q("[data-legacy-debt-picker]")).toBeTruthy();
  });
  it.each([
    ["en", "No profile; never automatically attributed", "ltr"],
    ["ar", "بدون ملف، لا تُنسب تلقائياً للزبون", "rtl"],
    ["ckb", "بێ پەڕگە", "rtl"],
  ])(
    "shows explicit optional identity guidance in %s",
    async (locale, copy, direction) => {
      state.locale = locale;
      await render();
      expect(
        q('[data-testid="maintenance-intake-identity"]').getAttribute("dir"),
      ).toBe(direction);
      expect(
        q('[data-testid="maintenance-intake-identity"]').textContent,
      ).toContain(copy);
    },
  );
  it("rejects a late picker callback from a cleared intake generation", async () => {
    // Actual picker results are discarded when snapshots change, even if the user edits back.
    await render();
    await fill();
    await input('[data-testid="pos-customer-search"]', "Same");
    await act(async () => {
      await new Promise((done) => setTimeout(done, 230));
    });
    const old = q<HTMLButtonElement>('[data-testid="pos-customer-result"]');
    await input("#simple-repair-phone", "Different");
    await input("#simple-repair-phone", A.phone);
    await act(async () => old.click());
    await submit();
    expect(state.receive.mock.calls[0][0]).not.toHaveProperty(
      "customerProfileId",
    );
  });
  it("uses explicit ID indicators without looking up snapshots as customer identity", async () => {
    state.items = [record(B.id)];
    await render();
    await click("Details / receipt");
    expect(
      q('[role="dialog"] [data-maintenance-customer-identity="linked"]')
        .textContent,
    ).toContain(B.id);
    expect(state.search.mock.calls.every(([input]) => input.query === "")).toBe(
      true,
    );
  });
  it("creates through maintenance scope only after explicit confirmation, then links the returned ID", async () => {
    await render();
    await fill();
    await click("Add new customer");
    const panel = q('[data-testid="pos-customer-create-review"]');
    const name = panel.querySelector<HTMLInputElement>(
      'input:not([type="checkbox"])',
    )!;
    await input(`[id="${name.id}"]`, B.name);
    expect(state.create).not.toHaveBeenCalled();
    await submit();
    expect(state.receive).not.toHaveBeenCalled();
    await click("Save and select customer");
    expect(state.create).toHaveBeenCalledTimes(1);
    expect(state.create.mock.calls[0][0]).toMatchObject({
      name: B.name,
      scope: "maintenance",
    });
    expect(q('[data-testid="pos-selected-customer"]').textContent).toContain(
      B.publicCode,
    );
    await submit();
    expect(state.receive.mock.calls[0][0]).toMatchObject({
      customerProfileId: B.id,
      customerName: B.name,
      customerPhone: B.phone,
    });
  });
  it("never attaches a late create response to a new intake after closing the prior draft", async () => {
    let resolve!: (profile: typeof B) => void;
    state.create.mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    await render();
    await fill();
    await click("Add new customer");
    const name = q(
      '[data-testid="pos-customer-create-review"]',
    ).querySelector<HTMLInputElement>('input:not([type="checkbox"])')!;
    await input(`[id="${name.id}"]`, B.name);
    await click("Save and select customer");
    await click("Close repair form");
    await click("Receive a device");
    await fill();
    await act(async () => resolve(B));
    expect(q('[data-testid="pos-selected-customer"]')).toBeNull();
    await submit();
    expect(state.receive.mock.calls[0][0]).not.toHaveProperty(
      "customerProfileId",
    );
  });
  it("blocks linking on update if receive authority is revoked after selection", async () => {
    state.items = [record()];
    await render();
    await click("Edit");
    await select();
    state.permissions.maintenanceReceive = false;
    await render();
    await submit();
    expect(state.update).not.toHaveBeenCalled();
    await click("Continue without a profile");
    await submit();
    expect(state.update.mock.calls[0][0]).not.toHaveProperty(
      "customerProfileId",
    );
  });
  async function credit() {
    await click("Deliver & settle");
    await payment("credit");
  }
  async function payment(value: string) {
    const node = q<HTMLSelectElement>('[role="alertdialog"] select');
    await act(async () => {
      node.value = value;
      node.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }
  async function selectCredit(index = 1) {
    await input(
      '[data-testid="maintenance-credit-identity"] [data-testid="pos-customer-search"]',
      "Same",
    );
    await act(async () => {
      await new Promise((done) => setTimeout(done, 230));
    });
    await act(async () =>
      document
        .querySelectorAll<HTMLButtonElement>(
          '[data-testid="maintenance-credit-identity"] [data-testid="pos-customer-result"]',
        )
        [index].click(),
    );
  }
  it("optionally links an unassigned completed repair only by explicit credit-delivery selection", async () => {
    state.items = [record(null, "completed")];
    await render();
    await credit();
    expect(
      q('[data-testid="maintenance-credit-identity"]').textContent,
    ).toContain("No profile");
    expect(state.deliver).not.toHaveBeenCalled();
    await selectCredit();
    expect(q("[data-legacy-debt-picker]")).toBeNull();
    await click("Confirm delivery");
    expect(state.deliver).toHaveBeenCalledWith({
      id: state.items[0].id,
      paymentMethod: "credit",
      customerProfileId: B.id,
    });
    expect(state.deliver.mock.calls[0][0]).not.toHaveProperty("existingDebtId");
    expect(state.update).not.toHaveBeenCalled();
    expect(state.create).not.toHaveBeenCalled();
  });
  it("mutually excludes an explicit delivery profile and a legacy debt account", async () => {
    state.items = [record(null, "completed")];
    await render();
    await credit();
    await act(async () =>
      state.debtPicker.mock.calls.at(-1)![0].onChange("legacy-account"),
    );
    await selectCredit();
    await click("Continue without a profile");
    await act(async () =>
      state.debtPicker.mock.calls.at(-1)![0].onChange("legacy-account-2"),
    );
    await click("Confirm delivery");
    expect(state.deliver).toHaveBeenCalledWith({
      id: state.items[0].id,
      paymentMethod: "credit",
      existingDebtId: "legacy-account-2",
    });
    expect(state.deliver.mock.calls[0][0]).not.toHaveProperty(
      "customerProfileId",
    );
  });
  it("resets a selected credit identity when switching payment methods or opening another delivery", async () => {
    state.items = [record(null, "completed")];
    await render();
    await credit();
    await selectCredit();
    await payment("cash");
    await payment("credit");
    expect(
      q(
        '[data-testid="maintenance-credit-identity"] [data-testid="pos-selected-customer"]',
      ),
    ).toBeNull();
    await selectCredit(0);
    await click("Deliver & settle");
    await payment("credit");
    expect(
      q(
        '[data-testid="maintenance-credit-identity"] [data-testid="pos-selected-customer"]',
      ),
    ).toBeNull();
    await click("Confirm delivery");
    expect(state.deliver.mock.calls[0][0]).not.toHaveProperty(
      "customerProfileId",
    );
  });
  it.each(["error", "loading"] as const)(
    "leaves the legacy credit path available during directory %s",
    async (flag) => {
      state[flag] = true;
      state.items = [record(null, "completed")];
      await render();
      await credit();
      expect(q('[data-testid="maintenance-credit-identity"]')).toBeNull();
      expect(q("[data-legacy-debt-picker]")).toBeTruthy();
      await click("Confirm delivery");
      expect(state.deliver.mock.calls[0][0]).not.toHaveProperty(
        "customerProfileId",
      );
    },
  );
  it("does not permit new delivery linkage without maintenance receive authority", async () => {
    state.permissions.maintenanceReceive = false;
    state.items = [record(null, "completed")];
    await render();
    await credit();
    expect(q('[data-testid="maintenance-credit-identity"]')).toBeNull();
    expect(q("[data-legacy-debt-picker]")).toBeTruthy();
    await click("Confirm delivery");
    expect(state.deliver.mock.calls[0][0]).not.toHaveProperty(
      "customerProfileId",
    );
  });
  it("retains a selected credit identity on directory failure and never silently sends legacy credit", async () => {
    state.items = [record(null, "completed")];
    await render();
    await credit();
    await selectCredit();
    state.error = true;
    await render();
    await click("Confirm delivery");
    expect(state.deliver).not.toHaveBeenCalled();
    expect(
      q('[data-testid="maintenance-credit-identity"]').textContent,
    ).toContain(B.publicCode);
    await click("Continue without a profile");
    await click("Confirm delivery");
    expect(state.deliver.mock.calls[0][0]).not.toHaveProperty(
      "customerProfileId",
    );
  });
  it("retains selection after failed delivery but locks choices and duplicate confirms while pending", async () => {
    let reject!: (error: Error) => void;
    state.deliver.mockImplementationOnce(
      () =>
        new Promise((_done, fail) => {
          reject = fail;
        }),
    );
    state.items = [record(null, "completed")];
    await render();
    await credit();
    await selectCredit();
    await click("Confirm delivery");
    await click("Applying…");
    await click("Continue without a profile");
    expect(state.deliver).toHaveBeenCalledTimes(1);
    expect(
      q(
        '[data-testid="maintenance-credit-identity"] [data-testid="pos-selected-customer"]',
      ).textContent,
    ).toContain(B.publicCode);
    await act(async () => reject(new Error("Synthetic credit rejection")));
    await click("Confirm delivery");
    expect(state.deliver.mock.calls[1][0]).toEqual(
      state.deliver.mock.calls[0][0],
    );
  });
  it("discards stale credit picker rows across payment reset even when returning to credit", async () => {
    state.items = [record(null, "completed")];
    await render();
    await credit();
    await input(
      '[data-testid="maintenance-credit-identity"] [data-testid="pos-customer-search"]',
      "Same",
    );
    await act(async () => {
      await new Promise((done) => setTimeout(done, 230));
    });
    const old = q<HTMLButtonElement>(
      '[data-testid="maintenance-credit-identity"] [data-testid="pos-customer-result"]',
    );
    await payment("cash");
    await payment("credit");
    await act(async () => old.click());
    await click("Confirm delivery");
    expect(state.deliver.mock.calls[0][0]).not.toHaveProperty(
      "customerProfileId",
    );
  });
});
