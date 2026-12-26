import "./v4sessionTestAdapter";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

const mocks = vi.hoisted(() => ({
  rows: [] as unknown[][],
  cache: new Map<string, unknown>(),
  select: vi.fn(),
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
  db: { select: mocks.select, insert: vi.fn(), update: vi.fn() },
  queryCache: {
    get: vi.fn(async (key: string) => mocks.cache.has(key) ? mocks.cache.get(key) : null),
    set: vi.fn(async (key: string, value: unknown) => { mocks.cache.set(key, value); }),
    invalidate: vi.fn(async (prefix: string) => {
      for (const key of mocks.cache.keys()) if (key.startsWith(prefix)) mocks.cache.delete(key);
    }),
  },
}));

process.env.JWT_SECRET = "session-remediation-test-secret";

const {
  credentialVersion,
  isSessionActive,
  resolveLiveUserPrincipal,
  revokePrincipalSessions,
  revokeSession,
} = await import("./auth");
const { resolveLiveAgent } = await import("./agentRouter");
const { sanitizeForAudit } = await import("./middleware/auditTrail");

const userToken = {
  userId: "user-1",
  storeId: "store-1",
  role: "admin",
  name: "مدير الاختبار",
  sessionId: "session-1",
  sessionIssuedAt: Date.now(),
  credentialVersion: credentialVersion("bcrypt-hash-a"),
};

function liveUser(overrides: Record<string, unknown> = {}) {
  return {
    userId: "user-1",
    storeId: "store-1",
    role: "admin",
    name: "مدير محدث",
    username: "admin-test",
    password: "bcrypt-hash-a",
    userActive: true,
    storeActive: true,
    ...overrides,
  };
}

function liveAgent(overrides: Record<string, unknown> = {}) {
  return {
    id: "agent-1",
    name: "وكيل الاختبار",
    username: "agent-test",
    password: "agent-bcrypt-hash",
    isActive: true,
    ...overrides,
  };
}

describe("session security remediation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.rows.length = 0;
    mocks.cache.clear();
    mocks.select.mockImplementation(selectChain);
  });

  it("rejects a specifically logged-out token and all tokens issued before a user state change", async () => {
    await expect(isSessionActive(userToken)).resolves.toBe(true);
    await revokeSession(userToken);
    await expect(isSessionActive(userToken)).resolves.toBe(false);
    await expect(isSessionActive({ ...userToken, sessionId: "another-session" })).resolves.toBe(true);

    const oldToken = { ...userToken, sessionId: "session-old", sessionIssuedAt: Date.now() - 1 };
    const revokedAt = await revokePrincipalSessions(userToken.userId);
    await expect(isSessionActive(oldToken)).resolves.toBe(false);
    await expect(isSessionActive({ ...userToken, sessionId: "new-session", sessionIssuedAt: revokedAt + 1 })).resolves.toBe(true);
  });

  it("requires the current user account, tenant, role, active state, and credential hash for direct HTTP principals", async () => {
    mocks.rows.push([liveUser()]);
    await expect(resolveLiveUserPrincipal(userToken)).resolves.toMatchObject({
      userId: "user-1", role: "admin", storeId: "store-1",
      sessionId: "session-1", sessionIssuedAt: userToken.sessionIssuedAt,
    });

    mocks.rows.push([liveUser({ userActive: false })]);
    await expect(resolveLiveUserPrincipal({ ...userToken, sessionId: "disabled-user" })).resolves.toBeNull();

    mocks.rows.push([liveUser({ password: "bcrypt-hash-b" })]);
    await expect(resolveLiveUserPrincipal({ ...userToken, sessionId: "changed-password" })).resolves.toBeNull();

    mocks.rows.push([liveUser({ role: "user" })]);
    await expect(resolveLiveUserPrincipal({ ...userToken, sessionId: "changed-role" })).resolves.toBeNull();
  });

  it("refuses a direct HTTP token without a password binding even when the account is live", async () => {
    const { credentialVersion: _omitted, ...unbound } = userToken;
    mocks.rows.push([liveUser()]);
    await expect(resolveLiveUserPrincipal({ ...unbound, sessionId: "unbound-session" })).resolves.toBeNull();
    mocks.rows.push([liveUser()]);
    await expect(resolveLiveUserPrincipal({ ...userToken, sessionId: "bound-session" })).resolves.toMatchObject({ userId: "user-1" });
  });

  it("resolves agents against the current active record and rejects disabled or changed-password agents", async () => {
    const agentToken = {
      userId: "agent-1",
      storeId: "agent-test",
      role: "agent",
      name: "وكيل قديم",
      sessionId: "agent-session",
      sessionIssuedAt: Date.now(),
      credentialVersion: credentialVersion("agent-bcrypt-hash"),
    };

    mocks.rows.push([liveAgent()]);
    await expect(resolveLiveAgent(agentToken)).resolves.toEqual({
      id: "agent-1", name: "وكيل الاختبار", username: "agent-test",
    });

    mocks.rows.push([liveAgent({ isActive: false })]);
    await expect(resolveLiveAgent({ ...agentToken, sessionId: "agent-disabled" })).resolves.toBeNull();

    mocks.rows.push([liveAgent({ password: "agent-bcrypt-hash-new" })]);
    await expect(resolveLiveAgent({ ...agentToken, sessionId: "agent-password-changed" })).resolves.toBeNull();
  });

  it("redacts normalized secret names inside nested objects and arrays without altering Arabic business values", () => {
    expect(sanitizeForAudit({
      customerName: "زبون تجريبي",
      API_KEY: "never-log",
      changes: [{ PasswordHash: "never-log" }, { nested: { refresh_token: "never-log" } }],
    })).toEqual({
      customerName: "زبون تجريبي",
      API_KEY: "[REDACTED]",
      changes: [{ PasswordHash: "[REDACTED]" }, { nested: { refresh_token: "[REDACTED]" } }],
    });
  });

  it("routes each direct admin, logout, backup, and upload endpoint through a live-principal gate", () => {
    const source = readFileSync(path.resolve(import.meta.dirname, "index.ts"), "utf8");
    for (const endpoint of ["/api/system/metrics", "/api/security/block-ip", "/api/security/unblock-ip", "/api/security/events", "/api/admin/backup"]) {
      const start = source.indexOf(`app.${endpoint.includes("events") || endpoint.includes("metrics") ? "get" : "post"}(\"${endpoint}\"`);
      expect(start, endpoint).toBeGreaterThanOrEqual(0);
      expect(source.slice(start, start + 350)).toContain("requireLiveHttpAdmin(req)");
    }
    const logoutStart = source.indexOf('app.post("/api/logout"');
    expect(source.slice(logoutStart, logoutStart + 600)).toContain("resolveLiveUserPrincipal(token)");
    expect(source.slice(logoutStart, logoutStart + 600)).toContain("await revokeSession(token)");
    const uploadStart = source.indexOf('app.post("/api/upload-image"');
    expect(source.slice(uploadStart, uploadStart + 400)).toContain("requireLiveHttpPrincipal(req)");
  });
});
