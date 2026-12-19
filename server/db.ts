import { drizzle } from "drizzle-orm/mysql2";
import mysql from "mysql2/promise";
import * as schema from "../drizzle/schema";
import { getRedis } from "./infrastructure/redis";
import { applyCustomerFinancialLegacyProjection } from "./customerFinancialSchema";
import { assertCustomerDirectoryConfiguration } from "./customerProfileGate";

// OFF must not emit undeployed columns in legacy default SELECT/INSERT queries.
assertCustomerDirectoryConfiguration();
applyCustomerFinancialLegacyProjection(schema);

// Create optimized connection pool for high concurrency (1000+ stores)
const pool = mysql.createPool({
  uri: process.env.DATABASE_URL,
  // Drizzle serializes Date values as UTC strings. Match that for raw mysql2
  // Date parameters/results too, regardless of the Node host timezone.
  timezone: "Z",
  waitForConnections: true,
  connectionLimit: 150, // Optimized for 1000+ stores with concurrent access
  queueLimit: 500, // Allow queuing up to 500 requests before rejecting
  enableKeepAlive: true,
  keepAliveInitialDelay: 10000, // 10s keep-alive delay
  maxIdle: 50, // Keep 50 idle connections ready
  idleTimeout: 60000, // Close idle connections after 60s
  connectTimeout: 10000, // 10s connection timeout
});

// TIMESTAMP is converted by MySQL's session timezone; DATETIME is not. Keep
// transport UTC (including Drizzle's UTC DATETIME convention), not Baghdad:
// businessDayStartUtc already converts Baghdad midnight to the right instant.
// Gate the core checkout rather than using an async `connection` event: mysql2
// does not await event listeners, and queued/reused/reset connections need the
// same guarantee as new connections after reconnect. Both pool.query/execute
// and Drizzle transactions acquire through this core method.
const corePool = pool.pool;
const acquireConnection = corePool.getConnection.bind(corePool);
corePool.getConnection = (callback) => {
  acquireConnection((error, connection) => {
    if (error) return callback(error, connection);
    connection.query("SET SESSION time_zone = '+00:00'", (setupError) => {
      if (setupError) {
        connection.destroy();
        return callback(setupError, connection);
      }
      callback(null, connection);
    });
  });
};

// Create drizzle instance
export const db = drizzle(pool, { schema, mode: "default" });

// Export pool for monitoring
export { schema, pool };

// ============ HYBRID CACHE LAYER (Redis + In-Memory Fallback) ============
// Uses Redis as primary cache (distributed across cluster nodes)
// Falls back to in-memory if Redis is unavailable

interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

interface CacheMetrics {
  hits: number;
  misses: number;
  sets: number;
  invalidations: number;
  evictions: number;
  redisHits: number;
  redisMisses: number;
  redisErrors: number;
}

class HybridCache {
  private localCache = new Map<string, CacheEntry<any>>();
  private maxLocalSize = 5000; // Reduced local cache since Redis is primary
  private cleanupInterval: ReturnType<typeof setInterval>;
  private metrics: CacheMetrics = {
    hits: 0,
    misses: 0,
    sets: 0,
    invalidations: 0,
    evictions: 0,
    redisHits: 0,
    redisMisses: 0,
    redisErrors: 0,
  };
  private startTime = Date.now();
  // SEC-02: revocation records live apart from the evictable cache. They are never dropped by the
  // 5000-entry FIFO, only by their own expiry, and a read that cannot reach Redis (when Redis is
  // expected) throws instead of answering "not revoked".
  private durable = new Map<string, CacheEntry<any>>();
  private pendingDurable = new Map<string, { data: any; ttlMs: number; expiresAt: number }>();
  private lastDurableFailureAt = 0;
  private redisAvailable = true;

  constructor() {
    // Cleanup expired local entries every 30 seconds
    this.cleanupInterval = setInterval(() => this.cleanup(), 30000);
    // Test Redis connection
    this.testRedisConnection();
  }

  private async testRedisConnection(): Promise<void> {
    try {
      const redis = getRedis();
      await redis.ping();
      this.redisAvailable = true;
      console.log("[HybridCache] Redis connected - using distributed cache");
    } catch (err) {
      this.redisAvailable = false;
      console.warn("[HybridCache] Redis unavailable - using in-memory fallback");
    }
  }

  async get<T>(key: string): Promise<T | null> {
    // Try Redis first
    if (this.redisAvailable) {
      try {
        const redis = getRedis();
        const cached = await redis.get(`cache:${key}`);
        if (cached) {
          this.metrics.hits++;
          this.metrics.redisHits++;
          const parsed = JSON.parse(cached) as T;
          // Also store in local cache for ultra-fast repeated access
          this.localCache.set(key, { data: parsed, expiresAt: Date.now() + 5000 });
          return parsed;
        }
        this.metrics.redisMisses++;
      } catch (err) {
        this.metrics.redisErrors++;
        // Redis error, try local fallback
      }
    }

    // Fallback to local cache
    const entry = this.localCache.get(key);
    if (!entry) {
      this.metrics.misses++;
      return null;
    }
    if (Date.now() > entry.expiresAt) {
      this.localCache.delete(key);
      this.metrics.misses++;
      return null;
    }
    this.metrics.hits++;
    return entry.data as T;
  }

