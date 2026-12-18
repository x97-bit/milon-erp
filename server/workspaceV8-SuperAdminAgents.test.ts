// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({
  language: "ar", success: vi.fn(), toastError: vi.fn(), refetch: vi.fn(), statsRefetch: vi.fn(), detailsRefetch: vi.fn(),
  create: vi.fn(), update: vi.fn(), toggle: vi.fn(), settle: vi.fn(), fetch: vi.fn(),
  complete: {} as Record<string, (ok: boolean) => void>,
  loading: false, listError: false, statsLoading: false, statsError: false, detailsLoading: false, detailsError: false,
  agents: [{ id: "agent-synthetic", name: "وكيل اختباري", username: "test_agent", phone: "07000000000", city: "اختبار", commissionRate: "20", fixedCommission: null, maxStores: null, pendingBalance: "15000", totalEarnings: "2000", clientCount: 2, isActive: true }],
}));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ language: fake.language, isRtl: fake.language === "ar", text: (ar: string, en: string) => fake.language === "ar" ? ar : en }) }));
vi.mock("sonner", () => ({ toast: { success: fake.success, error: fake.toastError } }));
vi.mock("@/lib/trpc", () => {
  const mutation = (kind: "create" | "update" | "toggle" | "settle", options: any) => {
    const [pending, setPending] = React.useState(false);
    const [variables, setVariables] = React.useState<any>();
    const [error, setError] = React.useState<Error | null>(null);
    return { isPending: pending, variables, error, mutate: (payload: any) => {
      fake[kind](payload); setVariables(payload); setPending(true); setError(null);
      fake.complete[kind] = (ok) => {
        if (ok) options.onSuccess?.({ isActive: false });
        else { const rejection = new Error("رفض تجريبي محفوظ"); setError(rejection); options.onError?.(rejection); }
        setPending(false);
      };
    } };
  };
  return { trpc: { useUtils: () => ({ superAdmin: {
    listAgents: { invalidate: fake.refetch }, agentStats: { invalidate: fake.statsRefetch }, agentDetails: { invalidate: fake.detailsRefetch }, agentAssignedRequests: { invalidate: vi.fn(async () => null) },
  } }), superAdmin: {
    finance: { flags: { useQuery: () => ({ data: { settlements: false }, isLoading: false, isError: false }) } },
    agentAssignedRequests: { useQuery: () => ({ data: { enabled: true, items: [], total: 0, nextOffset: null }, isLoading: false, isError: false, isFetching: false, refetch: vi.fn() }) },
    listAgents: { useQuery: () => ({ data: fake.loading || fake.listError ? undefined : fake.agents, isLoading: fake.loading, isError: fake.listError, isFetching: fake.loading, refetch: fake.refetch }) },
    agentStats: { useQuery: () => ({ data: fake.statsLoading || fake.statsError ? undefined : { totalAgents: 1, activeAgents: 1, totalPendingCommissions: "15000", totalAgentCumulativeEarnings: "2000", totalSalesAmount: "90000" }, isLoading: fake.statsLoading, isError: fake.statsError, isFetching: fake.statsLoading, refetch: fake.statsRefetch }) },
    agentDetails: { useQuery: () => ({ data: fake.detailsLoading || fake.detailsError ? undefined : { commissions: [] }, isLoading: fake.detailsLoading, isError: fake.detailsError, isFetching: fake.detailsLoading, refetch: fake.detailsRefetch }) },
    createAgent: { useMutation: (options: any) => mutation("create", options) },
    updateAgent: { useMutation: (options: any) => mutation("update", options) },
    toggleAgent: { useMutation: (options: any) => mutation("toggle", options) },
    settleCommission: { useMutation: (options: any) => mutation("settle", options) },
  } } };
});
import SuperAdminAgents from "../client/src/pages/SuperAdminAgents";
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let container: HTMLDivElement;
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!;
const button = (scope: ParentNode, text: string) => [...scope.querySelectorAll<HTMLButtonElement>("button")].find((element) => element.textContent?.includes(text))!;
async function mount() { await act(async () => root.render(createElement(SuperAdminAgents))); }
async function click(element: HTMLButtonElement) { await act(async () => { element.focus(); element.click(); }); }
async function enter(id: string, value: string) {
  const input = document.getElementById(id) as HTMLInputElement;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  await act(async () => input.dispatchEvent(new Event("input", { bubbles: true })));
}
async function submitForm() { await act(async () => dialog().querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))); }
beforeEach(() => {
  vi.stubGlobal("React", React); vi.stubGlobal("fetch", fake.fetch); vi.clearAllMocks();
  fake.language = "ar"; fake.complete = {}; fake.loading = false; fake.listError = false; fake.statsLoading = false; fake.statsError = false; fake.detailsLoading = false; fake.detailsError = false;
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount()); container.remove();
  expect(fake.fetch).not.toHaveBeenCalled(); vi.unstubAllGlobals();
});

