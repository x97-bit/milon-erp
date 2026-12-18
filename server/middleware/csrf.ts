/**
 * CSRF Protection Middleware
 * 
 * Multi-layer CSRF defense:
 * 1. SameSite=Strict cookies (primary defense - browser won't send cookies cross-origin)
 * 2. Origin/Referer validation for all state-changing requests (secondary defense)
 * 3. Double-submit cookie pattern for non-tRPC endpoints (tertiary defense)
 * 
 * Why Origin validation works for tRPC:
 * - tRPC uses fetch() with custom Content-Type headers
 * - Cross-origin requests with custom headers trigger CORS preflight
 * - Browsers ALWAYS send Origin header on cross-origin requests
 * - If Origin is present and doesn't match our domain → reject
 * - If Origin is absent (same-origin request) → allow (SameSite cookie already protects)
 */
import { Request, Response, NextFunction } from "express";
import crypto from "crypto";
import { sendApiRejection } from "./apiErrorResponse";

const CSRF_COOKIE_NAME = "milon_csrf";
const CSRF_HEADER_NAME = "x-csrf-token";
const CSRF_TOKEN_LENGTH = 32;

// Methods that modify state (need CSRF protection)
const PROTECTED_METHODS = ["POST", "PUT", "PATCH", "DELETE"];

// Paths exempt from CSRF (webhooks, health checks, scheduled jobs)
const EXEMPT_PATHS = [
  "/api/health",
  "/api/oauth",
  "/api/scheduled", // Cron callbacks from platform (authenticated by gateway)
];

// Allowed origins for the application
function getAllowedOrigins(): string[] {
  const origins = [
    "https://x-milon.com",
    "https://www.x-milon.com",
    "https://mustafa.manus.space",
    "https://salestrack-2d3vtwbi.manus.space",
  ];
  // In development, allow localhost
  if (process.env.NODE_ENV !== "production") {
    origins.push(
      "http://localhost:3000",
      "http://localhost:3001",
      "http://localhost:5173",
      "http://127.0.0.1:3000",
      "http://127.0.0.1:3001",
      "http://127.0.0.1:5173",
    );
  }
  // Add APP_URL if configured
  if (process.env.APP_URL) {
    origins.push(process.env.APP_URL);
  }
  return origins;
}

function generateCSRFToken(): string {
  return crypto.randomBytes(CSRF_TOKEN_LENGTH).toString("hex");
}

/**
 * Validate Origin/Referer header against allowed origins
 * Returns true if the request is from a valid origin (or same-origin with no Origin header)
 */
