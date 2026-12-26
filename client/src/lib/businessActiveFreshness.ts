import type { Query, QueryClient, QueryKey } from "@tanstack/react-query";
import { isRem24FinancialRead, type Rem24RefreshEnvironment, type Rem24RefreshScope } from "./rem24RefreshFinancial";
import { SESSION_CHANGE_STORAGE_KEY, sessionChangeStamp } from "./sessionEvents";
import { READ_CONNECTION_LOST, storeAccessTicket } from "./storeAccessGate";
import { isBusinessQuery } from "./businessQueryFreshness";

/** A bounded freshness budget, not a reservation or a promise of live sync.
 * Reuse the cookie/store access boundary; never resume or replay mutations. */
export const BUSINESS_ACTIVE_REFRESH_POLICY = Object.freeze({
  intervalMs: 15_000, minAgeMs: 30_000, retryMs: 30_000, requestTimeoutMs: 8_000, maxQueries: 12, concurrency: 2,
});
const OPERATIONAL_READS = new Set([
  "v2ledger.configuration", "v2ledger.trialBalance", "v2ledger.periodTrialBalance", "v2ledger.statement", "v2ledger.reconciliation", "v2ledger.sources", "v2ledger.capitalPreview",
  "v2bank.list", "v2bank.statement", "v2bank.reviews", "v2bank.sourceCandidates",
  "v2preturn.source", "v2preturn.list", "v2freight.list", "v2freight.liabilities",
  "v2advances.exposure", "v2advances.statement", "v2advances.partySources", "v2party.balances", "v2party.claims", "v2party.settlementHistory",
  "v2party.statement", "v2party.source", "v2party.document", "v2party.sellerDocument",
  "v2stock.list", "v2stock.reconcile", "v2stock.previewOpening", "v2stock.writeOffDocument",
  "inventory.list", "inventory.listAvailable", "inventory.searchAvailable", "inventory.findAvailableExact",
  "inventory.availableByIds", "inventory.getById", "inventory.stats", "inventory.listByType", "inventory.listReplacements", "reports.stock",
  "inventory.summary", "inventoryMovements.list", "inventoryMovements.ledger", "inventoryMovements.stats", "lowStockAlerts.count", "lowStockAlerts.list",
  "existingStock.manualFlags", "existingStock.list", "existingStock.imeiCheck",
  "accessories.inventory.list", "accessories.inventory.getById", "accessories.inventory.stats", "accessories.inventory.lowStock",
  "accessories.sales.list", "accessories.sales.stats",
  "sales.list", "sales.getById", "sales.stats", "sales.profitStats", "sales.paymentSummary", "sales.pendingBalances",
  "sales.voidArchive", "returns.list", "exchanges.list", "trash.list", "trash.stats",
  "customerView.balance", "customerView.summary", "customerView.invoices", "customerView.repairs",
  "customerDirectory.search", "customerDirectory.byId", "customerDirectory.detail", "customerDirectory.debtById", "customerDirectory.maintenanceById",
  "partyBrowse.list", "partyBrowse.related", "partyDirectory.detail", "statementDirectory.employeeExtras",
  "supplierPurchases.list", "supplierPurchases.getById", "suppliers.list", "customerPurchases.list",
  "delivery.listCompanies", "delivery.stats", "delivery.listShipments", "delivery.shipmentHistory",
  "externalMaintenance.list", "externalMaintenance.getById", "externalMaintenance.queueSummary", "externalMaintenance.profitStats",
  "externalMaintenance.financialHistory", "externalMaintenance.customerPaymentHistory", "externalMaintenance.partInventoryOptions", "externalMaintenance.estimateInventoryOptions",
  "externalMaintenance.partRequestList", "externalMaintenance.estimateList", "externalMaintenance.diagnosisList", "externalMaintenance.qaList", "externalMaintenance.cancellationParts",
  "maintenance.list", "maintenance.getById", "maintenanceAnalytics.dashboard",
]);
export function isBusinessActiveRead(key: QueryKey): boolean {
  const path = key[0], descriptor = key[1] as { type?: string; input?: { fullExport?: unknown; exportAll?: unknown } } | undefined;
  // Explicit exports remain user-initiated even when they share a statement path.
  if (descriptor?.input?.fullExport === true || descriptor?.input?.exportAll === true) return false;
  return isRem24FinancialRead(key) || (Array.isArray(path) && path.every(part => typeof part === "string") &&
    descriptor?.type === "query" && OPERATIONAL_READS.has(path.join(".")));
}
function scopeKey(scope: Rem24RefreshScope | null) {
  return scope ? JSON.stringify([scope.user, scope.store, scope.revision]) : null;
}
function browserEnvironment(): Rem24RefreshEnvironment | null {
  if (typeof window === "undefined" || typeof document === "undefined") return null;
  return {
    window, document, now: Date.now, visible: () => document.visibilityState === "visible",
    online: () => navigator.onLine !== false,
    scope: () => {
      try {
        const user = sessionStorage.getItem("authOpenId"), store = sessionStorage.getItem("currentStoreId");
        return user && store ? { user, store, revision: sessionChangeStamp() } : null;
      } catch { return null; }
    },
    ready: () => {
      try { storeAccessTicket("inventory.listAvailable")(); return true; } catch { return false; }
    },
  };
}

