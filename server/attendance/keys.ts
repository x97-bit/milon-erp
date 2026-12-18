/**
 * Attendance secrets (adapted from Dawam server/_core/keys.ts).
 *
 * Dawam keeps random keys in an app_keys table; Milon derives purpose-bound keys from
 * JWT_SECRET with HKDF so no extra secret has to be provisioned. If JWT_SECRET is ever
 * rotated, sealed templates simply fail to open and are re-derived from the private
 * reference photo on the next punch (see verify.ts referenceTemplate).
 */
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { LIVENESS_ACTIONS, type LivenessAction } from "../../shared/attendance/engine/face";

const keyCache = new Map<string, Buffer>();

function derivedKey(purpose: "face-template" | "liveness"): Buffer {
  const cached = keyCache.get(purpose);
  if (cached) return cached;
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 16) throw new Error("JWT_SECRET is required for attendance keys");
  const key = Buffer.from(hkdfSync("sha256", secret, "milon-attendance", `milon:attendance:${purpose}:v1`, 32));
  keyCache.set(purpose, key);
  return key;
}

/** Test helper: forget derived keys (e.g. after changing JWT_SECRET in a test). */
export function resetAttendanceKeysForTests() {
  keyCache.clear();
}

// ------------------------------------------------------------------ face templates
const AAD = Buffer.from("milon:face-template:v1");
const PREFIX = "v1h";

export function sealTemplate(descriptor: ArrayLike<number>): string {
  const values = Array.from(descriptor);
  if (values.length !== 128 || values.some(v => !Number.isFinite(v))) throw new Error("invalid face descriptor");
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", derivedKey("face-template"), iv);
  c.setAAD(AAD);
  const plain = Buffer.from(new Float32Array(values).buffer);
  const ct = Buffer.concat([c.update(plain), c.final()]);
  const tag = c.getAuthTag();
  return `${PREFIX}:${Buffer.concat([iv, tag, ct]).toString("base64")}`;
}

/** Returns null when the template is missing, corrupted or sealed with another key. */
export function openTemplate(sealed: string | null | undefined): Float32Array | null {
  if (!sealed) return null;
  const [ver, b64] = sealed.split(":");
  if (ver !== PREFIX || !b64) return null;
  try {
    const raw = Buffer.from(b64, "base64");
    if (raw.length < 28 + 128 * 4) return null;
    const iv = raw.subarray(0, 12);
    const tag = raw.subarray(12, 28);
    const ct = raw.subarray(28);
    const d = createDecipheriv("aes-256-gcm", derivedKey("face-template"), iv);
    d.setAAD(AAD);
    d.setAuthTag(tag);
    const plain = Buffer.concat([d.update(ct), d.final()]);
    if (plain.length !== 128 * 4) return null;
    return new Float32Array(plain.buffer.slice(plain.byteOffset, plain.byteOffset + plain.length));
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ liveness tokens
export const LIVENESS_TTL_MS = 5 * 60_000;

export function issueLivenessToken(subject: string): { token: string; action: LivenessAction; expiresAt: number } {
  const action = LIVENESS_ACTIONS[randomInt(LIVENESS_ACTIONS.length)];
  const expiresAt = Date.now() + LIVENESS_TTL_MS;
  const body = `${subject}|${action}|${expiresAt}|${randomBytes(9).toString("base64url")}`;
  const sig = createHmac("sha256", derivedKey("liveness")).update(body).digest();
  return { token: `${Buffer.from(body).toString("base64url")}.${sig.toString("base64url")}`, action, expiresAt };
}

/** Returns the challenge action when the token is authentic, unexpired and bound to `subject`. */
export function readLivenessToken(token: string | null | undefined, subject: string): LivenessAction | null {
  if (!token || token.length > 400) return null;
  const [bodyB64, sigB64] = token.split(".");
  if (!bodyB64 || !sigB64) return null;
  const body = Buffer.from(bodyB64, "base64url").toString();
  const expected = createHmac("sha256", derivedKey("liveness")).update(body).digest();
  const got = Buffer.from(sigB64, "base64url");
  if (got.length !== expected.length || !timingSafeEqual(got, expected)) return null;
  const [sub, action, exp] = body.split("|");
  if (sub !== subject) return null;
  if (!(Number(exp) > Date.now())) return null;
  return (LIVENESS_ACTIONS as readonly string[]).includes(action) ? (action as LivenessAction) : null;
}
