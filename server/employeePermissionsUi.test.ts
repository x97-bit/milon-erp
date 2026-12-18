import { describe, expect, it } from "vitest";
import { applyEmployeePermissionPreset, buildEmployeePermissionsPayload, employeePermissionPresets, toggleEmployeePermission } from "../client/src/lib/employeePermissionsUi";

describe("employee permission selection behavior", () => {
  const permissions = [
    { id: "salesView", enabled: true },
    { id: "salesAdd", enabled: true },
    { id: "inventoryView", enabled: true },
    { id: "accountingManage", enabled: false },
    { id: "usersManage", enabled: false },
  ];

  it("changes only the checkbox selected by the store owner and creates a complete save payload", () => {
    const updated = toggleEmployeePermission(permissions, "accountingManage");

    expect(updated.find((permission) => permission.id === "accountingManage")?.enabled).toBe(true);
    expect(updated.find((permission) => permission.id === "salesView")?.enabled).toBe(true);
    expect(buildEmployeePermissionsPayload(updated)).toEqual({
      salesView: true,
      salesAdd: true,
      inventoryView: true,
      accountingManage: true,
      usersManage: false,
    });
  });

  it("applies the seller preset without granting accounting or employee-management authority", () => {
    const sellerPermissions = applyEmployeePermissionPreset(permissions, employeePermissionPresets.seller);
    const payload = buildEmployeePermissionsPayload(sellerPermissions);

    expect(payload).toMatchObject({ salesView: true, salesAdd: true, inventoryView: true });
    expect(payload.accountingManage).toBe(false);
    expect(payload.usersManage).toBe(false);
  });
});
