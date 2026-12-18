import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DELEGABLE_EMPLOYEE_PERMISSION_KEYS,
  OWNER_ONLY_EMPLOYEE_PERMISSION_KEYS,
  RESTRICTED_EMPLOYEE_PERMISSIONS,
  buildNewEmployeePermissions,
} from "../shared/employeePermissions";
import {
  buildChangedEmployeePermissionPayload,
  employeeEditableKeys,
  employeePermissionById,
  employeePermissionGroups,
  employeeSensitivePermissionKeys,
  setEmployeePermission,
  snapshotEmployeePermissions,
} from "../client/src/config/employeePermissionCatalog";
import { allNavItems } from "../client/src/config/storeNavigation";
import { assertAccountingPeriodOwner } from "./accountingPeriodAuthorization";

const accountingKeys = ["accountingView", "accountingManage"] as const;

describe("expense and period-closing employee permission contract", () => {
  it("offers the existing accounting flags once in a unique, discoverable group", () => {
    const groups = employeePermissionGroups.filter(group => group.title === "المصروفات والإقفال");
    expect(groups).toHaveLength(1);
    expect(groups[0].permissions.map(permission => permission.id)).toEqual(accountingKeys);
    expect(new Set(employeePermissionGroups.map(group => group.title)).size).toBe(employeePermissionGroups.length);
    const ids = employeePermissionGroups.flatMap(group => group.permissions.map(permission => permission.id));
    expect(new Set(ids).size).toBe(ids.length);
    expect([...ids].sort()).toEqual([...DELEGABLE_EMPLOYEE_PERMISSION_KEYS].sort());
    expect([...employeeEditableKeys].sort()).toEqual([...DELEGABLE_EMPLOYEE_PERMISSION_KEYS].sort());
    expect(employeePermissionGroups.find(group => group.title === "الأموال والتقارير")?.permissions.map(permission => permission.id))
      .not.toEqual(expect.arrayContaining(accountingKeys));
    for (const key of accountingKeys) expect(ids.filter(id => id === key)).toHaveLength(1);
  });

  it("uses truthful financial scope and explicitly keeps closing/reopening owner-only", () => {
    expect(employeePermissionById.accountingView.label).toBe("عرض المصروفات والإقفال");
    expect(employeePermissionById.accountingManage.label).toBe("إدارة المصروفات والمحاسبة");
    const view = employeePermissionById.accountingView;
    const manage = employeePermissionById.accountingManage;
    expect(view.description).toContain("مصروفات");
    expect(view.description).toContain("تقارير");
    expect(view.description).toContain("الفترات");
    expect(view.description).toContain("لا يسمح");
    expect(manage.description).toContain("القاصة");
    expect(manage.description).toContain("التوصيل");
    expect(manage.description).toContain("المصروفات المرحلة محمية");
    expect(manage.description).toContain("إقفال الفترات وإعادة فتحها للمالك أو الإدارة فقط");
    expect(view.descriptionEn).toMatch(/expenses.*reports.*periods/i);
    expect(manage.descriptionEn).toMatch(/period closing\/reopening.*owner.*only/i);
    for (const key of accountingKeys) {
      expect(employeePermissionById[key].sensitivity).toBe("financial");
      expect(employeeSensitivePermissionKeys).toContain(key);
    }
  });

  it("keeps both flags denied in unchanged onboarding defaults and absent/null snapshots", () => {
    expect(buildNewEmployeePermissions()).toEqual(RESTRICTED_EMPLOYEE_PERMISSIONS);
    for (const key of accountingKeys) {
      expect(RESTRICTED_EMPLOYEE_PERMISSIONS[key]).toBe(false);
      expect(buildNewEmployeePermissions()[key]).toBe(false);
      expect(snapshotEmployeePermissions({})[key]).toBe(false);
      expect(snapshotEmployeePermissions({ accountingView: null, accountingManage: null })[key]).toBe(false);
    }
    // The repair must not silently replace the existing sales/inventory baseline.
    expect(buildNewEmployeePermissions()).toMatchObject({ salesView: true, salesAdd: true, inventoryView: true });
    expect(buildNewEmployeePermissions({ accountingView: true })).toMatchObject({ accountingView: true, accountingManage: false });
  });

  it("sends only changed existing flags, including explicit revocation, without legacy owner flags", () => {
    const baseline = snapshotEmployeePermissions({ ...RESTRICTED_EMPLOYEE_PERMISSIONS, usersView: true, usersManage: true, backupAccess: true, reportsView: true });
    const granted = setEmployeePermission(baseline, "accountingView", true);
    expect(buildChangedEmployeePermissionPayload(baseline, granted)).toEqual({ accountingView: true });
    expect(granted.accountingManage).toBe(false);
    const both = setEmployeePermission(granted, "accountingManage", true);
    expect(buildChangedEmployeePermissionPayload(baseline, both)).toEqual({ accountingView: true, accountingManage: true });
    const revoked = setEmployeePermission(both, "accountingManage", false);
    expect(buildChangedEmployeePermissionPayload(both, revoked)).toEqual({ accountingManage: false });
    expect(buildChangedEmployeePermissionPayload(baseline, baseline)).toEqual({});
    const tamperedDraft = { ...both, usersView: false, usersManage: false, backupAccess: false };
    expect(buildChangedEmployeePermissionPayload(baseline, tamperedDraft)).toEqual({ accountingView: true, accountingManage: true });
    for (const key of OWNER_ONLY_EMPLOYEE_PERMISSION_KEYS) {
      expect(setEmployeePermission(baseline, key, false)).toBe(baseline);
      expect(buildChangedEmployeePermissionPayload(baseline, tamperedDraft)).not.toHaveProperty(key);
    }
    expect(baseline.accountingView).toBe(false);
    expect(baseline.reportsView).toBe(true);
  });

  it("binds the actual accounting launcher and direct route to accounting, not reports", () => {
    const accounting = allNavItems.filter(item => item.href === "/accounting");
    expect(accounting).toHaveLength(1);
    expect(accounting[0]).toMatchObject({ label: "المصروفات والإقفال", permission: "accounting" });
    expect(allNavItems.find(item => item.href === "/reports")?.permission).toBe("reports");
    expect(allNavItems.find(item => item.href === "/stats")).toBeUndefined();
    const app = readFileSync(resolve(process.cwd(), "client/src/App.tsx"), "utf8");
    const route = app.match(/<Route path=\{"\/accounting"\}>([\s\S]*?)<\/Route>/)?.[1];
    expect(route).toBeDefined();
    expect(route).toContain('<ProtectedRoute requiredPermission="accounting">');
    expect(route).not.toContain('requiredPermission="reports"');
    const statsRoute = app.match(/<Route path=\{"\/reports"\}>([\s\S]*?)<\/Route>/)?.[1];
    expect(statsRoute).toBeDefined();
    expect(statsRoute).toContain('<ProtectedRoute requiredPermission="reports">');
    expect(statsRoute).not.toContain('requiredPermission="accounting"');
  });

  it.each(["user", "branch_manager", "accountant", "", "unknown"])("does not turn an employee accounting grant into period ownership (%s)", role => {
    expect(() => assertAccountingPeriodOwner(role)).toThrow(/مالك المتجر أو الإدارة/);
  });

  it.each(["store_admin", "admin", "root"])("preserves backend owner/administration period authority (%s)", role => {
    expect(() => assertAccountingPeriodOwner(role)).not.toThrow();
  });
});
