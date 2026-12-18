// SEC-06: people sometimes type their password into the username box. The failed-login audit record
// must never hold what was typed. We keep a keyed, non-reversible fingerprint (so repeated attempts
// against the same identifier can still be correlated by an administrator) and the length only.
import { createHmac, createHash } from "node:crypto";

export type AttemptedIdentifier = { identifierFingerprint: string; identifierLength: number };

export function describeAttemptedIdentifier(raw: unknown): AttemptedIdentifier {
  const text = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  const secret = process.env.JWT_SECRET;
  const digest = secret
    ? createHmac("sha256", secret).update(`milon-login-audit:${text}`).digest("hex")
    : createHash("sha256").update(`milon-login-audit:${text}`).digest("hex");
  return { identifierFingerprint: digest.slice(0, 16), identifierLength: Math.min(text.length, 999) };
}
