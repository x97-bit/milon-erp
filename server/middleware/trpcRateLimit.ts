/**
 * tRPC-Level Rate Limiting Middleware
 * 
 * Provides per-procedure rate limiting for sensitive operations.
 * Uses a sliding window algorithm with in-memory storage.
 * 
 * Designed for:
 * - Spin wheel (prevent abuse of game system)
 * - Backup export (prevent data scraping)
 * - Registration (prevent account spam)
 * - Password reset (prevent enumeration)
 * - Bulk operations (prevent resource exhaustion)
 */
import { TRPCError } from "@trpc/server";
import { middleware } from "../trpc";
import { createHash } from "node:crypto";
import { resolveClientAddress } from "../clientAddress";

// ==================== SLIDING WINDOW RATE LIMITER ====================

interface RateLimitEntry {
  timestamps: number[];
  blockedUntil?: number;
  expiresAt: number;
}

const UNATTRIBUTED_MULTIPLIER = 20;

interface RateLimitConfig {
  /** Maximum requests allowed within the window */
  maxRequests: number;
  /** Time window in milliseconds */
  windowMs: number;
  /** Optional: block duration after limit exceeded (ms). Defaults to windowMs */
  blockDurationMs?: number;
  /** Key generator: "ip" (default), authenticated identity, or a public capability token plus IP */
  keyBy?: "ip" | "user" | "user+ip" | "store" | "store+user" | "token+ip" | "token+phone";
  /** Custom error message (Arabic) */
  message?: string;
  /** Isolate counters owned by different operations that use the same identity. */
  keyPrefix?: string;
  /**
   * Retained for call-site compatibility. Since SEC-03 the client address always comes from
   * resolveClientAddress(): the header is believed only from a trusted proxy peer.
   */
  trustClientIpHeader?: boolean;
}

class TRPCRateLimiter {
  private store = new Map<string, RateLimitEntry>();
  private cleanupInterval: ReturnType<typeof setInterval>;

  constructor() {
    // Cleanup expired entries every 60 seconds
    this.cleanupInterval = setInterval(() => this.cleanup(), 60_000);
  }

  /**
   * Check if a request should be allowed
   * @returns true if allowed, false if rate limited
   */
  check(key: string, config: RateLimitConfig): { allowed: boolean; retryAfterMs: number } {
    const now = Date.now();
    const entry = this.store.get(key);

    // Check if currently blocked
    if (entry?.blockedUntil && now < entry.blockedUntil) {
      return { allowed: false, retryAfterMs: entry.blockedUntil - now };
    }

    // Initialize or get existing timestamps
    if (!entry) {
      this.store.set(key, { timestamps: [now], expiresAt: now + config.windowMs });
      return { allowed: true, retryAfterMs: 0 };
    }

    // Remove expired timestamps outside the window
    const windowStart = now - config.windowMs;
    entry.timestamps = entry.timestamps.filter(t => t > windowStart);

    // Check if limit exceeded
    if (entry.timestamps.length >= config.maxRequests) {
      const blockDuration = config.blockDurationMs || config.windowMs;
      entry.blockedUntil = now + blockDuration;
      entry.expiresAt = Math.max(now + config.windowMs, entry.blockedUntil);
      return { allowed: false, retryAfterMs: blockDuration };
    }

    // Allow and record
    entry.timestamps.push(now);
    entry.expiresAt = now + config.windowMs;
    return { allowed: true, retryAfterMs: 0 };
  }

  /**
   * Reset rate limit for a specific key (e.g., after successful action)
   */
  reset(key: string): void {
    this.store.delete(key);
  }

  /**
   * Get current stats for monitoring
   */
  getStats() {
    return {
      totalKeys: this.store.size,
      blockedKeys: Array.from(this.store.values()).filter(e => e.blockedUntil && Date.now() < e.blockedUntil).length,
    };
  }

  private cleanup(): void {
    const now = Date.now();
    const keysToDelete: string[] = [];

    this.store.forEach((entry, key) => {
      const blockExpired = !entry.blockedUntil || now > entry.blockedUntil;

      if (now >= entry.expiresAt && blockExpired) {
        keysToDelete.push(key);
      }
    });

    keysToDelete.forEach(key => this.store.delete(key));
  }
}

// Singleton instance
const limiter = new TRPCRateLimiter();

// ==================== tRPC MIDDLEWARE FACTORY ====================

/**
 * Creates a tRPC middleware that enforces rate limiting on a procedure.
 * 
 * @example
 * // Limit spin wheel to 5 spins per minute per IP
 * spin: publicProcedure
 *   .use(rateLimit({ maxRequests: 5, windowMs: 60_000, keyBy: "ip" }))
 *   .mutation(...)
 * 
 * // Limit backup export to 3 per hour per user
 * export: protectedProcedure
 *   .use(rateLimit({ maxRequests: 3, windowMs: 3600_000, keyBy: "user" }))
 *   .query(...)
 */
