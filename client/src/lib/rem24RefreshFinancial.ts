import type { Query, QueryClient, QueryKey } from "@tanstack/react-query";
import { SESSION_CHANGE_STORAGE_KEY, sessionChangeStamp } from "./sessionEvents";
import { storeAccessTicket } from "./storeAccessGate";

// Exact read contracts, not whole routers: permissions, exports, catalog and
// stock searches must never be pulled into a financial lifecycle refresh.
const FINANCIAL_READS = new Set([
  "accounting.overview", "accounting.decisionToday", "accounting.profitAndLoss",
  "accounting.cashFlow", "accounting.receivables", "accounting.expenses.list",
  "accounting.expenses.summary", "accounting.reports.period", "accounting.reports.consolidated",
  "accounting.reports.daily", "accounting.reports.dailyMoney", "accounting.statements.customers",
  "accounting.statements.customer", "accounting.statements.supplier",
  "cashRegister.activeSession", "cashRegister.currentSession", "cashRegister.tillStatus",
  "cashRegister.transactions", "cashRegister.history", "cashRegister.journal", "cashRegister.salesGate",
  "debts.list", "debts.searchPage", "debts.stats", "debts.getById", "debts.statement",
  "installments.list", "installments.stats", "installments.getById", "installments.statement",
  "supplierPayments.list", "supplierPayments.accountStatement",
  "reports.sales", "reports.purchases", "reports.returns",
  "unified.financeBalances", "unified.financeClaims", "unified.statement", "unified.history",
  "partyVouchers.history", "partyVouchers.reconciliation", "directStatements.report",
  "statementActivity.documents", "delivery.statement", "delivery.listTransactions",
  "externalMaintenance.monthlyProfitReport", "hr.payroll.employeeStatement",
]);
export const REM24_REFRESH_POLICY = Object.freeze({
  inactivityMs: 30_000, minAgeMs: 30_000, cooldownMs: 30_000,
  debounceMs: 100, gateWaitMs: 15_000, gatePollMs: 250, maxQueries: 12, concurrency: 2,
});
export type Rem24RefreshScope = { user: string; store: string; revision: string };
export interface Rem24RefreshEnvironment {
  window: EventTarget;
  document: EventTarget;
  now: () => number;
  visible: () => boolean;
  online: () => boolean;
  scope: () => Rem24RefreshScope | null;
  ready: () => boolean;
}

export function isRem24FinancialRead(key: QueryKey): boolean {
  const path = key[0];
  const descriptor = key[1] as { type?: string } | undefined;
  return Array.isArray(path) && path.every(part => typeof part === "string") &&
    descriptor?.type === "query" && FINANCIAL_READS.has(path.join("."));
}
function scopeKey(scope: Rem24RefreshScope | null): string | null {
  return scope ? JSON.stringify([scope.user, scope.store, scope.revision]) : null;
}
function browserEnvironment(): Rem24RefreshEnvironment | null {
  if (typeof window === "undefined" || typeof document === "undefined") return null;
  return {
    window, document, now: Date.now,
    visible: () => document.visibilityState === "visible",
    online: () => navigator.onLine !== false,
    scope: () => {
      try {
        const user = sessionStorage.getItem("authOpenId");
        const store = sessionStorage.getItem("currentStoreId");
        return user && store ? { user, store, revision: sessionChangeStamp() } : null;
      } catch { return null; } // Hints unavailable: fail closed, never guess identity.
    },
    ready: () => {
      try { storeAccessTicket("accounting.overview")(); return true; }
      catch { return false; } // The existing live access boundary owns authorization.
    },
  };
}

/** Lifecycle read recovery only. No mutation subscription, invalidation, polling
 * while active, server notification, or mutation resume/replay. Existing fetch
 * session/store tickets still reject late responses across an identity handoff. */
