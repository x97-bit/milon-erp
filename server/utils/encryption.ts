/**
 * Data Encryption Utility
 * 
 * AES-256-GCM encryption for sensitive data at rest
 * Used for encrypting sensitive fields like phone numbers, emails, etc.
 * 
 * Features:
 * - AES-256-GCM (authenticated encryption)
 * - Random IV per encryption (prevents pattern analysis)
 * - Authentication tag (prevents tampering)
 * - Key derivation from JWT_SECRET using PBKDF2
 */
import crypto from "crypto";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 16; // 128 bits
const TAG_LENGTH = 16; // 128 bits
const KEY_LENGTH = 32; // 256 bits
// SECURITY: Salt derived from environment variable to prevent cross-deployment attacks
function getSalt(): string {
  const envSalt = process.env.JWT_SECRET;
  if (!envSalt) throw new Error("JWT_SECRET required for encryption salt derivation");
  // Derive a unique salt from JWT_SECRET so each deployment has different derived keys
  return crypto.createHash("sha256").update(`salt:${envSalt}`).digest("hex").slice(0, 32);
}

let encryptionKey: Buffer | null = null;

/**
 * Derive encryption key from JWT_SECRET using PBKDF2
 * This ensures we don't need a separate encryption key env var
 */
function getEncryptionKey(): Buffer {
  if (encryptionKey) return encryptionKey;
  
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error("JWT_SECRET required for encryption");
  }
  
  // Derive a 256-bit key from the JWT secret with deployment-unique salt
  encryptionKey = crypto.pbkdf2Sync(secret, getSalt(), 100000, KEY_LENGTH, "sha256");
  return encryptionKey;
}

/**
 * Encrypt a string value
 * Returns: base64 encoded string in format: iv:encrypted:tag
 */
export function encrypt(plaintext: string): string {
  if (!plaintext) return plaintext;
  
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(IV_LENGTH);
  
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  let encrypted = cipher.update(plaintext, "utf8", "base64");
  encrypted += cipher.final("base64");
  
  const tag = cipher.getAuthTag();
  
  // Format: iv:encrypted:tag (all base64)
  return `${iv.toString("base64")}:${encrypted}:${tag.toString("base64")}`;
}

/**
 * Decrypt a string value
 * Input: base64 encoded string in format: iv:encrypted:tag
 */
export function decrypt(ciphertext: string): string {
  if (!ciphertext) return ciphertext;
  
  // Check if it's actually encrypted (has the iv:data:tag format)
  const parts = ciphertext.split(":");
  if (parts.length !== 3) {
    // Not encrypted, return as-is (backward compatibility)
    return ciphertext;
  }
  
  try {
    const key = getEncryptionKey();
    const iv = Buffer.from(parts[0], "base64");
    const encrypted = parts[1];
    const tag = Buffer.from(parts[2], "base64");
    
    const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(tag);
    
    let decrypted = decipher.update(encrypted, "base64", "utf8");
    decrypted += decipher.final("utf8");
    
    return decrypted;
  } catch {
    // If decryption fails, return original (might be unencrypted legacy data)
    return ciphertext;
  }
}

/**
 * DBP-08: strict form of decrypt() for backup restore. It throws instead of
 * returning the input when the value is malformed or fails authentication, so a
 * tampered or foreign payload can never be mistaken for plaintext.
 */
export function decryptLegacyStrict(ciphertext: string): string {
  const parts = ciphertext.split(":");
  if (parts.length !== 3) throw new Error("legacy envelope malformed");
  const decipher = crypto.createDecipheriv(ALGORITHM, getEncryptionKey(), Buffer.from(parts[0], "base64"));
  decipher.setAuthTag(Buffer.from(parts[2], "base64"));
  return decipher.update(parts[1], "base64", "utf8") + decipher.final("utf8");
}

/**
 * Hash a value (one-way, for comparison only)
 * Uses SHA-256 with HMAC for consistent hashing
 */
export function hashValue(value: string): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error("JWT_SECRET environment variable is required for hashing");
  }
  return crypto.createHmac("sha256", secret).update(value).digest("hex");
}

/**
 * Generate a secure random token
 */
export function generateSecureToken(length: number = 32): string {
  return crypto.randomBytes(length).toString("hex");
}

/**
 * Mask sensitive data for display (e.g., phone: 07*****89)
 */
export function maskSensitiveData(value: string, showFirst: number = 2, showLast: number = 2): string {
  if (!value || value.length <= showFirst + showLast) return value;
  const masked = "*".repeat(Math.max(value.length - showFirst - showLast, 3));
  return value.slice(0, showFirst) + masked + value.slice(-showLast);
}

/**
 * Validate password strength
 * Returns: { valid: boolean; errors: string[] }
 */
export function validatePasswordStrength(password: string): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  
  if (password.length < 8) {
    errors.push("كلمة المرور يجب أن تكون 8 أحرف على الأقل");
  }
  if (password.length > 128) {
    errors.push("كلمة المرور طويلة جداً");
  }
  if (!/[A-Z]/.test(password) && !/[a-z]/.test(password)) {
    errors.push("كلمة المرور يجب أن تحتوي على حروف");
  }
  if (!/\d/.test(password)) {
    errors.push("كلمة المرور يجب أن تحتوي على أرقام");
  }
  
  // Check for common weak passwords
  const weakPasswords = ["12345678", "password", "qwerty123", "admin123", "123456789"];
  if (weakPasswords.includes(password.toLowerCase())) {
    errors.push("كلمة المرور ضعيفة جداً");
  }
  
  return { valid: errors.length === 0, errors };
}