function validateOrigin(req: Request): boolean {
  const origin = req.headers.origin as string | undefined;
  const referer = req.headers.referer as string | undefined;

  // If no Origin header is present, this is likely a same-origin request
  // (browsers always send Origin on cross-origin requests)
  // SameSite=Strict cookies already protect same-origin requests
  if (!origin) {
    // Double-check with Referer if available
    if (referer) {
      try {
        const refererOrigin = new URL(referer).origin;
        const allowed = getAllowedOrigins();
        return allowed.some(o => refererOrigin === o) || refererOrigin.includes("localhost");
      } catch {
        return false; // Malformed referer
      }
    }
    // No Origin, no Referer → same-origin request (protected by SameSite cookie)
    return true;
  }

  // Origin header present → validate it
  const allowed = getAllowedOrigins();
  if (allowed.some(o => origin === o)) return true;

  // Managed preview hosts rotate. Accept HTTPS preview origins only in development.
  if (process.env.NODE_ENV !== "production") {
    try {
      const previewOrigin = new URL(origin);
      return previewOrigin.protocol === "https:" && previewOrigin.hostname.endsWith(".manus.computer");
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * CSRF Protection Middleware
 */
export function csrfProtection(req: Request, res: Response, next: NextFunction): void {
  // Always set/refresh CSRF token cookie for the client to read
  if (!req.cookies?.[CSRF_COOKIE_NAME]) {
    const token = generateCSRFToken();
    res.cookie(CSRF_COOKIE_NAME, token, {
      httpOnly: false, // Must be readable by JavaScript
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      maxAge: 24 * 60 * 60 * 1000, // 24 hours
      path: "/",
    });
  }

  // Only validate on state-changing methods
  if (!PROTECTED_METHODS.includes(req.method)) {
    next();
    return;
  }

  // Skip exempt paths (health, oauth, scheduled jobs)
  if (EXEMPT_PATHS.some(path => req.path.startsWith(path))) {
    next();
    return;
  }

  // ==================== ORIGIN VALIDATION (applies to ALL mutations including tRPC) ====================
  if (!validateOrigin(req)) {
    console.warn(`[CSRF] Origin validation failed: origin=${req.headers.origin}, referer=${req.headers.referer}, path=${req.path}`);
    sendApiRejection(req, res, { status: 403, code: "FORBIDDEN", message: "Origin validation failed" });
    return;
  }

  // ==================== DOUBLE-SUBMIT COOKIE VALIDATION (applies to ALL mutations) ====================
  const cookieToken = req.cookies?.[CSRF_COOKIE_NAME];
  const headerToken = req.headers[CSRF_HEADER_NAME] as string;

  // SECURITY: Validate double-submit cookie pattern
  // Both cookie and header MUST exist and MUST match
  // If client doesn't have the token yet (first request), set it and reject gracefully
  if (!cookieToken) {
    // Client hasn't received the CSRF cookie yet - set it and ask them to retry
    const token = generateCSRFToken();
    res.cookie(CSRF_COOKIE_NAME, token, {
      httpOnly: false,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      maxAge: 24 * 60 * 60 * 1000,
      path: "/",
    });
    // 419 stays the client's one-time retry signal; the body is tRPC-readable.
    sendApiRejection(req, res, {
      status: 419,
      code: "FORBIDDEN",
      message: "CSRF token missing. Please retry.",
      legacyBody: { error: "CSRF token missing. Please retry.", code: "CSRF_RETRY" },
    });
    return;
  }

  if (!headerToken || headerToken !== cookieToken) {
    console.warn(`[CSRF] Token mismatch: path=${req.path}, hasCookie=${!!cookieToken}, hasHeader=${!!headerToken}`);
    sendApiRejection(req, res, { status: 403, code: "FORBIDDEN", message: "CSRF token validation failed" });
    return;
  }

  next();
}

/**
 * Enhanced brute-force protection for sensitive endpoints
 * Tracks failed attempts per account (not just IP) to prevent credential stuffing
 */
const accountAttempts: Map<string, { count: number; firstAttempt: number; locked: boolean; lockExpires: number }> = new Map();

const ACCOUNT_LOCK_THRESHOLD = 5; // 5 failed attempts
const ACCOUNT_LOCK_DURATION = 30 * 60 * 1000; // 30 minutes lock
const ACCOUNT_ATTEMPT_WINDOW = 15 * 60 * 1000; // 15 minute window

export function checkAccountLock(username: string): { locked: boolean; retryAfter?: number } {
  const record = accountAttempts.get(username.toLowerCase());
  if (!record) return { locked: false };

  const now = Date.now();

  // Check if lock has expired
  if (record.locked && record.lockExpires > now) {
    return { locked: true, retryAfter: Math.ceil((record.lockExpires - now) / 1000) };
  }

  // Reset if lock expired
  if (record.locked && record.lockExpires <= now) {
    accountAttempts.delete(username.toLowerCase());
    return { locked: false };
  }

  // Reset if window expired
  if (now - record.firstAttempt > ACCOUNT_ATTEMPT_WINDOW) {
    accountAttempts.delete(username.toLowerCase());
    return { locked: false };
  }

  return { locked: false };
}

export function recordFailedAttempt(username: string): void {
  const key = username.toLowerCase();
  const now = Date.now();
  const record = accountAttempts.get(key);

  if (!record || now - record.firstAttempt > ACCOUNT_ATTEMPT_WINDOW) {
    accountAttempts.set(key, { count: 1, firstAttempt: now, locked: false, lockExpires: 0 });
    return;
  }

  record.count++;

  if (record.count >= ACCOUNT_LOCK_THRESHOLD) {
    record.locked = true;
    record.lockExpires = now + ACCOUNT_LOCK_DURATION;
  }
}

export function resetAccountAttempts(username: string): void {
  accountAttempts.delete(username.toLowerCase());
}

// Cleanup old records periodically (every 10 minutes)
setInterval(() => {
  const now = Date.now();
  const keys = Array.from(accountAttempts.keys());
  for (const key of keys) {
    const record = accountAttempts.get(key);
    if (record && now - record.firstAttempt > ACCOUNT_ATTEMPT_WINDOW && !record.locked) {
      accountAttempts.delete(key);
    }
    if (record?.locked && record.lockExpires <= now) {
      accountAttempts.delete(key);
    }
  }
}, 10 * 60 * 1000);
