import "../retiredBoundary"; // XM-14-02: historical source, never an application service.
/**
 * Milon ERP: Authentication Service Layer
 * 
 * Handles login, logout, session management, and password operations.
 * Implements secure password hashing, JWT tokens, and rate limiting.
 */
import bcrypt from "bcryptjs";
import { db, schema } from "../../db";
import { eq } from "drizzle-orm";
import { credentialVersion, generateToken, setSessionCookie, clearSessionCookie, verifyToken } from "../../auth";
import { SECURITY, RATE_LIMITS } from "../shared/constants";
import {
  unauthorizedError,
  forbiddenError,
  rateLimitError,
} from "../shared/errors";
import type { Request, Response } from "express";

// ==================== TYPES ====================
interface LoginInput {
  username: string;
  password: string;
}

interface LoginResult {
  success: boolean;
  token: string;
  user: {
    openId: string;
    username: string | null;
    displayName: string | null;
    role: string;
    storeName: string | null;
    storeId: string;
    logoUrl: string | null;
  };
}

// ==================== RATE LIMITING (In-Memory) ====================
/**
 * In-memory rate limiter for login attempts.
 * Keyed by IP + username combination for precision.
 */
const loginAttempts = new Map<string, { count: number; firstAttempt: number }>();

/**
 * Check if login attempt is within rate limit.
 * Uses both IP and username to prevent both brute-force and credential stuffing.
 */
export function checkLoginRateLimit(key: string): boolean {
  const now = Date.now();
  const record = loginAttempts.get(key);

  if (!record) {
    loginAttempts.set(key, { count: 1, firstAttempt: now });
    return true;
  }

  // Window expired - reset
  if (now - record.firstAttempt > RATE_LIMITS.LOGIN_WINDOW_MS) {
    loginAttempts.set(key, { count: 1, firstAttempt: now });
    return true;
  }

  // Within window - check count
  if (record.count >= RATE_LIMITS.LOGIN_MAX_ATTEMPTS) {
    return false;
  }

  record.count++;
  return true;
}

/**
 * Reset rate limit on successful login.
 */
export function resetLoginRateLimit(key: string): void {
  loginAttempts.delete(key);
}

// ==================== SERVICE FUNCTIONS ====================

/**
 * Authenticate user with username and password.
 * Supports both bcrypt hashed and legacy plain text passwords.
 * Automatically upgrades plain text passwords to bcrypt.
 * 
 * @throws rateLimitError if too many attempts
 * @throws unauthorizedError if credentials are invalid
 * @throws forbiddenError if account is disabled
 */
export async function login(
  input: LoginInput,
  clientIp: string,
  res: Response | undefined
): Promise<LoginResult> {
  // Rate limit check using IP + username combination
  const rateLimitKey = `${clientIp}:${input.username}`;
  if (!checkLoginRateLimit(rateLimitKey)) {
    throw rateLimitError();
  }

  // Find user by username
  const [user] = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.username, input.username));

  if (!user) {
    throw unauthorizedError("اسم المستخدم أو كلمة المرور غير صحيحة");
  }

  // Verify password - support both bcrypt and legacy plain text
  let passwordValid = false;
  const userPassword = user.password || "";

  if (userPassword.startsWith("$2")) {
    // bcrypt hashed password
    passwordValid = await bcrypt.compare(input.password, userPassword);
  } else {
    // Legacy plain text - verify and auto-upgrade to bcrypt
    passwordValid = userPassword === input.password;
    if (passwordValid) {
      const hashed = await bcrypt.hash(input.password, SECURITY.BCRYPT_ROUNDS);
      await db
        .update(schema.users)
        .set({ password: hashed })
        .where(eq(schema.users.openId, user.openId));
      user.password = hashed;
    }
  }

  if (!passwordValid) {
    throw unauthorizedError("اسم المستخدم أو كلمة المرور غير صحيحة");
  }

  // Check if account is active
  if (!user.isActive) {
    throw forbiddenError("الحساب معطل - تواصل مع المدير");
  }

  // Reset rate limit on success
  resetLoginRateLimit(rateLimitKey);

  // Generate JWT token
  const token = generateToken({
    userId: user.openId,
    storeId: user.storeId || user.openId,
    role: user.role as string,
    name: user.displayName || user.username || "user",
    credentialVersion: credentialVersion(user.password),
  });

  // Set secure HTTP-only cookie
  if (res) {
    setSessionCookie(res, token);
  }

  // Update last login timestamp
  await db
    .update(schema.users)
    .set({ lastLogin: new Date() })
    .where(eq(schema.users.openId, user.openId));

  return {
    success: true,
    token,
    user: {
      openId: user.openId,
      username: user.username,
      displayName: user.displayName || null,
      role: user.role,
      storeName: user.storeName || null,
      storeId: user.storeId || user.openId,
      logoUrl: user.logoUrl || null,
    },
  };
}

/**
 * Get current user session data.
 * 
 * @throws unauthorizedError if session is invalid
 */
export async function getCurrentUser(userId: string) {
  const [user] = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.openId, userId));

  if (!user || !user.isActive) {
    throw unauthorizedError("جلسة غير صالحة");
  }

  return {
    openId: user.openId,
    username: user.username,
    displayName: user.displayName,
    role: user.role,
    storeName: user.storeName,
    storeId: user.storeId || user.openId,
    logoUrl: user.logoUrl,
  };
}

/**
 * Change user password with current password verification.
 * 
 * @throws unauthorizedError if current password is wrong
 */
export async function changePassword(
  userId: string,
  currentPassword: string,
  newPassword: string
): Promise<{ success: boolean }> {
  const [user] = await db
    .select({ password: schema.users.password })
    .from(schema.users)
    .where(eq(schema.users.openId, userId));

  if (!user) {
    throw unauthorizedError("المستخدم غير موجود");
  }

  // Verify current password
  const userPassword = user.password || "";
  let isValid = false;

  if (userPassword.startsWith("$2")) {
    isValid = await bcrypt.compare(currentPassword, userPassword);
  } else {
    isValid = userPassword === currentPassword;
  }

  if (!isValid) {
    throw unauthorizedError("كلمة المرور الحالية غير صحيحة");
  }

  // Hash and save new password
  const hashed = await bcrypt.hash(newPassword, SECURITY.BCRYPT_ROUNDS);
  await db
    .update(schema.users)
    .set({ password: hashed })
    .where(eq(schema.users.openId, userId));

  return { success: true };
}
