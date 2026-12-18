/**
 * Least-privilege baseline for an employee account.
 * Store owners can enable additional capabilities explicitly per employee.
 */
export const RESTRICTED_EMPLOYEE_PERMISSIONS = {
  salesView: true,
  salesAdd: true,
  salesEdit: false,
  salesDelete: false,
  inventoryView: true,
  inventoryManage: false,
  purchasesView: false,
  purchasesManage: false,
  suppliersView: false,
  suppliersManage: false,
  maintenanceView: false,
  maintenanceManage: false,
  maintenanceReceive: false,
  maintenanceDiagnose: false,
  maintenanceParts: false,
  maintenancePrice: false,
  maintenanceComplete: false,
  maintenanceQa: false,
  maintenanceFinancialDelivery: false,
  maintenanceCancel: false,
  reportsView: false,
  accountingView: false,
  accountingManage: false,
  journalView: false,
  cashRegisterOperate: false,
  accessoriesView: false,
  accessoriesManage: false,
  returnsView: false,
  returnsManage: false,
  settingsAccess: false,
  trashAccess: false,
  debtsView: false,
  debtsManage: false,
  installmentsView: false,
  installmentsManage: false,
  loyaltyView: false,
  loyaltyManage: false,
  gamesView: false,
  gamesManage: false,
  usersView: false,
  usersManage: false,
  backupAccess: false,
  hrView: false,
  hrManage: false,
  hrEmployeesView: false,
  hrEmployeesManage: false,
  hrAttendanceView: false,
  hrAttendanceManage: false,
  hrLeavesView: false,
  hrLeavesManage: false,
  hrAdvancesView: false,
  hrAdvancesManage: false,
  hrPayrollView: false,
  hrPayrollManage: false,
  hrShiftsView: false,
  hrShiftsManage: false,
  hrRewardsView: false,
  hrRewardsManage: false,
  hrHolidaysView: false,
  hrHolidaysManage: false,
} as const;

export function createRestrictedEmployeePermissions() {
  return { ...RESTRICTED_EMPLOYEE_PERMISSIONS };
}

export type EmployeePermissionFlag = keyof typeof RESTRICTED_EMPLOYEE_PERMISSIONS;

/**
 * Capabilities that belong to the store owner only (staff accounts, backups).
 * They are never offered as employee checkboxes and can never be granted while
 * creating an employee account.
 */
export const OWNER_ONLY_EMPLOYEE_PERMISSION_KEYS = ["usersView", "usersManage", "backupAccess"] as const;
export type OwnerOnlyEmployeePermission = typeof OWNER_ONLY_EMPLOYEE_PERMISSION_KEYS[number];
export type DelegableEmployeePermission = Exclude<EmployeePermissionFlag, OwnerOnlyEmployeePermission>;

export const DELEGABLE_EMPLOYEE_PERMISSION_KEYS = (Object.keys(RESTRICTED_EMPLOYEE_PERMISSIONS) as EmployeePermissionFlag[])
  .filter((key): key is DelegableEmployeePermission =>
    !(OWNER_ONLY_EMPLOYEE_PERMISSION_KEYS as readonly string[]).includes(key));

/**
 * Permission row for a brand-new employee account. Starts from the
 * least-privilege baseline; each delegable key present in `grants` is set to
 * exactly that value. Owner-only keys always stay false.
 */
export function buildNewEmployeePermissions(
  grants?: Partial<Record<DelegableEmployeePermission, boolean>> | null,
): Record<EmployeePermissionFlag, boolean> {
  const row: Record<EmployeePermissionFlag, boolean> = { ...RESTRICTED_EMPLOYEE_PERMISSIONS };
  if (grants) {
    for (const key of DELEGABLE_EMPLOYEE_PERMISSION_KEYS) {
      const value = grants[key];
      if (typeof value === "boolean") row[key] = value;
    }
  }
  for (const key of OWNER_ONLY_EMPLOYEE_PERMISSION_KEYS) row[key] = false;
  return row;
}

/**
 * Copies only known, delegable flags from a permission snapshot.
 *
 * It intentionally preserves omission: an absent key remains absent rather
 * than being converted to false, so save callers can issue a real patch.
 * Owner-only flags never cross this boundary.
 */
export function pickDelegableEmployeePermissions(
  snapshot: Partial<Record<EmployeePermissionFlag, boolean | null | undefined>> | null | undefined,
): Partial<Record<DelegableEmployeePermission, boolean>> {
  const permissions: Partial<Record<DelegableEmployeePermission, boolean>> = {};
  if (!snapshot) return permissions;

  for (const key of DELEGABLE_EMPLOYEE_PERMISSION_KEYS) {
    const value = snapshot[key];
    if (typeof value === "boolean") permissions[key] = value;
  }
  return permissions;
}

/** Enabled delegable keys, for audit details and summaries. */
export function enabledEmployeePermissionKeys(row: Partial<Record<EmployeePermissionFlag, boolean>>): DelegableEmployeePermission[] {
  return DELEGABLE_EMPLOYEE_PERMISSION_KEYS.filter(key => row[key] === true);
}
