// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  language: "ar", data: undefined as any, queryError: null as any, fetching: false,
  propose: vi.fn(), approve: vi.fn(), retire: vi.fn(), refetch: vi.fn(), success: vi.fn(), error: vi.fn(), fetch: vi.fn(),
  refetchAwaiting: vi.fn(), refetchHistory: vi.fn(),
  settle: {} as Record<string, (ok: boolean) => void>,
}));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ language: mocks.language, isRtl: mocks.language === "ar", text: (ar: string, en: string) => mocks.language === "ar" ? ar : en }) }));
vi.mock("sonner", () => ({ toast: { success: mocks.success, error: mocks.error } }));
// Dialog geometry/focus trapping belongs to shared/browser acceptance, not this unit test.
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: any) => open ? createElement("div", null, children) : null,
  DialogContent: ({ children, ...props }: any) => createElement("div", { ...props, role: "dialog" }, children),
  DialogHeader: ({ children, ...props }: any) => createElement("div", props, children),
  DialogTitle: ({ children, ...props }: any) => createElement("h2", props, children),
  DialogDescription: ({ children, ...props }: any) => createElement("p", props, children),
  DialogFooter: ({ children, ...props }: any) => createElement("div", props, children),
  useDialogComposition: () => ({ isComposing: () => false, setComposing: () => {}, justEndedComposing: () => false, markCompositionEnd: () => {} }),
}));
vi.mock("@/components/counter/CounterPage", () => ({
  CounterPage: ({ children, className }: any) => createElement("div", { className }, children),
  CounterPageHeader: ({ title, subtitle, eyebrow, actions }: any) => createElement("header", null, createElement("h1", null, title), eyebrow, subtitle, actions),
  CounterPanel: ({ title, actions, children, className }: any) => createElement("section", { className }, title, actions, children),
  CounterToolbar: ({ children, label, className }: any) => createElement("div", { "aria-label": label, className }, children),
}));
vi.mock("@/lib/trpc", () => {
  const mutation = (kind: "propose" | "approve" | "retire", options: any) => {
    const [pending, setPending] = React.useState(false);
    return { isPending: pending, mutate: (payload: any) => {
      mocks[kind](payload); setPending(true);
      mocks.settle[kind] = (ok: boolean) => {
        if (ok) options.onSuccess?.({ success: true });
        else options.onError?.(new Error("رفض تجريبي للطلب"));
        setPending(false);
      };
    } };
  };
  return { trpc: { superAdmin: {
    finance: { flags: { useQuery: () => ({ data: { planApprovals: false } }) } },
    listSubscriptionPlanCatalog: { useQuery: () => ({ data: mocks.data ? { plans: mocks.data.plans, readAt: "2026-11-21T07:01:00Z" } : undefined, isLoading: false, isFetching: mocks.fetching, error: mocks.queryError, refetch: mocks.refetch }) },
    awaitingSubscriptionPlanDecisions: { useQuery: () => ({ data: mocks.data ? { items: mocks.data.revisions.filter((revision: any) => revision.action === "proposed" && !revision.processedAt).map((revision: any) => ({ ...revision, currentPlan: mocks.data.plans.find((plan: any) => plan.id === revision.planId) ?? null })), hasMore: false, readAt: "2026-11-21T07:01:00Z" } : undefined, isLoading: false, isFetching: mocks.fetching, error: mocks.queryError, refetch: mocks.refetchAwaiting }) },
    subscriptionPlanDecisionLog: { useQuery: () => ({ data: mocks.data ? { items: mocks.data.revisions.filter((revision: any) => revision.action !== "proposed" || revision.processedAt), hasMore: false, readAt: "2026-11-21T07:01:00Z" } : undefined, isLoading: false, isFetching: mocks.fetching, error: mocks.queryError, refetch: mocks.refetchHistory }) },
    proposeSubscriptionPlanUpdate: { useMutation: (options: any) => mutation("propose", options) },
    approveSubscriptionPlan: { useMutation: (options: any) => mutation("approve", options) },
    retireSubscriptionPlan: { useMutation: (options: any) => mutation("retire", options) },
  } } };
});
import SuperAdminSubscriptionPlans from "../client/src/pages/SuperAdminSubscriptionPlans";
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let container: HTMLDivElement;
const currentPlan = { id: "plan-a", name: "الخطة الحالية", planKey: "synthetic-plan", status: "approved", annualAmountIQD: 100000, maxUsers: 3, maxProducts: 400, maxMonthlySales: 900, storageQuotaMB: 1024, effectiveFrom: "2026-11-20T10:00:00Z" };
const proposed = { name: "الاسم المقترح المختلف", annualAmountIQD: 150000, maxUsers: 7, maxProducts: 700, maxMonthlySales: 1900, storageQuotaMB: 4096 };
const dialog = () => container.querySelector<HTMLElement>('[role="dialog"]');
const button = (scope: ParentNode, label: string) => [...scope.querySelectorAll<HTMLButtonElement>("button")].find(el => el.textContent?.trim() === label)!;
async function render() { await act(async () => root.render(createElement(SuperAdminSubscriptionPlans))); }
async function click(el: HTMLButtonElement) { expect(el).toBeTruthy(); await act(async () => el.click()); }
async function type(id: string, value: string) {
  const el = container.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#${id}`)!;
  const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
  await act(async () => el.dispatchEvent(new Event("input", { bubbles: true })));
}
async function submit() { await act(async () => dialog()!.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))); }

