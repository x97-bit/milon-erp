// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({
  client: { users: { me: { query: vi.fn() } } },
  list: vi.fn(), profiles: vi.fn(), invalidate: vi.fn().mockResolvedValue(undefined),
  retry: vi.fn(), mutation: vi.fn(),
}));
vi.mock("@/lib/trpc", () => {
  const mutation = () => ({ mutate: calls.mutation, isPending: false });
  return { trpc: {
    useUtils: () => ({ client: calls.client, users: { list: { invalidate: calls.invalidate }, availableEmployeeProfiles: { invalidate: calls.invalidate } }, hr: { employees: { list: { invalidate: calls.invalidate } } }, permissions: { get: { invalidate: calls.invalidate } } }),
    users: {
      list: { useQuery: calls.list }, availableEmployeeProfiles: { useQuery: calls.profiles },
      create: { useMutation: mutation }, update: { useMutation: mutation }, delete: { useMutation: mutation },
      toggleActive: { useMutation: mutation }, changePassword: { useMutation: mutation },
    },
  } };
});
vi.mock("@/hooks/useSessionLogout", () => ({ useSessionLogout: () => ({ logout: vi.fn() }) }));
vi.mock("@/components/EmployeePermissionsDialog", () => ({
  EmployeePermissionsDialog: ({ account }: { account: { openId: string; username: string } }) => React.createElement("div", { role: "dialog", "data-target-account": account.openId }, `صلاحيات ${account.username}`),
  EmployeePermissionsEditor: () => React.createElement("div", { "data-permission-editor": true }),
}));

import { StoreStaffPermissionsPanel } from "../client/src/components/StoreStaffPermissionsPanel";
import HRStaffAccountsPanel from "../client/src/components/hr/workspace/HRStaffAccountsPanel";
import { WorkspaceLocaleProvider, WORKSPACE_LOCALE_KEY } from "../client/src/contexts/WorkspaceLocale";
import { publishSessionChange } from "../client/src/lib/sessionEvents";
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as any).React ??= React;

const owner = { openId: "fixture-owner", role: "store_admin", storeId: "fixture-store", username: "owner" };
const data = [
  { openId: "employee-one", storeId: "fixture-store", role: "user", username: "seller-one", displayName: "موظف تجريبي", isActive: true, employeeId: "hr-one",
    employeeProfile: { id: "hr-one", name: "موظف تجريبي", jobTitle: "بائع", departmentName: "الفرع" }, attendance: { today: { status: "present", date: "2026-12-08" } } },
  { openId: "platform-admin", storeId: "fixture-store", role: "admin", username: "platform-only", displayName: "حساب إداري", isActive: true, employeeId: null,
    employeeProfile: null, attendance: null },
  { openId: "other-store-employee", storeId: "other-store", role: "user", username: "other-store-only", displayName: "Other store", isActive: true, employeeId: "hr-other",
    employeeProfile: null, attendance: null },
];
const snapshot = (rows: unknown, extra: Record<string, unknown> = {}) => ({ data: rows, isLoading: false, isFetching: false, isError: false, isFetchedAfterMount: true, refetch: calls.retry, ...extra });
const button = (scope: ParentNode, text: string) => Array.from(scope.querySelectorAll<HTMLButtonElement>("button")).find(item => item.textContent?.includes(text));

