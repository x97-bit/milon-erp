import { vi } from "vitest";

/**
 * Test-only bridge for older auth suites that already stub ./db.queryCache. It preserves their exact
 * data, failures, call ordering and assertions at the new revocation boundary; application code
 * never imports this module. Parent should migrate each original fixture to import this bridge.
 */
vi.mock("./v4sessionRevocation", async original => {
  const module = await original<typeof import("./v4sessionRevocation")>();
  const { queryCache } = await import("./db");
  return {
    ...module,
    sessionRevocations: {
      getDurable<T>(key: string): Promise<T | null> {
        if (typeof queryCache.getDurable === "function") return queryCache.getDurable<T>(key);
        return queryCache.get<T>(key);
      },
      setDurable(key: string, value: unknown, ttl: number) {
        if (typeof queryCache.setDurable === "function") return queryCache.setDurable(key, value, ttl);
        return queryCache.set(key, value, ttl);
      },
    },
  };
});