export function installRem24FinancialRefresh(
  client: QueryClient, suppliedEnvironment?: Rem24RefreshEnvironment,
): () => void {
  const env = suppliedEnvironment ?? browserEnvironment();
  if (!env) return () => {};
  const policy = REM24_REFRESH_POLICY;
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastReturn = env.now();
  let awaySince: number | undefined;
  let reconnectPending = false;
  let running = false;
  let lastBatch: { scope: string; at: number } | undefined;
  const ownedReads = new Set<Query>();
  const sameScope = (key: string) => key === scopeKey(env.scope());
  const eligible = (query: Query, scope: Rem24RefreshScope) => {
    const descriptor = query.queryKey[1] as { input?: { storeId?: unknown } } | undefined;
    const store = descriptor?.input?.storeId;
    return isRem24FinancialRead(query.queryKey) && query.isActive() && !query.isDisabled() &&
      !query.isStatic() && query.state.fetchStatus === "idle" &&
      (store === undefined || store === scope.store) &&
      (query.state.isInvalidated || env.now() - query.state.dataUpdatedAt >= policy.minAgeMs);
  };
  const refresh = async (scope: Rem24RefreshScope, key: string) => {
    if (running || disposed || !sameScope(key) || !env.visible() || !env.online() || !env.ready()) return;
    if (lastBatch?.scope === key && env.now() - lastBatch.at < policy.cooldownMs) return;
    const queries = client.getQueryCache().getAll().filter(query => eligible(query, scope))
      .sort((a, b) => a.state.dataUpdatedAt - b.state.dataUpdatedAt).slice(0, policy.maxQueries);
    if (!queries.length) return;
    lastBatch = { scope: key, at: env.now() };
    running = true;
    let next = 0;
    const worker = async () => {
      while (next < queries.length) {
        if (disposed || !sameScope(key) || !env.visible() || !env.online() || !env.ready()) return;
        const query = queries[next++];
        if (!eligible(query, scope)) continue;
        // Match the original instance too: a removed/recreated key belongs to a
        // new screen or session, not this queued batch. Never cancel an existing read.
        ownedReads.add(query);
        try {
          await client.refetchQueries({ type: "active", predicate: current => current === query && eligible(current, scope) },
            { cancelRefetch: false, throwOnError: true });
        } catch { /* Read error stays on its observer; never resubmit a committed write. */ }
        finally { ownedReads.delete(query); }
      }
    };
    try { await Promise.all(Array.from({ length: policy.concurrency }, worker)); }
    finally { running = false; }
  };
  const schedule = () => {
    if (disposed || timer !== undefined || running || !env.visible() || !env.online()) return;
    const scope = env.scope();
    const key = scopeKey(scope);
    if (!scope || !key) return;
    const started = env.now();
    const attempt = () => {
      timer = undefined;
      if (disposed || !sameScope(key) || !env.visible() || !env.online()) return;
      if (!env.ready()) {
        if (env.now() - started < policy.gateWaitMs) timer = setTimeout(attempt, policy.gatePollMs);
        return;
      }
      void refresh(scope, key);
    };
    // Let StoreAccessBoundary synchronously close its gate before any reads.
    timer = setTimeout(attempt, policy.debounceMs);
  };
  const away = () => { awaySince ??= env.now(); };
  const returned = () => {
    if (!env.visible() || !env.online()) return;
    const elapsed = env.now() - (awaySince ?? lastReturn);
    awaySince = undefined;
    lastReturn = env.now();
    const warranted = reconnectPending || elapsed >= policy.inactivityMs;
    reconnectPending = false;
    if (warranted) schedule();
  };
  const visibility = () => { if (env.visible()) returned(); else away(); };
  const cancelPending = () => { clearTimeout(timer); timer = undefined; };
  const cancelOwned = () => {
    if (!ownedReads.size) return;
    const reads = new Set(ownedReads); ownedReads.clear();
    void client.cancelQueries({ predicate: query => reads.has(query) }).catch(() => {});
  };
  const handoff = () => { cancelPending(); cancelOwned(); };
  const offline = () => { away(); handoff(); };
  const reconnect = () => { reconnectPending = true; if (env.visible()) returned(); };
  const sessionStorageChange = (event: Event) => {
    const key = (event as StorageEvent).key;
    if (key === SESSION_CHANGE_STORAGE_KEY || key == null) handoff();
  };
  const bindings: [EventTarget, string, (event: Event) => void][] = [
    [env.window, "blur", away], [env.window, "focus", returned], [env.window, "pageshow", returned],
    [env.window, "offline", offline], [env.window, "online", reconnect],
    [env.window, "milon:session-change", handoff],
    [env.window, "storage", sessionStorageChange], [env.document, "visibilitychange", visibility],
  ];
  for (const [target, name, listener] of bindings) target.addEventListener(name, listener);
  return () => {
    disposed = true;
    handoff();
    for (const [target, name, listener] of bindings) target.removeEventListener(name, listener);
  };
}