describe("staff permissions: HR management and Settings shortcut", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  const render = async (child: React.ReactElement) => act(async () => root.render(React.createElement(WorkspaceLocaleProvider, null, child)));
  beforeEach(() => {
    localStorage.clear(); sessionStorage.clear();
    calls.client.users.me.query.mockReset().mockResolvedValue(owner);
    calls.list.mockReturnValue(snapshot(data));
    calls.profiles.mockReturnValue(snapshot([]));
    container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
  });
  afterEach(async () => { await act(async () => root.unmount()); container.remove(); localStorage.clear(); sessionStorage.clear(); vi.clearAllMocks(); });

  it("renders store employee attendance in HR and opens only that employee's permissions", async () => {
    // A server-verified owner does not depend on a persisted role hint.
    sessionStorage.setItem("authRole", "user");
    await render(React.createElement(HRStaffAccountsPanel));
    expect(container.textContent).toContain("موظف تجريبي");
    expect(container.textContent).toContain("حضور اليوم");
    expect(container.textContent).toContain("حاضر");
    expect(container.textContent).not.toContain("platform-only");
    expect(container.textContent).not.toContain("other-store-only");
    const action = container.querySelector<HTMLButtonElement>('[aria-label="صلاحيات موظف تجريبي"]');
    expect(action).toBeTruthy(); expect(action!.textContent).toContain("الصلاحيات");
    await act(async () => action!.click());
    expect(container.querySelector('[role="dialog"]')?.textContent).toContain("seller-one");
    expect(container.querySelector('[role="dialog"]')?.getAttribute("data-target-account")).toBe("employee-one");
    expect(calls.list).toHaveBeenCalledWith(undefined, expect.objectContaining({ refetchOnMount: "always", staleTime: 0 }));
  });

  it("limits the embedded employee profile to that employee's account and hides store-wide controls", async () => {
    const anotherEmployee = { ...data[0], openId: "employee-two", employeeId: "hr-two", username: "seller-two", displayName: "Second employee" };
    calls.list.mockReturnValue(snapshot([...data, anotherEmployee]));
    await render(React.createElement(HRStaffAccountsPanel, { employeeId: "hr-one" }));
    expect(container.querySelector('[data-hr-staff-accounts="profile"]')?.getAttribute("data-employee-id")).toBe("hr-one");
    expect(container.textContent).toContain("seller-one"); expect(container.textContent).not.toContain("seller-two");
    expect(container.querySelector("#employee-accounts-search")).toBeNull();
    expect(button(container, "تغيير كلمة المرور")).toBeUndefined(); expect(button(container, "خروج")).toBeUndefined();
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="صلاحيات موظف تجريبي"]')!.click());
    expect(container.querySelector('[role="dialog"]')?.getAttribute("data-target-account")).toBe("employee-one");
  });

  it("renders empty and retry states instead of exposing stale accounts", async () => {
    calls.list.mockReturnValue(snapshot([]));
    await render(React.createElement(HRStaffAccountsPanel));
    expect(container.textContent).toContain("لا توجد حسابات موظفين بعد");
    calls.list.mockReturnValue(snapshot(data, { isError: true }));
    await render(React.createElement(HRStaffAccountsPanel));
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(container.textContent).toContain("تعذّر تحميل حسابات الموظفين");
    expect(container.textContent).not.toContain("seller-one");
    expect(container.querySelector("[data-table-actions]")).toBeNull();
    await act(async () => button(container, "إعادة المحاولة")!.click());
    expect(calls.retry).toHaveBeenCalledOnce(); expect(calls.mutation).not.toHaveBeenCalled();
  });

  it("does not expose a pre-mount account cache as a verified response", async () => {
    calls.list.mockReturnValue(snapshot(data, { isFetchedAfterMount: false }));
    await render(React.createElement(HRStaffAccountsPanel));
    expect(container.textContent).not.toContain("seller-one");
    expect(container.querySelector("[data-table-actions]")).toBeNull();
    expect(container.querySelector(".pearl-branch-account-summary")?.textContent).toContain("جارٍ التحميل");
    expect(calls.mutation).not.toHaveBeenCalled();
  });

  it.each(["user", "admin", "root", "branch_manager"])("does not open account queries for verified %s, even with a forged owner hint", async role => {
    sessionStorage.setItem("authRole", "store_admin");
    calls.client.users.me.query.mockResolvedValue({ ...owner, role });
    await render(React.createElement(HRStaffAccountsPanel));
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    expect(container.textContent).not.toContain("seller-one");
    expect(calls.list).not.toHaveBeenCalled(); expect(calls.profiles).not.toHaveBeenCalled();
    expect(calls.mutation).not.toHaveBeenCalled();
  });

  it.each([null, { ...owner, openId: "" }, { ...owner, storeId: "" }])("does not open account data without a complete owner identity (%j)", async principal => {
    sessionStorage.setItem("authRole", "store_admin"); calls.client.users.me.query.mockResolvedValue(principal);
    await render(React.createElement(HRStaffAccountsPanel));
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    expect(calls.list).not.toHaveBeenCalled(); expect(calls.profiles).not.toHaveBeenCalled();
    expect(calls.mutation).not.toHaveBeenCalled();
  });

  it("closes the old account editor before rechecking a changed session", async () => {
    await render(React.createElement(HRStaffAccountsPanel));
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="صلاحيات موظف تجريبي"]')!.click());
    expect(container.querySelector('[role="dialog"]')).not.toBeNull();
    calls.client.users.me.query.mockResolvedValue({ ...owner, openId: "employee-one", role: "user" });
    await act(async () => publishSessionChange());
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    expect(container.textContent).not.toContain("seller-one"); expect(calls.mutation).not.toHaveBeenCalled();
  });

  it("keeps account reads closed until verification settles and offers retry after verification failure", async () => {
    let rejectVerification!: (reason: Error) => void;
    calls.client.users.me.query.mockReturnValueOnce(new Promise((_resolve, reject) => { rejectVerification = reject; }));
    await render(React.createElement(HRStaffAccountsPanel));
    expect(container.querySelector('[role="status"]')).not.toBeNull();
    expect(calls.list).not.toHaveBeenCalled(); expect(calls.profiles).not.toHaveBeenCalled();
    await act(async () => rejectVerification(new Error("synthetic verification failure")));
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    expect(calls.list).not.toHaveBeenCalled();
    calls.client.users.me.query.mockResolvedValue(owner);
    await act(async () => button(container, "إعادة المحاولة")!.click());
    expect(container.textContent).toContain("seller-one");
    expect(calls.client.users.me.query).toHaveBeenCalledTimes(2);
  });

  it.each(["ar", "en"])("keeps Settings a bilingual %s HR link without querying employees or mounting permissions", async language => {
    sessionStorage.setItem("authRole", "store_admin"); localStorage.setItem(WORKSPACE_LOCALE_KEY, language);
    await render(React.createElement(StoreStaffPermissionsPanel));
    const link = container.querySelector<HTMLAnchorElement>('a[href="/hr"]');
    expect(link).toBeTruthy();
    expect(link!.textContent).toContain(language === "en" ? "Open staff & permissions" : "فتح الموظفين والصلاحيات");
    expect(container.querySelector("section")?.getAttribute("dir")).toBe(language === "en" ? "ltr" : "rtl");
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(container.querySelector("input")).toBeNull();
    expect(calls.list).not.toHaveBeenCalled(); expect(calls.profiles).not.toHaveBeenCalled();
    expect(calls.client.users.me.query).not.toHaveBeenCalled(); expect(calls.mutation).not.toHaveBeenCalled();
  });
});
