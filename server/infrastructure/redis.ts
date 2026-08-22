/**
 * Milon ERP: Redis Distributed Cache Layer
 * 
 * DEPLOYMENT INSTRUCTIONS:
 * 1. Install: pnpm add ioredis
 * 2. Set env: REDIS_URL=redis://username:password@host:port
 * 3. Recommended providers: Upstash (serverless), Redis Cloud, or self-hosted
 * 
 * This module provides:
 * - Distributed caching with TTL
 * - Rate limiting (sliding window)
 * - Session store
 * - Pub/Sub for real-time updates across cluster nodes
 */

import Redis from "ioredis";

// ============================================================
// CONFIGURATION
// ============================================================

const REDIS_URL = process.env.REDIS_URL || "redis://localhost:6379";

let redis: Redis | null = null;
let subscriber: Redis | null = null;

export function getRedis(): Redis {
  if (!redis) {
    redis = new Redis(REDIS_URL, {
      maxRetriesPerRequest: 3,
      retryStrategy(times: number) {
        if (times > 5) return null; // Stop retrying after 5 attempts
        const delay = Math.min(times * 100, 3000);
        return delay;
      },
      enableReadyCheck: false, // Don't block on ready check
      lazyConnect: true, // Don't block server startup
      tls: REDIS_URL.includes('upstash.io') ? {} : undefined,
      connectTimeout: 5000, // 5s connection timeout
      commandTimeout: 3000, // 3s command timeout
    });

    redis.on("error", (err: Error) => {
      console.error("[Redis] Connection error:", err.message);
    });

    redis.on("connect", () => {
      console.log("[Redis] Connected successfully");
    });

    // Connect asynchronously - don't block server startup
    redis.connect().catch((err: Error) => {
      console.warn("[Redis] Initial connection failed, will retry:", err.message);
    });
  }
  return redis;
}

export function getSubscriber(): Redis {
  if (!subscriber) {
    subscriber = new Redis(REDIS_URL, {
      maxRetriesPerRequest: 3,
      lazyConnect: false,
      tls: REDIS_URL.includes('upstash.io') ? {} : undefined,
    });
  }
  return subscriber;
}

// ============================================================
// CACHE OPERATIONS
// ============================================================

export interface CacheOptions {
  ttl?: number; // seconds, default 60
  prefix?: string;
}

/**
 * Get cached value or execute factory and cache result
 */
export async function cacheGet<T>(
  key: string,
  factory: () => Promise<T>,
  options: CacheOptions = {}
): Promise<T> {
  const { ttl = 60, prefix = "cache" } = options;
  const fullKey = `${prefix}:${key}`;
  const client = getRedis();

  try {
    const cached = await client.get(fullKey);
    if (cached) {
      return JSON.parse(cached) as T;
    }
  } catch (err) {
    // Redis unavailable, fall through to factory
    console.warn("[Redis Cache] Read failed, using factory:", (err as Error).message);
  }

  const result = await factory();

  try {
    await client.setex(fullKey, ttl, JSON.stringify(result));
  } catch (err) {
    console.warn("[Redis Cache] Write failed:", (err as Error).message);
  }

  return result;
}

/**
 * Invalidate cache by key or pattern
 */
export async function cacheInvalidate(pattern: string, prefix = "cache"): Promise<void> {
  const client = getRedis();
  const fullPattern = `${prefix}:${pattern}`;

  try {
    const keys = await client.keys(fullPattern);
    if (keys.length > 0) {
      await client.del(...keys);
    }
  } catch (err) {
    console.warn("[Redis Cache] Invalidate failed:", (err as Error).message);
  }
}

/**
 * Invalidate all cache for a specific store
 */
export async function cacheInvalidateStore(storeId: string): Promise<void> {
  await cacheInvalidate(`*:${storeId}:*`);
}

// ============================================================
// RATE LIMITING (Sliding Window)
// ============================================================

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAt: number; // Unix timestamp ms
}

/**
 * Sliding window rate limiter
 * @param identifier - User ID, IP, or store ID
 * @param limit - Max requests per window
 * @param windowMs - Window size in milliseconds
 */
