import { afterEach, describe, expect, it, vi } from "vitest";

// No database or Redis connection is possible: both infrastructure factories
// are replaced before importing the same helper as businessDate.test.ts.
const probes = vi.hoisted(() => ({
  createPool: vi.fn(() => ({ query: vi.fn(), execute: vi.fn(), getConnection: vi.fn() })),
  getRedis: vi.fn(),
  ping: vi.fn(async () => "PONG"),
}));
vi.mock("mysql2/promise", () => ({ default: { createPool: probes.createPool } }));
vi.mock("./infrastructure/redis", () => ({
  getRedis: () => {
    probes.getRedis();
    return { ping: probes.ping };
  },
}));
afterEach(() => vi.useRealTimers());

describe("pure accounting helper import is hermetic", () => {
  it("must not initialize an SQL pool or ping Redis merely to calculate a discount factor", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const { discountFactorFor } = await import("./discountFactor");
    expect(discountFactorFor({ subtotalDinar: 30000, totalPriceDinar: 25000, discountAmount: 5000 }))
      .toBeCloseTo(25000 / 30000, 12);
    expect.soft(probes.createPool, "pure helper import must not construct the production SQL pool").not.toHaveBeenCalled();
    expect.soft(probes.getRedis, "pure helper import must not obtain production Redis").not.toHaveBeenCalled();
    expect.soft(probes.ping, "pure helper import must not make a Redis command").not.toHaveBeenCalled();
  });
});
