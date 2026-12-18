// SEC-01 / SEC-03 (Batch 8): trusted client address, per-account login backoff, spin keyed on customer.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

vi.mock("./trpc", () => ({ middleware: (fn: any) => fn }));

const read = (p: string) => readFileSync(resolve(__dirname, p), "utf8");
const req = (peer: string | undefined, headers: Record<string, string> = {}) =>
  ({ headers, socket: peer ? { remoteAddress: peer } : {} }) as any;

describe("SEC-01 resolveClientAddress", () => {
  beforeEach(() => { vi.resetModules(); });
  afterEach(() => { vi.unstubAllEnvs(); });

  it("ignores CF-Connecting-IP when the TCP peer is an ordinary internet address", async () => {
    const { resolveClientAddress } = await import("./clientAddress");
    const a = resolveClientAddress(req("198.51.100.7", { "cf-connecting-ip": "203.0.113.99" }));
    expect(a).toEqual({ ip: "198.51.100.7", source: "socket", attributed: true });
  });

  it("believes the header when the peer is loopback, private or a Cloudflare range", async () => {
    const { resolveClientAddress } = await import("./clientAddress");
    for (const peer of ["127.0.0.1", "::ffff:10.1.2.3", "172.18.0.4", "173.245.48.10", "2606:4700::1"]) {
      const a = resolveClientAddress(req(peer, { "cf-connecting-ip": "203.0.113.5" }));
      expect(a.ip).toBe("203.0.113.5");
      expect(a.source).toBe("header");
      expect(a.attributed).toBe(true);
    }
  });

  it("does not believe a header that is not an IP literal", async () => {
    const { resolveClientAddress } = await import("./clientAddress");
    const a = resolveClientAddress(req("127.0.0.1", { "cf-connecting-ip": "not-an-ip, 1.2.3.4" }));
    expect(a.attributed).toBe(false);
    expect(a.ip).toBe("127.0.0.1");
  });

  it("a proxy peer with no header is flagged unattributed instead of being skipped", async () => {
    const { resolveClientAddress } = await import("./clientAddress");
    const a = resolveClientAddress(req("10.0.0.9"));
    expect(a).toEqual({ ip: "10.0.0.9", source: "proxy-unattributed", attributed: false });
  });

  it("TRUSTED_PROXY_CIDRS extends the trusted list", async () => {
    vi.stubEnv("TRUSTED_PROXY_CIDRS", "203.0.113.0/24, garbage");
    const { resolveClientAddress } = await import("./clientAddress");
    expect(resolveClientAddress(req("203.0.113.8", { "cf-connecting-ip": "198.51.100.1" })).ip).toBe("198.51.100.1");
  });

  it("never anchors a header to a missing socket", async () => {
    const { resolveClientAddress } = await import("./clientAddress");
    expect(resolveClientAddress(req(undefined, { "cf-connecting-ip": "203.0.113.5" })).ip).toBe("unknown");
  });

  it("CLIENT_IP_LEGACY_TRUST=1 restores the previous behaviour (rollback switch)", async () => {
    vi.stubEnv("CLIENT_IP_LEGACY_TRUST", "1");
    const { resolveClientAddress } = await import("./clientAddress");
    expect(resolveClientAddress(req("198.51.100.7", { "cf-connecting-ip": "203.0.113.99" })).ip).toBe("203.0.113.99");
  });
});

describe("SEC-01 per-account login throttle", () => {
  beforeEach(async () => { vi.resetModules(); });
  afterEach(() => { vi.unstubAllEnvs(); });

  it("allows seven failures, then backs off exponentially, and a success clears it", async () => {
    const t = await import("./loginThrottle");
    const key = t.accountThrottleKey("user", " Ahmed ");
    expect(key).toBe(t.accountThrottleKey("user", "ahmed"));
    const t0 = 1_000_000;
    for (let i = 0; i < 7; i++) {
      expect(t.checkAccountThrottle(key, t0).allowed).toBe(true);
      t.recordAccountFailure(key, t0);
    }
    expect(t.checkAccountThrottle(key, t0).allowed).toBe(true);
    t.recordAccountFailure(key, t0); // 8th
    const first = t.checkAccountThrottle(key, t0 + 1000);
    expect(first.allowed).toBe(false);
    expect(first.retryAfter).toBeLessThanOrEqual(15);
    t.recordAccountFailure(key, t0 + 20_000); // 9th, after the first lock expired
    const second = t.checkAccountThrottle(key, t0 + 21_000);
    expect(second.allowed).toBe(false);
    expect(second.retryAfter!).toBeGreaterThan(15);
    t.clearAccountThrottle(key);
    expect(t.checkAccountThrottle(key, t0 + 21_000).allowed).toBe(true);
  });

  it("failures against one account never lock another account", async () => {
    const t = await import("./loginThrottle");
    const a = t.accountThrottleKey("user", "a");
    const b = t.accountThrottleKey("user", "b");
    for (let i = 0; i < 12; i++) t.recordAccountFailure(a, 5);
    expect(t.checkAccountThrottle(a, 6).allowed).toBe(false);
    expect(t.checkAccountThrottle(b, 6).allowed).toBe(true);
    expect(t.accountThrottleKey("agent", "a")).not.toBe(a);
  });

  it("an old failure window expires; the switch can disable the guard", async () => {
    const t = await import("./loginThrottle");
    const k = t.accountThrottleKey("user", "c");
    for (let i = 0; i < 9; i++) t.recordAccountFailure(k, 10);
    expect(t.checkAccountThrottle(k, 20).allowed).toBe(false);
    expect(t.checkAccountThrottle(k, 10 + 16 * 60_000).allowed).toBe(true);
    vi.stubEnv("LOGIN_ACCOUNT_THROTTLE", "0");
    for (let i = 0; i < 20; i++) t.recordAccountFailure(k, 30);
    expect(t.checkAccountThrottle(k, 31).allowed).toBe(true);
  });

  it("address buckets: a shared proxy address gets the wider ceiling", async () => {
    const t = await import("./loginThrottle");
    expect(t.loginAddressBucket(req("198.51.100.7")).limit).toBe(10);
    expect(t.loginAddressBucket(req("10.0.0.9")).limit).toBe(200);
    expect(t.loginAddressBucket(req("10.0.0.9", { "cf-connecting-ip": "203.0.113.5" })).limit).toBe(10);
  });
});

