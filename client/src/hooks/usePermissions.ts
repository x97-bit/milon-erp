import { useMemo } from "react";
import { trpc } from "@/lib/trpc";
import { RESTRICTED_EMPLOYEE_PERMISSIONS } from "@shared/employeePermissions";

export interface Permissions {
  salesView: boolean;
  salesAdd: boolean;
  salesEdit: boolean;
  salesDelete: boolean;
  inventoryView: boolean;
  inventoryManage: boolean;
  purchasesView: boolean;
  purchasesManage: boolean;
  suppliersView: boolean;
  suppliersManage: boolean;
  maintenanceView: boolean;
  maintenanceManage: boolean;
  maintenanceReceive: boolean;
  maintenanceDiagnose: boolean;
  maintenanceParts: boolean;
  maintenancePrice: boolean;
  maintenanceComplete: boolean;
  maintenanceQa: boolean;
  maintenanceFinancialDelivery: boolean;
  maintenanceCancel: boolean;
  accessoriesView: boolean;
  accessoriesManage: boolean;
  accountingView: boolean;
  accountingManage: boolean;
  journalView: boolean;
  cashRegisterOperate: boolean;
  returnsView: boolean;
  returnsManage: boolean;
  debtsView: boolean;
  debtsManage: boolean;
  installmentsView: boolean;
  installmentsManage: boolean;
  loyaltyView: boolean;
  loyaltyManage: boolean;
  gamesView: boolean;
  gamesManage: boolean;
  usersView: boolean;
  usersManage: boolean;
  reportsView: boolean;
  settingsAccess: boolean;
  trashAccess: boolean;
  backupAccess: boolean;
  // Granular HR Permissions
  hrView: boolean;
  hrManage: boolean;
  hrEmployeesView: boolean;
  hrEmployeesManage: boolean;
  hrAttendanceView: boolean;
  hrAttendanceManage: boolean;
  hrLeavesView: boolean;
  hrLeavesManage: boolean;
  hrAdvancesView: boolean;
  hrAdvancesManage: boolean;
  hrPayrollView: boolean;
  hrPayrollManage: boolean;
  hrShiftsView: boolean;
  hrShiftsManage: boolean;
  hrRewardsView: boolean;
  hrRewardsManage: boolean;
  hrHolidaysView: boolean;
  hrHolidaysManage: boolean;
}

// A permission response is an authorization boundary, not a UI preference.
// Missing fields must therefore remain denied instead of inheriting the
// onboarding baseline (which deliberately enables sales for new accounts).
const deniedPermissions: Permissions = Object.fromEntries(
  Object.keys(RESTRICTED_EMPLOYEE_PERMISSIONS).map((key) => [key, false]),
) as Record<keyof typeof RESTRICTED_EMPLOYEE_PERMISSIONS, boolean>;

// Admin/store_admin has all permissions
const adminPermissions: Permissions = {
  salesView: true,
  salesAdd: true,
  salesEdit: true,
  salesDelete: true,
  inventoryView: true,
  inventoryManage: true,
  purchasesView: true,
  purchasesManage: true,
  suppliersView: true,
  suppliersManage: true,
  maintenanceView: true,
  maintenanceManage: true,
  maintenanceReceive: true,
  maintenanceDiagnose: true,
  maintenanceParts: true,
  maintenancePrice: true,
  maintenanceComplete: true,
  maintenanceQa: true,
  maintenanceFinancialDelivery: true,
  maintenanceCancel: true,
  accessoriesView: true,
  accessoriesManage: true,
  accountingView: true,
  accountingManage: true,
  journalView: true,
  cashRegisterOperate: true,
  returnsView: true,
  returnsManage: true,
  debtsView: true,
  debtsManage: true,
  installmentsView: true,
  installmentsManage: true,
  loyaltyView: true,
  loyaltyManage: true,
  gamesView: true,
  gamesManage: true,
  usersView: true,
  usersManage: true,
  reportsView: true,
  settingsAccess: true,
  trashAccess: true,
  backupAccess: true,
  // HR - all true for admin
  hrView: true,
  hrManage: true,
  hrEmployeesView: true,
  hrEmployeesManage: true,
  hrAttendanceView: true,
  hrAttendanceManage: true,
  hrLeavesView: true,
  hrLeavesManage: true,
  hrAdvancesView: true,
  hrAdvancesManage: true,
  hrPayrollView: true,
  hrPayrollManage: true,
  hrShiftsView: true,
  hrShiftsManage: true,
  hrRewardsView: true,
  hrRewardsManage: true,
  hrHolidaysView: true,
  hrHolidaysManage: true,
};