export async function rateLimit(
  identifier: string,
  limit: number,
  windowMs: number
): Promise<RateLimitResult> {
  const client = getRedis();
  const key = `ratelimit:${identifier}`;
  const now = Date.now();
  const windowStart = now - windowMs;

  try {
    const pipeline = client.pipeline();
    // Remove old entries
    pipeline.zremrangebyscore(key, 0, windowStart);
    // Add current request
    pipeline.zadd(key, now.toString(), `${now}:${Math.random()}`);
    // Count requests in window
    pipeline.zcard(key);
    // Set expiry
    pipeline.expire(key, Math.ceil(windowMs / 1000));

    const results = await pipeline.exec();
    const count = (results?.[2]?.[1] as number) || 0;

    return {
      allowed: count <= limit,
      remaining: Math.max(0, limit - count),
      resetAt: now + windowMs,
    };
  } catch (err) {
    // If Redis is down, allow the request (fail-open)
    console.warn("[Redis RateLimit] Failed, allowing request:", (err as Error).message);
    return { allowed: true, remaining: limit, resetAt: now + windowMs };
  }
}

// ============================================================
// SESSION STORE
// ============================================================

export interface SessionData {
  userId: string;
  storeId: string;
  role: string;
  permissions?: string[];
  expiresAt: number;
}

/**
 * Store session in Redis (replaces JWT for stateful sessions)
 */
export async function sessionSet(
  sessionId: string,
  data: SessionData,
  ttlSeconds = 86400 // 24 hours
): Promise<void> {
  const client = getRedis();
  await client.setex(`session:${sessionId}`, ttlSeconds, JSON.stringify(data));
}

/**
 * Get session from Redis
 */
export async function sessionGet(sessionId: string): Promise<SessionData | null> {
  const client = getRedis();
  const data = await client.get(`session:${sessionId}`);
  if (!data) return null;
  return JSON.parse(data) as SessionData;
}

/**
 * Delete session (logout)
 */
export async function sessionDelete(sessionId: string): Promise<void> {
  const client = getRedis();
  await client.del(`session:${sessionId}`);
}

/**
 * Delete all sessions for a user (force logout everywhere)
 */
export async function sessionDeleteAll(userId: string): Promise<void> {
  const client = getRedis();
  const keys = await client.keys(`session:*`);
  for (const key of keys) {
    const data = await client.get(key);
    if (data) {
      const session = JSON.parse(data) as SessionData;
      if (session.userId === userId) {
        await client.del(key);
      }
    }
  }
}

// ============================================================
// PUB/SUB (Real-time across cluster nodes)
// ============================================================

type MessageHandler = (message: string, channel: string) => void;

const handlers = new Map<string, MessageHandler[]>();

/**
 * Publish message to channel
 */
export async function publish(channel: string, message: object): Promise<void> {
  const client = getRedis();
  await client.publish(channel, JSON.stringify(message));
}

/**
 * Subscribe to channel
 */
export async function subscribe(channel: string, handler: MessageHandler): Promise<void> {
  const sub = getSubscriber();

  if (!handlers.has(channel)) {
    handlers.set(channel, []);
    await sub.subscribe(channel);
  }

  handlers.get(channel)!.push(handler);

  sub.on("message", (ch: string, msg: string) => {
    const channelHandlers = handlers.get(ch);
    if (channelHandlers) {
      channelHandlers.forEach((h) => h(msg, ch));
    }
  });
}

// ============================================================
// STORE-SPECIFIC CACHE HELPERS
// ============================================================

/**
 * Cache store inventory list
 */
export async function cacheStoreInventory<T>(
  storeId: string,
  factory: () => Promise<T>
): Promise<T> {
  return cacheGet(`inventory:${storeId}:list`, factory, { ttl: 30 });
}

/**
 * Cache store sales list
 */
export async function cacheStoreSales<T>(
  storeId: string,
  factory: () => Promise<T>
): Promise<T> {
  return cacheGet(`sales:${storeId}:list`, factory, { ttl: 30 });
}

/**
 * Cache store statistics (longer TTL)
 */
export async function cacheStoreStats<T>(
  storeId: string,
  factory: () => Promise<T>
): Promise<T> {
  return cacheGet(`stats:${storeId}:summary`, factory, { ttl: 120 });
}

// ============================================================
// CLEANUP
// ============================================================

export async function closeRedis(): Promise<void> {
  if (redis) {
    await redis.quit();
    redis = null;
  }
  if (subscriber) {
    await subscriber.quit();
    subscriber = null;
  }
}
