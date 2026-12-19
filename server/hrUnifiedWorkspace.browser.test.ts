/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ search: "", setLocation: vi.fn(), allowed: new Set<string>(), managed: new Set<string>(), loading: false, error: false, retry: vi.fn(), mounted: vi.fn(), forbiddenQuery: vi.fn(() => { throw new Error("global HR query must not mount"); }) }));
vi.mock("wouter", () => ({ useSearch: () => mocks.search, useLocation: () => ["/hr", mocks.setLocation] }));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ canView: (page: string) => mocks.allowed.has(page), canManage: (page: string) => mocks.managed.has(page), isLoading: mocks.loading, isError: mocks.error, refetch: mocks.retry }) }));
vi.mock("@/lib/trpc", () => ({ trpc: { hr: { employees: { stats: { useQuery: mocks.forbiddenQuery }, list: { useQuery: mocks.forbiddenQuery } }, attendance: { dashboardOverview: { useQuery: mocks.forbiddenQuery } }, rewardsPenalties: { dashboardOverview: { useQuery: mocks.forbiddenQuery } }, holidays: { list: { useQuery: mocks.forbiddenQuery } } } } }));
vi.mock("@/components/hr/workspace/HRPeopleWorkspace", () => ({ default: ({ initialTask }: { initialTask?: string }) => { mocks.mounted("people"); return createElement("div", { "data-workspace": "people", "data-intent": initialTask || "" }, "دليل الموظفين المصرح"); } }));
vi.mock("@/components/hr/workspace/HRAttendanceWorkspace", () => ({ default: () => { mocks.mounted("attendance"); return createElement("div", { "data-workspace": "attendance" }, "متابعة نتائج اليوم"); } }));
vi.mock("@/components/hr/workspace/HRScheduleWorkspace", () => ({ default: ({ initialTask }: { initialTask?: string }) => { mocks.mounted("schedule"); return createElement("div", { "data-workspace": "schedule", "data-intent": initialTask || "" }, "الدوام والسياسات"); } }));
vi.mock("@/components/hr/workspace/HRTimeOffWorkspace", () => ({ default: ({ initialTask }: { initialTask?: string }) => { mocks.mounted("time-off"); return createElement("div", { "data-workspace": "time-off", "data-intent": initialTask || "" }); } }));
vi.mock("@/components/hr/workspace/HREntitlementsWorkspace", () => ({ default: ({ initialTask }: { initialTask?: string }) => { mocks.mounted("entitlements"); return createElement("div", { "data-workspace": "entitlements", "data-intent": initialTask || "" }); } }));
vi.mock("@/components/hr/workspace/HRPayrollWorkspace", () => ({ default: () => { mocks.mounted("payroll"); return createElement("div", { "data-workspace": "payroll" }, "رواتب مصرح بها"); } }));

import HRManagement from "@/pages/HRManagement";
let container: HTMLDivElement | undefined;
let root: Root | undefined;
let dirtyGuard: ((event: Event) => void) | undefined;
beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  mocks.allowed = new Set(); mocks.managed = new Set(); mocks.search = ""; mocks.loading = false; mocks.error = false;
  mocks.setLocation.mockReset(); mocks.mounted.mockClear(); mocks.retry.mockReset(); mocks.forbiddenQuery.mockClear();
});
afterEach(async () => {
  if (dirtyGuard) window.removeEventListener("milon:hr-before-navigation", dirtyGuard);
  dirtyGuard = undefined;
  await act(async () => root?.unmount());
  container?.remove(); container = undefined; root = undefined;
  vi.unstubAllGlobals();
});
async function render() {
  if (!container) { container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container); }
  await act(async () => { root?.render(createElement(HRManagement)); await Promise.resolve(); });
}
function links() { return container?.querySelectorAll('[aria-label="وجهات الموارد البشرية"] a') || []; }
function activeWorkspace() { return container?.querySelector('[data-workspace]')?.getAttribute("data-workspace"); }

