import type { Mutation, Query, QueryClient, QueryKey } from "@tanstack/react-query";
import { SALE_EFFECTS, COMPLETE_BUSINESS_OPERATION_EFFECTS, businessMutationEffects, type BusinessEffect } from "@shared/businessFreshnessEffects";
export { BUSINESS_MUTATION_EFFECTS, COMPLETE_BUSINESS_OPERATION_EFFECTS, businessMutationEffects, type BusinessEffect } from "@shared/businessFreshnessEffects";
import { businessScopeKey, createBrowserBusinessEffectEnvironment, isBusinessEffectNotice, type BusinessEffectEnvironment } from "./businessEffectChannel";
import { storeAccessTicket } from "./storeAccessGate";

/** Preserve the legacy positive-effect manifest for callers enumerating it. */
export const BUSINESS_OPERATION_EFFECTS: Readonly<Record<string, readonly BusinessEffect[]>> = Object.fromEntries(
  Object.entries(COMPLETE_BUSINESS_OPERATION_EFFECTS).filter(([, effects]) => effects.length > 0),
);

const QUERY_EFFECTS = {
  v2ledger: ["ledger"], v2bank: ["bank", "ledger"], v2preturn: ["purchases", "stock", "ledger"],
  v2freight: ["purchases", "stock", "statements"], v2advances: ["purchases", "statements"],
  v2party: ["statements", "debts", "installments", "purchases", "maintenance", "delivery"], v2stock: ["stock"],
  sales: ["sales"], inventory: ["stock"], existingStock: ["stock"],
  inventoryMovements: ["stock"], lowStockAlerts: ["stock"], accessories: ["stock"],
  // The retained trash list contains inventory/purchase/maintenance payloads.
  // Sale voids and returns share those sources; list AND stats must be stale,
  // but unrelated debt payments and payroll must not refresh the trash screen.
  trash: ["sales", "stock", "purchases", "maintenance", "returns"],
  suppliers: ["purchases"], supplierPurchases: ["purchases"], supplierPayments: ["purchases"], customerPurchases: ["purchases"],
  returns: ["returns"], exchanges: ["returns"], cashRegister: ["cash"], accounting: ["ledger"],
  customerView: ["customers", "statements"], customerDirectory: ["customers"],
  statementDirectory: ["statements"], partyDirectory: ["statements"], partyBrowse: ["statements"],
  directStatements: ["statements"], statementActivity: ["statements"], unified: ["statements"], partyVouchers: ["statements"],
  debts: ["debts"], installments: ["installments"], delivery: ["delivery"],
  maintenance: ["maintenance"], externalMaintenance: ["maintenance"], maintenanceEngagement: ["maintenance"],
  maintenanceEnterprise: ["maintenance"], maintenanceAnalytics: ["maintenance"], maintenancePortal: ["maintenance"],
  warranties: ["warranties"], loyalty: ["loyalty"], game: ["loyalty"], productCategories: ["catalog"], settings: ["settings"],
  auditLog: ["ledger"], storeNotifications: ["ledger", "stock", "maintenance"], hr: ["hr"],
} as const satisfies Record<string, readonly BusinessEffect[]>;
const REPORT_EFFECTS: Record<string, readonly BusinessEffect[]> = {
  sales: ["sales"], purchases: ["purchases"], returns: ["returns"], stock: ["stock"],
};
const ATTENDANCE_DATA_READS = new Set(["admin.overview", "employee.me", "employee.myMonth"]);
const COALESCE_MS = 60;

// Access metadata is verified by the access boundary, never by commit hints.
const ACCESS_READS = new Set(["permissions", "capabilities", "availability", "workflowAvailability", "coverageCapabilities"]);

function procedurePath(key: QueryKey | undefined): string[] {
  const first = Array.isArray(key) ? key[0] : undefined;
  return Array.isArray(first) ? first.filter((part): part is string => typeof part === "string") : [];
}
function own<T>(record: Record<string, T>, key: string): T | undefined {
  return Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined;
}
function queryEffects(queryKey: QueryKey): readonly BusinessEffect[] {
  const path = procedurePath(queryKey);
  if (path.length < 2 || ACCESS_READS.has(path.at(-1)!)) return [];
  if (path[0] === "accessories") {
    if (path[1] === "categories") return ["catalog"];
    if (path[1] === "sales") return ["sales"];
  }
  if (path[0] === "attendance") return ATTENDANCE_DATA_READS.has(path.slice(1).join(".")) ? ["attendance"] : [];
  if (path[0] === "reports") return own(REPORT_EFFECTS, path[1]) ?? [];
  if (path[0] === "hr" && path.slice(1).join(".") === "employees.performance") return ["hr", "salesPerformance"];
  return own<readonly BusinessEffect[]>(QUERY_EFFECTS, path[0]) ?? [];
}
export function isBusinessMutation(mutationKey: QueryKey | undefined): boolean {
  return businessMutationEffects(mutationKey).length > 0;
}
export function isBusinessQuery(queryKey: QueryKey): boolean {
  return queryEffects(queryKey).length > 0;
}
export function isQueryAffectedByEffects(queryKey: QueryKey, effects: ReadonlySet<BusinessEffect>): boolean {
  return queryEffects(queryKey).some(effect => effects.has(effect));
}
export function isSaleAffectedQuery(queryKey: QueryKey): boolean {
  return isQueryAffectedByEffects(queryKey, new Set(SALE_EFFECTS));
}

