# X-States ERP Infrastructure Upgrade Guide
## الهدف: دعم 500 متجر (1500 مستخدم متزامن، 12,000 طلب/دقيقة)

---

## 1. Database Indexes (تم تنفيذها)

ملف الـ Migration جاهز: `drizzle/migrations/0005_add_performance_indexes.sql`

يحتوي على **130+ فهرس** تغطي:
- جميع الجداول التي تستخدم `store_id` (الأساس لعزل البيانات)
- Composite indexes للاستعلامات الشائعة (store_id + date, store_id + status)
- فهارس البحث (IMEI, invoice number, warranty number, username)
- فهارس الربط (sale_id, debt_id, maintenance_id, etc.)

**لتطبيقها:**
```bash
# New empty database only (pinned journal + completion stage):
node scripts/bootstrap-empty-database.mjs
# Read-only readiness check (information_schema only):
pnpm db:verify-schema
```

`pnpm db:push` is limited to loopback `milon_*_test` databases. Existing stores change only through the reviewed `deploy/compatibility/*_DEPLOYMENT.md` runbooks.

**التأثير المتوقع:** تحسين 5-20x في سرعة الاستعلامات.

---

## 2. Redis Distributed Cache

### 2.1 التثبيت
```bash
pnpm add ioredis
```

### 2.2 ملف الاتصال: `server/redis.ts`
```typescript
import Redis from "ioredis";

// Redis connection with auto-reconnect
const redisUrl = process.env.REDIS_URL || "redis://localhost:6379";

export const redis = new Redis(redisUrl, {
  maxRetriesPerRequest: 3,
  retryStrategy(times) {
    const delay = Math.min(times * 50, 2000);
    return delay;
  },
  enableReadyCheck: true,
  lazyConnect: true,
});

redis.on("error", (err) => {
  console.error("[Redis] Connection error:", err.message);
});

redis.on("connect", () => {
  console.log("[Redis] Connected successfully");
});

// ==================== DISTRIBUTED CACHE ====================

export class RedisCache {
  private prefix: string;

  constructor(prefix: string = "xstates:") {
    this.prefix = prefix;
  }

  async get<T>(key: string): Promise<T | null> {
    try {
      const data = await redis.get(this.prefix + key);
      if (!data) return null;
      return JSON.parse(data) as T;
    } catch {
      return null;
    }
  }

  async set<T>(key: string, data: T, ttlSeconds: number): Promise<void> {
    try {
      await redis.setex(this.prefix + key, ttlSeconds, JSON.stringify(data));
    } catch (err) {
      console.error("[RedisCache] Set error:", err);
    }
  }

  async invalidate(pattern: string): Promise<void> {
    try {
      const keys = await redis.keys(this.prefix + pattern + "*");
      if (keys.length > 0) {
        await redis.del(...keys);
      }
    } catch (err) {
      console.error("[RedisCache] Invalidate error:", err);
    }
  }

  async invalidateAll(): Promise<void> {
    try {
      const keys = await redis.keys(this.prefix + "*");
      if (keys.length > 0) {
        await redis.del(...keys);
      }
    } catch (err) {
      console.error("[RedisCache] InvalidateAll error:", err);
    }
  }
}

export const cache = new RedisCache();

// ==================== DISTRIBUTED RATE LIMITER ====================

export class RedisRateLimiter {
  /**
   * Sliding window rate limiter using Redis sorted sets
   * @returns { allowed: boolean, remaining: number, retryAfterMs: number }
   */
  async check(
    key: string,
    maxRequests: number,
    windowMs: number
  ): Promise<{ allowed: boolean; remaining: number; retryAfterMs: number }> {
    const now = Date.now();
    const windowStart = now - windowMs;
    const redisKey = `ratelimit:${key}`;

    const pipeline = redis.pipeline();
    // Remove expired entries
    pipeline.zremrangebyscore(redisKey, 0, windowStart);
    // Count current entries
    pipeline.zcard(redisKey);
    // Add current request
    pipeline.zadd(redisKey, now, `${now}:${Math.random()}`);
    // Set expiry on the key
    pipeline.pexpire(redisKey, windowMs);

    const results = await pipeline.exec();
    const currentCount = (results?.[1]?.[1] as number) || 0;

    if (currentCount >= maxRequests) {
      // Get oldest entry to calculate retry time
      const oldest = await redis.zrange(redisKey, 0, 0, "WITHSCORES");
      const oldestTime = oldest.length >= 2 ? parseInt(oldest[1]) : now;
      const retryAfterMs = oldestTime + windowMs - now;

      return { allowed: false, remaining: 0, retryAfterMs: Math.max(0, retryAfterMs) };
    }

    return {
      allowed: true,
      remaining: maxRequests - currentCount - 1,
      retryAfterMs: 0,
    };
  }
}

export const rateLimiter = new RedisRateLimiter();

// ==================== SESSION STORE ====================

export class RedisSessionStore {
  private prefix = "session:";
  private ttl = 12 * 60 * 60; // 12 hours

  async set(sessionId: string, data: any): Promise<void> {
    await redis.setex(this.prefix + sessionId, this.ttl, JSON.stringify(data));
  }

  async get(sessionId: string): Promise<any | null> {
    const data = await redis.get(this.prefix + sessionId);
    if (!data) return null;
    return JSON.parse(data);
  }

  async destroy(sessionId: string): Promise<void> {
    await redis.del(this.prefix + sessionId);
  }

  async touch(sessionId: string): Promise<void> {
    await redis.expire(this.prefix + sessionId, this.ttl);
  }
}

export const sessionStore = new RedisSessionStore();
```

