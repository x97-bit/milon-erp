/* @vitest-environment jsdom */
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  items: [] as any[],
  pending: {} as Record<string, { promise: Promise<any>; resolve: (value?: any) => void; reject: (error: Error) => void }>,
  calls: {} as Record<string, any[]>,
  success: vi.fn(), error: vi.fn(), refetch: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { success: fixture.success, error: fixture.error, warning: vi.fn() } }));
vi.mock("@/lib/trpc", () => {
  const query = (name: string) => ({
    data: name === "list" ? { items: fixture.items, pagination: { total: fixture.items.length, totalPages: 1 } }
      : name === "queueSummary" ? {} : name === "profitStats" ? { completed: {}, delivered: {}, totalProfit: 0 } : [],
    isLoading: false, isError: false, error: null, refetch: fixture.refetch,
  });
  const endpoint = (name: string) => ({
    useQuery: () => query(name),
    useMutation: (options: any = {}) => {
      const [isPending, setPending] = React.useState(false);
      const mutate = (payload: any) => {
        fixture.calls[name] ||= [];
        fixture.calls[name].push(payload);
        setPending(true);
        const promise = fixture.pending[name]?.promise || Promise.resolve({ count: 2 });
        void promise.then(
          value => options.onSuccess?.(value, payload),
          error => options.onError?.(error)
        ).finally(() => { setPending(false); options.onSettled?.(); });
      };
      return { isPending, mutate, mutateAsync: async (payload: any) => { mutate(payload); await fixture.pending[name]?.promise; } };
    },
  });
  const router = new Proxy({}, { get: (_, name) => endpoint(String(name)) });
  return { trpc: { externalMaintenance: router, maintenance: router, maintenanceEngagement: router, useUtils: () => ({}) } };
});
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ isAdmin: true, permissions: {
  maintenanceDiagnose: true, maintenancePrice: true, maintenanceParts: true, maintenanceComplete: true,
  maintenanceFinancialDelivery: true, maintenanceCancel: true, maintenanceManage: true,
} }) }));
vi.mock("@/hooks/useBusinessSettings", () => ({ useBusinessSettings: () => ({ settings: {} }) }));
vi.mock("@/lib/scanSounds", () => ({ playPageFlipOpenSound: vi.fn(), playPageFlipCloseSound: vi.fn() }));
vi.mock("@/utils/maintenanceInvoiceTemplates", () => ({
  generateIntakeReceipt: vi.fn(), generateGroupedIntakeReceipt: vi.fn(), generateDeliveryReceipt: vi.fn(),
  generateGroupedDeliveryReceipt: vi.fn(), generateInternalInvoice: vi.fn(),
}));
vi.mock("@/components/maintenance/MaintenanceSlaPanel", () => ({ MaintenanceSlaPanel: () => null }));
vi.mock("@/components/maintenance/MaintenanceWorkTimer", () => ({ MaintenanceWorkTimer: () => null }));
vi.mock("@/components/maintenance/MaintenanceDiagnosisEstimatePanel", () => ({ MaintenanceDiagnosisEstimatePanel: () => null }));
vi.mock("@/components/maintenance/MaintenancePartsQaPanel", () => ({ MaintenancePartsQaPanel: () => null }));
vi.mock("@/components/maintenance/MaintenanceEngagementPanel", () => ({ MaintenanceEngagementPanel: () => null }));
vi.mock("@/components/CustomerAutocomplete", () => ({ CustomerAutocomplete: (props: any) => React.createElement("input", { id: props.id, value: props.value, onChange: (e: any) => props.onChange(e.target.value) }) }));

import LegacyExternalMaintenanceTab from "@/pages/LegacyExternalMaintenanceTab";
import { WorkspaceLocaleProvider } from "@/contexts/WorkspaceLocale";

let root: Root | undefined;
let container: HTMLDivElement | undefined;
const device = (id: string, status = "completed") => ({
  id, customerName: "زبون صناعي", customerPhone: "07000000000", receivedDate: "2026-11-20",
  deviceModel: `Synthetic-${id}`, deviceColor: "", deviceImei: "123456789012345", issueDescription: "Synthetic issue",
  status, chargeAmount: 0, partsCost: 0, laborCost: 0,
});
function defer(name: string) {
  let resolve!: (value?: any) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<any>((yes, no) => { resolve = yes; reject = no; });
  return fixture.pending[name] = { promise, resolve, reject };
}
async function mount(items: any[]) {
  fixture.items = items;
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
  await act(async () => root!.render(React.createElement(WorkspaceLocaleProvider, null, React.createElement(LegacyExternalMaintenanceTab))));
  const group = document.querySelector('[role="button"][aria-expanded]') as HTMLElement;
  await act(async () => group.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
  expect(group.getAttribute("aria-expanded")).toBe("true");
}
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === label)!;
async function clickLabel(label: string) { await act(async () => button(label).click()); }
async function change(id: string, value: string) {
  const input = document.getElementById(id) as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true })); input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => undefined;
  Element.prototype.releasePointerCapture ??= () => undefined;
  fixture.calls = {}; fixture.pending = {}; vi.clearAllMocks();
});
afterEach(async () => {
  await act(async () => root?.unmount()); container?.remove(); root = undefined; container = undefined;
  localStorage.clear(); vi.unstubAllGlobals();
});

