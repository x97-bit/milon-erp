/* @vitest-environment jsdom */
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  view: new Set<string>(["hrEmployees"]), manage: new Set<string>(["hrEmployees"]),
  loading: false, error: false, search: "", setLocation: vi.fn(),
  principal: { data: { openId: "owner-synthetic", storeId: "store-synthetic", role: "store_admin" }, isLoading: false, isFetching: false, isError: false, isSuccess: true, refetch: vi.fn() },
  profile: { data: { id: "hr-person-1", name: "Synthetic person", status: "active", hireDate: "2026-12-01", employmentType: "full_time", baseSalary: 500000, salaryCurrency: "IQD" } as Record<string, unknown> | undefined, isLoading: false, isFetching: false, isError: false, isSuccess: true, refetch: vi.fn() },
  queryCalls: [] as Array<{ name: string; input: unknown; enabled: boolean }>,
  protectedCalls: [] as string[], panelScopes: [] as Array<string | undefined>, mutationCalls: [] as unknown[],
  panelMounts: 0, panelUnmounts: 0, accountDirty: false, accountPending: false, accountLeaveEvents: [] as Event[],
}));

const liveClient = {
  users: { me: { query: async () => {
    mocks.queryCalls.push({ name: "users.me", input: undefined, enabled: true });
    if (mocks.principal.isError) throw new Error("Mock live principal failure");
    if (mocks.principal.isLoading || mocks.principal.isFetching || !mocks.principal.isSuccess) return new Promise<never>(() => {});
    return mocks.principal.data;
  } } },
  hr: { employees: { getById: { query: async (input: unknown) => {
    mocks.queryCalls.push({ name: "hr.employees.getById.live", input, enabled: true });
    if (mocks.profile.isError) throw new Error("Mock live profile failure");
    if (mocks.profile.isLoading) return new Promise<never>(() => {});
    return mocks.profile.data;
  } } } },
};

