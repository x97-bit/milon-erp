import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { RESTRICTED_EMPLOYEE_PERMISSIONS } from "../shared/employeePermissions";
import {
  employeeEditableKeys, employeePermissionGroups, ownerOnlyPermissionKeys,
  setEmployeePermission, snapshotEmployeePermissions,
} from "../client/src/config/employeePermissionCatalog";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("store staff permissions in HR", () => {
  it("accounts for every server permission once, without offering owner-only capabilities as checkboxes", () => {
    const all = Object.keys(RESTRICTED_EMPLOYEE_PERMISSIONS);
    expect(new Set([...employeeEditableKeys, ...ownerOnlyPermissionKeys]).size).toBe(all.length);
    expect([...employeeEditableKeys, ...ownerOnlyPermissionKeys].sort()).toEqual(all.sort());
    expect(new Set(employeeEditableKeys).size).toBe(employeeEditableKeys.length);
    expect(employeePermissionGroups.some(group => group.title.includes("الحضور") && group.permissions.some(item => item.id === "hrAttendanceManage"))).toBe(true);
  });

  it("takes explicit grants only and preserves unrelated flags while toggling", () => {
    const snapshot = snapshotEmployeePermissions({ salesView: true, hrPayrollView: true, usersManage: true, inventoryView: null });
    expect(snapshot.inventoryView).toBe(false);
    const next = setEmployeePermission(snapshot, "salesAdd", false);
    expect(next.hrPayrollView).toBe(true);
    expect(next.usersManage).toBe(true); // Preserve legacy data, but never offer a checkbox for it.
    expect(setEmployeePermission(next, "usersManage", false)).toBe(next);
  });

  it("keeps Settings an HR shortcut and never auto-saves a checkbox in the verified account surface", () => {
    const settings = read("../client/src/pages/Settings.tsx");
    const shortcut = read("../client/src/components/StoreStaffPermissionsPanel.tsx");
    const panel = read("../client/src/components/hr/workspace/HRStaffAccountsPanel.tsx");
    const access = read("../client/src/components/hr/workspace/hrStaffAccountsAccess.tsx");
    const dialog = read("../client/src/components/EmployeePermissionsDialog.tsx");
    expect(settings).toContain('sessionStorage.getItem("authRole") === "store_admin"');
    expect(settings).toMatch(/\{isStoreOwner && \([\s\S]*?<StoreStaffPermissionsPanel \/>[\s\S]*?\)\}/);
    expect(shortcut).toContain('href="/hr"');
    expect(shortcut).not.toContain("trpc.");
    expect(shortcut).not.toContain("<EmployeePermissionsDialog");
    expect(panel).toContain("<StaffAccountsAccess>");
    expect(access).toContain("client.users.me.query");
    expect(panel).not.toContain('sessionStorage.getItem("authRole")');
    expect(panel).toContain('account.role === "user"');
    expect(panel).toContain("account.storeId === principal.storeId");
    expect(panel).toContain("employeeProfile");
    expect(dialog).toContain("trpc.permissions.get.useQuery");
    expect(dialog).toContain("trpc.permissions.save.useMutation");
    expect(dialog).toContain("buildChangedEmployeePermissionPayload(baseline, draft)");
    expect(dialog).toContain("data-save-review");
    expect(dialog).toContain("مراجعة وحفظ الصلاحيات");
    expect(dialog).toContain("تأكيد منح صلاحيات المال أو الموارد البشرية");
    expect(dialog).toContain("onClick={() => void confirmSave()}");
    expect(dialog).not.toMatch(/onCheckedChange=[^\n]*save\.mutate/);
    expect(panel).toContain("<EmployeePermissionsDialog");
    expect(panel).not.toContain("auto-save on toggle");
  });
});