export function usePermissions() {
  const userId = sessionStorage.getItem("authOpenId") || "";
  const role = sessionStorage.getItem("authRole") || "user";
  
  const isAdminRole = role === "admin" || role === "store_admin" || role === "root";
  
  const { data: permsData, isLoading, isError, refetch } = trpc.permissions.get.useQuery(
    undefined,
    { enabled: !!userId && !isAdminRole }
  );

  const permissions = useMemo(() => {
    // Admin/store_admin has all permissions
    if (isAdminRole) {
      return adminPermissions;
    }
    
    // Only explicit true values from a completed response may enable access.
    if (permsData) {
      const { userId: _userId, ...savedPermissions } = permsData;
      return { ...deniedPermissions, ...savedPermissions } as Permissions;
    }
    
    return deniedPermissions;
  }, [permsData, isAdminRole]);

  // Helper functions
  const canView = (page: string): boolean => {
    if (isAdminRole) return true;
    if (!permsData) return false;
    
    switch (page) {
      case "sales":
        return permissions.salesView;
      case "newSale":
        return permissions.salesAdd;
      case "inventory":
        return permissions.inventoryView;
      case "purchases":
        return permissions.purchasesView;
      case "suppliers":
        return permissions.suppliersView;
      case "maintenance":
        return permissions.maintenanceView;
      case "accessories":
        return permissions.accessoriesView;
      case "accounting":
        return permissions.accountingView;
      case "journal":
        return permissions.journalView;
      // The till page: accounting viewers, or a till operator (open/close only).
      case "cashRegister":
        return permissions.accountingView || permissions.cashRegisterOperate === true;
      case "returns":
        return permissions.returnsView;
      case "debts":
        return permissions.debtsView;
      case "installments":
        return permissions.installmentsView;
      case "loyalty":
        return permissions.loyaltyView;
      case "games":
        return permissions.gamesView;
      case "users":
        return permissions.usersView;
      case "reports":
        return permissions.reportsView;
      case "settings":
        return permissions.settingsAccess;
      case "trash":
        return permissions.trashAccess;
      case "backup":
        return permissions.backupAccess;
      case "hr":
        return permissions.hrView;
      case "hrEmployees":
        return permissions.hrEmployeesView;
      case "hrAttendance":
        return permissions.hrAttendanceView;
      case "hrLeaves":
        return permissions.hrLeavesView;
      case "hrAdvances":
        return permissions.hrAdvancesView;
      case "hrPayroll":
        return permissions.hrPayrollView;
      case "hrShifts":
        return permissions.hrShiftsView;
      case "hrRewards":
        return permissions.hrRewardsView;
      case "hrHolidays":
        return permissions.hrHolidaysView;
      default:
        return false;
    }
  };

  const canManage = (page: string): boolean => {
    if (isAdminRole) return true;
    if (!permsData) return false;
    
    switch (page) {
      case "sales":
        return permissions.salesAdd || permissions.salesEdit;
      case "inventory":
        return permissions.inventoryManage;
      case "purchases":
        return permissions.purchasesManage;
      case "suppliers":
        return permissions.suppliersManage;
      case "maintenance":
        return permissions.maintenanceManage || permissions.maintenanceReceive || permissions.maintenanceDiagnose
          || permissions.maintenanceParts || permissions.maintenancePrice || permissions.maintenanceComplete
          || permissions.maintenanceQa || permissions.maintenanceFinancialDelivery || permissions.maintenanceCancel;
      case "accessories":
        return permissions.accessoriesManage;
      case "accounting":
        return permissions.accountingManage;
      case "returns":
        return permissions.returnsManage;
      case "debts":
        return permissions.debtsManage;
      case "installments":
        return permissions.installmentsManage;
      case "loyalty":
        return permissions.loyaltyManage;
      case "games":
        return permissions.gamesManage;
      case "users":
        return permissions.usersManage;
      case "backup":
        return permissions.backupAccess;
      case "hr":
        return permissions.hrManage;
      case "hrEmployees":
        return permissions.hrEmployeesManage;
      case "hrAttendance":
        return permissions.hrAttendanceManage;
      case "hrLeaves":
        return permissions.hrLeavesManage;
      case "hrAdvances":
        return permissions.hrAdvancesManage;
      case "hrPayroll":
        return permissions.hrPayrollManage;
      case "hrShifts":
        return permissions.hrShiftsManage;
      case "hrRewards":
        return permissions.hrRewardsManage;
      case "hrHolidays":
        return permissions.hrHolidaysManage;
      default:
        return false;
    }
  };

  return {
    permissions,
    isLoading,
    isError,
    refetch,
    canView,
    canManage,
    isAdmin: isAdminRole,
  };
}
