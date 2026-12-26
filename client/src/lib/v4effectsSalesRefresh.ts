import type { InvalidateQueryFilters, QueryKey } from "@tanstack/react-query";
import { businessScopeKey, readBusinessFreshnessScope, type BusinessFreshnessScope } from "./businessEffectChannel";
import { isSaleAffectedQuery } from "./businessQueryFreshness";

/** An explicit foreign-store input never belongs to the current cache scope.
 * Other input identities (customer/employee/user ids) are business filters,
 * not authentication, and must not be mistaken for the logged-in principal. */
export function isV4EffectsQueryInStore(key: QueryKey, scope: BusinessFreshnessScope): boolean {
  const descriptor = key[1] as { input?: { storeId?: unknown } } | undefined;
  const store = descriptor?.input?.storeId;
  return store === undefined || store === scope.store;
}

type SaleInvalidator = (input: undefined, filters: InvalidateQueryFilters) => Promise<unknown>;

/** Capture the initiating render's identity, not the identity at completion.
 * A successful financial write stays successful even if a refresh throws,
 * rejects or never resolves. No mutation is resumed or reissued here. */
export function createV4EffectsSalesRefresh(
  invalidate: SaleInvalidator,
  readScope: () => BusinessFreshnessScope | null = readBusinessFreshnessScope,
): (refetchType?: "active" | "none") => void {
  const started = readScope(), startedKey = businessScopeKey(started);
  const sameScope = () => startedKey !== null && startedKey === businessScopeKey(readScope());
  return (refetchType = "none") => {
    if (!started || !sameScope()) return;
    const warn = () => { console.warn("[Sales Refresh] sale views could not be refreshed"); };
    try {
      void Promise.resolve(invalidate(undefined, {
        refetchType,
        predicate: query => sameScope() && isV4EffectsQueryInStore(query.queryKey, started) && isSaleAffectedQuery(query.queryKey),
      })).catch(warn);
    } catch { warn(); }
  };
}