### 2.3 Environment Variable
```
REDIS_URL=redis://your-redis-host:6379
```

---

## 3. PM2 Cluster Configuration

### 3.1 ملف الإعدادات: `ecosystem.config.cjs`
```javascript
module.exports = {
  apps: [
    {
      name: "xstates-erp",
      script: "dist/index.js",
      instances: "max", // Use all available CPU cores
      exec_mode: "cluster",
      
      // Environment
      env_production: {
        NODE_ENV: "production",
        PORT: 3001,
      },
      
      // Performance
      node_args: "--max-old-space-size=2048", // 2GB per instance
      max_memory_restart: "1500M", // Restart if exceeds 1.5GB
      
      // Reliability
      autorestart: true,
      watch: false,
      max_restarts: 10,
      min_uptime: "10s",
      restart_delay: 4000,
      
      // Graceful shutdown
      kill_timeout: 5000,
      listen_timeout: 10000,
      shutdown_with_message: true,
      
      // Logging
      error_file: "./logs/error.log",
      out_file: "./logs/out.log",
      merge_logs: true,
      log_date_format: "YYYY-MM-DD HH:mm:ss Z",
      
      // Zero-downtime reload
      wait_ready: true,
      
      // Health check
      exp_backoff_restart_delay: 100,
    },
  ],
};
```

### 3.2 تشغيل PM2
```bash
# Install PM2 globally
npm install -g pm2

# Build the project
pnpm build

# Start in cluster mode
pm2 start ecosystem.config.cjs --env production

# Monitor
pm2 monit

# Zero-downtime reload
pm2 reload xstates-erp

# Save process list for auto-start on reboot
pm2 save
pm2 startup
```

### 3.3 ملاحظة مهمة
عند استخدام PM2 Cluster، يجب أن يكون الـ Cache و Rate Limiter في Redis (وليس في الذاكرة) لأن كل instance لها ذاكرة منفصلة.

---

## 4. BullMQ Background Jobs

### 4.1 التثبيت
```bash
pnpm add bullmq
```

