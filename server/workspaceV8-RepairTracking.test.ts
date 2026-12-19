/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import RepairTracking from "@/pages/RepairTracking";

const fake = vi.hoisted(() => ({
  verifyPayloads: [] as Array<{ repairId: string; phoneSuffix: string }>,
  decisionPayloads: [] as Array<{ token: string; estimateId: string; decision: string; rejectionReason?: string }>,
  verifyPending: null as null | { resolve: (result: { token: string }) => void; reject: (error: Error) => void },
  decisionPending: null as null | { resolve: (result: object) => void; reject: (error: Error) => void },
  view: {} as any,
  success: vi.fn(),
  error: vi.fn(),
  refetch: vi.fn(),
}));

vi.mock("sonner", () => ({ toast: { success: fake.success, error: fake.error } }));
vi.mock("@/lib/trpc", () => ({
  trpc: { maintenancePortal: {
    view: { useQuery: () => fake.view },
    verify: { useMutation: (options: any) => {
      const [isPending, setPending] = React.useState(false);
      const [error, setError] = React.useState<Error | null>(null);
      return { isPending, error, reset: () => setError(null), mutate: (payload: { repairId: string; phoneSuffix: string }) => {
        fake.verifyPayloads.push(payload);
        setPending(true);
        setError(null);
        void new Promise<{ token: string }>((resolve, reject) => { fake.verifyPending = { resolve, reject }; })
          .then(async result => { await options.onSuccess(result); setPending(false); }, failure => { setError(failure); options.onError(failure); setPending(false); });
      } };
    } },
    decideEstimate: { useMutation: (options: any) => {
      const [isPending, setPending] = React.useState(false);
      const [error, setError] = React.useState<Error | null>(null);
      return { isPending, error, reset: () => setError(null), mutate: (payload: { token: string; estimateId: string; decision: string; rejectionReason?: string }) => {
        fake.decisionPayloads.push(payload);
        setPending(true);
        setError(null);
        void new Promise<object>((resolve, reject) => { fake.decisionPending = { resolve, reject }; })
          .then(async result => { await options.onSuccess(result, payload); setPending(false); }, failure => { setError(failure); options.onError(failure); setPending(false); });
      } };
    } },
  } },
}));

let container: HTMLDivElement;
let root: Root;
const SESSION_KEY = "milon-maintenance-tracking-token";
const token = "synthetic-tracking-token-12345678901234567890";
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  vi.stubGlobal("React", React);
  vi.clearAllMocks();
  fake.verifyPayloads = [];
  fake.decisionPayloads = [];
  fake.verifyPending = null;
  fake.decisionPending = null;
  localStorage.clear();
  sessionStorage.clear();
  fake.view = { isLoading: false, error: null, dataUpdatedAt: Date.parse("2026-11-21T09:00:00Z"), refetch: fake.refetch, data: {
    deviceModel: "Synthetic device", repairReference: "SYNTHETIC-REPAIR-0001", statusLabel: "بانتظار الموافقة", expectedCompletionDate: null,
    estimate: { id: "synthetic-estimate", version: 2, status: "sent", totalAmount: 120000, validUntil: "2026-12-01", expectedDurationDays: 3, scopeSummary: "Synthetic scope" }, timeline: [],
  } };
  fake.refetch.mockResolvedValue({ data: fake.view.data });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

