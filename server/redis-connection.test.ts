import { describe, it, expect } from "vitest";
import Redis from "ioredis";

describe("Redis Connection", () => {
  it("should connect to Upstash Redis and perform basic operations", async () => {
    const redisUrl = process.env.REDIS_URL;
    expect(redisUrl).toBeDefined();
    expect(redisUrl).toContain("upstash.io");

    const redis = new Redis(redisUrl!, {
      tls: {},
      lazyConnect: true,
      connectTimeout: 10000,
    });

    try {
      await redis.connect();

      // Test SET
      const setResult = await redis.set("test:connection", "x-states-ok", "EX", 10);
      expect(setResult).toBe("OK");

      // Test GET
      const getResult = await redis.get("test:connection");
      expect(getResult).toBe("x-states-ok");

      // Test DEL (cleanup)
      await redis.del("test:connection");

      // Test PING
      const pingResult = await redis.ping();
      expect(pingResult).toBe("PONG");
    } finally {
      await redis.quit();
    }
  }, 15000);
});