### 4.2 ملف المهام: `server/jobs/queue.ts`
```typescript
import { Queue, Worker, Job } from "bullmq";
import Redis from "ioredis";

const connection = new Redis(process.env.REDIS_URL || "redis://localhost:6379", {
  maxRetriesPerRequest: null, // Required for BullMQ
});

// ==================== QUEUES ====================

// Backup Queue - daily full backups
export const backupQueue = new Queue("backup", { connection });

// Reports Queue - heavy financial reports
export const reportsQueue = new Queue("reports", { connection });

// Notifications Queue - push notifications, emails
export const notificationsQueue = new Queue("notifications", { connection });

// Cleanup Queue - trash cleanup, expired data
export const cleanupQueue = new Queue("cleanup", { connection });

// ==================== JOB SCHEDULING ====================

export async function setupRecurringJobs() {
  // Daily backup at 3:00 AM
  await backupQueue.add(
    "daily-backup",
    {},
    {
      repeat: { pattern: "0 3 * * *" }, // Cron: 3 AM daily
      removeOnComplete: { count: 7 }, // Keep last 7 results
      removeOnFail: { count: 30 },
    }
  );

  // Warranty expiry check at 8:00 AM
  await cleanupQueue.add(
    "warranty-check",
    {},
    {
      repeat: { pattern: "0 8 * * *" },
      removeOnComplete: { count: 7 },
    }
  );

  // Trash cleanup (delete items older than 30 days) at 2:00 AM
  await cleanupQueue.add(
    "trash-cleanup",
    {},
    {
      repeat: { pattern: "0 2 * * *" },
      removeOnComplete: { count: 7 },
    }
  );

  console.log("[BullMQ] Recurring jobs scheduled");
}
```

### 4.3 Workers: `server/jobs/workers.ts`
```typescript
import { Worker, Job } from "bullmq";
import Redis from "ioredis";

const connection = new Redis(process.env.REDIS_URL || "redis://localhost:6379", {
  maxRetriesPerRequest: null,
});

// ==================== BACKUP WORKER ====================
const backupWorker = new Worker(
  "backup",
  async (job: Job) => {
    console.log(`[Backup] Starting backup job ${job.id}`);
    // Import and run backup logic
    const { performBackup } = await import("../scheduledBackup");
    await performBackup();
    console.log(`[Backup] Completed job ${job.id}`);
  },
  {
    connection,
    concurrency: 1, // Only one backup at a time
    limiter: { max: 1, duration: 60000 }, // Max 1 per minute
  }
);

// ==================== REPORTS WORKER ====================
const reportsWorker = new Worker(
  "reports",
  async (job: Job) => {
    console.log(`[Reports] Processing report: ${job.name}`);
    const { type, storeId, dateRange } = job.data;
    
    // Heavy report generation logic here
    // This runs in background without blocking the main API
    
    return { status: "completed", type, storeId };
  },
  {
    connection,
    concurrency: 3, // Process up to 3 reports simultaneously
  }
);

// ==================== CLEANUP WORKER ====================
const cleanupWorker = new Worker(
  "cleanup",
  async (job: Job) => {
    console.log(`[Cleanup] Running: ${job.name}`);
    
    if (job.name === "warranty-check") {
      const { checkWarranties } = await import("../scheduledWarrantyCheck");
      await checkWarranties();
    }
    
    if (job.name === "trash-cleanup") {
      // Delete expired trash items
      const { db, schema } = await import("../db");
      const { lt } = await import("drizzle-orm");
      await db.delete(schema.trash).where(lt(schema.trash.expiresAt, new Date()));
    }
  },
  {
    connection,
    concurrency: 2,
  }
);

// ==================== ERROR HANDLING ====================
[backupWorker, reportsWorker, cleanupWorker].forEach((worker) => {
  worker.on("failed", (job, err) => {
    console.error(`[${worker.name}] Job ${job?.id} failed:`, err.message);
  });
  worker.on("completed", (job) => {
    console.log(`[${worker.name}] Job ${job.id} completed`);
  });
});

export { backupWorker, reportsWorker, cleanupWorker };
```

---

## 5. Pagination (تحسين الواجهة الأمامية)

