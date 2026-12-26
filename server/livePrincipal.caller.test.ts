import "./v4sessionTestAdapter";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  rows: [] as unknown[][],
  cache: new Map<string, unknown>(),
  select: vi.fn(),
  cacheGet: vi.fn(),
  cacheSet: vi.fn(),
  cacheInvalidate: vi.fn(),
}));

function selectChain(): any {
  const chain: any = {};
  chain.from = vi.fn(() => chain);
  chain.leftJoin = vi.fn(() => chain);
  chain.where = vi.fn(() => chain);
  chain.limit = vi.fn(() => Promise.resolve(mocks.rows.shift() || []));
  return chain;
}

vi.mock("./db", () => ({
  db: { select: mocks.select },
  schema: {
    users: {
      openId: "users.openId",
      storeId: "users.storeId",
      role: "users.role",
      displayName: "users.displayName",
      username: "users.username",
      isActive: "users.isActive",
      password: "users.password",
    },
    stores: { id: "stores.id", isActive: "stores.isActive" },
    subscriptions: { storeId: "subscriptions.storeId" },
  },
  queryCache: {
    get: mocks.cacheGet,
    set: mocks.cacheSet,
    invalidate: mocks.cacheInvalidate,
  },
  CACHE_TTL: { SUBSCRIPTION: 60_000 },
  metricsCollector: {},
}));

vi.mock("drizzle-orm", () => ({ eq: vi.fn((column, value) => ({ column, value })) }));

process.env.JWT_SECRET = "live-principal-caller-test-secret";
const { credentialVersion } = await import("./auth");
const { protectedProcedure, router } = await import("./trpc");
const testRouter = router({
  whoAmI: protectedProcedure.query(({ ctx }) => ctx.user),
});

const passwordHash = "$2a$12$live-principal-password-hash";
const tokenUser = {
  userId: "user-a",
  storeId: "store-a",
  role: "user",
  name: "Old name",
  sessionId: "session-a",
  sessionIssuedAt: Date.now(),
  credentialVersion: credentialVersion(passwordHash),
};
const httpContext = {
  req: { headers: {}, socket: {} } as any,
  res: {} as any,
  user: tokenUser,
};

function liveRecord(overrides: Record<string, unknown> = {}) {
  return {
    userId: "user-a",
    storeId: "store-a",
    role: "user",
    name: "Current name",
    username: "employee-a",
    password: passwordHash,
    userActive: true,
    storeActive: true,
    ...overrides,
  };
}

describe("live principal enforcement", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.rows.length = 0;
    mocks.select.mockImplementation(selectChain);
    mocks.cache.clear();
    mocks.cacheGet.mockImplementation(async (key: string) =>
      mocks.cache.has(key) ? mocks.cache.get(key) : key.startsWith("sub:") ? { status: "active" } : null);
    mocks.cacheSet.mockImplementation(async (key: string, value: unknown) => { mocks.cache.set(key, value); });
    mocks.cacheInvalidate.mockImplementation(async (prefix: string) => {
      for (const key of mocks.cache.keys()) if (key.startsWith(prefix)) mocks.cache.delete(key);
    });
  });

  it("hydrates the current principal and allows an active same-store user", async () => {
    mocks.rows.push([liveRecord()]);
    await expect(testRouter.createCaller(httpContext).whoAmI()).resolves.toMatchObject({
      userId: "user-a",
      storeId: "store-a",
      role: "user",
      name: "Current name",
    });
  });

  it.each([
    ["disabled user", { userActive: false }, "UNAUTHORIZED"],
    ["changed role", { role: "store_admin" }, "UNAUTHORIZED"],
    ["changed tenant", { storeId: "store-b" }, "UNAUTHORIZED"],
    ["disabled store", { storeActive: false }, "FORBIDDEN"],
  ])("rejects a %s on the next uncached protected call", async (_label, overrides, code) => {
    mocks.rows.push([liveRecord(overrides)]);
    await expect(testRouter.createCaller(httpContext).whoAmI()).rejects.toMatchObject({ code });
  });

  it("refuses a signed token that carries no password binding, even for a live active account", async () => {
    // Leaked-signing-secret scenario: a forged token with no credentialVersion.
    const { credentialVersion: _omitted, ...unbound } = tokenUser;
    mocks.rows.push([liveRecord()]);
    await expect(testRouter.createCaller({ ...httpContext, user: unbound }).whoAmI()).rejects.toMatchObject({
      code: "UNAUTHORIZED",
      message: "SESSION_CHANGED",
    });
    // Same refusal when the account sits in the shared cache (Redis).
    mocks.cache.set("principal:user-a", { ...liveRecord(), credentialVersion: credentialVersion(passwordHash) });
    await expect(testRouter.createCaller({ ...httpContext, user: unbound }).whoAmI()).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    expect(mocks.select).not.toHaveBeenCalled();
  });

  it("refuses a token bound to an old password hash", async () => {
    mocks.rows.push([liveRecord()]);
    const stale = { ...tokenUser, credentialVersion: credentialVersion("$2a$12$old-password-hash") };
    await expect(testRouter.createCaller({ ...httpContext, user: stale }).whoAmI()).rejects.toMatchObject({
      code: "UNAUTHORIZED",
      message: "SESSION_CHANGED",
    });
  });

  it("rejects a cached role or tenant that differs from the signed session", async () => {
    mocks.cache.set("principal:user-a", { ...tokenUser, role: "store_admin" });
    await expect(testRouter.createCaller(httpContext).whoAmI()).rejects.toMatchObject({
      code: "UNAUTHORIZED",
      message: "SESSION_CHANGED",
    });
    expect(mocks.select).not.toHaveBeenCalled();
  });

  it("rejects a specifically revoked session before trusting a cached or live principal", async () => {
    mocks.cache.set("session:revoked:user:session-a", true);
    mocks.cache.set("principal:user-a", liveRecord());

    await expect(testRouter.createCaller(httpContext).whoAmI()).rejects.toMatchObject({
      code: "UNAUTHORIZED",
      message: "SESSION_REVOKED",
    });
    expect(mocks.select).not.toHaveBeenCalled();
  });
});
