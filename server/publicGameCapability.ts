// TEN-05: customer-bound capability for the public game.
// The public game token identifies the STORE only; a phone number typed by the visitor proves
// nothing. A capability is an HMAC over (store, phone, expiry) issued by an authenticated store
// user for one customer. When enforcement is on, every public call that carries a phone number
// must present a capability for exactly that store and phone, or it is answered as an invalid link.
// Enforcement is flag-gated (PUBLIC_GAME_REQUIRE_CUSTOMER_CAPABILITY=1) because turning it on changes
// how game links are handed to customers; with the flag off behaviour is unchanged.
import { createHmac, timingSafeEqual } from "node:crypto";

export const CAPABILITY_DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const CAPABILITY_MAX_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export function isCustomerCapabilityEnforced(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.PUBLIC_GAME_REQUIRE_CUSTOMER_CAPABILITY === "1";
}

function capabilityKey(env: NodeJS.ProcessEnv): Buffer | null {
  const secret = env.JWT_SECRET;
  if (!secret) return null;
  return createHmac("sha256", secret).update("milon-public-game-capability-key:v1").digest();
}

function mac(key: Buffer, storeId: string, phone: string, expiresAtSec: number): string {
  return createHmac("sha256", key)
    .update(`milon-public-game-capability:v1\n${storeId}\n${phone}\n${expiresAtSec}`)
    .digest("base64url");
}

export function signCustomerCapability(
  input: { storeId: string; phone: string; ttlMs?: number; now?: number },
  env: NodeJS.ProcessEnv = process.env,
): string {
  const key = capabilityKey(env);
  if (!key) throw new Error("JWT_SECRET environment variable is required");
  const ttl = Math.min(Math.max(input.ttlMs ?? CAPABILITY_DEFAULT_TTL_MS, 60_000), CAPABILITY_MAX_TTL_MS);
  const expiresAtSec = Math.floor(((input.now ?? Date.now()) + ttl) / 1000);
  return `${expiresAtSec}.${mac(key, input.storeId, input.phone, expiresAtSec)}`;
}

export function verifyCustomerCapability(
  capability: string | undefined | null,
  storeId: string,
  phone: string,
  now: number = Date.now(),
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (!capability || capability.length > 200) return false;
  const key = capabilityKey(env);
  if (!key) return false; // fail closed without a signing secret
  const dot = capability.indexOf(".");
  if (dot <= 0) return false;
  const expiresAtSec = Number(capability.slice(0, dot));
  if (!Number.isSafeInteger(expiresAtSec) || expiresAtSec * 1000 < now) return false;
  const expected = Buffer.from(mac(key, storeId, phone, expiresAtSec));
  const actual = Buffer.from(capability.slice(dot + 1));
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/** True when the call may proceed: enforcement is off, or the capability matches this store and phone. */
export function customerCapabilitySatisfied(
  capability: string | undefined | null,
  storeId: string,
  phone: string,
  env: NodeJS.ProcessEnv = process.env,
  now: number = Date.now(),
): boolean {
  if (!isCustomerCapabilityEnforced(env)) return true;
  return verifyCustomerCapability(capability, storeId, phone, now, env);
}
