// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RESTRICTED_EMPLOYEE_PERMISSIONS } from "../shared/employeePermissions";

const calls = vi.hoisted(() => ({ save: vi.fn(), query: vi.fn(), invalidate: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/trpc", () => ({ trpc: {
  useUtils: () => ({ permissions: { get: { invalidate: calls.invalidate } } }),
  permissions: {
    get: { useQuery: calls.query },
    save: { useMutation: () => ({ mutateAsync: calls.save, isPending: false }) },
  },
} }));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ children }: any) => React.createElement("div", null, children),
  DialogContent: ({ children }: any) => React.createElement("div", { role: "dialog" }, children),
  DialogDescription: ({ children }: any) => React.createElement("p", null, children),
  DialogFooter: ({ children }: any) => React.createElement("div", null, children),
  DialogHeader: ({ children }: any) => React.createElement("div", null, children),
  DialogTitle: ({ children }: any) => React.createElement("h2", null, children),
}));
vi.mock("@/components/ui/checkbox", () => ({ Checkbox: ({ checked, onCheckedChange, ...props }: any) => React.createElement("button", { type: "button", role: "checkbox", "aria-checked": checked, "aria-label": props["aria-label"], onClick: () => onCheckedChange(!checked) }) }));
vi.mock("@/components/ui/button", () => ({ Button: ({ children, ...props }: any) => React.createElement("button", props, children) }));
vi.mock("@/components/ui/input", () => ({ Input: (props: any) => React.createElement("input", props) }));

import { EmployeePermissionsDialog } from "../client/src/components/EmployeePermissionsDialog";
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

describe("EmployeePermissionsDialog", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  beforeEach(() => {
    vi.stubGlobal("React", React);
    calls.save.mockResolvedValue({ success: true });
    calls.query.mockReturnValue({ data: { userId: "staff-1", ...RESTRICTED_EMPLOYEE_PERMISSIONS, hrPayrollView: true }, isLoading: false, isFetching: false, isError: false, refetch: vi.fn() });
    container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
  });
  afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.clearAllMocks(); vi.unstubAllGlobals(); });

  it("loads all keys, reviews an HR grant, and sends only its delegable delta after both confirmations", async () => {
    const close = vi.fn();
    await act(async () => root.render(React.createElement(EmployeePermissionsDialog, { account: { openId: "staff-1", role: "user", username: "staff-one" }, onClose: close })));
    expect(calls.query).toHaveBeenCalledWith({ userId: "staff-1" }, expect.objectContaining({ enabled: true }));
    expect(container.querySelectorAll('[role="checkbox"]').length).toBeGreaterThan(45);
    const attendance = container.querySelector('[role="checkbox"][aria-label="عرض البصمة"]') as HTMLButtonElement;
    expect(attendance.getAttribute("aria-checked")).toBe("false");
    await act(async () => attendance.click());
    expect(calls.save).not.toHaveBeenCalled();
    const review = Array.from(container.querySelectorAll("button")).find(el => el.textContent?.includes("مراجعة وحفظ الصلاحيات"));
    await act(async () => review!.click());
    expect(container.querySelector('[data-save-review]')).not.toBeNull();
    expect(calls.save).not.toHaveBeenCalled();
    const sensitiveConfirmation = container.querySelector('[role="checkbox"][aria-label="تأكيد منح صلاحيات المال أو الموارد البشرية"]') as HTMLButtonElement;
    expect(sensitiveConfirmation).not.toBeNull();
    expect(sensitiveConfirmation.getAttribute("aria-checked")).toBe("false");
    const confirm = Array.from(container.querySelectorAll("button")).find(el => el.textContent?.includes("تأكيد الحفظ")) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    await act(async () => sensitiveConfirmation.click());
    expect(confirm.disabled).toBe(false);
    await act(async () => confirm.click());
    expect(calls.save).toHaveBeenCalledTimes(1);
    expect(calls.save.mock.calls[0][0]).toEqual({ userId: "staff-1", permissions: { hrAttendanceView: true } });
    expect(calls.invalidate).toHaveBeenCalledTimes(1);
    expect(calls.invalidate).toHaveBeenCalledWith({ userId: "staff-1" });
    expect(close).toHaveBeenCalledOnce();
  });
});
