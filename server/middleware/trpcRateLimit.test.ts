import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock the trpc module
vi.mock("../trpc", () => ({
  middleware: (fn: any) => fn,
}));

describe("Rate Limiting Middleware", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Reset module to clear rate limit stores between tests
    vi.resetModules();
  });

  describe("rateLimit factory", () => {
    it("should allow requests within the limit", async () => {
      const { rateLimit } = await import("./trpcRateLimit");
      const limiter = rateLimit({
        windowMs: 60000,
        maxRequests: 5,
        keyBy: "user",
      });

      const mockNext = vi.fn().mockResolvedValue({ ok: true });
      const mockCtx = {
        user: { userId: "user-1", storeId: "store-1" },
        req: { ip: "127.0.0.1", socket: { remoteAddress: "127.0.0.1" } },
      };

      // First request should pass
      const result = await limiter({ ctx: mockCtx, next: mockNext } as any);
      expect(result).toEqual({ ok: true });
      expect(mockNext).toHaveBeenCalledOnce();
    });

    it("should block requests exceeding the limit", async () => {
      const { rateLimit } = await import("./trpcRateLimit");
      const limiter = rateLimit({
        windowMs: 60000,
        maxRequests: 3,
        keyBy: "user",
      });

      const mockNext = vi.fn().mockResolvedValue({ ok: true });
      const mockCtx = {
        user: { userId: "user-2", storeId: "store-1" },
        req: { ip: "127.0.0.1", socket: { remoteAddress: "127.0.0.1" } },
      };

      // Make 3 successful requests
      await limiter({ ctx: mockCtx, next: mockNext } as any);
      await limiter({ ctx: mockCtx, next: mockNext } as any);
      await limiter({ ctx: mockCtx, next: mockNext } as any);

      // 4th request should be blocked
      await expect(
        limiter({ ctx: mockCtx, next: mockNext } as any)
      ).rejects.toThrow();
    });

    it("should use different keys for different users", async () => {
      const { rateLimit } = await import("./trpcRateLimit");
      const limiter = rateLimit({
        windowMs: 60000,
        maxRequests: 2,
        keyBy: "user",
      });

      const mockNext = vi.fn().mockResolvedValue({ ok: true });
      const ctxUser1 = {
        user: { userId: "user-A", storeId: "store-1" },
        req: { ip: "10.0.0.1", socket: { remoteAddress: "10.0.0.1" } },
      };
      const ctxUser2 = {
        user: { userId: "user-B", storeId: "store-1" },
        req: { ip: "10.0.0.2", socket: { remoteAddress: "10.0.0.2" } },
      };

      // User A: 2 requests (at limit)
      await limiter({ ctx: ctxUser1, next: mockNext } as any);
      await limiter({ ctx: ctxUser1, next: mockNext } as any);

      // User B: should still be able to make requests
      const result = await limiter({ ctx: ctxUser2, next: mockNext } as any);
      expect(result).toEqual({ ok: true });
    });

    it("should reset after window expires", async () => {
      vi.useFakeTimers();

      const { rateLimit } = await import("./trpcRateLimit");
      const limiter = rateLimit({
        windowMs: 1000, // 1 second window
        maxRequests: 2,
        keyBy: "user",
      });

      const mockNext = vi.fn().mockResolvedValue({ ok: true });
      const mockCtx = {
        user: { userId: "user-timer", storeId: "store-1" },
        req: { ip: "127.0.0.1", socket: { remoteAddress: "127.0.0.1" } },
      };

      // Exhaust the limit
      await limiter({ ctx: mockCtx, next: mockNext } as any);
      await limiter({ ctx: mockCtx, next: mockNext } as any);

      // Should be blocked
      await expect(
        limiter({ ctx: mockCtx, next: mockNext } as any)
      ).rejects.toThrow();

      // Advance time past the window
      vi.advanceTimersByTime(1100);

      // Should work again
      const result = await limiter({ ctx: mockCtx, next: mockNext } as any);
      expect(result).toEqual({ ok: true });

      vi.useRealTimers();
    });
  });

  describe("Pre-configured rate limiters", () => {
    it("spinRateLimit should exist and be a function", async () => {
      const { spinRateLimit } = await import("./trpcRateLimit");
      expect(typeof spinRateLimit).toBe("function");
    });

    it("exportRateLimit should exist and be a function", async () => {
      const { exportRateLimit } = await import("./trpcRateLimit");
      expect(typeof exportRateLimit).toBe("function");
    });

    it("passwordChangeRateLimit should exist and be a function", async () => {
      const { passwordChangeRateLimit } = await import("./trpcRateLimit");
      expect(typeof passwordChangeRateLimit).toBe("function");
    });

    it("bulkOperationRateLimit should exist and be a function", async () => {
      const { bulkOperationRateLimit } = await import("./trpcRateLimit");
      expect(typeof bulkOperationRateLimit).toBe("function");
    });
  });
});