  async set<T>(key: string, data: T, ttlMs: number): Promise<void> {
    // Store in Redis (primary)
    if (this.redisAvailable) {
      try {
        const redis = getRedis();
        const ttlSeconds = Math.ceil(ttlMs / 1000);
        await redis.setex(`cache:${key}`, ttlSeconds, JSON.stringify(data));
      } catch (err) {
        this.metrics.redisErrors++;
      }
    }

    // Also store in local cache (for ultra-fast access)
    if (this.localCache.size >= this.maxLocalSize) {
      let firstKey: string | undefined;
      this.localCache.forEach((_, k) => {
        if (!firstKey) firstKey = k;
      });
      if (firstKey) {
        this.localCache.delete(firstKey);
        this.metrics.evictions++;
      }
    }
    this.localCache.set(key, {
      data,
      expiresAt: Date.now() + ttlMs,
    });
    this.metrics.sets++;
  }

  // Redis counts as "expected" once it has answered a ping: from then on a failed read is an outage,
  // not a single-process deployment. (A deployment that never reached Redis stays process-local; a
  // shared persistent revocation table is the proper fix there and needs schema approval.)
  private expectsRedis(): boolean {
    return this.redisAvailable;
  }

  /** Store a record that must survive cache eviction and be visible to every worker. */
  async setDurable<T>(key: string, data: T, ttlMs: number): Promise<void> {
    const expiresAt = Date.now() + ttlMs;
    this.durable.set(key, { data, expiresAt });
    if (!this.expectsRedis()) return;
    try {
      const redis = getRedis();
      await redis.setex(`cache:${key}`, Math.ceil(ttlMs / 1000), JSON.stringify(data));
      this.pendingDurable.delete(key);
    } catch (err) {
      // Keep it locally and retry from the cleanup tick so other workers learn about it.
      this.metrics.redisErrors++;
      this.pendingDurable.set(key, { data, ttlMs, expiresAt });
    }
  }

  /**
   * Read a durable record. Returns null only when the record is known not to exist. When Redis is
   * expected but cannot answer, throws an error with code REVOCATION_STORE_UNAVAILABLE so the caller
   * can fail closed.
   */
  async getDurable<T>(key: string): Promise<T | null> {
    const local = this.durable.get(key);
    if (local) {
      if (Date.now() <= local.expiresAt) return local.data as T;
      this.durable.delete(key);
    }
    if (!this.expectsRedis()) return null;
    const unavailable = () => Object.assign(new Error("Revocation store unavailable"), { code: "REVOCATION_STORE_UNAVAILABLE" });
    // Do not make every request wait for the command timeout while Redis is down.
    if (Date.now() - this.lastDurableFailureAt < 5000) throw unavailable();
    try {
      const redis = getRedis();
      const cached = await redis.get(`cache:${key}`);
      if (!cached) return null;
      return JSON.parse(cached) as T;
    } catch (err) {
      this.metrics.redisErrors++;
      this.lastDurableFailureAt = Date.now();
      throw unavailable();
    }
  }

  private async flushPendingDurable(): Promise<void> {
    if (this.pendingDurable.size === 0 || !this.expectsRedis()) return;
    const now = Date.now();
    for (const [key, item] of Array.from(this.pendingDurable.entries())) {
      if (now > item.expiresAt) { this.pendingDurable.delete(key); continue; }
      try {
        const redis = getRedis();
        const remaining = Math.max(1, Math.ceil((item.expiresAt - now) / 1000));
        await redis.setex(`cache:${key}`, remaining, JSON.stringify(item.data));
        this.pendingDurable.delete(key);
      } catch {
        break; // Redis still down; try again on the next tick.
      }
    }
  }

  async invalidate(pattern: string): Promise<void> {
    // Invalidate in Redis
    if (this.redisAvailable) {
      try {
        const redis = getRedis();
        const keys = await redis.keys(`cache:${pattern}*`);
        if (keys.length > 0) {
          await redis.del(...keys);
        }
      } catch (err) {
        this.metrics.redisErrors++;
      }
    }

    // Invalidate in local cache
    const keysToDelete: string[] = [];
    this.localCache.forEach((_, key) => {
      if (key.startsWith(pattern)) {
        keysToDelete.push(key);
      }
    });
    keysToDelete.forEach(key => this.localCache.delete(key));
    this.metrics.invalidations += keysToDelete.length;
  }