function query(name: string, result: () => unknown) {
  return (input: unknown, options?: { enabled?: boolean }) => {
    mocks.queryCalls.push({ name, input, enabled: options?.enabled !== false });
    return result();
  };
}
function mutation() {
  return { useMutation: () => ({ isPending: false, mutate: (input: unknown) => mocks.mutationCalls.push(input) }) };
}
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({
  canView: (page: string) => mocks.view.has(page), canManage: (page: string) => mocks.manage.has(page),
  isLoading: mocks.loading, isError: mocks.error, isAdmin: true, refetch: vi.fn(),
}) }));
vi.mock("@/lib/trpc", () => ({ trpc: {
  users: {
    me: { useQuery: query("users.me", () => mocks.principal) },
    list: { useQuery: () => { mocks.protectedCalls.push("users.list"); return { data: [] }; } },
    availableEmployeeProfiles: { useQuery: () => { mocks.protectedCalls.push("users.availableEmployeeProfiles"); return { data: [] }; } },
  },
  permissions: { get: { useQuery: () => { mocks.protectedCalls.push("permissions.get-target"); return { data: {} }; } } },
  useUtils: () => ({ client: liveClient, hr: { employees: { invalidate: vi.fn() }, departments: { invalidate: vi.fn() }, payroll: { invalidate: vi.fn() } } }),
  hr: {
    employees: {
      list: { useQuery: query("hr.employees.list", () => ({ data: [{ id: "hr-person-1", name: "Synthetic person", status: "active", hireDate: "2026-12-01" }], isLoading: false, isFetching: false, isError: false })) },
      getById: { useQuery: query("hr.employees.getById", () => mocks.profile) },
      performance: { useQuery: query("hr.employees.performance", () => ({ data: [] })) },
      create: mutation(), update: mutation(), delete: mutation(),
    },
    departments: { list: { useQuery: query("hr.departments.list", () => ({ data: [] })) }, create: mutation(), update: mutation(), delete: mutation() },
  },
} }));
// The panel agent owns the CRUD UI. This mock deliberately issues all account
// reads on mount, making an incorrect workspace gate immediately observable.
vi.mock("@/components/hr/workspace/HRStaffAccountsPanel", async () => {
  const { trpc } = await import("@/lib/trpc");
  const awaitGuard = await import("@/lib/navigationLeaveGuard");
  return { default: ({ employeeId }: { employeeId?: string }) => {
    const [draft, setDraft] = React.useState("");
    const { useWorkspaceLeaveGuard } = awaitGuard;
    useWorkspaceLeaveGuard(Boolean(draft) || mocks.accountPending, "Synthetic account draft", mocks.accountPending);
    React.useEffect(() => {
      mocks.panelMounts += 1;
      const beforeLeave = (event: Event) => {
        mocks.accountLeaveEvents.push(event);
        if (mocks.accountDirty || mocks.accountPending) event.preventDefault();
      };
      const beforeHRLeave = (event: Event) => {
        if (!event.cancelable || event.defaultPrevented) return;
        if (!mocks.accountPending && (!mocks.accountDirty || window.confirm("Synthetic account draft"))) return;
        event.preventDefault();
        (event as CustomEvent).detail.handled = true;
      };
      window.addEventListener("milon:hr-before-navigation", beforeHRLeave);
      window.addEventListener("milon:hr-before-account-leave", beforeLeave);
      return () => {
        mocks.panelUnmounts += 1;
        window.removeEventListener("milon:hr-before-navigation", beforeHRLeave);
        window.removeEventListener("milon:hr-before-account-leave", beforeLeave);
      };
    }, []);
    mocks.panelScopes.push(employeeId);
    trpc.users.list.useQuery();
    trpc.users.availableEmployeeProfiles.useQuery();
    trpc.permissions.get.useQuery(undefined);
    return createElement("div", { "data-account-scope": employeeId || "store" }, "Mock account panel",
      createElement("input", { "data-account-draft": true, value: draft, onChange: (event: React.ChangeEvent<HTMLInputElement>) => { setDraft(event.target.value); mocks.accountDirty = true; } }));
  } };
});
vi.mock("wouter", () => ({ useSearch: () => mocks.search, useLocation: () => ["/hr", mocks.setLocation] }));
vi.mock("@/contexts/WorkspaceLocale", () => ({ useWorkspaceLanguage: () => ({ text: (ar: string, _en: string) => ar, isRtl: true }) }));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: { open: boolean; children: React.ReactNode }) => open ? createElement("div", null, children) : null,
  DialogContent: ({ children }: { children: React.ReactNode }) => createElement("div", null, children),
  DialogFooter: ({ children }: { children: React.ReactNode }) => createElement("footer", null, children),
  DialogHeader: ({ children }: { children: React.ReactNode }) => createElement("header", null, children),
  DialogTitle: ({ children }: { children: React.ReactNode }) => createElement("h2", null, children),
  useDialogComposition: () => ({ isComposing: () => false, setComposing: vi.fn(), justEndedComposing: () => false, markCompositionEnd: vi.fn() }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/hr/workspace/HRAttendanceWorkspace", () => ({ default: () => createElement("div", { "data-attendance": true }, "Attendance only") }));
vi.mock("@/components/hr/workspace/HRScheduleWorkspace", () => ({ default: () => createElement("div", null, "Schedule") }));
vi.mock("@/components/hr/workspace/HRTimeOffWorkspace", () => ({ default: () => createElement("div", null, "Time off") }));
vi.mock("@/components/hr/workspace/HREntitlementsWorkspace", () => ({ default: () => createElement("div", null, "Entitlements") }));
vi.mock("@/components/hr/workspace/HRPayrollWorkspace", () => ({ default: () => createElement("div", { "data-payroll": true }, "Payroll") }));

import HRPeopleWorkspace from "@/components/hr/workspace/HRPeopleWorkspace";
import HRManagement from "@/pages/HRManagement";
import { installWorkspaceLeaveGuard, confirmWorkspaceLeave } from "@/lib/navigationLeaveGuard";
import { hrPeopleAccountEmployeeId, isHRPeopleAccountPrincipal } from "@/components/hr/workspace/HRPeopleAccountAccess";
import { publishSessionChange } from "@/lib/sessionEvents";
let host: HTMLDivElement;
let root: Root;
let uninstallGuard: () => void;
async function render(component = createElement(HRPeopleWorkspace)) {
  await act(async () => { root.render(component); await Promise.resolve(); });
}
function button(label: string) {
  const match = [...host.querySelectorAll("button")].find((item) => item.textContent?.includes(label));
  if (!match) throw new Error(`Missing button: ${label}`);
  return match;
}
async function click(label: string) { await act(async () => button(label).click()); }
function enabled(name: string) { return mocks.queryCalls.filter((entry) => entry.name === name && entry.enabled); }
function scope() { return host.querySelector("[data-account-scope]")?.getAttribute("data-account-scope"); }

async function editAccountDraft(value: string) {
  const input = host.querySelector<HTMLInputElement>("[data-account-draft]")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  return input;
}
async function clickDestination(destination: string, options: MouseEventInit = {}) {
  const link = host.querySelector<HTMLAnchorElement>(`[data-hr-support-navigation] a[href="/hr?tab=${destination}"]`)!;
  if (!link) throw new Error(`Missing HR destination: ${destination}`);
  const event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...options });
  await act(async () => { link.dispatchEvent(event); });
  return event;
}

