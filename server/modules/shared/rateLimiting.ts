import "../retiredBoundary"; // XM-14-02: historical source, never an application service.
/**
 * Milon ERP: Enhanced Rate Limiting
 * 
 * Rate limiting based on userId + storeId (not just IP) to prevent
 * blocking legitimate users sharing the same network.
 * 
 * Features:
 * - User-based limiting (prevents blocking shared networks)
 * - Store-based limiting (prevents one store from overwhelming system)
 * - Sliding window algorithm
 * - Configurable per-endpoint limits
 */
import { middleware } from "../../trpc";
import { TRPCError } from "@trpc/server";
import { RATE_LIMITS } from "./constants";

// ==================== TYPES ====================
interface RateLimitConfig {
  /** Maximum requests allowed in the window */
  maxRequests: number;
  /** Window duration in milliseconds */
  windowMs: number;
  /** Key strategy: how to identify the requester */
  keyStrategy: "ip" | "user" | "store" | "user+ip";
}

interface RateLimitRecord {
  count: number;
  windowStart: number;
}

// ==================== RATE LIMIT STORE ====================
const rateLimitStore = new Map<string, RateLimitRecord>();

// Cleanup stale entries every 5 minutes
setInterval(() => {
  const now = Date.now();
  const entries = Array.from(rateLimitStore.entries());
  for (const [key, record] of entries) {
    if (now - record.windowStart > 30 * 60 * 1000) {
      rateLimitStore.delete(key);
    }
  }
}, 5 * 60 * 1000);

// ==================== CORE FUNCTION ====================

/**
 * Check rate limit for a given key.
 * Returns true if request is allowed, false if rate limited.
 */
function checkRateLimit(key: string, config: RateLimitConfig): boolean {
  const now = Date.now();
  const record = rateLimitStore.get(key);

  if (!record || now - record.windowStart > config.windowMs) {
    // New window
    rateLimitStore.set(key, { count: 1, windowStart: now });
    return true;
  }

  if (record.count >= config.maxRequests) {
    return false;
  }

  record.count++;
  return true;
}

/**
 * Build the rate limit key based on strategy.
 */
function buildKey(
  prefix: string,
  strategy: RateLimitConfig["keyStrategy"],
  ctx: { user?: { userId?: string; storeId?: string } | null; req?: { ip?: string; socket?: { remoteAddress?: string } } }
): string {
  const ip = ctx.req?.ip || ctx.req?.socket?.remoteAddress || "unknown";
  const userId = ctx.user?.userId || "anon";
  const storeId = ctx.user?.storeId || "none";

  switch (strategy) {
    case "ip":
      return `${prefix}:ip:${ip}`;
    case "user":
      return `${prefix}:user:${userId}`;
    case "store":
      return `${prefix}:store:${storeId}`;
    case "user+ip":
      return `${prefix}:${userId}:${ip}`;
    default:
      return `${prefix}:${ip}`;
  }
}

// ==================== TRPC MIDDLEWARE FACTORY ====================

/**
 * Create a tRPC rate limiting middleware.
 * 
 * @param name - Identifier for this limiter (used in key prefix)
 * @param config - Rate limit configuration
 * 
 * @example
 * ```ts
 * const exportLimiter = createRateLimiter("export", {
 *   maxRequests: 5,
 *   windowMs: 60_000,
 *   keyStrategy: "user",
 * });
 * 
 * export: protectedProcedure
 *   .use(exportLimiter)
 *   .mutation(...)
 * ```
 */
export function createRateLimiter(name: string, config: RateLimitConfig) {
  return middleware(async ({ ctx, next }) => {
    const key = buildKey(name, config.keyStrategy, ctx as any);
    const allowed = checkRateLimit(key, config);

    if (!allowed) {
      throw new TRPCError({
        code: "TOO_MANY_REQUESTS",
        message: "محاولات كثيرة - انتظر قليلاً",
      });
    }

    return next({ ctx });
  });
}

// ==================== PRE-CONFIGURED LIMITERS ====================

/** Login: 5 attempts per 15 minutes per user+ip */
export const loginRateLimiter = createRateLimiter("login", {
  maxRequests: RATE_LIMITS.LOGIN_MAX_ATTEMPTS,
  windowMs: RATE_LIMITS.LOGIN_WINDOW_MS,
  keyStrategy: "user+ip",
});

/** Export: 5 requests per minute per user */
export const exportRateLimiter = createRateLimiter("export", {
  maxRequests: RATE_LIMITS.EXPORT_MAX_REQUESTS,
  windowMs: RATE_LIMITS.EXPORT_WINDOW_MS,
  keyStrategy: "user",
});

/** Bulk operations: 10 per minute per store */
export const bulkOperationRateLimiter = createRateLimiter("bulk", {
  maxRequests: RATE_LIMITS.BULK_MAX_REQUESTS,
  windowMs: RATE_LIMITS.BULK_WINDOW_MS,
  keyStrategy: "store",
});

/** Password change: 3 per hour per user */
export const passwordChangeRateLimiter = createRateLimiter("password", {
  maxRequests: RATE_LIMITS.PASSWORD_CHANGE_MAX,
  windowMs: RATE_LIMITS.PASSWORD_CHANGE_WINDOW_MS,
  keyStrategy: "user",
});