describe("HR workspace least privilege and one-level composition", () => {
  it("does not mount employee, payroll, attendance or stats for HR-only permission", async () => {
    mocks.allowed.add("hr"); await render();
    expect(container?.textContent).toContain("لا توجد وجهة HR مصرح بها");
    expect(container?.querySelector('[data-workspace]')).toBeNull();
    expect(mocks.mounted).not.toHaveBeenCalled(); expect(mocks.forbiddenQuery).not.toHaveBeenCalled();
  });
  it("has one heading and one navigation; mounts only the default permitted people workspace", async () => {
    mocks.allowed = new Set(["hr", "hrEmployees", "hrAttendance", "hrShifts", "hrLeaves", "hrHolidays", "hrAdvances", "hrRewards", "hrPayroll"]); await render();
    expect(container?.querySelectorAll("h1")).toHaveLength(1);
    expect(container?.querySelectorAll('[aria-label="وجهات الموارد البشرية"]')).toHaveLength(1);
    expect(links()).toHaveLength(6); expect(activeWorkspace()).toBe("people");
    expect(container?.querySelectorAll('[role="tab"]')).toHaveLength(0);
    expect(container?.querySelector('[aria-label="ملخص الموارد البشرية"]')).toBeNull();
    expect(mocks.mounted.mock.calls.every(([name]) => name === "people")).toBe(true);
    expect(mocks.forbiddenQuery).not.toHaveBeenCalled();
  });
  it("does not infer staff or payroll viewing from attendance viewing", async () => {
    mocks.allowed = new Set(["hr", "hrAttendance"]); await render();
    expect(activeWorkspace()).toBe("attendance"); expect(links()).toHaveLength(1);
    expect(container?.textContent).not.toContain("الرواتب"); expect(container?.textContent).not.toContain("دليل الموظفين المصرح");
    expect(mocks.forbiddenQuery).not.toHaveBeenCalled();
  });
  it("keeps legacy shifts as an initial intent in its own workspace, not nested fingerprint tabs", async () => {
    mocks.allowed = new Set(["hr", "hrShifts"]); mocks.search = "tab=shifts"; await render();
    expect(activeWorkspace()).toBe("schedule"); expect(container?.querySelector('[data-intent="shifts"]')).not.toBeNull();
    expect(mocks.setLocation).toHaveBeenCalledWith("/hr?tab=schedule&task=shifts", { replace: true });
    await act(async () => root?.unmount()); root = createRoot(container!);
    mocks.search = "tab=schedule&task=shifts"; mocks.setLocation.mockClear(); await render();
    expect(activeWorkspace()).toBe("schedule"); expect(container?.querySelector('[data-intent="shifts"]')).not.toBeNull();
    expect(mocks.setLocation).not.toHaveBeenCalled();
    expect(container?.querySelectorAll('[role="tab"]')).toHaveLength(0);
  });
  it("keeps the old attendance schedule link without requiring attendance view", async () => {
    mocks.allowed = new Set(["hr", "hrShifts"]); mocks.search = "tab=attendance&section=schedule"; await render();
    expect(activeWorkspace()).toBe("schedule"); expect(container?.querySelector('[data-intent="shifts"]')).not.toBeNull();
  });
  it("refuses an explicit forbidden payroll route instead of silently opening another page", async () => {
    mocks.allowed = new Set(["hr", "hrEmployees", "hrAttendance"]); mocks.search = "tab=payroll"; await render();
    expect(container?.textContent).toContain("لا تملك صلاحية الرواتب");
    expect(container?.querySelector('[data-workspace]')).toBeNull(); expect(mocks.mounted).not.toHaveBeenCalled();
  });
  it("holds content until permissions finish and shows a retryable permission error", async () => {
    mocks.allowed.add("hrEmployees"); mocks.loading = true; await render();
    expect(container?.querySelector('[data-workspace]')).toBeNull(); expect(links()).toHaveLength(0);
    mocks.loading = false; mocks.error = true; await render();
    expect(container?.textContent).toContain("تعذر التحقق من الصلاحيات");
    const retry = Array.from(container?.querySelectorAll("button") || []).find((item) => item.textContent?.includes("إعادة المحاولة"));
    await act(async () => retry?.click()); expect(mocks.retry).toHaveBeenCalledTimes(1);
    expect(mocks.mounted).not.toHaveBeenCalled();
  });
  it("guards a destination switch with one prompt and does not save or unmount the dirty task", async () => {
    mocks.allowed = new Set(["hrEmployees", "hrPayroll"]); await render();
    dirtyGuard = (event) => event.preventDefault(); window.addEventListener("milon:hr-before-navigation", dirtyGuard);
    const payroll = Array.from(links()).find((link) => link.getAttribute("href") === "/hr?tab=payroll") as HTMLAnchorElement;
    await act(async () => payroll.click());
    expect(document.body.textContent).toContain("توجد تعديلات غير محفوظة"); expect(activeWorkspace()).toBe("people");
    expect(mocks.setLocation).not.toHaveBeenCalled();
    const stay = Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent === "البقاء في المهمة");
    await act(async () => stay?.click()); expect(activeWorkspace()).toBe("people");
    await act(async () => payroll.click());
    const proceed = Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent === "تجاهل المسودة والانتقال");
    await act(async () => proceed?.click());
    expect(mocks.setLocation).toHaveBeenCalledWith("/hr?tab=payroll", { replace: false }); expect(activeWorkspace()).toBe("payroll");
    expect(mocks.forbiddenQuery).not.toHaveBeenCalled();
  });
});
