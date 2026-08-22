/**
 * Permission Enforcement Middleware
 * 
 * This middleware checks user permissions at the backend level.
 * It ensures that even if the frontend UI is bypassed, the API
 * will reject unauthorized requests.
 * 
 * Role Hierarchy:
 * - admin (Super Admin): Full access to everything, no permission checks
 * - store_admin (Store Owner): Full access to their store, no permission checks
 * - user (Employee): Access based on user_permissions table
 * 
 * Security Principle: 
 * - Frontend hides UI elements (UX convenience)
 * - Backend ENFORCES permissions (security guarantee)
 */

import { middleware, TRPCContext } from "./trpc";
import { TRPCError } from "@trpc/server";
import { db, schema } from "./db";
import { eq } from "drizzle-orm";

// Cache permissions in memory for performance (per-request is fine since middleware runs per call)
const permissionsCache = new Map<string, { data: any; timestamp: number }>();
const CACHE_TTL = 60_000; // 1 minute cache

async function getUserPermissions(userId: string) {
  const cached = permissionsCache.get(userId);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL) {
    return cached.data;
  }

  const [perms] = await db.select().from(schema.userPermissions)
    .where(eq(schema.userPermissions.userId, userId));

  const result = perms || null;
  permissionsCache.set(userId, { data: result, timestamp: Date.now() });
  return result;
}

// Clear cache when permissions are updated
export function clearPermissionsCache(userId?: string) {
  if (userId) {
    permissionsCache.delete(userId);
  } else {
    permissionsCache.clear();
  }
}

type PermissionKey = 
  | "salesView" | "salesAdd" | "salesEdit" | "salesDelete"
  | "inventoryView" | "inventoryManage"
  | "purchasesView" | "purchasesManage"
  | "suppliersView" | "suppliersManage"
  | "maintenanceView" | "maintenanceManage"
  | "reportsView"
  | "accountingView" | "accountingManage"
  | "accessoriesView" | "accessoriesManage"
  | "returnsView" | "returnsManage"
  | "debtsView" | "debtsManage"
  | "installmentsView" | "installmentsManage"
  | "loyaltyView" | "loyaltyManage"
  | "gamesView" | "gamesManage"
  | "usersView" | "usersManage"
  | "hrView" | "hrManage"
  | "hrEmployeesView" | "hrEmployeesManage"
  | "hrAttendanceView" | "hrAttendanceManage"
  | "hrLeavesView" | "hrLeavesManage"
  | "hrAdvancesView" | "hrAdvancesManage"
  | "hrPayrollView" | "hrPayrollManage"
  | "hrShiftsView" | "hrShiftsManage"
  | "hrRewardsView" | "hrRewardsManage"
  | "hrHolidaysView" | "hrHolidaysManage"
  | "settingsAccess"
  | "trashAccess"
  | "backupAccess";

/**
 * Creates a middleware that checks a specific permission.
 * Admin and store_admin roles bypass all permission checks.
 * Regular users are checked against the user_permissions table.
 */
export function requirePermission(...requiredPermissions: PermissionKey[]) {
  return middleware(async ({ ctx, next }) => {
    if (!ctx.user) {
      throw new TRPCError({
        code: "NOT_FOUND", // SECURITY: masked to prevent API enumeration
        message: "يجب تسجيل الدخول أولاً",
      });
    }

    // Admin (Super Admin) and store_admin (Store Owner) bypass permission checks
    if (ctx.user.role === "admin" || ctx.user.role === "store_admin" || ctx.user.role === "root") {
      return next({ ctx: { ...ctx, user: ctx.user } });
    }

    // Regular user - check permissions from database
    const perms = await getUserPermissions(ctx.user.userId);

    // If no permissions record exists, use defaults
    // Default: most view permissions are true, manage permissions are false
    for (const permission of requiredPermissions) {
      let hasPermission: boolean;

      if (!perms) {
        // No record - use schema defaults
        hasPermission = getDefaultPermission(permission);
      } else {
        // Check the specific field
        hasPermission = perms[permission] !== false && perms[permission] !== null && perms[permission] !== 0;
        // For fields that default to false (like salesDelete, trashAccess), 
        // explicitly check for true
        if (isRestrictedByDefault(permission)) {
          hasPermission = perms[permission] === true || perms[permission] === 1;
        }
      }

      if (!hasPermission) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: `ليس لديك صلاحية: ${getPermissionLabel(permission)}`,
        });
      }
    }

    return next({ ctx: { ...ctx, user: ctx.user } });
  });
}

