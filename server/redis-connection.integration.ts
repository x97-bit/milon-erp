import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import Redis from "ioredis";

const shouldRun = process.env.RUN_REDIS_INTEGRATION === "1";

describe.skipIf(!shouldRun)("Redis integration", () => {
  it("connects to an explicitly approved non-production Redis and cleans its run-scoped key", async () => {
    const redisUrl = process.env.REDIS_INTEGRATION_URL;
    expect(redisUrl, "Set REDIS_INTEGRATION_URL only for the isolated integration environment").toBeDefined();
    expect(redisUrl).not.toBe(process.env.REDIS_URL);
    expect(process.env.NODE_ENV).not.toBe("production");

    const redis = new Redis(redisUrl!, { lazyConnect: true, connectTimeout: 10_000 });
    const key = `milon:test:redis:${randomUUID()}`;
    try {
      await redis.connect();
      expect(await redis.set(key, "ok", "EX", 30)).toBe("OK");
      expect(await redis.get(key)).toBe("ok");
      expect(await redis.ping()).toBe("PONG");
    } finally {
      await redis.del(key).catch(() => undefined);
      await redis.quit().catch(() => undefined);
    }
  }, 15_000);
});