### 5.1 نمط الـ Pagination المقترح لـ tRPC:
```typescript
// في server/routers.ts - مثال لقائمة المبيعات
list: protectedProcedure
  .input(z.object({
    limit: z.number().min(1).max(100).default(50),
    offset: z.number().min(0).default(0),
    search: z.string().optional(),
    startDate: z.string().optional(),
    endDate: z.string().optional(),
  }))
  .query(async ({ input, ctx }) => {
    const conditions = [eq(schema.sales.storeId, ctx.user.storeId)];
    
    if (input.startDate) conditions.push(gte(schema.sales.saleDate, input.startDate));
    if (input.endDate) conditions.push(lte(schema.sales.saleDate, input.endDate));
    
    const whereClause = and(...conditions);
    
    const [items, totalResult] = await Promise.all([
      db.select().from(schema.sales)
        .where(whereClause)
        .orderBy(desc(schema.sales.createdAt))
        .limit(input.limit)
        .offset(input.offset),
      db.select({ count: count() }).from(schema.sales)
        .where(whereClause),
    ]);
    
    return {
      items,
      total: totalResult[0]?.count || 0,
      hasMore: input.offset + input.limit < (totalResult[0]?.count || 0),
    };
  }),
```

---

## 6. CDN Configuration (Cloudflare)

### 6.1 إعدادات DNS
```
Type: CNAME
Name: app (or your subdomain)
Target: your-server-ip-or-domain
Proxy: ON (orange cloud)
```

### 6.2 Page Rules
```
# Cache static assets aggressively
URL: *x-states.com/assets/*
Setting: Cache Level = Cache Everything, Edge TTL = 1 month

# Bypass cache for API
URL: *x-states.com/api/*
Setting: Cache Level = Bypass
```

### 6.3 Cloudflare Settings
- SSL: Full (Strict)
- Auto Minify: JavaScript, CSS, HTML
- Brotli: ON
- HTTP/2: ON
- HTTP/3: ON
- Early Hints: ON
- Rocket Loader: OFF (conflicts with React SPA)

---

## 7. Row-Level Security (RLS) Middleware

### 7.1 Drizzle-Level RLS: `server/middleware/rowLevelSecurity.ts`
```typescript
/**
 * Row-Level Security Middleware for tRPC
 * 
 * Provides an additional safety layer beyond the convention-based
 * storeId filtering. Even if a developer forgets to add storeId
 * to a query, this middleware ensures data isolation.
 */
import { middleware } from "../trpc";
import { TRPCError } from "@trpc/server";

/**
 * Validates that all returned data belongs to the requesting store.
 * Use as a post-processing middleware on sensitive procedures.
 */
export const validateStoreOwnership = middleware(async ({ ctx, next }) => {
  const result = await next();
  
  if (!ctx.user?.storeId || ctx.user.role === "admin") {
    return result; // Super admin can see all data
  }
  
  // Validate response data
  const data = (result as any)?.data;
  if (data && typeof data === "object") {
    validateDataOwnership(data, ctx.user.storeId);
  }
  
  return result;
});

function validateDataOwnership(data: any, expectedStoreId: string): void {
  if (Array.isArray(data)) {
    for (const item of data) {
      if (item?.storeId && item.storeId !== expectedStoreId) {
        console.error(
          `[RLS VIOLATION] Data leak detected! Expected store: ${expectedStoreId}, got: ${item.storeId}`
        );
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Data access violation detected",
        });
      }
    }
  } else if (data?.storeId && data.storeId !== expectedStoreId) {
    console.error(
      `[RLS VIOLATION] Data leak detected! Expected store: ${expectedStoreId}, got: ${data.storeId}`
    );
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Data access violation detected",
    });
  }
}

/**
 * MySQL View-based RLS (Alternative approach)
 * 
 * For maximum security, create views that automatically filter by store_id.
 * This requires passing the store_id as a session variable.
 * 
 * Example SQL:
 * SET @current_store_id = 'store_abc123';
 * CREATE VIEW v_sales AS SELECT * FROM sales WHERE store_id = @current_store_id;
 * 
 * Note: TiDB supports session variables but not true RLS policies like PostgreSQL.
 * The middleware approach above is more practical for MySQL/TiDB.
 */
```

