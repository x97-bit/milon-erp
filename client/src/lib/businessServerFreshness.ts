import type { Query, QueryClient } from "@tanstack/react-query";
import type { BusinessFreshnessCursor, BusinessFreshnessSnapshot } from "../../../server/businessFreshness";
import { businessMutationEffects, isBusinessMutationPath, type BusinessEffect } from "@shared/businessFreshnessEffects";
import { businessScopeKey, readBusinessFreshnessScope, type BusinessFreshnessScope } from "./businessEffectChannel";
import { isBusinessQuery, isQueryAffectedByEffects } from "./businessQueryFreshness";
import { isBusinessActiveRead } from "./businessActiveFreshness";
import { publishSessionChange, sessionFailureFromError, subscribeToSessionChanges } from "./sessionEvents";
import { READ_CONNECTION_LOST, storeAccessTicket } from "./storeAccessGate";

export const BUSINESS_SERVER_REFRESH_POLICY = Object.freeze({ intervalMs: 2_000, maxBackoffMs: 15_000, requestTimeoutMs: 8_000 });
export type BusinessFreshnessRequest = (cursor: BusinessFreshnessCursor | null, signal: AbortSignal) => Promise<unknown>;
export interface BusinessServerFreshnessEnvironment {
  window: EventTarget; document: EventTarget;
  scope: () => BusinessFreshnessScope | null;
  ready: () => boolean; visible: () => boolean; online: () => boolean;
  session: (listener: () => void) => () => void;
  accessFailure?: (error: unknown) => void;
}
export function isBusinessFreshnessSnapshot(value: unknown): value is BusinessFreshnessSnapshot {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as BusinessFreshnessSnapshot;
  return Object.keys(v).length === 6 && v.version === 1 && typeof v.store === "string" && v.store.length > 0 && v.store.length <= 128 &&
    typeof v.epoch === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v.epoch) &&
    Number.isSafeInteger(v.revision) && v.revision >= 0 && typeof v.reset === "boolean" &&
    Array.isArray(v.paths) && v.paths.length <= 64 && v.paths.every(isBusinessMutationPath);
}
function browserEnvironment(): BusinessServerFreshnessEnvironment | undefined {
  if (typeof window === "undefined" || typeof document === "undefined") return undefined;
  return { window, document, scope: readBusinessFreshnessScope, session: subscribeToSessionChanges,
    // Direct hint requests bypass QueryCache's error subscribers. Reuse the
    // existing boundary's lock/verified-session handoff, never grant access here.
    accessFailure: () => publishSessionChange(),
    visible: () => document.visibilityState === "visible", online: () => navigator.onLine !== false,
    ready: () => {
      try { storeAccessTicket("inventory.listAvailable")(); return true; } catch { return false; }
    },
  };
}

/** Two-second version checks only with active operational reads. Unchanged
 * versions never refetch rows. Existing polling remains the independent
 * fallback when the shared transport is unavailable. Hints do not provide
 * financial durability or timing guarantees. Form/draft/mutation state is never changed. */