/** One subscriber owns the union of effects. Refresh failures never reject a
 * committed mutation, and inactive pages stay stale until reopened. */
export function installBusinessQueryFreshness(queryClient: QueryClient, supplied?: BusinessEffectEnvironment): () => void {
  const env = supplied ?? createBrowserBusinessEffectEnvironment(() => {
    try { storeAccessTicket("accounting.overview")(); return true; } catch { return false; }
  });
  let timer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;
  let queuedScope: string | null = null;
  const startedScope = new WeakMap<object, string | null>();
  const paths = new Set<string>();
  const seen = new Set<string>();
  const pending = new Set<BusinessEffect>();
  // Only reads initiated by this subscriber belong to its cancellation budget.
  // A batch token prevents an older completion from releasing a newer read.
  const ownedReads = new Map<Query, object>();
  const scope = () => env ? businessScopeKey(env.scope()) : null;
  const reset = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    pending.clear(); paths.clear(); seen.clear(); queuedScope = null;
  };
  const flush = () => {
    timer = null;
    if (disposed || (env && (!queuedScope || queuedScope !== scope()))) { reset(); return; }
    const effects = new Set(pending);
    const notices = [...paths], currentScope = env?.scope(), batchScope = queuedScope;
    const refetchType = !env || env.canRefetch() ? "active" : "none";
    const affected = (query: Query) => {
      const store = (query.queryKey[1] as { input?: { storeId?: unknown } } | undefined)?.input?.storeId;
      return (!env || batchScope === scope()) && (!currentScope || store === undefined || store === currentScope.store) &&
        isQueryAffectedByEffects(query.queryKey, effects);
    };
    const token = {}, reads = refetchType === "active" ? queryClient.getQueryCache().getAll().filter(query =>
      affected(query) && query.isActive() && !query.isDisabled() && !query.isStatic() &&
      // TanStack reuses an initial in-flight read with no retained data.
      // This batch does not start it and must not claim its cancellation.
      (query.state.fetchStatus === "idle" || query.state.data !== undefined)) : [];
    for (const query of reads) ownedReads.set(query, token);
    const release = () => { for (const query of reads) if (ownedReads.get(query) === token) ownedReads.delete(query); };
    pending.clear(); paths.clear();
    try {
      void queryClient.invalidateQueries({
        refetchType,
        predicate: affected,
      })
        .catch(warnRefresh).finally(release);
    } catch {
      release();
      warnRefresh();
    }
    // Broadcast only locally committed paths; a received notice is never echoed.
    if (env && currentScope && queuedScope === scope()) for (let i = 0; i < notices.length; i += 64) {
      try { env.publish({ version: 1, nonce: `${Date.now()}:${Math.random()}`, store: currentScope.store, paths: notices.slice(i, i + 64) }); }
      catch { /* Transport failure never changes the mutation's committed status. */ }
    }
  };
  const queue = (effects: readonly BusinessEffect[], localPath?: string) => {
    const current = scope();
    if (disposed || !effects.length || (env && !current)) return;
    if (queuedScope !== current) { reset(); }
    queuedScope = current;
    for (const effect of effects) pending.add(effect);
    if (localPath) paths.add(localPath);
    if (timer === null) timer = setTimeout(flush, COALESCE_MS);
  };
  const unsubscribe = queryClient.getMutationCache().subscribe(event => {
    const mutation = event.mutation as Mutation<unknown, unknown, unknown, unknown> | undefined;
    if (!mutation) return;
    // Capture at execution, not cache construction: a retained mutation instance
    // may legitimately be executed again after a definite rejection.
    if (event.type === "updated" && event.action.type === "pending") startedScope.set(mutation, scope());
    if (event.type !== "updated" || event.action.type !== "success") return;
    if (env && startedScope.get(mutation) !== scope()) return;
    const effects = businessMutationEffects(mutation?.options.mutationKey);
    queue(effects, procedurePath(mutation.options.mutationKey).join("."));
  });
  const cancelOwned = () => {
    if (!ownedReads.size) return;
    const reads = new Set(ownedReads.keys()); ownedReads.clear();
    void queryClient.cancelQueries({ predicate: query => reads.has(query) }).catch(() => {});
  };
  const unsubscribeSession = env?.session(() => { reset(); cancelOwned(); });
  const unsubscribeNotices = env?.subscribe(notice => {
    const current = env.scope();
    if (!isBusinessEffectNotice(notice) || !current || notice.store !== current.store || seen.has(notice.nonce)) return;
    for (const path of notice.paths) {
      const effects = own<readonly BusinessEffect[]>(COMPLETE_BUSINESS_OPERATION_EFFECTS, path);
      if (effects) queue(effects);
    }
    seen.add(notice.nonce);
    if (seen.size > 256) seen.delete(seen.values().next().value!);
  });
  return () => {
    disposed = true;
    unsubscribe();
    unsubscribeSession?.(); unsubscribeNotices?.();
    reset();
    cancelOwned();
    if (!supplied) env?.dispose();
  };
}
function warnRefresh(): void {
  console.warn("[Business Refresh] committed data could not be refreshed");
}
