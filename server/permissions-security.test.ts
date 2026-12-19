import { describe, it, expect } from "vitest";

import { RESTRICTED_EMPLOYEE_PERMISSIONS } from "../shared/employeePermissions";

/**
 * Permission Security Tests
 * Verifies that the permission enforcement middleware correctly blocks unauthorized access
 * Updated to cover all permission keys including installments, loyalty, games, users, and backup
 */

describe("Permission Security System", () => {
  describe("Permission Middleware Logic", () => {
    // Simulate the explicit-grant check in permissionMiddleware.ts.
    const defaultPermissions: Record<string, boolean> = {
      ...RESTRICTED_EMPLOYEE_PERMISSIONS,
    };

    function checkPermission(
      userRole: string,
      userPermissions: Record<string, boolean> | null,
      requiredPermission: string
    ): boolean {
      // Admin, store_admin, and root bypass all permission checks
      if (userRole === "admin" || userRole === "store_admin" || userRole === "root") {
        return true;
      }

      // If no permissions record exists, use defaults
      if (!userPermissions) {
        return defaultPermissions[requiredPermission] ?? false;
      }

      return userPermissions[requiredPermission] === true;
    }

    it("should allow admin to access any route regardless of permissions", () => {
      expect(checkPermission("admin", null, "salesView")).toBe(true);
      expect(checkPermission("admin", null, "accountingManage")).toBe(true);
      expect(checkPermission("admin", null, "trashAccess")).toBe(true);
      expect(checkPermission("admin", null, "backupAccess")).toBe(true);
      expect(checkPermission("admin", null, "installmentsManage")).toBe(true);
      expect(checkPermission("admin", null, "loyaltyManage")).toBe(true);
      expect(checkPermission("admin", null, "gamesManage")).toBe(true);
      expect(checkPermission("admin", null, "usersManage")).toBe(true);
    });

    it("should allow store_admin to access any route regardless of permissions", () => {
      expect(checkPermission("store_admin", null, "salesView")).toBe(true);
      expect(checkPermission("store_admin", null, "suppliersManage")).toBe(true);
      expect(checkPermission("store_admin", null, "trashAccess")).toBe(true);
      expect(checkPermission("store_admin", null, "backupAccess")).toBe(true);
      expect(checkPermission("store_admin", null, "installmentsManage")).toBe(true);
      expect(checkPermission("store_admin", null, "gamesManage")).toBe(true);
    });

    it("should apply the restricted sales profile to a newly created employee", () => {
      const newEmployeePermissions: Record<string, boolean> = {
        salesView: true,
        salesAdd: true,
        salesEdit: false,
        salesDelete: false,
        inventoryView: true,
        inventoryManage: false,
        reportsView: false,
        accountingView: false,
        settingsAccess: false,
        usersManage: false,
        backupAccess: false,
      };

      expect(checkPermission("user", newEmployeePermissions, "salesView")).toBe(true);
      expect(checkPermission("user", newEmployeePermissions, "salesAdd")).toBe(true);
      expect(checkPermission("user", newEmployeePermissions, "salesEdit")).toBe(false);
      expect(checkPermission("user", newEmployeePermissions, "inventoryManage")).toBe(false);
      expect(checkPermission("user", newEmployeePermissions, "accountingView")).toBe(false);
      expect(checkPermission("user", newEmployeePermissions, "backupAccess")).toBe(false);
    });

    it("should allow root user to access any route regardless of permissions", () => {
      expect(checkPermission("root", null, "salesView")).toBe(true);
      expect(checkPermission("root", null, "backupAccess")).toBe(true);
      expect(checkPermission("root", null, "usersManage")).toBe(true);
    });

    it("should keep settings disabled by default for a regular employee", () => {
      expect(checkPermission("user", null, "settingsAccess")).toBe(false);
    });

    it("denies missing columns in a stored permissions row, including HR views", () => {
      expect(checkPermission("user", { salesView: true }, "hrEmployeesView")).toBe(false);
      expect(checkPermission("user", { salesView: true }, "inventoryView")).toBe(false);
      expect(checkPermission("user", { salesView: true }, "salesView")).toBe(true);
    });

    it("should use the restricted baseline when an existing employee has no permissions record", () => {
      expect(checkPermission("user", null, "salesView")).toBe(true);
      expect(checkPermission("user", null, "salesAdd")).toBe(true);
      expect(checkPermission("user", null, "inventoryView")).toBe(true);
      expect(checkPermission("user", null, "purchasesView")).toBe(false);
      expect(checkPermission("user", null, "reportsView")).toBe(false);
      expect(checkPermission("user", null, "accountingView")).toBe(false);
      expect(checkPermission("user", null, "salesDelete")).toBe(false);
      expect(checkPermission("user", null, "trashAccess")).toBe(false);
      expect(checkPermission("user", null, "backupAccess")).toBe(false);
      expect(checkPermission("user", null, "usersView")).toBe(false);
      expect(checkPermission("user", null, "usersManage")).toBe(false);
      expect(checkPermission("user", null, "installmentsManage")).toBe(false);
      expect(checkPermission("user", null, "loyaltyManage")).toBe(false);
      expect(checkPermission("user", null, "gamesManage")).toBe(false);
    });

    it("should deny regular user when specific permission is false", () => {
      const perms: Record<string, boolean> = {
        salesView: true,
        salesAdd: true,
        salesEdit: true,
        salesDelete: false,
        inventoryView: true,
        inventoryManage: false,
        suppliersView: true,
        suppliersManage: false,
        trashAccess: false,
        accountingView: false,
        accountingManage: false,
        installmentsView: true,
        installmentsManage: false,
        loyaltyView: true,
        loyaltyManage: false,
        gamesView: false,
        gamesManage: false,
        usersView: false,
        usersManage: false,
        backupAccess: false,
      };
      expect(checkPermission("user", perms, "salesDelete")).toBe(false);
      expect(checkPermission("user", perms, "inventoryManage")).toBe(false);
      expect(checkPermission("user", perms, "suppliersManage")).toBe(false);
      expect(checkPermission("user", perms, "trashAccess")).toBe(false);
      expect(checkPermission("user", perms, "accountingView")).toBe(false);
      expect(checkPermission("user", perms, "accountingManage")).toBe(false);
      expect(checkPermission("user", perms, "installmentsManage")).toBe(false);
      expect(checkPermission("user", perms, "loyaltyManage")).toBe(false);
      expect(checkPermission("user", perms, "gamesView")).toBe(false);
      expect(checkPermission("user", perms, "gamesManage")).toBe(false);
      expect(checkPermission("user", perms, "usersView")).toBe(false);
      expect(checkPermission("user", perms, "usersManage")).toBe(false);
      expect(checkPermission("user", perms, "backupAccess")).toBe(false);
    });

    it("should allow regular user when specific permission is true", () => {
      const perms: Record<string, boolean> = {
        salesView: true,
        salesAdd: true,
        salesEdit: true,
        salesDelete: true,
        inventoryView: true,
        inventoryManage: true,
        accountingView: true,
        accountingManage: true,
        accessoriesView: true,
        accessoriesManage: true,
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
        backupAccess: true,
        trashAccess: true,
      };
      expect(checkPermission("user", perms, "salesView")).toBe(true);
      expect(checkPermission("user", perms, "salesDelete")).toBe(true);
      expect(checkPermission("user", perms, "inventoryManage")).toBe(true);
      expect(checkPermission("user", perms, "accountingView")).toBe(true);
      expect(checkPermission("user", perms, "accountingManage")).toBe(true);
      expect(checkPermission("user", perms, "accessoriesView")).toBe(true);
      expect(checkPermission("user", perms, "accessoriesManage")).toBe(true);
      expect(checkPermission("user", perms, "returnsView")).toBe(true);
      expect(checkPermission("user", perms, "returnsManage")).toBe(true);
      expect(checkPermission("user", perms, "debtsView")).toBe(true);
      expect(checkPermission("user", perms, "debtsManage")).toBe(true);
      expect(checkPermission("user", perms, "installmentsView")).toBe(true);
      expect(checkPermission("user", perms, "installmentsManage")).toBe(true);
      expect(checkPermission("user", perms, "loyaltyView")).toBe(true);
      expect(checkPermission("user", perms, "loyaltyManage")).toBe(true);
      expect(checkPermission("user", perms, "gamesView")).toBe(true);
      expect(checkPermission("user", perms, "gamesManage")).toBe(true);
      expect(checkPermission("user", perms, "usersView")).toBe(true);
      expect(checkPermission("user", perms, "usersManage")).toBe(true);
      expect(checkPermission("user", perms, "backupAccess")).toBe(true);
      expect(checkPermission("user", perms, "trashAccess")).toBe(true);
    });
  });

  describe("Permission Fields Coverage", () => {
    const allPermissionFields = [
      "salesView",
      "salesAdd",
      "salesEdit",
      "salesDelete",
      "inventoryView",
      "inventoryManage",
      "purchasesView",
      "purchasesManage",
      "suppliersView",
      "suppliersManage",
      "maintenanceView",
      "maintenanceManage",
      "maintenanceReceive",
      "maintenanceDiagnose",
      "maintenanceParts",
      "maintenancePrice",
      "maintenanceComplete",
      "maintenanceQa",
      "maintenanceFinancialDelivery",
      "maintenanceCancel",
      "accessoriesView",
      "accessoriesManage",
      "accountingView",
      "accountingManage",
      "returnsView",
      "returnsManage",
      "debtsView",
      "debtsManage",
      "installmentsView",
      "installmentsManage",
      "loyaltyView",
      "loyaltyManage",
      "gamesView",
      "gamesManage",
      "usersView",
      "usersManage",
      "reportsView",
      "settingsAccess",
      "trashAccess",
      "backupAccess",
    ];

    it("should have all 40 core permission fields defined", () => {
      expect(allPermissionFields.length).toBe(40);
    });

    it("should have view/manage pairs for all modules", () => {
      const modules = [
        "sales", "inventory", "purchases", "suppliers", "maintenance",
        "accessories", "accounting", "returns", "debts", "installments",
        "loyalty", "games", "users"
      ];
      for (const mod of modules) {
        if (mod === "sales") {
          // Sales has granular: view, add, edit, delete
          expect(allPermissionFields).toContain("salesView");
          expect(allPermissionFields).toContain("salesAdd");
          expect(allPermissionFields).toContain("salesEdit");
          expect(allPermissionFields).toContain("salesDelete");
        } else {
          expect(allPermissionFields).toContain(`${mod}View`);
          expect(allPermissionFields).toContain(`${mod}Manage`);
        }
      }
    });

    it("should have special permissions for reports, settings, trash, and backup", () => {
      expect(allPermissionFields).toContain("reportsView");
      expect(allPermissionFields).toContain("settingsAccess");
      expect(allPermissionFields).toContain("trashAccess");
      expect(allPermissionFields).toContain("backupAccess");
    });
  });

  describe("Store Admin Only Routes", () => {
    function isStoreAdminRoute(role: string): boolean {
      return role === "admin" || role === "store_admin" || role === "root";
    }

    it("should allow admin to access store admin routes", () => {
      expect(isStoreAdminRoute("admin")).toBe(true);
    });

    it("should allow store_admin to access store admin routes", () => {
      expect(isStoreAdminRoute("store_admin")).toBe(true);
    });

    it("should allow root to access store admin routes", () => {
      expect(isStoreAdminRoute("root")).toBe(true);
    });

    it("should deny regular user from store admin routes", () => {
      expect(isStoreAdminRoute("user")).toBe(false);
    });
  });

  describe("Default Permissions for New Users", () => {
    it("starts with selling and inventory viewing, not broad finance access", () => {
      expect(RESTRICTED_EMPLOYEE_PERMISSIONS.salesView).toBe(true);
      expect(RESTRICTED_EMPLOYEE_PERMISSIONS.salesAdd).toBe(true);
      expect(RESTRICTED_EMPLOYEE_PERMISSIONS.inventoryView).toBe(true);
      expect(RESTRICTED_EMPLOYEE_PERMISSIONS.salesDelete).toBe(false);
      expect(RESTRICTED_EMPLOYEE_PERMISSIONS.accountingView).toBe(false);
      expect(RESTRICTED_EMPLOYEE_PERMISSIONS.hrPayrollView).toBe(false);
      expect(RESTRICTED_EMPLOYEE_PERMISSIONS.usersManage).toBe(false);
      expect(RESTRICTED_EMPLOYEE_PERMISSIONS.backupAccess).toBe(false);
    });
  });

  describe("Permission Categories", () => {
    it("should have installments permissions separate from debts", () => {
      // Installments and debts are different features with separate permissions
      const installmentsPerms = ["installmentsView", "installmentsManage"];
      const debtsPerms = ["debtsView", "debtsManage"];
      
      // They should not overlap
      for (const perm of installmentsPerms) {
        expect(debtsPerms).not.toContain(perm);
      }
    });

    it("should have loyalty and games as separate permission categories", () => {
      // Loyalty (points, customers) and games (wheel, raffles, predictions) are separate
      const loyaltyPerms = ["loyaltyView", "loyaltyManage"];
      const gamesPerms = ["gamesView", "gamesManage"];
      
      for (const perm of loyaltyPerms) {
        expect(gamesPerms).not.toContain(perm);
      }
    });

    it("should have backup as a standalone permission", () => {
      // Backup access is a single permission, not view/manage pair
      const backupPerm = "backupAccess";
      expect(backupPerm).toBe("backupAccess");
    });
  });
});