beforeEach(() => {
  vi.stubGlobal("React", React);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  sessionStorage.clear(); localStorage.clear();
  mocks.view = new Set(["hrEmployees"]); mocks.manage = new Set(["hrEmployees"]); mocks.loading = false; mocks.error = false; mocks.search = "";
  mocks.principal = { data: { openId: "owner-synthetic", storeId: "store-synthetic", role: "store_admin" }, isLoading: false, isFetching: false, isError: false, isSuccess: true, refetch: vi.fn() };
  mocks.profile = { data: { id: "hr-person-1", storeId: "store-synthetic", name: "Synthetic person", status: "active", hireDate: "2026-12-01", employmentType: "full_time", baseSalary: 500000, salaryCurrency: "IQD" }, isLoading: false, isFetching: false, isError: false, isSuccess: true, refetch: vi.fn() };
  mocks.queryCalls = []; mocks.protectedCalls = []; mocks.panelScopes = []; mocks.mutationCalls = []; mocks.setLocation.mockReset();
  mocks.panelMounts = 0; mocks.panelUnmounts = 0; mocks.accountDirty = false; mocks.accountPending = false; mocks.accountLeaveEvents = [];
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
  window.history.replaceState({}, "", "/hr");
  uninstallGuard = installWorkspaceLeaveGuard();
  vi.spyOn(window, "confirm").mockReturnValue(false);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); uninstallGuard(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("canonical HR people account integration", () => {
  it("leaves /hr as the employee directory and does not request any account list by default", async () => {
    await render(createElement(HRManagement));
    expect(host.textContent).toContain("دليل الموظفين");
    expect(host.textContent).toContain("حسابات الموظفين");
    expect(host.querySelectorAll("h1")).toHaveLength(1);
    expect(scope()).toBeUndefined(); expect(mocks.protectedCalls).toEqual([]);
    expect(enabled("hr.employees.list").length).toBeGreaterThan(0);
    expect(enabled("hr.employees.performance")).toHaveLength(0);
    expect(enabled("hr.departments.list")).toHaveLength(0);
    expect(host.textContent).not.toContain("500,000");
  });

  it("opens store-wide accounts only on the explicit secondary task for a live store owner", async () => {
    await render();
    expect(mocks.protectedCalls).toHaveLength(0);
    await click("حسابات الموظفين");
    expect(scope()).toBe("store");
    expect(mocks.panelScopes.every((id) => id === undefined)).toBe(true);
    expect(mocks.protectedCalls).toEqual(["users.list", "users.availableEmployeeProfiles", "permissions.get-target"]);
    expect(mocks.queryCalls.filter((entry) => entry.name === "hr.employees.list").at(-1)?.enabled).toBe(false);
    await click("العودة إلى الدليل"); expect(scope()).toBeUndefined(); expect(host.textContent).toContain("دليل الموظفين");
  });

  it.each(["admin", "root"])("keeps platform %s administration separate from store HR accounts without hiding HR employee records", async (role) => {
    mocks.principal.data.role = role;
    await render();
    expect(host.textContent).toContain("دليل الموظفين");
    expect(host.textContent).not.toContain("حسابات الموظفين");
    await click("فتح الملف");
    expect(host.textContent).toContain("ملف الموظف — Synthetic person");
    expect(host.textContent).not.toContain("الحساب والصلاحيات");
    expect(mocks.protectedCalls).toHaveLength(0);
    await render(createElement(HRPeopleWorkspace, { initialTask: "accounts" }));
    expect(scope()).toBeUndefined();
    expect(host.textContent).toContain("لا تملك صلاحية إدارة حسابات الموظفين");
    expect(mocks.protectedCalls).toHaveLength(0);
  });

  it("passes the stable selected HR employee ID rather than a name/account ID, and returns to the same profile", async () => {
    await render(); await click("فتح الملف");
    expect(mocks.protectedCalls).toHaveLength(0);
    await click("الحساب والصلاحيات");
    expect(scope()).toBe("hr-person-1"); expect(mocks.panelScopes).toEqual(["hr-person-1"]);
    expect(host.textContent).not.toContain("500,000");
    await click("العودة إلى ملف الموظف");
    expect(scope()).toBeUndefined(); expect(host.textContent).toContain("ملف الموظف — Synthetic person");
    expect(enabled("hr.employees.getById").at(-1)?.input).toEqual({ id: "hr-person-1" });
  });

  it("retains the mounted account draft and protected-read counts through ordinary focus, visibility and pageshow", async () => {
    await render(); await click("فتح الملف"); await click("الحساب والصلاحيات");
    const input = await editAccountDraft("Unsubmitted password / permission draft");
    const principalReads = enabled("users.me").length;
    const employeeReads = enabled("hr.employees.getById.live").length;
    const protectedReads = [...mocks.protectedCalls];
    const visibility = vi.spyOn(document, "visibilityState", "get");
    for (const state of ["hidden", "visible"] as const) {
      visibility.mockReturnValue(state);
      await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
      expect(host.querySelector("[data-account-draft]")).toBe(input);
      expect(input.value).toBe("Unsubmitted password / permission draft");
    }
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: false }));
      window.dispatchEvent(new Event("focus"));
    });
    expect(scope()).toBe("hr-person-1");
    expect(host.querySelector("[data-account-draft]")).toBe(input);
    expect(mocks.panelMounts).toBe(1); expect(mocks.panelUnmounts).toBe(0);
    expect(enabled("users.me")).toHaveLength(principalReads);
    expect(enabled("hr.employees.getById.live")).toHaveLength(employeeReads);
    expect(mocks.protectedCalls).toEqual(protectedReads);
    expect(mocks.accountLeaveEvents).toHaveLength(0);
  });

  it.each(["dirty", "pending"])("honors one canceled %s account return to the directory or same employee record", async (state) => {
    for (const employeeScoped of [false, true]) {
      await render(createElement(HRPeopleWorkspace, { key: String(employeeScoped), initialTask: "accounts", initialEmployeeId: employeeScoped ? "hr-person-1" : null }));
      const expectedScope = employeeScoped ? "hr-person-1" : "store";
      const returnLabel = employeeScoped ? "العودة إلى ملف الموظف" : "العودة إلى الدليل";
      expect(scope()).toBe(expectedScope);
      const input = await editAccountDraft("Keep this account draft");
      mocks.accountDirty = state === "dirty"; mocks.accountPending = state === "pending";
      mocks.accountLeaveEvents = [];
      await click(returnLabel);
      expect(scope()).toBe(expectedScope);
      expect(host.querySelector("[data-account-draft]")).toBe(input);
      expect(input.value).toBe("Keep this account draft");
      expect(mocks.accountLeaveEvents).toHaveLength(1);
      expect(mocks.accountLeaveEvents[0]).toBeInstanceOf(Event);
      expect(mocks.accountLeaveEvents[0]).not.toBeInstanceOf(CustomEvent);
      expect(mocks.accountLeaveEvents[0].cancelable).toBe(true);
      expect(mocks.accountLeaveEvents[0].defaultPrevented).toBe(true);
      expect(mocks.mutationCalls).toHaveLength(0);
      mocks.accountDirty = false; mocks.accountPending = false;
      await click(returnLabel);
      expect(mocks.accountLeaveEvents).toHaveLength(2);
      expect(scope()).toBeUndefined();
      expect(host.textContent).toContain(employeeScoped ? "ملف الموظف — Synthetic person" : "دليل الموظفين");
    }
  });

  it.each(["dirty", "pending"])("honors one canceled %s top-destination navigation without a bypass discard dialog", async (state) => {
    mocks.view.add("hrAttendance"); mocks.search = "tab=people";
    await render(createElement(HRManagement)); await click("حسابات الموظفين");
    const input = await editAccountDraft("Retain on canceled top navigation");
    mocks.accountDirty = state === "dirty"; mocks.accountPending = state === "pending";
    mocks.accountLeaveEvents = []; mocks.setLocation.mockReset();
    const event = await clickDestination("attendance");
    expect(event.defaultPrevented).toBe(true);
    expect(window.confirm).toHaveBeenCalledTimes(state === "dirty" ? 1 : 0);
    expect(mocks.accountLeaveEvents).toHaveLength(0);
    expect(mocks.setLocation).not.toHaveBeenCalled();
    expect(scope()).toBe("store"); expect(host.querySelector("[data-account-draft]")).toBe(input);
    expect(document.body.textContent).not.toContain("تجاهل المسودة والانتقال");
    expect(mocks.mutationCalls).toHaveLength(0);
    mocks.accountDirty = false; mocks.accountPending = false;
    vi.mocked(window.confirm).mockReturnValue(true);
    await clickDestination("attendance");
    expect(mocks.accountLeaveEvents).toHaveLength(0);
    expect(mocks.setLocation).toHaveBeenCalledTimes(1);
    expect(mocks.setLocation).toHaveBeenCalledWith("/hr?tab=attendance", { replace: false });
    expect(scope()).toBeUndefined(); expect(host.querySelector("[data-attendance]")).not.toBeNull();
  });

  it.each(["tab=people", "tab=people&task=accounts&employeeId=hr-person-1"])("does not guard or discard the account draft for current people navigation from %s", async (search) => {
    mocks.view.add("hrAttendance"); mocks.search = search;
    await render(createElement(HRManagement));
    if (search === "tab=people") await click("حسابات الموظفين");
    const input = await editAccountDraft("Same page stays intact");
    mocks.accountPending = true;
    await clickDestination("people");
    expect(mocks.accountLeaveEvents).toHaveLength(0);
    expect(host.querySelector("[data-account-draft]")).toBe(input);
    expect(input.value).toBe("Same page stays intact");
    expect(document.body.textContent).not.toContain("تجاهل المسودة والانتقال");
  });

  it("still uses the original employee-editor guard for departing top navigation", async () => {
    mocks.view.add("hrAttendance"); mocks.search = "tab=people";
    await render(createElement(HRManagement)); await click("فتح الملف"); await click("تعديل الملف");
    const input = host.querySelector<HTMLInputElement>("#hr-people-name")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "Keep employee draft");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    mocks.setLocation.mockReset();
    await clickDestination("attendance");
    expect(mocks.setLocation).not.toHaveBeenCalled();
    expect(input.value).toBe("Keep employee draft");
    expect(window.confirm).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).not.toContain("تجاهل المسودة والانتقال");
    expect(mocks.accountLeaveEvents).toHaveLength(0);
    expect(mocks.mutationCalls).toHaveLength(0);
  });

  it.each(["directory", "accounts"])("denies employees even with forged owner storage/isAdmin and users/HR grants for %s", async (task) => {
    sessionStorage.setItem("authRole", "store_admin"); localStorage.setItem("authRole", "root");
    mocks.principal.data.role = "user";
    mocks.view.add("users"); mocks.manage.add("users");
    await render(createElement(HRPeopleWorkspace, { initialTask: task }));
    expect(scope()).toBeUndefined(); expect(mocks.protectedCalls).toHaveLength(0);
    if (task === "directory") {
      expect(host.textContent).not.toContain("حسابات الموظفين");
      await click("فتح الملف"); expect(host.textContent).not.toContain("الحساب والصلاحيات");
    } else expect(host.textContent).toContain("لا تملك صلاحية إدارة حسابات الموظفين");
    expect(mocks.protectedCalls).toHaveLength(0);
  });

  it.each(["loading", "fetching", "error", "incomplete"])("fails closed for stale principal in %s state", async (state) => {
    if (state === "loading") mocks.principal.isLoading = true;
    if (state === "fetching") mocks.principal.isFetching = true;
    if (state === "error") mocks.principal.isError = true;
    if (state === "incomplete") mocks.principal.isSuccess = false;
    await render(createElement(HRPeopleWorkspace, { initialTask: "accounts" }));
    expect(scope()).toBeUndefined(); expect(mocks.protectedCalls).toHaveLength(0);
  });

  it.each(["loading", "error"])("does not mount principal or business data while HR grants are %s", async (state) => {
    mocks.loading = state === "loading"; mocks.error = state === "error";
    await render(createElement(HRPeopleWorkspace, { initialTask: "accounts" }));
    expect(enabled("users.me")).toHaveLength(0); expect(mocks.protectedCalls).toHaveLength(0);
    expect(mocks.queryCalls.filter((entry) => entry.enabled)).toHaveLength(0);
  });

  it("unmounts and stops account queries immediately when live grants fail after opening", async () => {
    await render(); await click("حسابات الموظفين"); expect(scope()).toBe("store");
    mocks.protectedCalls = []; mocks.error = true;
    await render(); expect(scope()).toBeUndefined(); expect(mocks.protectedCalls).toHaveLength(0);
  });

  it("keeps HR-only and attendance employees outside people/accounts and never widens payroll", async () => {
    mocks.principal.data.role = "user"; mocks.view = new Set(["hr", "hrAttendance"]);
    await render(createElement(HRManagement));
    expect(host.querySelector("[data-attendance]")).not.toBeNull();
    expect(enabled("users.me")).toHaveLength(0); expect(enabled("hr.employees.list")).toHaveLength(0);
    expect(mocks.protectedCalls).toHaveLength(0);
    mocks.search = "tab=people&task=accounts";
    await render(createElement(HRManagement));
    expect(scope()).toBeUndefined(); expect(mocks.protectedCalls).toHaveLength(0);
    mocks.search = "tab=payroll";
    await render(createElement(HRManagement));
    expect(host.querySelector("[data-payroll]")).toBeNull(); expect(mocks.protectedCalls).toHaveLength(0);
  });

  it("resolves canonical account/profile deep links inside people, verifies the employee, then returns to that record", async () => {
    mocks.search = "tab=people&task=accounts&employeeId=hr-person-1";
    await render(createElement(HRManagement));
    expect(scope()).toBe("hr-person-1");
    expect(enabled("hr.employees.list")).toHaveLength(0);
    await click("العودة إلى ملف الموظف");
    expect(scope()).toBeUndefined(); expect(host.textContent).toContain("ملف الموظف — Synthetic person");
  });

  it.each(["tab=people&task=accounts&employeeId=", "tab=people&task=accounts&employeeId=a&employeeId=b", "tab=attendance&task=accounts", "tab=unknown&task=accounts", "tab=people&task=profile", "tab=people&task=accounts&tab=payroll"])("rejects forged/ambiguous task params: %s", async (search) => {
    mocks.view.add("hrAttendance"); mocks.search = search;
    await render(createElement(HRManagement));
    expect(host.textContent).toContain("رابط مهمة الموظف غير صالح");
    expect(enabled("users.me")).toHaveLength(0); expect(mocks.protectedCalls).toHaveLength(0);
    expect(enabled("hr.employees.list")).toHaveLength(0);
    expect(mocks.setLocation).not.toHaveBeenCalled();
  });

  it.each(["foreign", "loading", "error", "missing"])("never mounts accounts for an unverified %s employee scope", async (state) => {
    if (state === "foreign") mocks.profile.data = { id: "other-store-person" };
    if (state === "loading") mocks.profile.isLoading = true;
    if (state === "error") mocks.profile.isError = true;
    if (state === "missing") mocks.profile.data = undefined;
    mocks.search = "tab=people&task=accounts&employeeId=hr-person-1";
    await render(createElement(HRManagement));
    expect(scope()).toBeUndefined(); expect(mocks.protectedCalls).toHaveLength(0);
    expect(enabled("hr.employees.getById.live").at(-1)?.input).toEqual({ id: "hr-person-1" });
  });

  it("does not offer accounts during a profile edit, preserves draft guard and keeps payroll fields absent", async () => {
    await render(); await click("فتح الملف"); await click("تعديل الملف");
    expect(host.textContent).not.toContain("الحساب والصلاحيات");
    expect(host.querySelector("#hr-people-base-salary")).toBeNull();
    const input = host.querySelector<HTMLInputElement>("#hr-people-name")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "Changed draft");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(confirmWorkspaceLeave("/hr?tab=people", "/inventory")).toBe(false);
    expect(input.value).toBe("Changed draft"); expect(mocks.mutationCalls).toHaveLength(0); expect(mocks.protectedCalls).toHaveLength(0);
  });

  it("preserves the directory search and service filter on account round-trip", async () => {
    await render();
    const searchInput = host.querySelector<HTMLInputElement>("#hr-people-search")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(searchInput, "Synthetic");
      searchInput.dispatchEvent(new Event("input", { bubbles: true }));
      searchInput.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await click("حسابات الموظفين"); await click("العودة إلى الدليل");
    expect(host.querySelector<HTMLInputElement>("#hr-people-search")?.value).toBe("Synthetic");
    expect(enabled("hr.employees.list").at(-1)?.input).toEqual({ status: "active" });
    expect(host.textContent).toContain("Synthetic person");
  });

  it("opens a direct profile link with no account reads until the owner explicitly asks", async () => {
    mocks.search = "tab=people&task=profile&employeeId=hr-person-1";
    await render(createElement(HRManagement));
    expect(host.textContent).toContain("ملف الموظف — Synthetic person");
    expect(mocks.protectedCalls).toHaveLength(0); expect(enabled("hr.employees.list")).toHaveLength(0);
    await click("الحساب والصلاحيات"); expect(scope()).toBe("hr-person-1");
  });

  it("closes the profile account panel on store switch and rejects the old same-ID cached profile", async () => {
    await render(); await click("فتح الملف"); await click("الحساب والصلاحيات");
    expect(scope()).toBe("hr-person-1"); mocks.protectedCalls = [];
    mocks.principal.data = { openId: "new-owner", storeId: "new-store", role: "store_admin" };
    await act(async () => publishSessionChange());
    expect(scope()).toBeUndefined(); expect(mocks.protectedCalls).toHaveLength(0);
    expect(host.textContent).toContain("ملف الموظف غير متاح");
    expect(enabled("hr.employees.getById.live")).toHaveLength(2);
  });

  it("closes accounts on owner-to-employee session switch without issuing protected reads", async () => {
    await render(); await click("حسابات الموظفين"); expect(scope()).toBe("store");
    mocks.protectedCalls = []; mocks.principal.data.role = "user";
    await act(async () => publishSessionChange());
    expect(scope()).toBeUndefined(); expect(mocks.protectedCalls).toHaveLength(0);
    expect(host.textContent).toContain("لا تملك صلاحية إدارة حسابات الموظفين");
  });

  it("closes immediately for pagehide and re-verifies BFCache before reopening any protected account data", async () => {
    await render(createElement(HRPeopleWorkspace, { initialTask: "accounts" }));
    expect(scope()).toBe("store"); expect(mocks.panelMounts).toBe(1);
    const reads = enabled("users.me").length;
    mocks.protectedCalls = [];
    await act(async () => { window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })); });
    expect(scope()).toBeUndefined(); expect(mocks.panelUnmounts).toBe(1);
    mocks.principal.isLoading = true;
    await act(async () => { window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })); });
    expect(enabled("users.me")).toHaveLength(reads + 1);
    expect(scope()).toBeUndefined(); expect(mocks.protectedCalls).toHaveLength(0);
    mocks.principal.isLoading = false; mocks.principal.data.role = "user";
    await act(async () => { window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })); });
    expect(scope()).toBeUndefined(); expect(mocks.protectedCalls).toHaveLength(0);
    expect(host.textContent).toContain("لا تملك صلاحية إدارة حسابات الموظفين");
  });

  it("closes for an identity handoff before live verification resolves, even while the account draft is pending", async () => {
    await render(createElement(HRPeopleWorkspace, { initialTask: "accounts" }));
    await editAccountDraft("Old owner draft"); mocks.accountPending = true;
    mocks.principal.isLoading = true; mocks.protectedCalls = [];
    await act(async () => publishSessionChange());
    expect(scope()).toBeUndefined(); expect(mocks.panelUnmounts).toBe(1);
    expect(mocks.protectedCalls).toHaveLength(0); expect(mocks.accountLeaveEvents).toHaveLength(0);
    mocks.principal.isLoading = false; mocks.principal.data = { openId: "other-owner", storeId: "other-store", role: "store_admin" };
    await act(async () => publishSessionChange());
    expect(scope()).toBe("store"); expect(mocks.panelMounts).toBe(2);
    expect(host.querySelector<HTMLInputElement>("[data-account-draft]")?.value).toBe("");
  });

  it("rejects employee IDs beyond the database max64 bound", async () => {
    expect(hrPeopleAccountEmployeeId("a".repeat(64))).toBe("a".repeat(64));
    expect(hrPeopleAccountEmployeeId("a".repeat(65))).toBeNull();
    mocks.search = `tab=people&task=accounts&employeeId=${"a".repeat(65)}`;
    await render(createElement(HRManagement));
    expect(host.textContent).toContain("رابط مهمة الموظف غير صالح");
    expect(enabled("users.me")).toHaveLength(0); expect(mocks.protectedCalls).toHaveLength(0);
  });

  it("requires an identified current store owner, not platform roles or HR grants", () => {
    expect(isHRPeopleAccountPrincipal({ role: "store_admin", openId: "owner", storeId: "store" })).toBe(true);
    for (const role of ["admin", "root", "user", "store_owner", "platform_admin", "manager", ""]) expect(isHRPeopleAccountPrincipal({ role, openId: "employee", storeId: "store" })).toBe(false);
    expect(isHRPeopleAccountPrincipal({ role: "store_admin" })).toBe(false); expect(isHRPeopleAccountPrincipal(null)).toBe(false);
  });
});
