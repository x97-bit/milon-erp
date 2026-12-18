// TEN-03: who may read which store notification.
// A broadcast notification (recipientId = NULL) carries financial, stock, warranty,
// maintenance and support content. It is shown to an employee only when the employee
// holds the permission of the domain that produced it. Admin-class roles see everything.
// A notification addressed to the user personally is always visible to that user.
// Unknown notification types are NOT shown to employees (fail closed).
import { and, eq, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { schema } from "./db";
import { userHasPermission } from "./permissionMiddleware";
import type { EmployeePermissionFlag } from "../shared/employeePermissions";

/** Permission that unlocks each broadcast notification type. `null` = only admin-class roles. */
export const NOTIFICATION_TYPE_PERMISSION: Record<string, EmployeePermissionFlag | null> = {
  installment_overdue: "installmentsView",
  debt_overdue: "debtsView",
  cash_register_difference: "accountingView",
  low_stock: "inventoryView",
  warranty_expiring: "maintenanceView",
  maintenance_ready: "maintenanceView",
  maintenance_sla_breach: "maintenanceView",
  subscription_expiring: "settingsAccess",
  daily_summary: "reportsView",
  // Support previews are handled separately (opener authority), never by a domain permission.
  support_reply: null,
};

type AudienceUser = { userId: string; storeId: string; role?: string | null };

const isAdminClass = (role?: string | null) => role === "admin" || role === "store_admin" || role === "root";

/**
 * Extra where-condition restricting `store_notifications` rows to what this user may read.
 * Returns undefined for admin-class roles (no restriction beyond the store and recipient filters).
 */
export async function notificationAudienceCondition(user: AudienceUser): Promise<SQL | undefined> {
  if (isAdminClass(user.role)) return undefined;
  const wanted = Array.from(new Set(Object.values(NOTIFICATION_TYPE_PERMISSION).filter((p): p is EmployeePermissionFlag => !!p)));
  const granted = new Set<EmployeePermissionFlag>();
  for (const permission of wanted) {
    if (await userHasPermission(user, permission)) granted.add(permission);
  }
  const allowedTypes = Object.entries(NOTIFICATION_TYPE_PERMISSION)
    .filter(([, permission]) => permission && granted.has(permission))
    .map(([type]) => type);
  const t = schema.storeNotifications;
  const own = eq(t.recipientId, user.userId);
  const openedByUser = and(
    eq(t.category, "support"),
    sql`${t.relatedEntityId} in (select ${schema.supportTickets.id} from ${schema.supportTickets} where ${schema.supportTickets.openedBy} = ${user.userId} and ${schema.supportTickets.storeId} = ${user.storeId})`,
  );
  const domain = allowedTypes.length ? and(isNull(t.recipientId), inArray(t.type, allowedTypes)) : undefined;
  const broadcastSupport = and(isNull(t.recipientId), openedByUser);
  return or(own, domain, broadcastSupport) as SQL;
}
