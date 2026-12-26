import { createHash, randomUUID } from "node:crypto";
import { isBusinessMutationPath } from "../shared/businessFreshnessEffects";
import type { BusinessFreshnessCursor, BusinessFreshnessSnapshot } from "./businessFreshness";

export const V6F_FRESHNESS_POLICY = Object.freeze({
  maxStores: 1024, maxChanges: 64, ttlSeconds: 3600, commandTimeoutMs: 250, retryMs: 2000, batchSize: 16,
});
// Same hash tag keeps the two hint-only keys compatible with Redis Cluster.
export const V6F_FRESHNESS_KEYS = ["milon:{business-freshness:v6}:stores", "milon:{business-freshness:v6}:lru"] as const;
export interface V6FFreshnessRedis {
  eval(script: string, numberOfKeys: number, ...args: (string | number)[]): Promise<unknown>;
}
type LocalHints = {
  committed(store: string, path: string): void;
  snapshot(store: string, cursor?: BusinessFreshnessCursor | null): BusinessFreshnessSnapshot;
};
type Pending = { paths: Set<string>; reset: boolean };
type Change = { revision: number; path: string };

/** One atomic, bounded per-store log, shared by every application worker.
 * No business rows, balances, credentials, input/result payloads or auth state.
 * Eviction/expiry changes the UUID and makes clients perform a full catch-up.
 * The generation barrier catches up after a known transport gap/queue overflow.
 * This is NOT a durable financial outbox or a replacement for server validation. */
export const V6F_FRESHNESS_LUA = `
local mode, store = ARGV[1], ARGV[2]
local generation = redis.call('HGET', KEYS[1], '__generation')
if not generation or ARGV[7] == '1' then
  generation = ARGV[4]
  redis.call('HSET', KEYS[1], '__generation', generation)
end
local value = redis.call('HGET', KEYS[1], store)
local record = nil
if value then
  local ok, decoded = pcall(cjson.decode, value)
  if ok and type(decoded) == 'table' and type(decoded.epoch) == 'string'
    and type(decoded.revision) == 'number' and type(decoded.changes) == 'table'
    and decoded.revision >= 0 and decoded.revision <= 9007199254740991
    and decoded.revision == math.floor(decoded.revision) then record = decoded end
end
if not record or record.generation ~= generation or ARGV[6] == '1' then
  record = {epoch=ARGV[3], revision=0, changes={}, generation=generation}
end
if mode == 'write' then
  for _, path in ipairs(cjson.decode(ARGV[5])) do
    if record.revision >= 9007199254740991 then
      record.epoch = ARGV[3]; record.revision = 0; record.changes = {}
    end
    record.revision = record.revision + 1
    table.insert(record.changes, {revision=record.revision, path=path})
    if #record.changes > tonumber(ARGV[10]) then table.remove(record.changes, 1) end
  end
end
local encoded = cjson.encode(record)
redis.call('HSET', KEYS[1], store, encoded)
redis.call('ZADD', KEYS[2], ARGV[8], store)
local extra = redis.call('ZCARD', KEYS[2]) - tonumber(ARGV[9])
if extra > 0 then
  for _, old in ipairs(redis.call('ZRANGE', KEYS[2], 0, extra - 1)) do
    redis.call('HDEL', KEYS[1], old)
    redis.call('ZREM', KEYS[2], old)
  end
end
redis.call('EXPIRE', KEYS[1], ARGV[11])
redis.call('EXPIRE', KEYS[2], ARGV[11])
return encoded
`;

function validStore(store: string): boolean {
  return typeof store === "string" && !!store && store !== "default" && store.length <= 128;
}
function validPath(path: unknown): path is string {
  return isBusinessMutationPath(path);
}
function decode(value: unknown): BusinessFreshnessCursor & { changes: Change[] } {
  if (typeof value !== "string" || value.length > 16000) throw Error("Invalid shared freshness log");
  const record = JSON.parse(value);
  // Redis Lua encodes an empty table as {}, not []. Normalize only the empty case.
  if (record.changes && !Array.isArray(record.changes) && Object.keys(record.changes).length === 0) record.changes = [];
  if (!record || typeof record.epoch !== "string" ||
    !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(record.epoch) ||
    !Number.isSafeInteger(record.revision) || record.revision < 0 || !Array.isArray(record.changes) ||
    record.changes.length !== Math.min(record.revision, V6F_FRESHNESS_POLICY.maxChanges) || record.changes.some((change: Change, index: number) =>
      !change || !Number.isSafeInteger(change.revision) || change.revision < 1 || change.revision > record.revision ||
      !validPath(change.path) || (index > 0 && change.revision !== record.changes[index - 1].revision + 1)) ||
    (record.changes.length && record.changes.at(-1).revision !== record.revision)) throw Error("Invalid shared freshness log");
  return record;
}

/** Construction/import performs no IO. Commits update local hints synchronously
 * and enqueue best-effort shared hints; Redis latency/failure cannot fail, replay
 * or delay an already committed financial operation. Reads use the same shared
 * epoch irrespective of load-balancer affinity. A configured transport outage
 * forces read invalidation rather than acknowledging unchanged financial data. */