describe("SEC-03 tRPC limiter keyed on a verified address", () => {
  beforeEach(() => { vi.resetModules(); });
  afterEach(() => { vi.unstubAllEnvs(); });

  it("a direct caller cannot dodge the spin bucket by rotating forged CF headers", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const { spinRateLimit } = await import("./middleware/trpcRateLimit");
    const next = vi.fn().mockResolvedValue({ ok: true });
    let blocked = 0;
    for (let i = 1; i <= 14; i++) {
      try {
        await (spinRateLimit as any)({ ctx: { user: null, req: req("198.51.100.50", { "cf-connecting-ip": `203.0.113.${i}` }) }, next, getRawInput: async () => ({}) });
      } catch { blocked++; }
    }
    expect(blocked).toBeGreaterThan(0);
  });

  it("different real clients behind one proxy socket are not blocked together", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const { spinRateLimit } = await import("./middleware/trpcRateLimit");
    const next = vi.fn().mockResolvedValue({ ok: true });
    for (let i = 1; i <= 12; i++) {
      await expect((spinRateLimit as any)({ ctx: { user: null, req: req("127.0.0.88", { "cf-connecting-ip": `203.0.113.${i}` }) }, next, getRawInput: async () => ({}) })).resolves.toEqual({ ok: true });
    }
  });

  it("requests that show only a proxy address share a bucket with a wider ceiling, not a skip", async () => {
    const { rateLimit } = await import("./middleware/trpcRateLimit");
    const limiter = rateLimit({ windowMs: 60_000, maxRequests: 2, keyBy: "ip", keyPrefix: "unattributed" });
    const next = vi.fn().mockResolvedValue({ ok: true });
    const call = () => (limiter as any)({ ctx: { user: null, req: req("10.0.0.9") }, next, getRawInput: async () => ({}) });
    for (let i = 0; i < 40; i++) await call();
    await expect(call()).rejects.toThrow();
  });

  it("the spin is also limited per customer phone, whatever the address", async () => {
    const { spinCustomerRateLimit } = await import("./middleware/trpcRateLimit");
    const next = vi.fn().mockResolvedValue({ ok: true });
    const call = (ip: string, phone: string) => (spinCustomerRateLimit as any)({
      ctx: { user: null, req: req(ip) }, next, getRawInput: async () => ({ token: "t".repeat(32), phone }),
    });
    for (let i = 0; i < 6; i++) await call(`198.51.100.${i + 1}`, "07700000001");
    await expect(call("198.51.100.99", "07700000001")).rejects.toThrow();
    await expect(call("198.51.100.99", "07700000002")).resolves.toEqual({ ok: true });
  });
});

describe("SEC-01/03 source wiring", () => {
  it("index.ts no longer skips the login limiter when the CF header is missing", () => {
    const src = read("./index.ts");
    expect(src).not.toMatch(/skip:\s*\(req\)\s*=>\s*\{[\s\S]{0,300}cf-connecting-ip/);
    expect(src).not.toContain("headers['cf-connecting-ip']");
    expect(src).not.toContain('headers["cf-connecting-ip"]');
    expect(src).toContain("resolveClientAddress");
  });
  it("no server module reads the raw CF header outside the resolver", () => {
    for (const f of ["./auth.ts", "./middleware/requestPrincipal.ts", "./middleware/security.ts", "./middleware/sessionSecurity.ts",
      "./middleware/intrusionDetection.ts", "./middleware/performance.ts", "./middleware/trpcRateLimit.ts"]) {
      expect(read(f), f).not.toMatch(/headers\??\.?\[["']cf-connecting-ip["']\]/);
    }
  });
  it("both password login procedures use the account throttle", () => {
    for (const f of ["./usersRouter.ts", "./agentRouter.ts"]) {
      const src = read(f);
      expect(src, f).toContain("accountLoginGuard.check(");
      expect(src, f).toContain("accountLoginGuard.fail(");
      expect(src, f).toContain("accountLoginGuard.clear(");
      expect(src, f).toContain("loginAddressBucket(");
    }
  });
});
