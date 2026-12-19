import { describe, expect, it } from "vitest";
import {
  createRestrictedEmployeePermissions,
  RESTRICTED_EMPLOYEE_PERMISSIONS,
} from "../shared/employeePermissions";

describe("restricted employee permission baseline", () => {
  it("allows only essential sales entry and inventory viewing by default", () => {
    const permissions = createRestrictedEmployeePermissions();

    expect(permissions.salesView).toBe(true);
    expect(permissions.salesAdd).toBe(true);
    expect(permissions.inventoryView).toBe(true);
    expect(permissions.salesEdit).toBe(false);
    expect(permissions.inventoryManage).toBe(false);
    expect(permissions.reportsView).toBe(false);
    expect(permissions.accountingView).toBe(false);
    expect(permissions.settingsAccess).toBe(false);
    expect(permissions.backupAccess).toBe(false);
  });

  it("creates an isolated copy for every new employee", () => {
    const firstProfile = createRestrictedEmployeePermissions();
    const secondProfile = createRestrictedEmployeePermissions();

    (firstProfile as Record<string, boolean>).salesAdd = false;

    expect(secondProfile.salesAdd).toBe(true);
    expect(RESTRICTED_EMPLOYEE_PERMISSIONS.salesAdd).toBe(true);
  });
});
