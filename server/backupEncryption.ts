/**
 * DBP-08: backup payload encryption with its own key lifecycle.
 *
 * Historically backups were encrypted with a key derived from JWT_SECRET, so
 * rotating the session-signing secret silently made every stored backup
 * unrecoverable. This module separates the two lifecycles:
 *
 *  - BACKUP_ENCRYPTION_SECRET (optional, >= 32 chars): when set, new backups use
 *    the v2 envelope `v2:<kid>:<iv>:<ciphertext>:<tag>` (AES-256-GCM, HKDF-SHA256
 *    key). `kid` is a one-way fingerprint of the secret, never the key.
 *  - BACKUP_ENCRYPTION_PREVIOUS_SECRETS (optional, comma-separated): decrypt-only
 *    keyring kept for the backup retention period after a rotation.
 *  - Legacy `iv:ciphertext:tag` payloads (JWT-derived key) always remain
 *    restorable while JWT_SECRET is unchanged.
 *
 * When BACKUP_ENCRYPTION_SECRET is unset the produced payload is byte-format
 * identical to the previous behaviour. Nothing here logs or returns key material.
 */
import crypto from "crypto";
import { decryptLegacyStrict, encrypt as encryptLegacy } from "./utils/encryption";

const ALGORITHM = "aes-256-gcm";
const MIN_SECRET_LENGTH = 32;
const V2_PREFIX = "v2";

export class BackupKeyConfigError extends Error {}

type KeyEntry = { kid: string; key: Buffer };

function keyId(secret: string): string {
  return crypto.createHash("sha256").update(`milon-backup-kid-v2:${secret}`).digest("hex").slice(0, 16);
}

function deriveKey(secret: string): Buffer {
  return Buffer.from(crypto.hkdfSync("sha256", secret, "milon-backup-v2", "backup-payload", 32));
}

function entry(secret: string, name: string): KeyEntry {
  if (secret.length < MIN_SECRET_LENGTH) {
    throw new BackupKeyConfigError(`${name} must be at least ${MIN_SECRET_LENGTH} characters`);
  }
  return { kid: keyId(secret), key: deriveKey(secret) };
}

function currentKey(): KeyEntry | null {
  const secret = process.env.BACKUP_ENCRYPTION_SECRET;
  if (!secret) return null;
  return entry(secret, "BACKUP_ENCRYPTION_SECRET");
}

function keyring(): KeyEntry[] {
  const ring: KeyEntry[] = [];
  const current = currentKey();
  if (current) ring.push(current);
  for (const secret of (process.env.BACKUP_ENCRYPTION_PREVIOUS_SECRETS || "").split(",").map((s) => s.trim()).filter(Boolean)) {
    ring.push(entry(secret, "BACKUP_ENCRYPTION_PREVIOUS_SECRETS entry"));
  }
  return ring;
}

/** Non-secret description of the active configuration (safe for health/status output). */
export function backupKeyStatus(): { mode: "dedicated" | "legacy-jwt"; keyId: string | null; previousKeys: number } {
  const ring = keyring();
  const current = currentKey();
  return { mode: current ? "dedicated" : "legacy-jwt", keyId: current?.kid ?? null, previousKeys: ring.length - (current ? 1 : 0) };
}

export function encryptBackupPayload(plaintext: string): string {
  const current = currentKey();
  if (!current) return encryptLegacy(plaintext);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGORITHM, current.key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return [V2_PREFIX, current.kid, iv.toString("base64"), encrypted.toString("base64"), cipher.getAuthTag().toString("base64")].join(":");
}

/**
 * Decrypts a backup payload or throws. Never returns the input unchanged.
 * Errors carry no key material, only the envelope version and key id.
 */
export function decryptBackupPayload(payload: string): string {
  if (payload.startsWith(`${V2_PREFIX}:`)) {
    const parts = payload.split(":");
    if (parts.length !== 5) throw new Error("Backup v2 envelope is malformed");
    const [, kid, iv, data, tag] = parts;
    const match = keyring().find((k) => k.kid === kid);
    if (!match) throw new Error(`Backup key ${kid} is not in the configured keyring`);
    try {
      const decipher = crypto.createDecipheriv(ALGORITHM, match.key, Buffer.from(iv, "base64"));
      decipher.setAuthTag(Buffer.from(tag, "base64"));
      return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8");
    } catch {
      throw new Error(`Backup payload failed authentication with key ${kid}`);
    }
  }
  try {
    return decryptLegacyStrict(payload);
  } catch {
    throw new Error("Backup payload failed authentication with the legacy key");
  }
}
