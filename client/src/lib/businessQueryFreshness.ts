import type { Mutation, QueryClient, QueryKey } from "@tanstack/react-query";

/**
 * Business-data freshness.
 *
 * Pages historically invalidated only their own lists after a write, while the
 * client cache keeps data for five minutes. A sale, payment, return or stock
 * count therefore left other summaries (accounting overview, cash register,
 * debts, statements, reports, trash) showing pre-write figures until the cache
 * expired.
 *
 * After any successful write to a business router this marks every cached
 * business query as invalidated. Queries on screen refetch immediately;
 * queries for pages that are not mounted refetch the next time they are shown
 * (see `refetchOnMount` in main.tsx). Server-side authorization and tenancy
 * are unchanged: this only decides when the client asks again.
 *
 * Changes made by other users or devices still appear when the five-minute
 * cache expires or the page is reopened after that; this module covers writes
 * made in this browser session.
 */

/** Routers whose writes change operational or financial figures. */
const BUSINESS_MUTATION_ROUTERS = new Set([
  "sales",
  "customerDirectory",
  "inventory",
  "inventoryMovements",
  "lowStockAlerts",
  "suppliers",
  "supplierPurchases",
  "supplierPayments",
  "returns",
  "exchanges",
  "maintenance",
  "externalMaintenance",
  "maintenanceEngagement",
  "maintenanceEnterprise",
  "productCategories",
  "settings",
  "trash",
  "backup",
  "installments",
  "accessories",
  "accounting",
  "debts",
  "delivery",
  "cashRegister",
  "warranties",
  "hr",
]);

/** Query routers that hold operational or financial figures. */
const BUSINESS_QUERY_ROUTERS = new Set([
  ...Array.from(BUSINESS_MUTATION_ROUTERS).filter((router) => router !== "backup"),
  "maintenanceAnalytics",
  "auditLog",
  "storeNotifications",
]);

/** Writes inside business routers that do not change business figures. */
const NON_DATA_MUTATION_SEGMENTS = new Set(["notifications"]);

/** Only committed attendance changes affect figures; biometric challenges never do. */
const ATTENDANCE_DATA_WRITES = new Set([
  "employee.punch",
  "admin.correctMissingCheckout",
  "admin.saveSettings",
]);
const ATTENDANCE_DATA_READS = new Set([
  "admin.overview",
  "employee.me",
  "employee.myMonth",
]);

const COALESCE_MS = 60;

function procedurePath(key: QueryKey | undefined): string[] {
  const first = Array.isArray(key) ? key[0] : undefined;
  return Array.isArray(first) ? first.filter((part): part is string => typeof part === "string") : [];
}

export function isBusinessMutation(mutationKey: QueryKey | undefined): boolean {
  const path = procedurePath(mutationKey);
  if (path[0] === "attendance") return ATTENDANCE_DATA_WRITES.has(path.slice(1).join("."));
  if (path.length < 2 || !BUSINESS_MUTATION_ROUTERS.has(path[0])) return false;
  return !path.slice(1).some((segment) => NON_DATA_MUTATION_SEGMENTS.has(segment));
}

export function isBusinessQuery(queryKey: QueryKey): boolean {
  const path = procedurePath(queryKey);
  if (path[0] === "attendance") return ATTENDANCE_DATA_READS.has(path.slice(1).join("."));
  return path.length > 0 && BUSINESS_QUERY_ROUTERS.has(path[0]);
}

/**
 * Subscribes to the mutation cache. Several writes finishing together (for
 * example a bulk action) trigger a single invalidation pass.
 */
export function installBusinessQueryFreshness(queryClient: QueryClient): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;

  const flush = () => {
    timer = null;
    void queryClient.invalidateQueries({ predicate: (query) => isBusinessQuery(query.queryKey) });
  };

  return queryClient.getMutationCache().subscribe((event) => {
    if (event.type !== "updated" || event.action.type !== "success") return;
    const mutation = event.mutation as Mutation<unknown, unknown, unknown, unknown> | undefined;
    if (!isBusinessMutation(mutation?.options.mutationKey)) return;
    if (timer === null) timer = setTimeout(flush, COALESCE_MS);
  });
}
