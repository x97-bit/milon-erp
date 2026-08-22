/**
 * Secure Authentication Module
 * - JWT token-based sessions with httpOnly cookies
 * - bcrypt password hashing (12 rounds)
 * - Audit logging for all auth events
 * - Rate limiting for login attempts
 */
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { nanoid } from "nanoid";
import { Request, Response } from "express";
import { db } from "./db";
import { users, stores, auditLog } from "../drizzle/schema";
import { eq, and } from "drizzle-orm";

// Notification helper
async function notifyOwner({ title, content }: { title: string; content: string }): Promise<boolean> {
  const forgeBaseUrl = process.env.BUILT_IN_FORGE_API_URL;
  const forgeKey = process.env.BUILT_IN_FORGE_API_KEY;
  if (!forgeBaseUrl || !forgeKey) return false;
  try {
    const resp = await fetch(
      `${forgeBaseUrl}/webdevtoken.v1.WebDevService/SendNotification`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${forgeKey}`,
          "connect-protocol-version": "1",
        },
        body: JSON.stringify({ title, content }),
      }
    );
    return resp.ok;
  } catch {
    return false;
  }
}

// ==================== CONSTANTS ====================
const BCRYPT_ROUNDS = 12;
const JWT_EXPIRY = "12h"; // Token expires in 12 hours (session cookie expires on browser close)
const COOKIE_NAME = "milon_session";
const COOKIE_MAX_AGE = 7 * 24 * 60 * 60 * 1000; // 7 days in ms

// Rate limiting: 5 attempts per minute per IP, lockout for 5 minutes after exceeding
const LOGIN_RATE_LIMIT = 10; // Allow 10 failed attempts before lockout
const LOGIN_RATE_WINDOW = 5 * 60 * 1000; // 5 minute window
const LOGIN_LOCKOUT_DURATION = 10 * 60 * 1000; // 10 minute lockout after exceeding limit
const loginAttempts: Map<string, { count: number; firstAttempt: number; lockedUntil?: number }> = new Map();

/**
 * Extract the real client IP from the request.
 * In production behind Cloudflare: use cf-connecting-ip (cannot be spoofed)
 * In dev: use socket.remoteAddress
 */
export function getRealClientIp(req: any): string {
  const cfIp = req?.headers?.['cf-connecting-ip'] as string;
  if (cfIp) return cfIp;
  // Fallback for dev
  return req?.ip || req?.socket?.remoteAddress || 'unknown';
}

// ==================== JWT SECRET ====================
function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error("JWT_SECRET environment variable is required");
  }
  return secret;
}

// ==================== PASSWORD HASHING ====================
export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

// ==================== JWT TOKEN ====================
export interface TokenPayload {
  userId: string; // user openId
  storeId: string;
  role: string;
  name: string;
}

export function generateToken(payload: TokenPayload): string {
  return jwt.sign(payload, getJwtSecret(), {
    expiresIn: JWT_EXPIRY,
    issuer: "milon-sales-tracker",
    audience: "milon-app",
  });
}

export function verifyToken(token: string): TokenPayload | null {
  try {
    const decoded = jwt.verify(token, getJwtSecret(), {
      algorithms: ["HS256"], // SECURITY: Explicitly reject 'none' and other algorithms
      issuer: "milon-sales-tracker",
      audience: "milon-app",
    }) as TokenPayload;
    return decoded;
  } catch {
    return null;
  }
}

// ==================== COOKIE MANAGEMENT ====================
export function setSessionCookie(res: Response, token: string, persistent = false): void {
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true, // Prevents XSS access to cookie
    secure: process.env.NODE_ENV === "production", // HTTPS only in production
    sameSite: "strict", // CSRF protection
    // Persistent (Remember Me): 12h to match JWT expiry; otherwise session cookie
    ...(persistent ? { maxAge: 12 * 60 * 60 * 1000 } : {}),
    path: "/",
  });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(COOKIE_NAME, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
  });
}

export function getSessionToken(req: Request): string | null {
  // Try cookie first (preferred)
  const cookieToken = req.cookies?.[COOKIE_NAME];
  if (cookieToken) return cookieToken;

  // Fallback to Authorization header (for API clients)
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith("Bearer ")) {
    return authHeader.slice(7);
  }

  return null;
}

// ==================== RATE LIMITING ====================
export function checkLoginRateLimit(ip: string): { allowed: boolean; retryAfter?: number } {
  const now = Date.now();
  const record = loginAttempts.get(ip);

  if (!record) {
    loginAttempts.set(ip, { count: 1, firstAttempt: now });
    return { allowed: true };
  }

  // Check if IP is locked out
  if (record.lockedUntil && now < record.lockedUntil) {
    const retryAfter = Math.ceil((record.lockedUntil - now) / 1000);
    return { allowed: false, retryAfter };
  }

  // Reset lockout if duration has passed
  if (record.lockedUntil && now >= record.lockedUntil) {
    loginAttempts.set(ip, { count: 1, firstAttempt: now });
    return { allowed: true };
  }

  // Reset if window has passed
  if (now - record.firstAttempt > LOGIN_RATE_WINDOW) {
    loginAttempts.set(ip, { count: 1, firstAttempt: now });
    return { allowed: true };
  }

  // Check if limit exceeded - apply lockout
  if (record.count >= LOGIN_RATE_LIMIT) {
    record.lockedUntil = now + LOGIN_LOCKOUT_DURATION;
    const retryAfter = Math.ceil(LOGIN_LOCKOUT_DURATION / 1000);
    return { allowed: false, retryAfter };
  }

  // Increment count
  record.count++;
  return { allowed: true };
}

export function resetLoginRateLimit(ip: string): void {
  loginAttempts.delete(ip);
}

// ==================== AUDIT LOGGING ====================
export async function logAuditEvent(params: {
  storeId?: string;
  userId?: string;
  action: string;
  resource?: string;
  resourceId?: string;
  details?: Record<string, any>;
  ipAddress?: string;
  userAgent?: string;
}): Promise<void> {
  try {
    await db.insert(auditLog).values({
      id: nanoid(),
      storeId: params.storeId || null,
      userId: params.userId || null,
      action: params.action,
      resource: params.resource || null,
      resourceId: params.resourceId || null,
      details: params.details ? JSON.stringify(params.details) : null,
      ipAddress: params.ipAddress || null,
      userAgent: params.userAgent || null,
    });
  } catch (error) {
    // Don't let audit logging failures break the app
    console.error("[Audit] Failed to log event:", error);
  }
}

// ==================== USER AUTHENTICATION ====================
export async function authenticateUser(
  username: string,
  password: string,
  ip: string,
  userAgent: string
): Promise<{
  success: boolean;
  token?: string;
  user?: TokenPayload;
  error?: string;
}> {
  // Rate limit check
  const rateCheck = checkLoginRateLimit(ip);
  if (!rateCheck.allowed) {
    await logAuditEvent({
      action: "login_rate_limited",
      details: { username, ip },
      ipAddress: ip,
      userAgent,
    });
    return {
      success: false,
      error: `تم تجاوز عدد المحاولات المسموحة. حاول مرة أخرى بعد ${rateCheck.retryAfter} ثانية`,
    };
  }

  // Find user by username (openId field)
  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.openId, username))
    .limit(1);

  if (!user) {
    await logAuditEvent({
      action: "login_failed",
      details: { username, reason: "user_not_found" },
      ipAddress: ip,
      userAgent,
    });
    return { success: false, error: "اسم المستخدم أو كلمة المرور غير صحيحة" };
  }

  // Verify password
  const passwordField = (user as any).password || (user as any).passwordHash;
  if (!passwordField) {
    // SECURITY: No password set - reject login (no plain-text fallback)
    await logAuditEvent({
      action: "login_failed",
      userId: user.openId,
      storeId: (user as any).storeId,
      details: { reason: "no_password_set" },
      ipAddress: ip,
      userAgent,
    });
    return { success: false, error: "اسم المستخدم أو كلمة المرور غير صحيحة" };
  } else {
    // Check if password is hashed (starts with $2a$ or $2b$)
    const isHashed = passwordField.startsWith("$2a$") || passwordField.startsWith("$2b$");
    
    if (isHashed) {
      const isValid = await verifyPassword(password, passwordField);
      if (!isValid) {
        await logAuditEvent({
          action: "login_failed",
          userId: user.openId,
          storeId: (user as any).storeId,
          details: { reason: "invalid_password" },
          ipAddress: ip,
          userAgent,
        });
        return { success: false, error: "اسم المستخدم أو كلمة المرور غير صحيحة" };
      }
    } else {
      // SECURITY: Legacy plain-text password - use timing-safe comparison then force migration
      const crypto = await import("crypto");
      const inputBuf = Buffer.from(password, "utf8");
      const storedBuf = Buffer.from(passwordField, "utf8");
      // Timing-safe comparison (prevents timing attacks)
      const isValid = inputBuf.length === storedBuf.length && crypto.timingSafeEqual(inputBuf, storedBuf);
      if (!isValid) {
        await logAuditEvent({
          action: "login_failed",
          userId: user.openId,
          storeId: (user as any).storeId,
          details: { reason: "invalid_password" },
          ipAddress: ip,
          userAgent,
        });
        return { success: false, error: "اسم المستخدم أو كلمة المرور غير صحيحة" };
      }
      // Force-migrate to bcrypt hash immediately
      const hashedPassword = await hashPassword(password);
      await db
        .update(users)
        .set({ password: hashedPassword } as any)
        .where(eq(users.openId, username));
      // Log the migration event
      await logAuditEvent({
        action: "password_migrated",
        userId: user.openId,
        storeId: (user as any).storeId,
        details: { reason: "legacy_plaintext_to_bcrypt" },
        ipAddress: ip,
        userAgent,
      });
    }
  }

  // Get store info
  const storeId = (user as any).storeId || "default";
  let storeName = "المحل";
  
  try {
    const [store] = await db
      .select()
      .from(stores)
      .where(eq(stores.id, storeId))
      .limit(1);
    if (store) {
      storeName = store.name;
    }
  } catch {
    // Store might not exist yet
  }

  // Generate JWT token
  const payload: TokenPayload = {
    userId: user.openId,
    storeId,
    role: user.role || "user",
    name: (user as any).name || username,
  };

  const token = generateToken(payload);

  // Reset rate limit on successful login
  resetLoginRateLimit(ip);

  // Log successful login
  await logAuditEvent({
    action: "login_success",
    userId: user.openId,
    storeId,
    details: { role: user.role },
    ipAddress: ip,
    userAgent,
  });

  return { success: true, token, user: payload };
}

// ==================== USER REGISTRATION ====================
export async function registerUser(params: {
  username: string;
  password: string;
  name: string;
  storeName: string;
  storeSlug?: string;
  phone?: string;
  email?: string;
  ip: string;
  userAgent: string;
}): Promise<{
  success: boolean;
  token?: string;
  user?: TokenPayload;
  error?: string;
}> {
  // Check if username already exists
  const [existing] = await db
    .select()
    .from(users)
    .where(eq(users.openId, params.username))
    .limit(1);

  if (existing) {
    return { success: false, error: "اسم المستخدم مستخدم بالفعل" };
  }

  // Hash password
  const hashedPassword = await hashPassword(params.password);

  // Create store
  const storeId = nanoid();
  const storeSlug = params.storeSlug || params.username.toLowerCase().replace(/[^a-z0-9]/g, "-");

  await db.insert(stores).values({
    id: storeId,
    name: params.storeName,
    slug: storeSlug,
    ownerOpenId: params.username,
    phone: params.phone || null,
    email: params.email || null,
  });

  // Create user - store owners get store_admin role
  await db.insert(users).values({
    openId: params.username,
    storeId,
    name: params.name,
    email: params.email || null,
    loginMethod: "password",
    role: "store_admin",
    password: hashedPassword,
  } as any);

  // Generate JWT token
  const payload: TokenPayload = {
    userId: params.username,
    storeId,
    role: "store_admin",
    name: params.name,
  };

  const token = generateToken(payload);

  // Log registration
  await logAuditEvent({
    action: "user_registered",
    userId: params.username,
    storeId,
    details: { storeName: params.storeName },
    ipAddress: params.ip,
    userAgent: params.userAgent,
  });

  // Notify admin about new store registration
  try {
    await notifyOwner({
      title: "🏪 تسجيل متجر جديد",
      content: `متجر: ${params.storeName}\nالمالك: ${params.name}\nالمستخدم: ${params.username}\nالهاتف: ${params.phone || "غير محدد"}\nالبريد: ${params.email || "غير محدد"}`,
    });
  } catch (e) {
    console.error("[Auth] Failed to notify owner about new store:", e);
  }

  return { success: true, token, user: payload };
}

// ==================== MIDDLEWARE HELPER ====================
export function extractAuthFromRequest(req: Request): TokenPayload | null {
  const token = getSessionToken(req);
  if (!token) return null;
  return verifyToken(token);
}
