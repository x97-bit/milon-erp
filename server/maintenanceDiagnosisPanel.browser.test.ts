// @vitest-environment jsdom
import React, { act, createContext, useContext } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  diagnoses: [] as any[],
  estimates: [] as any[],
  record: null as any,
  inventory: [] as any[],
  recordDiagnosis: vi.fn(),
  createEstimate: vi.fn(),
  sendEstimate: vi.fn(),
  decideEstimate: vi.fn(),
  invalidate: vi.fn().mockResolvedValue(undefined),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  permissions: { maintenanceDiagnose: true, maintenancePrice: true } as Record<string, boolean>,
}));

const helpers = vi.hoisted(() => ({
  query: (data: () => unknown) => ({ useQuery: () => ({ data: data(), isSuccess: true, isError: false, isLoading: false, error: null, refetch: () => undefined }) }),
  mutation: (fn: (...args: any[]) => unknown) => ({ useMutation: () => ({ mutateAsync: fn, isPending: false }) }),
}));

vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({ externalMaintenance: {
      diagnosisList: { invalidate: state.invalidate },
      estimateList: { invalidate: state.invalidate },
      documentBundle: { invalidate: state.invalidate },
      estimateInventoryOptions: { invalidate: state.invalidate },
    } }),
    externalMaintenance: {
      diagnosisList: helpers.query(() => state.diagnoses),
      estimateList: helpers.query(() => state.estimates),
      documentBundle: helpers.query(() => (state.record ? { record: state.record } : undefined)),
      estimateInventoryOptions: helpers.query(() => state.inventory),
      recordDiagnosis: helpers.mutation(state.recordDiagnosis),
      createEstimate: helpers.mutation(state.createEstimate),
      sendEstimate: helpers.mutation(state.sendEstimate),
      decideEstimate: helpers.mutation(state.decideEstimate),
    },
  },
}));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ permissions: state.permissions }) }));
vi.mock("sonner", () => ({ toast: { error: state.toastError, success: state.toastSuccess } }));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ children }: any) => React.createElement("div", null, children),
  DialogContent: ({ children, showCloseButton: _s, ...props }: any) => React.createElement("div", { role: "dialog", ...props }, children),
  DialogDescription: ({ children }: any) => React.createElement("p", null, children),
  DialogHeader: ({ children }: any) => React.createElement("div", null, children),
  DialogTitle: ({ children }: any) => React.createElement("h2", null, children),
  useDialogComposition: () => null,
}));
vi.mock("@/components/ui/input", () => ({ Input: (props: any) => React.createElement("input", props) }));
vi.mock("@/components/ui/textarea", () => ({ Textarea: (props: any) => React.createElement("textarea", props) }));
vi.mock("@/components/ui/tabs", () => {
  const Ctx = createContext<{ value: string; onValueChange: (value: string) => void }>({ value: "", onValueChange: () => undefined });
  return {
    Tabs: ({ value, onValueChange, children, className }: any) => React.createElement(Ctx.Provider, { value: { value, onValueChange } }, React.createElement("div", { className }, children)),
    TabsList: ({ children, ...props }: any) => React.createElement("div", { role: "tablist", ...props }, children),
    TabsTrigger: ({ value, children, className: _c, ...props }: any) => {
      const ctx = useContext(Ctx);
      return React.createElement("button", { type: "button", role: "tab", "aria-selected": ctx.value === value, onClick: () => ctx.onValueChange(value), ...props }, children);
    },
    TabsContent: ({ value, children }: any) => (useContext(Ctx).value === value ? React.createElement("div", { role: "tabpanel", "data-value": value }, children) : null),
  };
});
vi.mock("@/components/ui/select", () => ({
  Select: ({ value, onValueChange, children }: any) => React.createElement("select", { value, onChange: (event: any) => onValueChange(event.target.value), "data-testid": "part-source" }, children),
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: ({ children }: any) => React.createElement(React.Fragment, null, children),
  SelectItem: ({ value, children }: any) => React.createElement("option", { value }, children),
}));