describe("SuperAdminAgents v8: scoped presentation and protected request semantics", () => {
  it("keeps create payload and draft on rejection; masks password, links labels and blocks closing/editing while pending", async () => {
    await mount(); await click(button(container, "إضافة وكيل"));
    for (const [field, value] of Object.entries({ name: "  مسودة  ", username: "Draft_User", password: " secret ", phone: "07000000000" })) await enter(`add-agent-${field}`, value);
    const password = document.getElementById("add-agent-password") as HTMLInputElement;
    expect(password.type).toBe("password"); expect(password.autocomplete).toBe("new-password");
    expect([...dialog().querySelectorAll("input")].map((field) => field.id)).toEqual(["add-agent-name", "add-agent-username", "add-agent-password", "add-agent-phone", "add-agent-city", "add-agent-rate", "add-agent-fixed", "add-agent-stores"]);
    for (const input of dialog().querySelectorAll("input")) expect(dialog().querySelector(`label[for="${input.id}"]`)).not.toBeNull();
    await submitForm();
    expect(fake.create).toHaveBeenCalledWith({ name: "  مسودة  ", username: "Draft_User", password: " secret ", phone: "07000000000", city: "", commissionRate: 20, fixedCommission: undefined, maxStores: null });
    expect(dialog()).not.toBeNull(); expect(dialog().querySelector("fieldset")!.disabled).toBe(true); expect(fake.success).not.toHaveBeenCalled();
    await click(dialog().querySelector<HTMLButtonElement>('[aria-label="إغلاق"]')!); await submitForm();
    expect(fake.create).toHaveBeenCalledTimes(1); expect(dialog()).not.toBeNull();
    await act(async () => fake.complete.create(false));
    expect(fake.success).not.toHaveBeenCalled(); expect(fake.refetch).not.toHaveBeenCalled();
    expect(dialog().querySelector('[role="alert"]')?.textContent).toContain("رفض تجريبي محفوظ");
    expect(password.value).toBe(" secret "); expect((document.getElementById("add-agent-name") as HTMLInputElement).value).toBe("  مسودة  "); expect(dialog().querySelector("fieldset")!.disabled).toBe(false);
  });
  it("retains required-field validation and focuses the missing field without sending", async () => {
    await mount(); await click(button(container, "إضافة وكيل")); await submitForm();
    expect(fake.create).not.toHaveBeenCalled(); expect(document.activeElement?.id).toBe("add-agent-name");
    expect(document.getElementById("add-agent-name")!.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById("add-agent-name")!.getAttribute("aria-describedby")).toBe("add-agent-required-error");
  });
  it("preserves edit payload and optional blank password, and closes only after confirmed success", async () => {
    await mount(); await click(container.querySelector<HTMLButtonElement>('[aria-label="تعديل وكيل اختباري"]')!);
    const password = document.getElementById("edit-agent-password") as HTMLInputElement;
    expect(password.type).toBe("password"); await enter("edit-agent-city", "مسودة مدينة"); await submitForm();
    expect(fake.update).toHaveBeenCalledWith({ agentId: "agent-synthetic", name: "وكيل اختباري", phone: "07000000000", city: "مسودة مدينة", commissionRate: 20, fixedCommission: null, maxStores: null, newPassword: undefined });
    expect(dialog()).not.toBeNull(); expect(fake.success).not.toHaveBeenCalled();
    await act(async () => fake.complete.update(false));
    expect((document.getElementById("edit-agent-city") as HTMLInputElement).value).toBe("مسودة مدينة"); expect(fake.success).not.toHaveBeenCalled();
    await submitForm(); await act(async () => fake.complete.update(true));
    expect(dialog()).toBeNull(); expect(fake.success).toHaveBeenCalledTimes(1); expect(fake.refetch).toHaveBeenCalledTimes(1);
    expect(fake.statsRefetch).toHaveBeenCalledTimes(1); expect(fake.detailsRefetch).toHaveBeenCalledTimes(1);
  });
  it("shows settlement identity/opening balance and retains unchanged amount/notes payload and draft on rejection", async () => {
    await mount(); await click(button(container, "تسوية"));
    expect(dialog().textContent).toContain("وكيل اختباري"); expect(dialog().textContent).toContain("test_agent"); expect(dialog().textContent).toContain("15,000 IQD");
    await enter("settle-agent-amount", "12000"); await enter("settle-agent-notes", "مسودة ملاحظة"); await click(button(dialog(), "تأكيد التسوية"));
    expect(fake.settle).toHaveBeenCalledWith({ agentId: "agent-synthetic", amount: 12000, notes: "مسودة ملاحظة" });
    expect(dialog().querySelector("fieldset")!.disabled).toBe(true); expect(fake.success).not.toHaveBeenCalled();
    await click(button(dialog(), "جارٍ التسوية")); expect(fake.settle).toHaveBeenCalledTimes(1);
    await act(async () => fake.complete.settle(false));
    expect(dialog()).not.toBeNull(); expect((document.getElementById("settle-agent-amount") as HTMLInputElement).value).toBe("12000"); expect((document.getElementById("settle-agent-notes") as HTMLInputElement).value).toBe("مسودة ملاحظة");
    expect(dialog().querySelector('[role="alert"]')?.textContent).toContain("رفض تجريبي محفوظ"); expect(fake.success).not.toHaveBeenCalled(); expect(fake.refetch).not.toHaveBeenCalled();
  });
  it("locks conflicting row actions during toggle and announces no success on rejection", async () => {
    await mount(); const toggle = container.querySelector<HTMLButtonElement>('[aria-label="تعطيل وكيل اختباري"]')!; await click(toggle);
    expect(fake.toggle).toHaveBeenCalledWith({ agentId: "agent-synthetic" }); expect(fake.success).not.toHaveBeenCalled();
    for (const element of container.querySelectorAll<HTMLButtonElement>("[data-agent-actions] button")) expect(element.disabled).toBe(true);
    expect(container.textContent).toContain("جارٍ تغيير حالة الوكيل"); await click(toggle); expect(fake.toggle).toHaveBeenCalledTimes(1);
    await act(async () => fake.complete.toggle(false)); expect(fake.success).not.toHaveBeenCalled(); expect(toggle.disabled).toBe(false); expect(fake.refetch).not.toHaveBeenCalled();
  });
  it("separates loading/error from empty and supports English table/search/dialog semantics", async () => {
    fake.loading = true; fake.statsLoading = true; await mount();
    expect(container.textContent).toContain("جارٍ تحميل سجل الوكلاء"); expect(container.textContent).not.toContain("لا يوجد وكلاء");
    const summary = container.querySelector('section[aria-label="ملخص الوكلاء"]')!;
    expect(summary.textContent).toContain("جارٍ التحميل"); expect(summary.querySelectorAll("bdi")).toHaveLength(0);
    fake.loading = false; fake.listError = true; fake.statsLoading = false; fake.statsError = true; await mount();
    expect(container.textContent).toContain("تعذّر تحميل سجل الوكلاء"); expect(container.textContent).not.toContain("لا يوجد وكلاء مطابقون");
    fake.listError = false; fake.statsError = false; fake.language = "en"; await mount();
    expect(container.querySelector('[data-milon-page="SuperAdminAgents"]')!.getAttribute("dir")).toBe("ltr");
    expect(container.querySelector("#agents-search")!.getAttribute("aria-label")).toContain("username"); expect(container.querySelectorAll('th[scope="col"]')).toHaveLength(7);
    expect(container.querySelector('[role="region"]')!.getAttribute("tabindex")).toBe("0");
    await click(container.querySelector<HTMLButtonElement>('[aria-label="View details for وكيل اختباري"]')!);
    expect(dialog().getAttribute("dir")).toBe("ltr"); expect(dialog().getAttribute("aria-labelledby")).toBeTruthy(); expect(dialog().getAttribute("aria-describedby")).toBeTruthy();
    expect(dialog().textContent).toContain("No commissions yet");
  });
  it("keeps the search draft during read errors/retry and never calls loading details an empty history", async () => {
    await mount(); await enter("agents-search", "test_agent");
    fake.listError = true; await mount();
    expect((document.getElementById("agents-search") as HTMLInputElement).value).toBe("test_agent");
    await click(button(container, "إعادة المحاولة"));
    expect(fake.refetch).toHaveBeenCalledTimes(1); expect(fake.create).not.toHaveBeenCalled(); expect(fake.settle).not.toHaveBeenCalled();
    fake.listError = false; fake.detailsLoading = true; await mount();
    await click(container.querySelector<HTMLButtonElement>('[aria-label="عرض تفاصيل وكيل اختباري"]')!);
    expect(dialog().textContent).toContain("جارٍ تحميل سجل العمولات"); expect(dialog().textContent).not.toContain("لا توجد عمولات بعد");
    fake.detailsLoading = false; fake.detailsError = true; await mount();
    expect(dialog().textContent).toContain("تعذّر تحميل سجل العمولات"); expect(dialog().textContent).not.toContain("لا توجد عمولات بعد");
    await click(button(dialog(), "إعادة المحاولة")); expect(fake.detailsRefetch).toHaveBeenCalledTimes(1);
  });
});
