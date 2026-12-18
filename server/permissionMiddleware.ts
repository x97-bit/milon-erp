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
import { RESTRICTED_EMPLOYEE_PERMISSIONS } from "../shared/employeePermissions";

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
  | "maintenanceReceive" | "maintenanceDiagnose" | "maintenanceParts" | "maintenancePrice"
  | "maintenanceComplete" | "maintenanceQa" | "maintenanceFinancialDelivery" | "maintenanceCancel"
  | "reportsView"
  | "accountingView" | "accountingManage" | "journalView" | "cashRegisterOperate"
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
        // A stored row grants only explicit true. Missing/NULL columns are
        // denied, including newly added HR permissions on legacy rows.
        hasPermission = perms[permission] === true || perms[permission] === 1;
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
 * Same decision as requirePermission for a single key, as a boolean, for
 * procedures that adapt their RESPONSE (not access) to the caller.
 */
export async function userHasPermission(
  user: { userId: string; role?: string | null } | null | undefined,
  permission: PermissionKey,
): Promise<boolean> {
  if (!user) return false;
  if (user.role === "admin" || user.role === "store_admin" || user.role === "root") return true;
  const perms = await getUserPermissions(user.userId);
  if (!perms) return getDefaultPermission(permission);
  return perms[permission] === true || perms[permission] === 1;
}

/**
 * Like requirePermission, but passes when the employee holds AT LEAST ONE of
 * the given permissions (requirePermission requires all of them).
 * Owner/admin roles bypass exactly as in requirePermission.
 */
export function requireAnyPermission(...anyOf: PermissionKey[]) {
  return middleware(async ({ ctx, next }) => {
    if (!ctx.user) {
      throw new TRPCError({
        code: "NOT_FOUND", // SECURITY: masked to prevent API enumeration
        message: "يجب تسجيل الدخول أولاً",
      });
    }
    if (ctx.user.role === "admin" || ctx.user.role === "store_admin" || ctx.user.role === "root") {
      return next({ ctx: { ...ctx, user: ctx.user } });
    }
    const perms = await getUserPermissions(ctx.user.userId);
    const granted = anyOf.some((permission) => perms
      ? perms[permission] === true || perms[permission] === 1
      : getDefaultPermission(permission));
    if (!granted) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: `ليس لديك صلاحية: ${anyOf.map(getPermissionLabel).join(" أو ")}`,
      });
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

// Legacy employees without a row follow the same least-privilege baseline as new employees.
function getDefaultPermission(permission: PermissionKey): boolean {
  return RESTRICTED_EMPLOYEE_PERMISSIONS[permission] ?? false;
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
    maintenanceReceive: "استلام أجهزة الصيانة",
    maintenanceDiagnose: "تشخيص أجهزة الصيانة",
    maintenanceParts: "صرف واسترجاع قطع الصيانة",
    maintenancePrice: "تسعير الصيانة",
    maintenanceComplete: "إكمال أعمال الصيانة",
    maintenanceQa: "اعتماد فحص الجودة للصيانة",
    maintenanceFinancialDelivery: "تسليم الصيانة وتسجيل التحصيل",
    maintenanceCancel: "إلغاء طلبات الصيانة",
    reportsView: "عرض التقارير",
    accountingView: "عرض المحاسبة",
    accountingManage: "إدارة المحاسبة",
    journalView: "عرض دفتر اليومية",
    cashRegisterOperate: "فتح وإغلاق القاصة",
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
    hrAttendanceView: "عرض البصمة",
    hrAttendanceManage: "إدارة البصمة",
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