import { MaintenanceDiagnosisEstimatePanel } from "../client/src/components/maintenance/MaintenanceDiagnosisEstimatePanel";
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const allPass = { display: "pass", touch: "pass", cameras: "pass", audio: "pass", charging: "pass", connectivity: "pass", buttons: "pass", biometrics: "pass" };
const diagnosis = (id = "dg-1", version = 1) => ({
  id, version, createdAt: new Date("2026-10-17T07:00:00Z"),
  symptomSummary: "الأعراض: كسر في الشاشة.", findings: "شدة العطل: متوسط.\nفحوص ما قبل الإصلاح: لا خلل ظاهر · سليم 8 · لم يُفحص 0.",
  rootCause: "صدمة أو سقوط", proposedWork: "استبدال الشاشة.", riskNotes: null, beforeChecks: JSON.stringify(allPass), afterChecks: null,
});
const estimate = (patch: Record<string, unknown> = {}) => ({
  id: "es-1", version: 1, status: "draft", diagnosisId: "dg-1", scopeSummary: "استبدال الشاشة.",
  partsTotal: 90_000, laborTotal: 15_000, otherTotal: 0, discountAmount: 0, totalAmount: 105_000,
  validUntil: "2026-10-24", expectedDurationDays: 3, createdAt: new Date("2026-10-17T07:10:00Z"), sentAt: null, decidedAt: null,
  decisionCustomerName: null, decisionEvidence: null, rejectionReason: null,
  items: [
    { id: "it-1", itemType: "part", inventoryId: "inv-1", description: "شاشة", quantity: 1, unitPrice: 90_000, lineTotal: 90_000 },
    { id: "it-2", itemType: "labor", inventoryId: null, description: "أجور", quantity: 1, unitPrice: 15_000, lineTotal: 15_000 },
  ],
  ...patch,
});