  async invalidateAll(): Promise<void> {
    // Flush Redis cache namespace
    if (this.redisAvailable) {
      try {
        const redis = getRedis();
        const keys = await redis.keys("cache:*");
        if (keys.length > 0) {
          await redis.del(...keys);
        }
      } catch (err) {
        this.metrics.redisErrors++;
      }
    }

    // Clear local cache
    const size = this.localCache.size;
    this.localCache.clear();
    this.metrics.invalidations += size;
  }

  private cleanup(): void {
    const now = Date.now();
    const keysToDelete: string[] = [];
    this.localCache.forEach((entry, key) => {
      if (now > entry.expiresAt) {
        keysToDelete.push(key);
      }
    });
    keysToDelete.forEach(key => this.localCache.delete(key));
    this.durable.forEach((entry, key) => {
      if (now > entry.expiresAt) this.durable.delete(key);
    });
    void this.flushPendingDurable();
  }
  getStats() {
    const totalRequests = this.metrics.hits + this.metrics.misses;
    const hitRate = totalRequests > 0 ? (this.metrics.hits / totalRequests) * 100 : 0;
    const uptimeMs = Date.now() - this.startTime;

    return {
      mode: this.redisAvailable ? "redis+local" : "local-only",
      localSize: this.localCache.size,
      maxLocalSize: this.maxLocalSize,
      hits: this.metrics.hits,
      misses: this.metrics.misses,
      sets: this.metrics.sets,
      invalidations: this.metrics.invalidations,
      evictions: this.metrics.evictions,
      redisHits: this.metrics.redisHits,
      redisMisses: this.metrics.redisMisses,
      redisErrors: this.metrics.redisErrors,
      hitRate: Math.round(hitRate * 100) / 100,
      totalRequests,
      uptimeMs,
      uptimeHours: Math.round((uptimeMs / 3600000) * 100) / 100,
    };
  }

  resetMetrics(): void {
    this.metrics = {
      hits: 0,
      misses: 0,
      sets: 0,
      invalidations: 0,
      evictions: 0,
      redisHits: 0,
      redisMisses: 0,
      redisErrors: 0,
    };
    this.startTime = Date.now();
  }
}

// Singleton cache instance
export const queryCache = new HybridCache();

// Cache TTL constants
export const CACHE_TTL = {
  SUBSCRIPTION: 60_000, // 1 minute - subscription status rarely changes
  STATS: 30_000, // 30 seconds - stats can be slightly stale
  LIST: 10_000, // 10 seconds - list data should be relatively fresh
} as const;

// ============ SYSTEM METRICS ============
// Track request counts and errors for monitoring

interface SystemMetrics {
  totalRequests: number;
  totalErrors: number;
  requestsPerMinute: number[];
  lastMinuteIndex: number;
  startTime: number;
}

class MetricsCollector {
  private metrics: SystemMetrics = {
    totalRequests: 0,
    totalErrors: 0,
    requestsPerMinute: new Array(60).fill(0), // Last 60 minutes
    lastMinuteIndex: 0,
    startTime: Date.now(),
  };
  private currentMinute = Math.floor(Date.now() / 60000);

  recordRequest(): void {
    this.metrics.totalRequests++;
    const minute = Math.floor(Date.now() / 60000);
    if (minute !== this.currentMinute) {
      this.currentMinute = minute;
      this.metrics.lastMinuteIndex = (this.metrics.lastMinuteIndex + 1) % 60;
      this.metrics.requestsPerMinute[this.metrics.lastMinuteIndex] = 0;
    }
    this.metrics.requestsPerMinute[this.metrics.lastMinuteIndex]++;
  }

  recordError(): void {
    this.metrics.totalErrors++;
  }

  getStats() {
    const uptimeMs = Date.now() - this.metrics.startTime;
    const avgRequestsPerMinute = this.metrics.totalRequests / Math.max(1, uptimeMs / 60000);
    const currentMinuteRequests = this.metrics.requestsPerMinute[this.metrics.lastMinuteIndex];

    return {
      totalRequests: this.metrics.totalRequests,
      totalErrors: this.metrics.totalErrors,
      errorRate: this.metrics.totalRequests > 0
        ? Math.round((this.metrics.totalErrors / this.metrics.totalRequests) * 10000) / 100
        : 0,
      avgRequestsPerMinute: Math.round(avgRequestsPerMinute * 100) / 100,
      currentMinuteRequests,
      uptimeMs,
      uptimeHours: Math.round((uptimeMs / 3600000) * 100) / 100,
      startTime: this.metrics.startTime,
    };
  }

  reset(): void {
    this.metrics = {
      totalRequests: 0,
      totalErrors: 0,
      requestsPerMinute: new Array(60).fill(0),
      lastMinuteIndex: 0,
      startTime: Date.now(),
    };
  }
}

export const metricsCollector = new MetricsCollector();