beforeEach(() => {
  vi.clearAllMocks(); mocks.language = "ar"; mocks.queryError = null; mocks.fetching = false; mocks.settle = {};
  window.history.replaceState({}, "", "/super-admin/subscription-plans");
  mocks.data = { plans: [{ ...currentPlan }], revisions: [
    { id: "revision-a", planId: "plan-a", action: "proposed", processedAt: null, snapshot: JSON.stringify(proposed), reason: "مراجعة تجريبية", createdAt: "2026-11-21T07:00:00Z" },
    { id: "history-a", planId: "plan-a", action: "retired", processedAt: "2026-11-20", snapshot: null, reason: "سبب تاريخي", createdAt: "2026-11-20T07:00:00Z" },
  ] };
  vi.stubGlobal("React", React); vi.stubGlobal("fetch", mocks.fetch);
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount()); container.remove();
  expect(mocks.fetch).not.toHaveBeenCalled(); vi.unstubAllGlobals();
});

describe("SuperAdminSubscriptionPlans v8: decision snapshot and awaited draft contracts", () => {
  it("shows all six proposal facts beside the current read; approval awaits, blocks duplicates and preserves rejected reason", async () => {
    await render();
    expect(container.querySelector("#pending-revisions-heading")).not.toBeNull();
    expect(container.querySelector("#history-revisions-heading")).not.toBeNull();
    await click(button(container, "اعتماد"));
    const proposal = dialog()!.querySelector('[aria-label="الاقتراح الذي سيُعتمد"]')!;
    expect(proposal.querySelectorAll("dt")).toHaveLength(6);
    for (const value of [proposed.name, "150,000 IQD", "7", "700", "1,900", "4,096 MB"]) expect(proposal.textContent).toContain(value);
    expect(dialog()!.querySelector('[aria-label="القراءة الحالية للخطة"]')!.textContent).toContain(currentPlan.name);
    await type("plan-action-reason", "  سبب اعتماد تجريبي  "); await submit();
    expect(mocks.approve).toHaveBeenCalledTimes(1);
    expect(mocks.approve).toHaveBeenCalledWith({ revisionId: "revision-a", reason: "سبب اعتماد تجريبي" });
    expect(dialog()!.querySelector("form")!.getAttribute("aria-busy")).toBe("true");
    expect(container.querySelector<HTMLTextAreaElement>("#plan-action-reason")!.readOnly).toBe(true);
    expect(button(dialog()!, "إلغاء").disabled).toBe(true);
    expect(mocks.success).not.toHaveBeenCalled(); expect(mocks.refetch).not.toHaveBeenCalled();
    await submit(); expect(mocks.approve).toHaveBeenCalledTimes(1);
    await act(async () => mocks.settle.approve(false));
    expect(mocks.success).not.toHaveBeenCalled(); expect(dialog()!.querySelector('[role="alert"]')!.textContent).toContain("رفض تجريبي");
    expect(container.querySelector<HTMLTextAreaElement>("#plan-action-reason")!.value).toBe("  سبب اعتماد تجريبي  ");
    expect(container.querySelector<HTMLTextAreaElement>("#plan-action-reason")!.readOnly).toBe(false);
  });

  it("sends the unchanged proposal payload and retains every draft field through rejection and failed background read", async () => {
    await render(); await click(button(container, "اقتراح تعديل"));
    await type("plan-name", "  مسودة محفوظة  "); await type("plan-reason", "  سبب تجريبي واضح  ");
    await type("plan-storage", "2048"); await submit();
    expect(mocks.propose).toHaveBeenCalledTimes(1);
    expect(mocks.propose).toHaveBeenCalledWith({ planId: "plan-a", name: "مسودة محفوظة", annualAmountIQD: 100000, maxUsers: 3, maxProducts: 400, maxMonthlySales: 900, storageQuotaMB: 2048, reason: "سبب تجريبي واضح" });
    for (const field of dialog()!.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")) expect(field.readOnly).toBe(true);
    await submit(); expect(mocks.propose).toHaveBeenCalledTimes(1); expect(mocks.success).not.toHaveBeenCalled();
    await act(async () => mocks.settle.propose(false));
    mocks.data = undefined; mocks.queryError = new Error("فشل القراءة التجريبي"); await render();
    expect(dialog()).not.toBeNull(); expect(dialog()!.querySelector('[role="alert"]')!.textContent).toContain("رفض تجريبي");
    expect(container.querySelector<HTMLInputElement>("#plan-name")!.value).toBe("  مسودة محفوظة  ");
    expect(container.querySelector<HTMLInputElement>("#plan-storage")!.value).toBe("2048");
    expect(container.querySelector<HTMLTextAreaElement>("#plan-reason")!.value).toBe("  سبب تجريبي واضح  ");
    expect(container.querySelector<HTMLInputElement>("#plan-name")!.readOnly).toBe(false);
    expect(mocks.success).not.toHaveBeenCalled(); expect(mocks.refetch).not.toHaveBeenCalled();
  });

  it("keeps original validation rules, points to each invalid field and focuses the first error", async () => {
    await render(); await click(button(container, "اقتراح تعديل"));
    await type("plan-name", ""); await type("plan-users", "0"); await type("plan-products", "1.5"); await submit();
    expect(mocks.propose).not.toHaveBeenCalled();
    expect(document.activeElement?.id).toBe("plan-name");
    for (const id of ["plan-name", "plan-users", "plan-products", "plan-reason"]) {
      const el = container.querySelector(`#${id}`)!;
      expect(el.getAttribute("aria-invalid")).toBe("true");
      const described = el.getAttribute("aria-describedby")!.split(" ");
      expect(described.every(value => Boolean(container.querySelector(`#${value}`)))).toBe(true);
    }
    expect(container.querySelector<HTMLInputElement>("#plan-annual-amount")!.getAttribute("aria-invalid")).toBe("false");
  });

  it("closes and refreshes only after confirmed success; cancellation starts a clean proposal reason", async () => {
    await render(); await click(button(container, "اقتراح تعديل")); await type("plan-reason", "سبب نجاح تجريبي"); await submit();
    expect(dialog()).not.toBeNull(); expect(mocks.success).not.toHaveBeenCalled();
    await act(async () => mocks.settle.propose(true));
    expect(dialog()).toBeNull(); expect(mocks.success).toHaveBeenCalledTimes(1); expect(mocks.refetch).toHaveBeenCalledTimes(1);
    expect(mocks.refetchAwaiting).toHaveBeenCalledTimes(1); expect(mocks.refetchHistory).toHaveBeenCalledTimes(1);
    await click(button(container, "اقتراح تعديل"));
    expect(container.querySelector<HTMLTextAreaElement>("#plan-reason")!.value).toBe("");
    await type("plan-reason", "مسودة للإلغاء"); await click(button(dialog()!, "إلغاء"));
    await click(button(container, "اقتراح تعديل")); expect(container.querySelector<HTMLTextAreaElement>("#plan-reason")!.value).toBe("");
  });

  it("retains the retirement payload and draft on rejection without reporting success", async () => {
    await render(); await click(button(container, "إيقاف الخطة")); await type("plan-action-reason", "  سبب إيقاف تجريبي  "); await submit();
    expect(mocks.retire).toHaveBeenCalledTimes(1);
    expect(mocks.retire).toHaveBeenCalledWith({ planId: "plan-a", reason: "سبب إيقاف تجريبي" });
    expect(mocks.success).not.toHaveBeenCalled(); expect(button(dialog()!, "إلغاء").disabled).toBe(true);
    await act(async () => mocks.settle.retire(false));
    expect(dialog()).not.toBeNull(); expect(container.querySelector<HTMLTextAreaElement>("#plan-action-reason")!.value).toBe("  سبب إيقاف تجريبي  ");
    expect(mocks.success).not.toHaveBeenCalled(); expect(mocks.refetch).not.toHaveBeenCalled();
  });

  it("announces unavailable snapshot values without inventing zero or changing approval availability", async () => {
    mocks.data.revisions[0].snapshot = '{"name":"اسم فقط"}'; await render(); await click(button(container, "اعتماد"));
    const proposal = dialog()!.querySelector('[aria-label="الاقتراح الذي سيُعتمد"]')!;
    expect(proposal.querySelectorAll("dd")).toHaveLength(6);
    expect([...proposal.querySelectorAll("dd")].slice(1).every(el => el.textContent === "غير متاح")).toBe(true);
    await type("plan-action-reason", "سبب مراجعة"); expect(button(dialog()!, "اعتماد").disabled).toBe(false);
    await submit(); expect(mocks.approve).toHaveBeenCalledWith({ revisionId: "revision-a", reason: "سبب مراجعة" });
  });

  it("uses the existing English locale and LTR while retaining user data and identifiers", async () => {
    mocks.language = "en"; await render();
    const page = container.querySelector('[data-milon-page="SuperAdminSubscriptionPlans"]')!;
    expect(page.getAttribute("lang")).toBe("en"); expect(page.getAttribute("dir")).toBe("ltr");
    expect(container.textContent).toContain("Subscription plan governance"); expect(container.textContent).toContain("Approved");
    expect(container.textContent).toContain(currentPlan.name); expect(container.textContent).toContain("synthetic-plan");
    await click(button(container, "Approve")); expect(dialog()!.getAttribute("dir")).toBe("ltr");
    expect(dialog()!.querySelector('[aria-label="Proposal to approve"]')!.textContent).toContain("4,096 MB");
    expect(container.querySelector("#plan-action-reason-hint")!.textContent).toContain("at least 4 characters");
  });
});