describe("Workspace v8 legacy maintenance presentation interactions", () => {
  it.each([false, true])("awaits delivery, retains payment and target on rejection, and preserves payload (group=%s)", async grouped => {
    const name = grouped ? "deliverAll" : "deliver";
    const request = defer(name);
    await mount(grouped ? [device("one"), device("two")] : [device("one")]);
    if (grouped) await clickLabel("تسليم الكل");
    else await act(async () => (document.querySelector('[aria-label="تسليم للزبون"]') as HTMLButtonElement).click());
    await clickLabel("بطاقة");
    const confirm = button("تأكيد التسليم");
    await act(async () => { confirm.click(); confirm.click(); });
    expect(fixture.calls[name]).toEqual([grouped ? { ids: ["one", "two"], paymentMethod: "card" } : { id: "one", paymentMethod: "card" }]);
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
    expect(button("جارٍ التسليم…").disabled).toBe(true);
    expect(button("بطاقة").disabled).toBe(true);
    await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
    await act(async () => request.reject(new Error("رفض صناعي للتسليم")));
    expect(document.querySelector('[role="alert"]')?.textContent).toBe("رفض صناعي للتسليم");
    expect(button("بطاقة").getAttribute("aria-pressed")).toBe("true");
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(grouped ? "زبون صناعي" : "Synthetic-one");
    expect(fixture.success).not.toHaveBeenCalled();
    const success = defer(name);
    await clickLabel("تأكيد التسليم");
    await act(async () => success.resolve({ count: 2 }));
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(fixture.success).toHaveBeenCalledTimes(1);
  });

  it("keeps completion fields and identity after rejection and blocks duplicate completion", async () => {
    const request = defer("complete");
    await mount([device("work", "in_progress")]);
    await act(async () => (document.querySelector('[aria-label="إكمال الصيانة"]') as HTMLButtonElement).click());
    await change("legacy-complete-labor", "1000"); await change("legacy-complete-charge", "5000");
    const confirm = button("إكمال الصيانة");
    await act(async () => { confirm.click(); confirm.click(); });
    expect(fixture.calls.complete).toHaveLength(1);
    expect(fixture.calls.complete[0]).toMatchObject({ id: "work", laborCost: 1000, chargeAmount: 5000, parts: [] });
    expect((document.getElementById("legacy-complete-labor")!.closest("fieldset") as HTMLFieldSetElement).disabled).toBe(true);
    await act(async () => request.reject(new Error("رفض صناعي للإكمال")));
    expect(document.querySelector('[role="alert"]')?.textContent).toBe("رفض صناعي للإكمال");
    expect((document.getElementById("legacy-complete-labor") as HTMLInputElement).value).toBe("1000");
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
    expect(fixture.success).not.toHaveBeenCalled();
  });

  it("routes edit cancellation through the existing draft guard, keeps the draft when dismissal is rejected and restores focus", async () => {
    await mount([device("edit", "received")]);
    const trigger = document.querySelector('[aria-label="تعديل"]') as HTMLButtonElement;
    await act(async () => { trigger.focus(); trigger.click(); });
    await change("legacy-edit-phone", "07000000001");
    await clickLabel("إلغاء");
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain("تجاهل التغييرات؟");
    await clickLabel("متابعة التعديل");
    expect((document.getElementById("legacy-edit-phone") as HTMLInputElement).value).toBe("07000000001");
    expect(fixture.calls.update).toBeUndefined();
    await clickLabel("إلغاء"); await clickLabel("تجاهل والإغلاق");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("keeps mobile grouped fallback when table preference is selected and shows recorded zero amounts", async () => {
    await mount([device("zero")]);
    await act(async () => (document.querySelector('[aria-label="عرض جدولي"]') as HTMLButtonElement).click());
    expect(document.querySelector('[data-legacy-grouped-list]')?.className).toContain("sm:hidden");
    expect(document.querySelector('[data-legacy-grouped-list]')?.textContent).toContain("0 IQD");
    expect(document.querySelector("table")?.textContent).toContain("0 IQD");
  });

  it("uses the existing English locale for changed labels, retains field order and sets dialog direction", async () => {
    localStorage.setItem("milon-workspace-locale", "en");
    await mount([device("locale", "received")]);
    expect(document.querySelector('[data-milon-page="LegacyExternalMaintenanceTab"]')?.getAttribute("dir")).toBe("ltr");
    expect(document.body.textContent).toContain("Previous repair requests");
    await act(async () => (document.querySelector('[aria-label="Edit"]') as HTMLButtonElement).click());
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.getAttribute("dir")).toBe("ltr");
    expect(dialog.querySelector('label[for="legacy-edit-phone"]')?.textContent).toBe("Phone number");
    expect([...dialog.querySelectorAll("input, textarea, [role=combobox]")].map(input => input.id)).toEqual([
      "legacy-edit-customer", "legacy-edit-phone", "legacy-edit-received", "external-maintenance-expected-completion",
      "external-maintenance-technician", "external-maintenance-priority", "legacy-edit-model", "legacy-edit-color",
      "legacy-edit-imei", "legacy-edit-issue", "legacy-edit-notes",
    ]);
  });
});