/** Only refetch existing active, enabled query instances. React form state and
 * persistent drafts are not query data and are never reset by this subscriber.
 * Hidden/offline/locked clients pause; late responses retain the main.tsx ticket
 * guard. Session events also cancel only reads owned by this refresher. */
export function installBusinessActiveFreshness(client: QueryClient, supplied?: Rem24RefreshEnvironment): () => void {
  const env = supplied ?? browserEnvironment();
  if (!env) return () => {};
  const policy = BUSINESS_ACTIVE_REFRESH_POLICY;
  let disposed = false, running = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const ownedReads = new Set<Query>();
  const attemptedAt = new WeakMap<Query, { scope: string | null; at: number }>();
  const allowed = (scope: Rem24RefreshScope) => !disposed && env.visible() && env.online() && env.ready() &&
    scopeKey(scope) === scopeKey(env.scope());
  const inStore = (query: Query, scope: Rem24RefreshScope) => {
    const descriptor = query.queryKey[1] as { input?: { storeId?: unknown } } | undefined;
    return descriptor?.input?.storeId === undefined || descriptor.input.storeId === scope.store;
  };
  const eligible = (query: Query, scope: Rem24RefreshScope) => {
    const attempt = attemptedAt.get(query);
    return isBusinessActiveRead(query.queryKey) && query.isActive() && !query.isDisabled() && !query.isStatic() &&
      query.state.fetchStatus === "idle" && inStore(query, scope) &&
      (query.state.isInvalidated || env.now() - query.state.dataUpdatedAt >= policy.minAgeMs) &&
      (!attempt || attempt.scope !== scopeKey(scope) || env.now() - attempt.at >= policy.retryMs);
  };
  const refresh = async () => {
    const scope = env.scope();
    if (running || !scope || !allowed(scope)) return;
    running = true;
    const cached = client.getQueryCache().getAll();
    const queries = cached.filter(query => eligible(query, scope))
      .sort((a, b) => Math.max(a.state.dataUpdatedAt, attemptedAt.get(a)?.at ?? 0) -
        Math.max(b.state.dataUpdatedAt, attemptedAt.get(b)?.at ?? 0)).slice(0, policy.maxQueries);
    let next = 0;
    const worker = async () => {
      while (next < queries.length && allowed(scope)) {
        const query = queries[next++];
        if (!eligible(query, scope) || client.getQueryCache().get(query.queryHash) !== query) continue;
        ownedReads.add(query);
        let deadline: ReturnType<typeof setTimeout> | undefined;
        try {
          const read = client.refetchQueries({ type: "active", predicate: current => current === query && allowed(scope) && eligible(current, scope) },
            { cancelRefetch: false, throwOnError: true });
          attemptedAt.set(query, { scope: scopeKey(scope), at: env.now() });
          await Promise.race([read, new Promise<never>((_, reject) => {
            deadline = setTimeout(() => {
              if (ownedReads.has(query)) void client.cancelQueries({ predicate: current => current === query }).catch(() => {});
              reject(Error("Business refresh timed out"));
            }, policy.requestTimeoutMs);
          })]);
        } catch { /* Read status belongs to its observer, never to a committed write. */ }
        finally { clearTimeout(deadline); ownedReads.delete(query); }
      }
    };
    try { await Promise.all(Array.from({ length: policy.concurrency }, worker)); }
    finally { running = false; }
  };
  const schedule = (wait: number = policy.intervalMs) => {
    clearTimeout(timer);
    if (!disposed) timer = setTimeout(tick, wait);
  };
  const tick = () => {
    timer = undefined;
    if (disposed) return;
    if (!env.online() || !env.visible() || !env.ready()) cancelOwned();
    void refresh().finally(() => { if (!timer && !disposed) schedule(); });
  };
  const cancelOwned = () => {
    const reads = new Set(ownedReads); ownedReads.clear();
    if (reads.size) void client.cancelQueries({ predicate: query => reads.has(query) }).catch(() => {});
  };
  const markStale = () => {
    const scope = env.scope();
    if (scope) void client.invalidateQueries({ refetchType: "none", predicate: query =>
      !disposed && scopeKey(scope) === scopeKey(env.scope()) && inStore(query, scope) && isBusinessQuery(query.queryKey) }).catch(() => {});
  };
  const handoff = () => { cancelOwned(); markStale(); schedule(); };
  const pause = () => {
    cancelOwned(); markStale();
    const scope = env.scope();
    if (scope) for (const query of client.getQueryCache().getAll()) if (inStore(query, scope)) attemptedAt.delete(query);
    schedule();
  };
  const resume = () => { schedule(0); };
  const visibility = () => { if (env.visible()) resume(); else cancelOwned(); };
  const sessionStorageChange = (event: Event) => {
    const key = (event as StorageEvent).key;
    if (key === SESSION_CHANGE_STORAGE_KEY || key == null) handoff();
  };
  const bindings: [EventTarget, string, (event: Event) => void][] = [
    [env.window, "milon:session-change", handoff], [env.window, "storage", sessionStorageChange],
    [env.window, "offline", pause], [env.window, READ_CONNECTION_LOST, pause], [env.window, "online", resume],
    [env.window, "focus", resume], [env.window, "pageshow", resume], [env.document, "visibilitychange", visibility],
  ];
  for (const [target, name, fn] of bindings) target.addEventListener(name, fn);
  schedule();
  return () => {
    disposed = true;
    clearTimeout(timer);
    cancelOwned();
    for (const [target, name, fn] of bindings) target.removeEventListener(name, fn);
  };
}
