import type { NextFunction, Request, Response } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ logAuditEvent: vi.fn(async () => undefined) }));
vi.mock("../auth", () => ({ logAuditEvent: mocks.logAuditEvent }));
vi.mock("./auth", () => ({ logAuditEvent: mocks.logAuditEvent }));

import { blockIP, getBlockedIPs, securityMiddleware, unblockIP } from "./middleware/security";
import { setRequestPrincipal } from "./middleware/requestPrincipal";

function fakeResponse() {
  const res = {
    statusCode: 200,
    body: undefined as unknown,
    headers: {} as Record<string, string>,
    setHeader(name: string, value: string) {
      res.headers[name.toLowerCase()] = value;
      return res;
    },
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(payload: unknown) {
      res.body = payload;
      return res;
    },
  };
  return res;
}

function send(path: string, ip: string, options: { user?: string; query?: Record<string, string> } = {}) {
  const req = {
    path: path.split("?")[0],
    originalUrl: path,
    url: path,
    method: "GET",
    query: options.query ?? {},
    body: undefined,
    headers: { "cf-connecting-ip": ip, "user-agent": "Mozilla/5.0" },
    socket: { remoteAddress: ip },
  } as unknown as Request;
  if (options.user) setRequestPrincipal(req, { userId: options.user, storeId: "store-1" });
  const res = fakeResponse();
  const next = vi.fn() as unknown as NextFunction;
  securityMiddleware(req, res as unknown as Response, next);
  return { res, passed: (next as unknown as ReturnType<typeof vi.fn>).mock.calls.length === 1 };
}

describe("IP block scope behind shared shop and carrier IPs", () => {
  beforeEach(() => {
    for (const entry of getBlockedIPs()) unblockIP(entry.ip);
  });

  it("an automatic block stops anonymous API calls but not signed-in staff or the app shell", () => {
    const ip = "203.0.113.50";
    blockIP(ip, "DDoS pattern detected", 60_000);

    const anonymous = send("/api/trpc/sales.list", ip);
    expect(anonymous.passed).toBe(false);
    expect(anonymous.res.statusCode).toBe(403);
    // tRPC-readable envelope, never the plain body that broke every page.
    expect(anonymous.res.body).toMatchObject({ error: { json: { code: -32003, data: { code: "FORBIDDEN", httpStatus: 403 } } } });

    expect(send("/api/trpc/sales.list", ip, { user: "cashier" }).passed).toBe(true);
    expect(send("/login", ip).passed).toBe(true);
    expect(send("/assets/index-abc.js", ip).passed).toBe(true);
  });

  it("a manual admin block applies to every request from the IP", () => {
    const ip = "203.0.113.51";
    blockIP(ip, "Manual block by admin", 60_000, { manual: true });
    expect(send("/api/trpc/sales.list", ip, { user: "cashier" }).passed).toBe(false);
    expect(send("/login", ip).passed).toBe(false);
    expect(send("/api/trpc/users.login", ip).passed).toBe(false);
    expect(getBlockedIPs().find((entry) => entry.ip === ip)?.manual).toBe(true);
  });

  it("staff on an automatically blocked IP can still sign in; other anonymous calls stay blocked", () => {
    const ip = "203.0.113.54";
    blockIP(ip, "DDoS pattern detected", 60_000);
    expect(send("/api/trpc/users.login", ip).passed).toBe(true);
    expect(send("/api/trpc/agent.login", ip).passed).toBe(true);
    // A batched path cannot smuggle other procedures past the block.
    expect(send("/api/trpc/users.login,sales.list", ip).passed).toBe(false);
    expect(send("/api/trpc/users.register", ip).passed).toBe(false);
  });

  it("a signed-in user sending attack payloads is blocked alone, not their coworkers on the same IP", () => {
    const ip = "203.0.113.52";
    const attack = { q: "1' OR '1'='1' --" };
    for (let index = 0; index < 50; index += 1) {
      const result = send("/api/trpc/inventory.search", ip, { user: "intruder", query: attack });
      expect(result.passed).toBe(false);
      expect(result.res.statusCode).toBe(400);
    }
    // The offending account is now blocked even for clean requests...
    const blocked = send("/api/trpc/sales.list", ip, { user: "intruder" });
    expect(blocked.passed).toBe(false);
    expect(blocked.res.statusCode).toBe(403);
    // ...while a coworker and anonymous visitors on that IP are unaffected.
    expect(send("/api/trpc/sales.list", ip, { user: "owner" }).passed).toBe(true);
    expect(send("/api/health", ip).passed).toBe(true);
    expect(getBlockedIPs().some((entry) => entry.ip === ip)).toBe(false);
  });

  it("anonymous attack payloads still block the IP for anonymous API traffic", () => {
    const ip = "203.0.113.53";
    const attack = { q: "<script>alert(1)</script>" };
    for (let index = 0; index < 50; index += 1) send("/api/trpc/public.search", ip, { query: attack });
    expect(getBlockedIPs().some((entry) => entry.ip === ip)).toBe(true);
    expect(send("/api/health", ip).passed).toBe(false);
  });
});
