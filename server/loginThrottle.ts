// SEC-01: per-account failure counter with exponential backoff.
//
// The address limiter alone cannot stop a distributed guess against one account, and it can be
// sidestepped by changing address. This counter follows the *account identifier* instead.
// Policy: the first 7 failures in a 15-minute window cost nothing; from the 8th failure the account
// refuses attempts for 15s, 30s, 60s ... up to 15 minutes. A successful login clears the counter.
// Both unknown and known identifiers are counted so the response never reveals which exist.
// Per-process memory (like the address limiter); bounded; LOGIN_ACCOUNT_THROTTLE=0 disables it.
import { createHash } from "node:crypto";
import { resolveClientAddress } from "./clientAddress";

const WINDOW_MS = 15 * 60 * 1000;
const FREE_FAILURES = 7;
const BASE_LOCK_MS = 15_000;
const MAX_LOCK_MS = 15 * 60 * 1000;
const MAX_ENTRIES = 20_000;

type Entry = { failures: number; lastFailure: number; lockedUntil: number };
const entries = new Map<string, Entry>();

export function isAccountThrottleEnabled(): boolean {
  return process.env.LOGIN_ACCOUNT_THROTTLE !== "0";
}

export function accountThrottleKey(kind: "user" | "agent", identifier: unknown): string {
  const text = typeof identifier === "string" ? identifier.trim().toLowerCase().slice(0, 320) : "";
  return createHash("sha256").update(`${kind}:${text}`).digest("hex").slice(0, 32);
}

export function checkAccountThrottle(key: string, now = Date.now()): { allowed: boolean; retryAfter?: number } {
  if (!isAccountThrottleEnabled()) return { allowed: true };
  const entry = entries.get(key);
  if (!entry) return { allowed: true };
  if (now - entry.lastFailure > WINDOW_MS && now >= entry.lockedUntil) {
    entries.delete(key);
    return { allowed: true };
  }
  if (now < entry.lockedUntil) return { allowed: false, retryAfter: Math.ceil((entry.lockedUntil - now) / 1000) };
  return { allowed: true };
}

export function recordAccountFailure(key: string, now = Date.now()): void {
  if (!isAccountThrottleEnabled()) return;
  const previous = entries.get(key);
  const stale = !previous || (now - previous.lastFailure > WINDOW_MS && now >= previous.lockedUntil);
  const failures = (stale ? 0 : previous!.failures) + 1;
  let lockedUntil = stale ? 0 : previous!.lockedUntil;
  if (failures > FREE_FAILURES) {
    const exponent = Math.min(failures - FREE_FAILURES - 1, 16);
    lockedUntil = now + Math.min(MAX_LOCK_MS, BASE_LOCK_MS * 2 ** exponent);
  }
  entries.delete(key); // re-insert so the Map order is "oldest activity first" for eviction
  entries.set(key, { failures, lastFailure: now, lockedUntil });
  while (entries.size > MAX_ENTRIES) {
    const oldest = entries.keys().next().value;
    if (oldest === undefined) break;
    entries.delete(oldest);
  }
}

export function clearAccountThrottle(key: string): void {
  entries.delete(key);
}

// A request that only shows the address of a shared proxy cannot be told apart from other people
// behind it, so it gets a much higher ceiling instead of being skipped (SEC-01).
const ATTRIBUTED_LOGIN_LIMIT = 10;
const UNATTRIBUTED_LOGIN_LIMIT = 200;
export function loginAddressBucket(req: any): { ip: string; limit: number } {
  const addr = resolveClientAddress(req);
  return { ip: addr.ip, limit: addr.attributed ? ATTRIBUTED_LOGIN_LIMIT : UNATTRIBUTED_LOGIN_LIMIT };
}

/** Per-account guard shared by every password login path. */
export const accountLoginGuard = {
  key: accountThrottleKey,
  check: checkAccountThrottle,
  fail: recordAccountFailure,
  clear: clearAccountThrottle,
};

export function resetAccountThrottleForTests(): void {
  entries.clear();
}
