import { describe, expect, it } from "vitest";
import { DELEGABLE_EMPLOYEE_PERMISSION_KEYS, RESTRICTED_EMPLOYEE_PERMISSIONS } from "../shared/employeePermissions";
import {
  buildChangedEmployeePermissionPayload,
  employeeEditableKeys,
  employeePermissionGroups,
  ownerOnlyPermissionKeys,
  snapshotEmployeePermissions,
} from "../client/src/config/employeePermissionCatalog";

describe("permission fix catalog", () => {
  it("provides one Arabic and English presentation for each of the 57 established delegable capabilities", () => {
    const details = employeePermissionGroups.flatMap(group => group.permissions);
    expect(details).toHaveLength(57);
    expect(employeeEditableKeys).toHaveLength(57);
    expect(new Set(employeeEditableKeys)).toEqual(new Set(DELEGABLE_EMPLOYEE_PERMISSION_KEYS));
    expect(details.every(detail => Boolean(detail.label && detail.labelEn && detail.description && detail.descriptionEn))).toBe(true);
    expect(details.map(detail => detail.id)).not.toEqual(expect.arrayContaining(ownerOnlyPermissionKeys as unknown as string[]));
  });

  it("constructs an edit payload from changed delegable keys only, leaving legacy owner-only values absent", () => {
    const baseline = snapshotEmployeePermissions({ ...RESTRICTED_EMPLOYEE_PERMISSIONS, usersManage: true, backupAccess: true });
    const draft = { ...baseline, salesEdit: true, hrAttendanceView: true, usersManage: false, backupAccess: false };
    expect(buildChangedEmployeePermissionPayload(baseline, draft)).toEqual({ salesEdit: true, hrAttendanceView: true });
  });
});