export function installBusinessServerFreshness(
  client: QueryClient, request: BusinessFreshnessRequest, supplied?: BusinessServerFreshnessEnvironment,
): () => void {
  const env = supplied ?? browserEnvironment();
  if (!env) return () => {};
  let disposed = false, cursor: BusinessFreshnessCursor | null = null, cursorScope: string | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined, controller: AbortController | undefined;
  let delay: number = BUSINESS_SERVER_REFRESH_POLICY.intervalMs;
  let needsRecovery = false;
  let deniedScope: string | null = null;
  const ownedReads = new Map<Query, object>();
  const allowed = (scope: BusinessFreshnessScope) => !disposed && env.visible() && env.online() && env.ready() &&
    businessScopeKey(scope) !== deniedScope && businessScopeKey(scope) === businessScopeKey(env.scope());
  const inStore = (query: Query, scope: BusinessFreshnessScope) => {
    const store = (query.queryKey[1] as { input?: { storeId?: unknown } } | undefined)?.input?.storeId;
    return store === undefined || store === scope.store;
  };
  const active = (scope: BusinessFreshnessScope) => client.getQueryCache().getAll().some(query =>
    inStore(query, scope) && isBusinessActiveRead(query.queryKey) && query.isActive() && !query.isDisabled() && !query.isStatic());
  const cancel = () => {
    controller?.abort(); controller = undefined;
    const reads = new Set(ownedReads.keys()); ownedReads.clear();
    if (reads.size) void client.cancelQueries({ predicate: query => reads.has(query) }).catch(() => {});
  };
  const markStale = (scope: BusinessFreshnessScope) => {
    try {
      void client.invalidateQueries({ refetchType: "none", predicate: query => !disposed &&
        businessScopeKey(scope) === businessScopeKey(env.scope()) && inStore(query, scope) && isBusinessQuery(query.queryKey) }).catch(() => {});
    } catch { /* No network work and no effect on committed mutations. */ }
  };
  const poll = async () => {
    const scope = env.scope();
    if (controller || !scope) return;
    if (!allowed(scope)) { if (!env.ready()) { needsRecovery = true; markStale(scope); } return; }
    if (!active(scope)) return;
    const key = businessScopeKey(scope);
    if (cursorScope !== key) { cursor = null; cursorScope = key; }
    const current = new AbortController(); controller = current;
    const live = () => !current.signal.aborted && controller === current && allowed(scope);
    const token = {}, reads: Query[] = [];
    let receivedHint = false;
    let deadline: ReturnType<typeof setTimeout> | undefined, timedOut = false;
    let onAbort!: () => void;
    const interrupted = new Promise<never>((_, reject) => {
      onAbort = () => reject(Error("Freshness read interrupted"));
      current.signal.addEventListener("abort", onAbort, { once: true });
      deadline = setTimeout(() => {
        timedOut = true;
        if (live()) delay = Math.min(delay * 2, BUSINESS_SERVER_REFRESH_POLICY.maxBackoffMs);
        // Cancel only reads still owned by this poll, never mutation requests or
        // an initial in-flight query without retained data.
        const owned = new Set(reads.filter(query => ownedReads.get(query) === token));
        for (const query of owned) ownedReads.delete(query);
        if (owned.size) void client.cancelQueries({ predicate: query => owned.has(query) }).catch(() => {});
        current.abort();
      }, BUSINESS_SERVER_REFRESH_POLICY.requestTimeoutMs);
    });
    try {
      const result = await Promise.race([request(cursor, current.signal), interrupted]);
      if (!live()) return;
      if (!isBusinessFreshnessSnapshot(result) || result.store !== scope.store) throw Error("Invalid freshness hint");
      receivedHint = true;
      const reset = needsRecovery || result.reset || !cursor || cursor.epoch !== result.epoch || result.revision < cursor.revision;
      const effects = new Set<BusinessEffect>(result.paths.flatMap(path => [...businessMutationEffects([path.split(".")])]));
      if (reset || effects.size) {
        const affected = (query: Query) => live() && inStore(query, scope) &&
          (reset ? isBusinessQuery(query.queryKey) : isQueryAffectedByEffects(query.queryKey, effects));
        reads.push(...client.getQueryCache().getAll().filter(query => affected(query) && query.isActive() &&
          !query.isDisabled() && !query.isStatic() && (query.state.fetchStatus === "idle" || query.state.data !== undefined)));
        for (const query of reads) ownedReads.set(query, token);
        // Read failure retains the old cursor: the next hint check retries it;
        // committed mutations are never retried. Inactive pages become stale.
        await Promise.race([client.invalidateQueries({ predicate: affected, refetchType: "active" },
          { throwOnError: true }), interrupted]);
      }
      if (live()) { cursor = { epoch: result.epoch, revision: result.revision }; needsRecovery = false; delay = BUSINESS_SERVER_REFRESH_POLICY.intervalMs; }
    } catch (error) {
      if (!receivedHint && live() && sessionFailureFromError(error)) {
        markStale(scope);
        deniedScope = key;
        needsRecovery = true;
        cancel();
        try { env.accessFailure?.(error); } catch { /* Access remains closed for this scope. */ }
        return;
      }
      if (!timedOut && live()) delay = Math.min(delay * 2, BUSINESS_SERVER_REFRESH_POLICY.maxBackoffMs);
      if ((timedOut || live()) && controller === current && allowed(scope)) {
        needsRecovery = true;
        // Retained financial rows may remain visible during an outage, but are
        // not an acknowledged fresh snapshot. Mark stale without issuing any
        // additional network requests; existing read observers/fallback recover.
        try { await client.invalidateQueries({ refetchType: "none", predicate: query =>
          allowed(scope) && inStore(query, scope) && isBusinessQuery(query.queryKey) }); } catch { /* Read-only recovery. */ }
      }
    } finally {
      clearTimeout(deadline);
      current.signal.removeEventListener("abort", onAbort);
      for (const query of reads) if (ownedReads.get(query) === token) ownedReads.delete(query);
      if (controller === current) controller = undefined;
    }
  };
  const schedule = (wait = delay) => {
    clearTimeout(timer);
    if (!disposed) timer = setTimeout(tick, wait);
  };
  const tick = () => {
    timer = undefined;
    void poll().finally(() => { if (!timer) schedule(); });
  };
  const session = () => {
    cancel(); cursor = null; cursorScope = null; deniedScope = null; needsRecovery = false;
    const scope = env.scope(); if (scope) markStale(scope);
    delay = BUSINESS_SERVER_REFRESH_POLICY.intervalMs; schedule();
  };
  const pause = () => {
    cancel(); needsRecovery = true;
    const scope = env.scope(); if (scope) markStale(scope);
    schedule();
  };
  const resume = () => { delay = BUSINESS_SERVER_REFRESH_POLICY.intervalMs; schedule(0); };
  const visibility = () => { if (env.visible()) resume(); else { cancel(); schedule(); } };
  const unsubscribe = env.session(session);
  const bindings: [EventTarget, string, () => void][] = [
    [env.window, "offline", pause], [env.window, READ_CONNECTION_LOST, pause], [env.window, "online", resume], [env.window, "focus", resume],
    [env.window, "pageshow", resume], [env.document, "visibilitychange", visibility],
  ];
  for (const [target, event, fn] of bindings) target.addEventListener(event, fn);
  schedule();
  return () => {
    disposed = true; clearTimeout(timer); cancel(); unsubscribe();
    for (const [target, event, fn] of bindings) target.removeEventListener(event, fn);
  };
}