export function createV6FBusinessFreshness(local: LocalHints, redis?: () => V6FFreshnessRedis) {
  const policy = V6F_FRESHNESS_POLICY;
  const pending = new Map<string, Pending>();
  const writing = new Set<string>();
  let retry: ReturnType<typeof setTimeout> | undefined;
  let flushing: Promise<void> | undefined, failedAt = -Infinity, gap = 0, publishedGap = 0;
  let commandBusy = 0;
  const command = async (mode: "read" | "write", store: string, batch?: Pending) => {
    // Bound outstanding connector commands, including promises that ignore a
    // timeout. ioredis' own command timeout normally settles them within 3s.
    if (commandBusy >= policy.batchSize) throw Error("Freshness transport busy");
    commandBusy++;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const generation = gap;
    const work = Promise.resolve().then(() => redis!().eval(V6F_FRESHNESS_LUA, 2, ...V6F_FRESHNESS_KEYS,
      mode, createHash("sha256").update(store).digest("hex"), randomUUID(), randomUUID(),
      JSON.stringify([...(batch?.paths ?? [])]), batch?.reset ? "1" : "0", generation !== publishedGap ? "1" : "0",
      Date.now(), policy.maxStores, policy.maxChanges, policy.ttlSeconds));
    void work.then(() => { commandBusy--; }, () => { commandBusy--; });
    try {
      const value = await Promise.race([work, new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error("Freshness transport timeout")), policy.commandTimeoutMs);
        timer.unref?.();
      })]);
      const record = decode(value);
      publishedGap = Math.max(publishedGap, generation);
      return record;
    } finally { clearTimeout(timer); }
  };
  const merge = (store: string, batch: Pending) => {
    const current = pending.get(store);
    if (current) {
      batch.reset ||= current.reset;
      for (const path of current.paths) batch.paths.add(path);
    }
    if (batch.paths.size > policy.maxChanges) { batch.paths.clear(); batch.reset = true; }
    if (!current && pending.size >= policy.maxStores) {
      pending.delete(pending.keys().next().value!); gap++;
    }
    pending.set(store, batch);
  };
  const flush = (): Promise<void> => {
    if (!redis) return Promise.resolve();
    const remaining = policy.retryMs - (Date.now() - failedAt);
    if (remaining > 0) {
      if (pending.size && !retry) {
        retry = setTimeout(() => { retry = undefined; void flush(); }, remaining);
        retry.unref?.();
      }
      return Promise.resolve();
    }
    if (flushing) return flushing;
    flushing = (async () => {
      for (let sent = 0; sent < policy.batchSize && pending.size; sent++) {
        const [store, batch] = pending.entries().next().value!;
        pending.delete(store); writing.add(store);
        try { await command("write", store, batch); }
        catch { merge(store, batch); failedAt = Date.now(); gap++; break; }
        finally { writing.delete(store); }
      }
    })().finally(() => {
      flushing = undefined;
      if (pending.size && Date.now() - failedAt >= policy.retryMs) queueMicrotask(() => { void flush(); });
      else if (pending.size && !retry) {
        retry = setTimeout(() => { retry = undefined; void flush(); }, policy.retryMs);
        retry.unref?.();
      }
    });
    return flushing;
  };
  return {
    snapshot: local.snapshot.bind(local),
    committed(store: string, path: string): void {
      if (!validStore(store) || !validPath(path)) return;
      local.committed(store, path);
      if (!redis) return;
      const batch = pending.get(store) ?? { paths: new Set<string>(), reset: false };
      if (!batch.reset) batch.paths.add(path);
      merge(store, batch);
      queueMicrotask(() => { void flush(); });
    },
    async read(store: string, cursor?: BusinessFreshnessCursor | null): Promise<BusinessFreshnessSnapshot> {
      if (!validStore(store)) throw Error("Store access required");
      if (!redis) return local.snapshot(store, cursor);
      const fallback = () => ({ ...local.snapshot(store, cursor), reset: true, paths: [] });
      if (Date.now() - failedAt < policy.retryMs) return fallback();
      void flush();
      try {
        const record = await command("read", store);
        const oldest = record.changes[0]?.revision ?? record.revision + 1;
        const reset = pending.has(store) || writing.has(store) || !cursor || cursor.epoch !== record.epoch ||
          !Number.isSafeInteger(cursor.revision) || cursor.revision < oldest - 1 || cursor.revision > record.revision;
        return { version: 1, store, epoch: record.epoch, revision: record.revision, reset,
          paths: reset ? [] : [...new Set(record.changes.filter(change => change.revision > cursor!.revision).map(change => change.path))] };
      } catch { failedAt = Date.now(); gap++; return fallback(); }
    },
    // A finite drain is also useful for graceful integration/probes. Never used
    // to acknowledge a business commit or claim cross-worker durability.
    flush,
  };
}
