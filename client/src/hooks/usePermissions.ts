import { useMemo } from "react";
import { trpc } from "@/lib/trpc";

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
  accessoriesView: boolean;
  accessoriesManage: boolean;
  accountingView: boolean;
  accountingManage: boolean;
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

const defaultPermissions: Permissions = {
  salesView: true,
  salesAdd: true,
  salesEdit: true,
  salesDelete: false,
  inventoryView: true,
  inventoryManage: true,
  purchasesView: true,
  purchasesManage: true,
  suppliersView: true,
  suppliersManage: false,
  maintenanceView: true,
  maintenanceManage: true,
  accessoriesView: true,
  accessoriesManage: false,
  accountingView: true,
  accountingManage: false,
  returnsView: true,
  returnsManage: false,
  debtsView: true,
  debtsManage: false,
  installmentsView: true,
  installmentsManage: false,
  loyaltyView: true,
  loyaltyManage: false,
  gamesView: true,
  gamesManage: false,
  usersView: false,
  usersManage: false,
  reportsView: true,
  settingsAccess: true,
  trashAccess: false,
  backupAccess: false,
  // HR defaults
  hrView: true,
  hrManage: false,
  hrEmployeesView: true,
  hrEmployeesManage: false,
  hrAttendanceView: true,
  hrAttendanceManage: false,
  hrLeavesView: true,
  hrLeavesManage: false,
  hrAdvancesView: true,
  hrAdvancesManage: false,
  hrPayrollView: false,
  hrPayrollManage: false,
  hrShiftsView: true,
  hrShiftsManage: false,
  hrRewardsView: true,
  hrRewardsManage: false,
  hrHolidaysView: true,
  hrHolidaysManage: false,
};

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
  accessoriesView: true,
  accessoriesManage: true,
  accountingView: true,
  accountingManage: true,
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
  
  const isAdminRole = role === "admin" || role === "store_admin";
  
  const { data: permsData, isLoading, refetch } = trpc.permissions.get.useQuery(
    undefined,
    { enabled: !!userId && !isAdminRole }
  );

  const permissions = useMemo(() => {
    // Admin/store_admin has all permissions
    if (isAdminRole) {
      return adminPermissions;
    }
    
    // Return fetched permissions or defaults
    if (permsData) {
      return {
        salesView: permsData.salesView ?? true,
        salesAdd: permsData.salesAdd ?? true,
        salesEdit: permsData.salesEdit ?? true,
        salesDelete: permsData.salesDelete ?? false,
        inventoryView: permsData.inventoryView ?? true,
        inventoryManage: permsData.inventoryManage ?? true,
        purchasesView: permsData.purchasesView ?? true,
        purchasesManage: permsData.purchasesManage ?? true,
        suppliersView: permsData.suppliersView ?? true,
        suppliersManage: permsData.suppliersManage ?? false,
        maintenanceView: permsData.maintenanceView ?? true,
        maintenanceManage: permsData.maintenanceManage ?? true,
        accessoriesView: permsData.accessoriesView ?? true,
        accessoriesManage: permsData.accessoriesManage ?? false,
        accountingView: permsData.accountingView ?? true,
        accountingManage: permsData.accountingManage ?? false,
        returnsView: permsData.returnsView ?? true,
        returnsManage: permsData.returnsManage ?? false,
        debtsView: permsData.debtsView ?? true,
        debtsManage: permsData.debtsManage ?? false,
        installmentsView: permsData.installmentsView ?? true,
        installmentsManage: permsData.installmentsManage ?? false,
        loyaltyView: permsData.loyaltyView ?? true,
        loyaltyManage: permsData.loyaltyManage ?? false,
        gamesView: permsData.gamesView ?? true,
        gamesManage: permsData.gamesManage ?? false,
        usersView: permsData.usersView ?? false,
        usersManage: permsData.usersManage ?? false,
        reportsView: permsData.reportsView ?? true,
        settingsAccess: permsData.settingsAccess ?? true,
        trashAccess: permsData.trashAccess ?? false,
        backupAccess: permsData.backupAccess ?? false,
        // Granular HR
        hrView: permsData.hrView ?? true,
        hrManage: permsData.hrManage ?? false,
        hrEmployeesView: permsData.hrEmployeesView ?? true,
        hrEmployeesManage: permsData.hrEmployeesManage ?? false,
        hrAttendanceView: permsData.hrAttendanceView ?? true,
        hrAttendanceManage: permsData.hrAttendanceManage ?? false,
        hrLeavesView: permsData.hrLeavesView ?? true,
        hrLeavesManage: permsData.hrLeavesManage ?? false,
        hrAdvancesView: permsData.hrAdvancesView ?? true,
        hrAdvancesManage: permsData.hrAdvancesManage ?? false,
        hrPayrollView: permsData.hrPayrollView ?? false,
        hrPayrollManage: permsData.hrPayrollManage ?? false,
        hrShiftsView: permsData.hrShiftsView ?? true,
        hrShiftsManage: permsData.hrShiftsManage ?? false,
        hrRewardsView: permsData.hrRewardsView ?? true,
        hrRewardsManage: permsData.hrRewardsManage ?? false,
        hrHolidaysView: permsData.hrHolidaysView ?? true,
        hrHolidaysManage: permsData.hrHolidaysManage ?? false,
      } as Permissions;
    }
    
    return defaultPermissions;
  }, [permsData, isAdminRole]);

  // Helper functions
  const canView = (page: string): boolean => {
    if (isAdminRole) return true;
    
    switch (page) {
      case "sales":
        return permissions.salesView;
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
        return true;
    }
  };

  const canManage = (page: string): boolean => {
    if (isAdminRole) return true;
    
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
        return permissions.maintenanceManage;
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
    refetch,
    canView,
    canManage,
    isAdmin: isAdminRole,
  };
}
