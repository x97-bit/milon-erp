export type SelectablePermission = {
  id: string;
  enabled: boolean;
};

export const employeePermissionPresets = {
  readOnly: ["salesView", "inventoryView", "purchasesView", "suppliersView", "maintenanceView", "reportsView", "accountingView", "journalView", "accessoriesView", "returnsView", "debtsView", "installmentsView", "loyaltyView", "gamesView"],
  seller: ["salesView", "salesAdd", "salesEdit", "inventoryView", "purchasesView", "suppliersView", "maintenanceView", "reportsView", "accessoriesView", "returnsView", "debtsView", "installmentsView", "loyaltyView", "gamesView"],
  warehouse: ["inventoryView", "inventoryManage", "purchasesView", "purchasesManage", "suppliersView", "suppliersManage", "maintenanceView", "maintenanceParts", "accessoriesView", "accessoriesManage", "returnsView", "returnsManage"],
  technician: ["inventoryView", "maintenanceView", "maintenanceDiagnose", "maintenanceParts", "maintenanceComplete", "accessoriesView"],
  maintenanceSupervisor: ["inventoryView", "maintenanceView", "maintenanceReceive", "maintenanceDiagnose", "maintenanceParts", "maintenancePrice", "maintenanceComplete", "maintenanceQa", "maintenanceFinancialDelivery", "maintenanceCancel", "accessoriesView", "reportsView"],
  accountant: ["salesView", "purchasesView", "suppliersView", "reportsView", "accountingView", "accountingManage", "journalView", "returnsView", "debtsView", "debtsManage", "installmentsView", "installmentsManage"],
  // Branch manager: runs the shop day to day (sales, stock, purchases, cash,
  // debts, maintenance, staff attendance/leave/advances) but never sees the
  // general journal, payroll amounts, store settings, trash or owner-only areas.
  branchManager: [
    "salesView", "salesAdd", "salesEdit",
    "inventoryView", "inventoryManage", "purchasesView", "purchasesManage", "suppliersView", "suppliersManage",
    "maintenanceView", "maintenanceReceive", "maintenanceDiagnose", "maintenanceParts", "maintenancePrice",
    "maintenanceComplete", "maintenanceQa", "maintenanceFinancialDelivery",
    "accessoriesView", "accessoriesManage", "returnsView", "returnsManage",
    "accountingView", "accountingManage", "cashRegisterOperate", "reportsView",
    "debtsView", "debtsManage", "installmentsView", "installmentsManage", "loyaltyView", "gamesView",
    "hrView", "hrEmployeesView", "hrAttendanceView", "hrAttendanceManage", "hrLeavesView", "hrLeavesManage",
    "hrAdvancesView", "hrAdvancesManage", "hrShiftsView", "hrShiftsManage", "hrRewardsView", "hrRewardsManage", "hrHolidaysView",
  ],
} as const;

export function toggleEmployeePermission<T extends SelectablePermission>(permissions: readonly T[], permissionId: string): T[] {
  return permissions.map((permission) => permission.id === permissionId
    ? { ...permission, enabled: !permission.enabled }
    : { ...permission }) as T[];
}

export function applyEmployeePermissionPreset<T extends SelectablePermission>(permissions: readonly T[], allowedPermissionIds: readonly string[]): T[] {
  const allowed = new Set(allowedPermissionIds);
  return permissions.map((permission) => ({ ...permission, enabled: allowed.has(permission.id) })) as T[];
}

export function buildEmployeePermissionsPayload(permissions: readonly SelectablePermission[]): Record<string, boolean> {
  return Object.fromEntries(permissions.map((permission) => [permission.id, permission.enabled]));
}

/** "بلا صلاحيات", "صلاحية واحدة", "صلاحيتان", "3 صلاحيات", "15 صلاحية" — Arabic number agreement with Latin digits. */
export function arabicPermissionCount(count: number): string {
  const n = Math.max(0, Math.trunc(count));
  if (n === 0) return "بلا صلاحيات";
  if (n === 1) return "صلاحية واحدة";
  if (n === 2) return "صلاحيتان";
  if (n <= 10) return `${n} صلاحيات`;
  return `${n} صلاحية`;
}