function setInput(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("MaintenanceDiagnosisEstimatePanel", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  const props = (patch: Record<string, unknown> = {}) => ({
    open: true, onOpenChange: vi.fn(), onUpdated: vi.fn(), maintenanceId: "mx-a", deviceModel: "iPhone 13", maintenanceStatus: "received",
    customerName: "علي حسن", issueDescription: "الشاشة مكسورة", intake: { screenCondition: "cracked", bodyCondition: "good", powersOn: true, liquidDamage: false }, ...patch,
  });
  const render = async (patch: Record<string, unknown> = {}) => act(async () => root.render(React.createElement(MaintenanceDiagnosisEstimatePanel, props(patch) as any)));
  const choice = (name: string, value: string) => container.querySelector(`input[name="${name}"][value="${value}"]`) as HTMLInputElement;
  const byTestId = (id: string) => container.querySelector(`[data-testid="${id}"]`) as HTMLElement;
  const buttonByText = (text: string) => Array.from(container.querySelectorAll("button")).find((button) => button.textContent?.includes(text)) as HTMLButtonElement;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-17T09:00:00Z"));
    Object.assign(state, { diagnoses: [], estimates: [], inventory: [{ id: "inv-1", name: "شاشة", model: "A", quantity: 1, salePriceDinar: 90_000, productType: "spare_part" }], record: { id: "mx-a", status: "received", customerName: "علي حسن", issueDescription: "الشاشة مكسورة", deviceModel: "iPhone 13", intakeScreenCondition: "cracked", intakeBodyCondition: "good", intakePowersOn: true, intakeLiquidDamage: false } });
    state.permissions = { maintenanceDiagnose: true, maintenancePrice: true };
    state.recordDiagnosis.mockResolvedValue({ id: "dg-new", version: 1 });
    state.createEstimate.mockResolvedValue({ id: "es-new", version: 1 });
    state.sendEstimate.mockResolvedValue({ success: true });
    state.decideEstimate.mockResolvedValue({ success: true });
    container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
  });
  afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.clearAllMocks(); vi.useRealTimers(); });

  it("records the diagnosis from choices and composes the server text", async () => {
    await render();
    expect(container.textContent).toContain("التشخيص الفني المنظم");
    expect(container.querySelectorAll("textarea")).toHaveLength(1); // only the optional technician note
    // Intake fact preselected.
    expect(choice("dx-symptoms", "cracked_screen").checked).toBe(true);

    await act(async () => byTestId("save-diagnosis").click());
    expect(state.recordDiagnosis).not.toHaveBeenCalled();
    expect(state.toastError).toHaveBeenCalledWith("حدّد شدة العطل");

    await act(async () => { choice("dx-severity", "moderate").click(); choice("dx-cause", "impact").click(); choice("dx-work", "replace_screen").click(); choice("dx-parts", "screen").click(); });
    await act(async () => buttonByText("الكل سليم").click());
    await act(async () => choice("dx-check-display", "fail").click());
    await act(async () => byTestId("save-diagnosis").click());

    expect(state.recordDiagnosis).toHaveBeenCalledTimes(1);
    const payload = state.recordDiagnosis.mock.calls[0][0];
    expect(payload).toMatchObject({
      id: "mx-a",
      symptomSummary: "الأعراض: كسر في الشاشة.\nشكوى الزبون عند الاستلام: الشاشة مكسورة",
      rootCause: "صدمة أو سقوط",
      proposedWork: "استبدال الشاشة.",
      beforeChecks: { ...allPass, display: "fail" },
    });
    expect(payload.findings).toContain("القطع المتأثرة: الشاشة.");
    expect(payload.findings).toContain("خلل في الشاشة · سليم 7 · لم يُفحص 0");
  });

  it("never carries choices over to another customer's device", async () => {
    await render();
    await act(async () => choice("dx-severity", "major").click());
    expect(choice("dx-severity", "major").checked).toBe(true);
    state.record = { ...state.record, id: "mx-b", customerName: "سارة", issueDescription: "لا يشحن", intakeScreenCondition: "good" };
    await render({ maintenanceId: "mx-b", customerName: "سارة", issueDescription: "لا يشحن", intake: { screenCondition: "good", powersOn: true } });
    expect(choice("dx-severity", "major").checked).toBe(false);
    expect(choice("dx-symptoms", "cracked_screen").checked).toBe(false);
    expect(container.textContent).toContain("سارة");
  });

  it("blocks a discount above the subtotal before calling the server", async () => {
    state.diagnoses = [diagnosis()];
    state.record = { ...state.record, status: "in_progress" };
    await render({ maintenanceStatus: "in_progress" });
    // Opens on the estimate step once a diagnosis exists, prefilled from it.
    expect(byTestId("estimate-form")).toBeTruthy();
    expect((container.querySelector("#estimate-valid-until") as HTMLInputElement).value).toBe("2026-10-24");
    const prices = Array.from(container.querySelectorAll<HTMLInputElement>('input[id^="item-price-"]'));
    await act(async () => { setInput(prices[0], "90000"); setInput(prices[1], "15000"); });
    await act(async () => setInput(container.querySelector("#estimate-discount") as HTMLInputElement, "200000"));
    expect(container.textContent).toContain("الخصم أكبر من إجمالي البنود");
    await act(async () => byTestId("save-estimate").click());
    expect(state.createEstimate).not.toHaveBeenCalled();
    expect(state.toastError).toHaveBeenCalledWith("الخصم لا يمكن أن يتجاوز إجمالي البنود");

    await act(async () => setInput(container.querySelector("#estimate-discount") as HTMLInputElement, "5000"));
    expect(byTestId("estimate-total").textContent).toBe("100,000 د.ع");
    await act(async () => byTestId("save-estimate").click());
    expect(state.createEstimate).toHaveBeenCalledWith(expect.objectContaining({ id: "mx-a", diagnosisId: "dg-1", discountAmount: 5000, validUntil: "2026-10-24", expectedDurationDays: 3 }));
  });

  it("explains why a draft cannot be sent unless the repair is in progress", async () => {
    state.diagnoses = [diagnosis()];
    state.estimates = [estimate()];
    state.record = { ...state.record, status: "waiting_for_parts" };
    await render({ maintenanceStatus: "in_progress" });
    expect((byTestId("send-estimate") as HTMLButtonElement).disabled).toBe(true);
    expect(container.textContent).toContain("الجهاز «بانتظار القطع»");

    state.record = { ...state.record, status: "in_progress" };
    await render({ maintenanceStatus: "in_progress" });
    expect((byTestId("send-estimate") as HTMLButtonElement).disabled).toBe(false);
    await act(async () => byTestId("send-estimate").click());
    expect(state.sendEstimate).toHaveBeenCalledWith({ id: "mx-a", estimateId: "es-1" });
  });

  it("shows an expired sent quote as expired and refuses approval", async () => {
    state.diagnoses = [diagnosis()];
    state.estimates = [estimate({ status: "sent", validUntil: "2026-10-16", sentAt: new Date("2026-10-10T08:00:00Z") })];
    state.record = { ...state.record, status: "awaiting_approval" };
    await render({ maintenanceStatus: "awaiting_approval" });
    expect(byTestId("decision-form")).toBeTruthy();
    expect(container.querySelector('[data-testid="estimate-card"]')?.getAttribute("data-status")).toBe("expired");
    expect(container.textContent).toContain("انتهت صلاحية العرض");
    await act(async () => choice("decision-choice", "approved").click());
    expect((byTestId("save-decision") as HTMLButtonElement).disabled).toBe(true);
    await act(async () => byTestId("save-decision").click());
    expect(state.decideEstimate).not.toHaveBeenCalled();
  });

  it("records a rejection with the chosen reason and channel against the sent quote", async () => {
    state.diagnoses = [diagnosis()];
    state.estimates = [estimate({ status: "sent", sentAt: new Date("2026-10-17T08:00:00Z") })];
    state.record = { ...state.record, status: "awaiting_approval" };
    await render({ maintenanceStatus: "awaiting_approval" });
    expect((container.querySelector("#decision-customer") as HTMLInputElement).value).toBe("علي حسن");
    expect((byTestId("save-decision") as HTMLButtonElement).disabled).toBe(true); // no default decision

    await act(async () => choice("decision-choice", "rejected").click());
    await act(async () => choice("decision-channel", "phone").click());
    expect((byTestId("save-decision") as HTMLButtonElement).disabled).toBe(true); // reason missing
    await act(async () => choice("decision-reason", "price").click());
    await act(async () => byTestId("save-decision").click());
    expect(state.decideEstimate).toHaveBeenCalledWith({
      id: "mx-a", estimateId: "es-1", decision: "rejected", customerName: "علي حسن",
      evidence: "رفض الزبون عبر مكالمة هاتفية", rejectionReason: "السعر مرتفع",
    });
  });

  it("asks before discarding unsaved choices when closing", async () => {
    const onOpenChange = vi.fn();
    await render({ onOpenChange });
    await act(async () => (container.querySelector('button[aria-label="إغلاق"]') as HTMLButtonElement).click());
    expect(onOpenChange).toHaveBeenCalledWith(false); // nothing changed yet besides intake preselection
    onOpenChange.mockClear();
    await act(async () => choice("dx-severity", "minor").click());
    await act(async () => (container.querySelector('button[aria-label="إغلاق"]') as HTMLButtonElement).click());
    expect(onOpenChange).not.toHaveBeenCalled();
    const confirmation = document.querySelector('[role="alertdialog"]')!;
    expect(confirmation).not.toBeNull();
    expect(confirmation.textContent).toContain("تجاهل التغييرات؟");
    const cancel = [...confirmation.querySelectorAll<HTMLButtonElement>("button")].find(node => node.textContent === "متابعة التعديل")!;
    await act(async () => cancel.click());
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(choice("dx-severity", "minor").checked).toBe(true);
    expect(state.recordDiagnosis).not.toHaveBeenCalled();
  });

  it("is read-only without diagnose and price permissions", async () => {
    state.permissions = { maintenanceDiagnose: false, maintenancePrice: false };
    state.diagnoses = [diagnosis()];
    state.estimates = [estimate({ status: "sent" })];
    state.record = { ...state.record, status: "awaiting_approval" };
    await render({ maintenanceStatus: "awaiting_approval" });
    expect(container.textContent).toContain("توثيق قرار الزبون يحتاج صلاحية التسعير");
    expect(byTestId("save-decision")).toBeNull();
    await act(async () => (container.querySelector('[data-step="diagnosis"]') as HTMLButtonElement).click());
    expect(byTestId("save-diagnosis")).toBeNull();
    expect(container.textContent).toContain("صلاحية تسجيل التشخيص غير متاحة");
  });
});