async function mount() { await act(async () => root.render(createElement(RepairTracking))); }
function button(label: string) { return Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(item => item.textContent?.includes(label))!; }
async function click(label: string) { await act(async () => button(label).click()); }
function field(id: string) { return container.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#${id}`)!; }
async function enter(id: string, value: string) {
  await act(async () => {
    const element = field(id);
    const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function submit() { await act(async () => container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))); }

describe("RepairTracking v8 focused presentation and request semantics", () => {
  it.each(["٤٥٦٧", "۴۵۶۷"])("normalizes %s to the original four ASCII digits and preserves the draft on verification rejection", async suffix => {
    await mount();
    expect(Array.from(container.querySelectorAll("input")).map(input => input.name)).toEqual(["repairId", "phoneSuffix"]);
    await enter("repair-tracking-id", "  synthetic-repair-id  ");
    await enter("repair-tracking-phone-suffix", suffix);
    expect(field("repair-tracking-phone-suffix").value).toBe("4567");
    expect(field("repair-tracking-phone-suffix").getAttribute("pattern")).toBe("[0-9]{4}");
    await submit();
    expect(fake.verifyPayloads).toEqual([{ repairId: "synthetic-repair-id", phoneSuffix: "4567" }]);
    expect(field("repair-tracking-id").readOnly).toBe(true);
    expect(container.querySelector("form")?.getAttribute("aria-busy")).toBe("true");
    expect(fake.success).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
    await submit();
    expect(fake.verifyPayloads).toHaveLength(1);
    await act(async () => fake.verifyPending!.reject(new Error("تعذر التحقق من بيانات طلب الصيانة")));
    expect(field("repair-tracking-id").value).toBe("  synthetic-repair-id  ");
    expect(field("repair-tracking-phone-suffix").value).toBe("4567");
    expect(field("repair-tracking-id").readOnly).toBe(false);
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("تعذر التحقق من بيانات طلب الصيانة");
    expect(fake.success).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
  });

  it("keeps rejection text and the exact decision payload on failure, without approval or session reset", async () => {
    sessionStorage.setItem(SESSION_KEY, token);
    await mount();
    expect(button("رفض العرض").disabled).toBe(true);
    await enter("repair-estimate-rejection-reason", "  لا يناسبني العرض  ");
    await click("رفض العرض");
    expect(fake.decisionPayloads).toEqual([{ token, estimateId: "synthetic-estimate", decision: "rejected", rejectionReason: "لا يناسبني العرض" }]);
    expect(button("الموافقة على العرض").disabled).toBe(true);
    expect(button("متابعة طلب آخر").disabled).toBe(true);
    expect(field("repair-estimate-rejection-reason").readOnly).toBe(true);
    expect(field("repair-estimate-rejection-reason").value).toBe("  لا يناسبني العرض  ");
    expect(fake.success).not.toHaveBeenCalled();
    await act(async () => fake.decisionPending!.reject(new Error("رفض الخادم القرار")));
    expect(field("repair-estimate-rejection-reason").value).toBe("  لا يناسبني العرض  ");
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("رفض الخادم القرار");
    expect(container.textContent).toContain("بانتظار قرارك");
    expect(sessionStorage.getItem(SESSION_KEY)).toBe(token);
    expect(fake.refetch).not.toHaveBeenCalled();
    expect(fake.success).not.toHaveBeenCalled();
    await click("متابعة طلب آخر");
    expect(field("repair-tracking-id").value).toBe("");
    expect(field("repair-tracking-phone-suffix").value).toBe("");
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
    await enter("repair-tracking-id", "synthetic-second-repair");
    await enter("repair-tracking-phone-suffix", "1234");
    await submit();
    await act(async () => fake.verifyPending!.resolve({ token: "synthetic-second-token-12345678901234567890" }));
    expect(field("repair-estimate-rejection-reason").value).toBe("");
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it("waits for confirmed approval and refetch before announcing success; displays status from the returned data", async () => {
    sessionStorage.setItem(SESSION_KEY, token);
    let finishRefetch!: (result: object) => void;
    fake.refetch.mockImplementation(() => new Promise(resolve => { finishRefetch = resolve; }));
    await mount();
    await click("الموافقة على العرض");
    expect(fake.decisionPayloads).toEqual([{ token, estimateId: "synthetic-estimate", decision: "approved" }]);
    expect(fake.success).not.toHaveBeenCalled();
    expect(fake.refetch).not.toHaveBeenCalled();
    await act(async () => fake.decisionPending!.resolve({ success: true, status: "approved" }));
    expect(fake.refetch).toHaveBeenCalledTimes(1);
    expect(fake.success).not.toHaveBeenCalled();
    expect(button("الموافقة على العرض").disabled).toBe(true);
    expect(container.textContent).toContain("بانتظار قرارك");
    await act(async () => {
      fake.view.data = { ...fake.view.data, estimate: { ...fake.view.data.estimate, status: "approved" } };
      finishRefetch({ data: fake.view.data });
    });
    expect(fake.success).toHaveBeenCalledWith("تمت الموافقة على عرض السعر");
    expect(container.textContent).toContain("تمت الموافقة على العرض");
    expect(container.querySelector("#repair-estimate-rejection-reason")).toBeNull();
  });

  it("uses the existing English preference, preserves Arabic privacy text, and returns to verification with a local expiry notice", async () => {
    localStorage.setItem("milon-public-language", "en");
    sessionStorage.setItem(SESSION_KEY, token);
    fake.view.error = { data: { code: "UNAUTHORIZED" }, message: "انتهت جلسة التتبع، أعد التحقق" };
    await mount();
    expect(container.querySelector("main")?.getAttribute("data-milon-page")).toBe("RepairTracking");
    expect(container.querySelector("main")?.dir).toBe("ltr");
    expect(container.textContent).toContain("Your tracking session expired. Verify again.");
    expect(container.querySelector('#repair-tracking-help[lang="ar"][dir="rtl"]')?.textContent).toContain("لا نعرض رقم الهاتف أو IMEI أو الملاحظات الداخلية.");
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
    expect(localStorage.getItem("milon-public-language")).toBe("en");
  });
});