/**
 * Middleware that ensures only admin/store_admin can execute.
 * Used for sensitive operations like managing permissions, users, etc.
 */
export function requireStoreAdmin() {
  return middleware(async ({ ctx, next }) => {
    if (!ctx.user) {
      throw new TRPCError({
        code: "NOT_FOUND", // SECURITY: masked to prevent API enumeration
        message: "يجب تسجيل الدخول أولاً",
      });
    }

    if (ctx.user.role !== "admin" && ctx.user.role !== "store_admin" && ctx.user.role !== "root") {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "هذا الإجراء مخصص للمدير فقط",
      });
    }

    return next({ ctx: { ...ctx, user: ctx.user } });
  });
}

// Permissions that are restricted (false) by default for new users
function isRestrictedByDefault(permission: PermissionKey): boolean {
  return [
    "salesDelete",
    "suppliersManage",
    "accountingManage",
    "accessoriesManage",
    "returnsManage",
    "debtsManage",
    "installmentsManage",
    "loyaltyManage",
    "gamesManage",
    "usersView",
    "usersManage",
    "hrManage",
    "hrEmployeesManage",
    "hrAttendanceManage",
    "hrLeavesManage",
    "hrAdvancesManage",
    "hrPayrollView",
    "hrPayrollManage",
    "hrShiftsManage",
    "hrRewardsManage",
    "hrHolidaysManage",
    "settingsAccess",
    "trashAccess",
    "backupAccess",
  ].includes(permission);
}

// Get default permission value (matches schema defaults)
function getDefaultPermission(permission: PermissionKey): boolean {
  const defaults: Record<PermissionKey, boolean> = {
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
    reportsView: true,
    accountingView: true,
    accountingManage: false,
    accessoriesView: true,
    accessoriesManage: false,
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
    settingsAccess: false,
    trashAccess: false,
    backupAccess: false,
  };
  return defaults[permission] ?? false;
}

// Arabic labels for permission error messages
function getPermissionLabel(permission: PermissionKey): string {
  const labels: Record<PermissionKey, string> = {
    salesView: "عرض المبيعات",
    salesAdd: "إضافة مبيعات",
    salesEdit: "تعديل المبيعات",
    salesDelete: "حذف المبيعات",
    inventoryView: "عرض المخزون",
    inventoryManage: "إدارة المخزون",
    purchasesView: "عرض المشتريات",
    purchasesManage: "إدارة المشتريات",
    suppliersView: "عرض الموردين",
    suppliersManage: "إدارة الموردين",
    maintenanceView: "عرض الصيانة",
    maintenanceManage: "إدارة الصيانة",
    reportsView: "عرض التقارير",
    accountingView: "عرض المحاسبة",
    accountingManage: "إدارة المحاسبة",
    accessoriesView: "عرض الإكسسوارات",
    accessoriesManage: "إدارة الإكسسوارات",
    returnsView: "عرض المرتجعات",
    returnsManage: "إدارة المرتجعات",
    debtsView: "عرض الديون",
    debtsManage: "إدارة الديون",
    installmentsView: "عرض الأقساط",
    installmentsManage: "إدارة الأقساط",
    loyaltyView: "عرض برنامج الولاء",
    loyaltyManage: "إدارة برنامج الولاء",
    gamesView: "عرض الألعاب",
    gamesManage: "إدارة الألعاب",
    usersView: "عرض المستخدمين",
    usersManage: "إدارة المستخدمين",
    hrView: "عرض الموظفين",
    hrManage: "إدارة الموظفين",
    hrEmployeesView: "عرض بيانات الموظفين",
    hrEmployeesManage: "إدارة بيانات الموظفين",
    hrAttendanceView: "عرض الحضور",
    hrAttendanceManage: "تسجيل الحضور",
    hrLeavesView: "عرض الإجازات",
    hrLeavesManage: "إدارة الإجازات",
    hrAdvancesView: "عرض السلف",
    hrAdvancesManage: "إدارة السلف",
    hrPayrollView: "عرض كشف الرواتب",
    hrPayrollManage: "إصدار الرواتب",
    hrShiftsView: "عرض الشفتات",
    hrShiftsManage: "إدارة الشفتات",
    hrRewardsView: "عرض المكافآت/العقوبات",
    hrRewardsManage: "إدارة المكافآت/العقوبات",
    hrHolidaysView: "عرض العطلات",
    hrHolidaysManage: "إدارة العطلات",
    settingsAccess: "الوصول للإعدادات",
    trashAccess: "الوصول لسلة المحذوفات",
    backupAccess: "النسخ الاحتياطي",
  };
  return labels[permission] || permission;
}
