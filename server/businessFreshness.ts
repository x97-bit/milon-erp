import { randomUUID } from "node:crypto";
import { isBusinessMutationPath } from "../shared/businessFreshnessEffects";
import { createV6FBusinessFreshness } from "./v6FBusinessFreshnessTransport";

export type BusinessFreshnessCursor = { epoch: string; revision: number };
export type BusinessFreshnessSnapshot = BusinessFreshnessCursor & {
  version: 1; store: string; reset: boolean; paths: string[];
};
export const BUSINESS_SERVER_HINT_POLICY = Object.freeze({ maxStores: 1024, maxChanges: 64 });
type StoreHints = BusinessFreshnessCursor & { changes: { revision: number; path: string }[] };

/** Process-local, bounded read hints, never stock reservations or authorization.
 * Other workers/restarts lose this history: clients detect epoch changes and
 * retain the existing independent polling fallback. No database work here. */
export function createBusinessFreshnessHints() {
  const stores = new Map<string, StoreHints>();
  const entry = (store: string) => {
    let value = stores.get(store);
    if (!value) {
      if (stores.size >= BUSINESS_SERVER_HINT_POLICY.maxStores) stores.delete(stores.keys().next().value!);
      value = { epoch: randomUUID(), revision: 0, changes: [] };
    }
    stores.delete(store); stores.set(store, value);
    return value;
  };
  return {
    committed(store: string, path: string): void {
      if (!store || store === "default" || store.length > 128 || !isBusinessMutationPath(path)) return;
      const value = entry(store);
      if (value.revision === Number.MAX_SAFE_INTEGER) { value.epoch = randomUUID(); value.revision = 0; value.changes = []; }
      value.changes.push({ revision: ++value.revision, path });
      if (value.changes.length > BUSINESS_SERVER_HINT_POLICY.maxChanges) value.changes.shift();
    },
    snapshot(store: string, cursor?: BusinessFreshnessCursor | null): BusinessFreshnessSnapshot {
      const value = entry(store);
      const oldest = value.changes[0]?.revision ?? value.revision + 1;
      const reset = !cursor || cursor.epoch !== value.epoch || !Number.isSafeInteger(cursor.revision) ||
        cursor.revision < oldest - 1 || cursor.revision > value.revision;
      return { version: 1, store, epoch: value.epoch, revision: value.revision, reset,
        paths: reset ? [] : [...new Set(value.changes.filter(change => change.revision > cursor!.revision).map(change => change.path))] };
    },
  };
}
// Redis is already supported by the clustered production architecture. Do not
// instantiate it on import or contact a service in an unconfigured unit suite.
const sharedRedis = process.env.REDIS_URL || process.env.NODE_ENV === "production" ? () => ({
  eval: async (script: string, numberOfKeys: number, ...args: (string | number)[]) => {
    const { getRedis } = await import("./infrastructure/redis");
    return getRedis().eval(script, numberOfKeys, ...args);
  },
}) : undefined;
export const businessFreshnessHints = createV6FBusinessFreshness(createBusinessFreshnessHints(), sharedRedis);

/** Called only after the complete authenticated mutation chain succeeds.
 * Inputs/results are deliberately not inspected or retained. A hint failure
 * must never convert a committed transaction into a failed/replayed write. */
export async function notifyCommittedBusinessMutation<T extends { ok: boolean }>(
  store: string | undefined, path: string, type: string, next: () => Promise<T>,
  hints = businessFreshnessHints,
): Promise<T> {
  const result = await next();
  if (result.ok && type === "mutation" && store) {
    try { hints.committed(store, path); } catch { /* Existing polling remains available. */ }
  }
  return result;
}
