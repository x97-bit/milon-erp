import { getRedis } from "./infrastructure/redis";

/** Dedicated namespace: ordinary query-cache invalidation must never erase revocations. */
export const SESSION_REVOCATION_PREFIX = "session-revocations:";

// A delayed retry must not replace a newer principal barrier or shorten an existing revocation.
// Redis executes this comparison and expiry update atomically, across workers.
export const SESSION_REVOCATION_WRITE = `
local incoming = cjson.decode(ARGV[1])
local existing = redis.call('GET', KEYS[1])
local ttl = tonumber(ARGV[2])
if existing then
  local previous = cjson.decode(existing)
  if type(previous) ~= type(incoming) then return redis.error_reply('INVALID_REVOCATION_RECORD') end
  if type(incoming) == 'number' and previous > incoming then incoming = previous end
  local remaining = redis.call('PTTL', KEYS[1])
  if remaining == -1 then ttl = -1 elseif remaining > ttl then ttl = remaining end
end
local value = cjson.encode(incoming)
if ttl == -1 then redis.call('SET', KEYS[1], value)
else redis.call('PSETEX', KEYS[1], ttl, value) end
return value
`;

type Revocation = true | number;
type Entry = { data: Revocation; expiresAt: number };
export interface SessionRevocationRedis {
  get(key: string): Promise<string | null>;
  eval(script: string, numberOfKeys: number, key: string, value: string, ttlMs: number): Promise<unknown>;
}

function validRecord(key: string, value: unknown): value is Revocation {
  if (key.startsWith("session:revoked:")) return value === true;
  return key.startsWith("session:not-before:") && typeof value === "number" && Number.isFinite(value) && value >= 0;
}
function invalidRecord(): Error {
  return Object.assign(new Error("Invalid revocation record"), { code: "REVOCATION_RECORD_INVALID" });
}

/**
 * No IO on construction. Unknown state always requires a shared-store answer, even on the first
 * operation after a worker restart. Only positive revocations are retained locally (never acceptance).
 * The retry outbox survives cache eviction, not process loss: deployment must keep shared Redis
 * persistent, and must not acknowledge cross-worker durability of an outage-only write as a commit.
 */
export class SessionRevocationStore {
  private readonly local = new Map<string, Entry>();
  private readonly pending = new Map<string, Entry>();
  private timer?: ReturnType<typeof setInterval>;
  private flushing?: Promise<void>;
  private failedAt?: number;

  constructor(
    private readonly redis: () => SessionRevocationRedis,
    private readonly retryMs = 30_000,
    private readonly commandTimeoutMs = 3_500,
  ) {}

  private startMaintenance(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.prune();
      void this.flushPending();
    }, this.retryMs);
    this.timer.unref?.();
  }

  private prune(): void {
    const now = Date.now();
    for (const [key, entry] of this.local) if (now >= entry.expiresAt) this.local.delete(key);
    for (const [key, entry] of this.pending) if (now >= entry.expiresAt) this.pending.delete(key);
    if (!this.local.size && !this.pending.size && this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  private async command<T>(run: () => Promise<T>): Promise<T> {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        run(),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(() => reject(new Error("Revocation command timeout")), this.commandTimeoutMs);
          timeout.unref?.();
        }),
      ]);
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  }

  private unavailable(known?: Entry): Error {
    return Object.assign(new Error("Revocation store unavailable"), {
      code: "REVOCATION_STORE_UNAVAILABLE", knownRevocation: known?.data,
    });
  }

  async setDurable(key: string, data: unknown, ttlMs: number): Promise<void> {
    if (!validRecord(key, data) || !Number.isFinite(ttlMs) || ttlMs <= 0) throw invalidRecord();
    this.prune();
    const previous = this.local.get(key);
    const entry: Entry = {
      data: typeof data === "number" && typeof previous?.data === "number" ? Math.max(data, previous.data) : data,
      expiresAt: Math.max(Date.now() + ttlMs, previous?.expiresAt ?? 0),
    };
    // Record intent before the first await; concurrent reads can immediately reject a known logout.
    this.local.set(key, entry);
    this.pending.set(key, entry);
    this.startMaintenance();
    try {
      await this.persist(key, entry);
    } catch {
      this.failedAt = Date.now();
      // Do not discard an outage write. Maintenance retries even if Redis has never answered before.
    }
  }

  private async persist(key: string, entry: Entry): Promise<void> {
    const remaining = entry.expiresAt - Date.now();
    if (remaining <= 0) {
      if (this.pending.get(key) === entry) this.pending.delete(key);
      return;
    }
    const raw = await this.command(() => this.redis().eval(
      SESSION_REVOCATION_WRITE, 1, SESSION_REVOCATION_PREFIX + key, JSON.stringify(entry.data), remaining,
    ));
    let data: unknown;
    try { data = JSON.parse(String(raw)); } catch { throw invalidRecord(); }
    if (!validRecord(key, data)) throw invalidRecord();
    // Keep the greater barrier returned by Redis, without overwriting a newer in-flight local intent.
    const current = this.local.get(key);
    if (current === entry && typeof data === "number" && typeof entry.data === "number") entry.data = Math.max(data, entry.data);
    if (this.pending.get(key) === entry) this.pending.delete(key);
    this.failedAt = undefined;
  }

  async getDurable<T>(key: string): Promise<T | null> {
    this.prune();
    const known = this.local.get(key);
    if (known?.data === true) return true as T;
    if (this.failedAt !== undefined && Date.now() - this.failedAt < 5_000) throw this.unavailable(known);
    // Rollout must honour old cache-prefixed revocations as well; moving the write namespace alone
    // would resurrect pre-rollout sessions. Read both without retaining any negative/accepted result.
    const reads = await Promise.allSettled([
      this.command(() => this.redis().get(SESSION_REVOCATION_PREFIX + key)),
      this.command(() => this.redis().get("cache:" + key)),
    ]);
    let barrier = typeof known?.data === "number" ? known.data : undefined;
    let unavailable = false;
    let malformed = false;
    let sessionRevoked = false;
    for (const read of reads) {
      if (read.status === "rejected") { unavailable = true; continue; }
      if (read.value === null) continue;
      let data: unknown;
      try { data = JSON.parse(read.value); } catch { malformed = true; continue; }
      if (!validRecord(key, data)) { malformed = true; continue; }
      if (data === true) sessionRevoked = true;
      else barrier = Math.max(barrier ?? 0, data);
    }
    // A known logout always wins, including when the other namespace is unavailable.
    if (sessionRevoked) return true as T;
    if (malformed) throw invalidRecord();
    if (unavailable) {
      this.failedAt = Date.now();
      throw this.unavailable(barrier === undefined ? undefined : { data: barrier, expiresAt: known?.expiresAt ?? 0 });
    }
    this.failedAt = undefined;
    // Principal barriers may advance on another worker; a local positive is never a substitute for
    // reading the current shared barrier before accepting a post-revocation token.
    return barrier === undefined ? null : barrier as T;
  }

/** Single-flight retry; old completions cannot delete newer writes for the same key. */
  async flushPending(): Promise<void> {
    if (this.flushing) return this.flushing;
    this.prune();
    this.flushing = (async () => {
      for (const [key, entry] of Array.from(this.pending)) {
        try { await this.persist(key, entry); }
        catch { this.failedAt = Date.now(); break; }
      }
    })();
    try { await this.flushing; } finally { this.flushing = undefined; }
  }
}

// Construction does not instantiate a Redis client; the existing connector is used only on demand.
export const sessionRevocations = new SessionRevocationStore(() => getRedis());