---

## 8. توصية الاستضافة

| المواصفة | الحد الأدنى (500 متجر) | الموصى به (1000+ متجر) |
|----------|----------------------|----------------------|
| CPU | 4 Cores | 8 Cores |
| RAM | 8 GB | 16 GB |
| Storage | 50 GB SSD | 100 GB NVMe |
| Redis | 1 GB | 2 GB |
| Database | TiDB Serverless (الحالي) | TiDB Dedicated |
| Bandwidth | 1 TB/month | Unlimited |

**خيارات الاستضافة:**
- **Manus Reserved Hosting** (الأسهل - ترقية مباشرة من الحالي)
- AWS EC2 (t3.xlarge أو c6i.xlarge)
- DigitalOcean (Premium CPU-Optimized 8vCPU/16GB)
- Hetzner (CPX41 - أفضل سعر/أداء)

---

## 9. ترتيب التنفيذ (الأولوية)

| # | الخطوة | التأثير | الجهد | الوقت |
|---|--------|---------|-------|-------|
| 1 | Database Indexes | 🔥🔥🔥🔥🔥 | منخفض | 5 دقائق |
| 2 | Reserved Hosting | 🔥🔥🔥🔥 | منخفض | 10 دقائق |
| 3 | Redis Cache | 🔥🔥🔥🔥 | متوسط | 2-3 ساعات |
| 4 | PM2 Cluster | 🔥🔥🔥 | منخفض | 30 دقيقة |
| 5 | BullMQ Jobs | 🔥🔥🔥 | متوسط | 2-3 ساعات |
| 6 | Pagination | 🔥🔥 | متوسط | 3-4 ساعات |
| 7 | RLS Middleware | 🔥🔥 | منخفض | 1 ساعة |
| 8 | CDN (Cloudflare) | 🔥 | منخفض | 15 دقيقة |

---

## 10. ملاحظات مهمة

1. **Database Indexes** هي الخطوة الوحيدة التي يمكن تطبيقها فوراً بدون أي تغيير في الكود
2. **Redis** يتطلب خادم Redis خارجي (يمكن استخدام Redis Cloud Free Tier للبداية)
3. **PM2** لا يعمل مع Manus Autoscale - يحتاج Reserved hosting أو VPS خارجي
4. **BullMQ** يعتمد على Redis - يجب إعداد Redis أولاً
5. جميع التحسينات متوافقة مع بعضها ويمكن تطبيقها تدريجياً

## Backup encryption key lifecycle (DBP-08, Batch 9)

Scheduled backups are encrypted by `server/backupEncryption.ts`.

- `BACKUP_ENCRYPTION_SECRET` (optional, at least 32 characters). When set, new backups use the
  envelope `v2:<kid>:<iv>:<ciphertext>:<tag>` (AES-256-GCM, HKDF-SHA256 key). `kid` is a one-way
  fingerprint, not the key. Rotating `JWT_SECRET` no longer affects these backups.
- `BACKUP_ENCRYPTION_PREVIOUS_SECRETS` (optional, comma-separated, decrypt-only). After rotating
  `BACKUP_ENCRYPTION_SECRET`, keep the old value here for at least the backup retention period.
- When `BACKUP_ENCRYPTION_SECRET` is unset, behaviour is unchanged: legacy `iv:ciphertext:tag`
  payloads derived from `JWT_SECRET`. Legacy payloads stay restorable after a dedicated key is
  introduced, but only while `JWT_SECRET` is unchanged — do not rotate `JWT_SECRET` until every
  legacy backup inside the retention window has expired or been re-verified.
- Restore preflight (`validateBackupForRestore`) throws on any authentication failure; it never
  treats a tampered payload as plaintext. Error messages name only the envelope version / key id.
- Activation on production is a configuration change and requires separate approval; never print,
  log or commit the secret values.