export function rateLimit(config: RateLimitConfig) {
  return middleware(async ({ ctx, next, getRawInput }) => {
    // Generate rate limit key based on configuration
    let key: string;
    const request = (ctx as any).req;
    // Never trust X-Forwarded-For. CF-Connecting-IP is believed only when the TCP peer is a trusted
    // proxy; any other caller is identified by its socket address (SEC-01/SEC-03).
    const address = resolveClientAddress(request);
    const ip = address.ip;
    // A shared proxy address stands for many people, so its bucket gets a wider ceiling.
    const addressKeyed = ["ip", "user+ip", "token+ip"].includes(config.keyBy || "ip");
    const effectiveConfig: RateLimitConfig = address.attributed || !addressKeyed
      ? config
      : { ...config, maxRequests: config.maxRequests * UNATTRIBUTED_MULTIPLIER };
    const userId = (ctx as any).user?.userId || "anonymous";

    const storeId = (ctx as any).user?.storeId || "none";

    switch (config.keyBy || "ip") {
      case "user":
        key = `user:${userId}`;
        break;
      case "user+ip":
        key = `user+ip:${userId}:${ip}`;
        break;
      case "store":
        key = `store:${storeId}`;
        break;
      case "store+user":
        key = `store+user:${storeId}:${userId}`;
        break;
      case "token+ip": {
        const rawInput = await getRawInput();
        const token = rawInput && typeof rawInput === "object" && "token" in rawInput
          ? String((rawInput as { token?: unknown }).token || "missing")
          : "missing";
        const tokenDigest = createHash("sha256").update(token).digest("hex").slice(0, 24);
        key = `token+ip:${tokenDigest}:${ip}`;
        break;
      }
      case "token+phone": {
        const rawInput = await getRawInput();
        const body = rawInput && typeof rawInput === "object" ? (rawInput as { token?: unknown; phone?: unknown }) : {};
        const digest = createHash("sha256")
          .update(`${String(body.token ?? "missing")}|${String(body.phone ?? "missing")}`)
          .digest("hex")
          .slice(0, 24);
        key = `token+phone:${digest}`;
        break;
      }
      case "ip":
      default:
        key = `ip:${ip}`;
        break;
    }

    const namespacedKey = `${config.keyPrefix || "default"}:${key}`;
    const result = limiter.check(namespacedKey, effectiveConfig);

    if (!result.allowed) {
      const retryAfterSec = Math.ceil(result.retryAfterMs / 1000);
      throw new TRPCError({
        code: "TOO_MANY_REQUESTS",
        message: config.message || `تم تجاوز الحد المسموح. حاول مرة أخرى بعد ${retryAfterSec} ثانية`,
      });
    }

    return next();
  });
}

// ==================== PRE-CONFIGURED RATE LIMITERS ====================

/** Spin wheel: 10 spins per minute per IP (generous for legitimate use) */
export const spinRateLimit = rateLimit({
  maxRequests: 10,
  windowMs: 60_000,
  blockDurationMs: 120_000, // Block for 2 minutes after abuse
  keyBy: "ip",
  keyPrefix: "game-spin",
  message: "تم تجاوز عدد المحاولات المسموح. حاول بعد دقيقتين",
});

/** Spin wheel, per customer: one phone in one store cannot be hammered from many addresses (SEC-03). */
export const spinCustomerRateLimit = rateLimit({
  maxRequests: 6,
  windowMs: 60_000,
  blockDurationMs: 120_000,
  keyBy: "token+phone",
  keyPrefix: "game-spin-customer",
  message: "تم تجاوز عدد المحاولات المسموح. حاول بعد دقيقتين",
});

/** Public capability lookups: bound to both the unguessable URL token and caller IP. */
export const publicCapabilityRateLimit = rateLimit({
  maxRequests: 30,
  windowMs: 60_000,
  blockDurationMs: 5 * 60_000,
  keyBy: "token+ip",
  keyPrefix: "public-capability",
  message: "تم تجاوز عدد محاولات التحقق. حاول لاحقاً",
});

/** Backup export: 5 per hour per user */
export const exportRateLimit = rateLimit({
  maxRequests: 5,
  windowMs: 3600_000,
  keyBy: "user",
  keyPrefix: "data-export",
  message: "تم تجاوز عدد مرات التصدير المسموح. حاول بعد ساعة",
});

/** Registration: enough room to correct a duplicate email while preventing account spam. */
export const registrationRateLimit = rateLimit({
  maxRequests: 5,
  windowMs: 3600_000,
  blockDurationMs: 3600_000,
  keyBy: "ip",
  keyPrefix: "trial-registration",
  trustClientIpHeader: true,
  message: "تم تجاوز عدد محاولات إنشاء الحساب. انتظر ساعة أو تواصل معنا للمساعدة",
});

/** Password change: 5 per 15 minutes per user */
export const passwordChangeRateLimit = rateLimit({
  maxRequests: 5,
  windowMs: 15 * 60_000,
  keyBy: "user",
  keyPrefix: "password-change",
  message: "تم تجاوز عدد محاولات تغيير كلمة المرور. حاول بعد 15 دقيقة",
});

/** Bulk operations (import, bulk delete): 3 per 10 minutes per store+user */
export const bulkOperationRateLimit = rateLimit({
  maxRequests: 3,
  windowMs: 10 * 60_000,
  keyBy: "store+user",
  keyPrefix: "bulk-operation",
  message: "تم تجاوز عدد العمليات المجمعة. حاول بعد 10 دقائق",
});

// Export the limiter instance for monitoring
export { limiter as rateLimiterInstance };
