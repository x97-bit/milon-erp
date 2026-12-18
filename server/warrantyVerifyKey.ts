// TEN-06: public warranty verification must not resolve a store-local sequential number globally.
// Warranty numbers (WR-YYYY-NNNN) are generated per store, so the same number exists in many
// stores and is trivially enumerable. A stateless verification key (HMAC over store + number,
// derived from JWT_SECRET) is printed in the warranty QR link. It needs no schema change.
// Legacy links without a key keep working only while the number is unambiguous and the
// enforcement flag (WARRANTY_VERIFY_REQUIRE_KEY=1) is off.
import { createHmac, timingSafeEqual } from "node:crypto";

export const WARRANTY_VERIFY_KEY_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;

export function isWarrantyVerifyKeyEnforced(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.WARRANTY_VERIFY_REQUIRE_KEY === "1";
}

function derivedKey(env: NodeJS.ProcessEnv): Buffer | null {
  const secret = env.JWT_SECRET;
  if (!secret) return null;
  return createHmac("sha256", secret).update("milon-warranty-verify-key:v1").digest();
}

export function signWarrantyVerifyKey(
  storeId: string,
  warrantyNumber: string,
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const key = derivedKey(env);
  if (!key) return null; // fail closed: no secret, no key
  return createHmac("sha256", key)
    .update(`${storeId}\n${warrantyNumber.toUpperCase()}`)
    .digest("base64url")
    .slice(0, 32);
}

export function verifyWarrantyVerifyKey(
  presented: unknown,
  storeId: string,
  warrantyNumber: string,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (typeof presented !== "string" || !WARRANTY_VERIFY_KEY_PATTERN.test(presented)) return false;
  const expected = signWarrantyVerifyKey(storeId, warrantyNumber, env);
  if (!expected) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(presented);
  return a.length === b.length && timingSafeEqual(a, b);
}
