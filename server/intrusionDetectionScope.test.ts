import type { NextFunction, Request, Response } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  blockIP: vi.fn(),
  logAuditEvent: vi.fn(async () => undefined),
}));

vi.mock("./middleware/security", () => ({ blockIP: mocks.blockIP }));
vi.mock("./auth", () => ({ logAuditEvent: mocks.logAuditEvent }));

import { intrusionDetectionMiddleware, isMonitoredRequest } from "./middleware/intrusionDetection";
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
    end(_chunk?: unknown) {
      return res;
    },
  };
  return res;
}

function send(path: string, ip: string, signedInUser?: string) {
  const req = { path, originalUrl: path, url: path, headers: { "cf-connecting-ip": ip }, socket: { remoteAddress: ip } } as unknown as Request;
  if (signedInUser) setRequestPrincipal(req, { userId: signedInUser, storeId: "store-1" });
  const res = fakeResponse();
  const next = vi.fn() as unknown as NextFunction;
  intrusionDetectionMiddleware(req, res as unknown as Response, next);
  return { res, nextCalled: (next as unknown as ReturnType<typeof vi.fn>).mock.calls.length === 1 };
}

describe("intrusion detection scope", () => {
  beforeEach(() => {
    mocks.blockIP.mockClear();
  });

  it("monitors API traffic only", () => {
    expect(isMonitoredRequest("/api")).toBe(true);
    expect(isMonitoredRequest("/api/trpc/sales.list")).toBe(true);
    expect(isMonitoredRequest("/api/upload")).toBe(true);
    expect(isMonitoredRequest("/assets/index-abc123.js")).toBe(false);
    expect(isMonitoredRequest("/manus-storage/milon-octopus-mark_d3974022.png")).toBe(false);
    expect(isMonitoredRequest("/dashboard")).toBe(false);
    expect(isMonitoredRequest("/")).toBe(false);
    expect(isMonitoredRequest("/apiary")).toBe(false);
  });

  it("lets a cold-cache burst of page files through without blocking the shop's IP", () => {
    const ip = "198.51.100.10";
    // One cold page open is 20+ chunks; several staff behind one IP multiply that.
    for (let index = 0; index < 400; index += 1) {
      const path = index % 3 === 0 ? `/manus-storage/icon-${index}.png` : `/assets/chunk-${index}.js`;
      const { res, nextCalled } = send(path, ip);
      expect(nextCalled).toBe(true);
      expect(res.statusCode).toBe(200);
    }
    expect(mocks.blockIP).not.toHaveBeenCalled();
    // The API still answers normally for that IP afterwards.
    const { nextCalled } = send("/api/trpc/auth.me", ip);
    expect(nextCalled).toBe(true);
    expect(mocks.blockIP).not.toHaveBeenCalled();
  });

  it("still blocks a genuine API flood", () => {
    const ip = "203.0.113.77";
    let blockedAt = -1;
    for (let index = 0; index < 120; index += 1) {
      const { res, nextCalled } = send("/api/trpc/sales.list", ip);
      if (!nextCalled) {
        blockedAt = index;
        expect(res.statusCode).toBe(429);
        // tRPC-readable envelope, not a plain { error } body the client cannot parse.
        expect(res.body).toMatchObject({
          error: { json: { code: -32029, message: "تم حظر الوصول بسبب نشاط غير طبيعي", data: { code: "TOO_MANY_REQUESTS", httpStatus: 429 } } },
        });
        expect(res.headers["retry-after"]).toBe(String(2 * 60 * 60));
        break;
      }
    }
    expect(blockedAt).toBe(99);
    expect(mocks.blockIP).toHaveBeenCalledWith(ip, "DDoS pattern detected", 2 * 60 * 60 * 1000);
  });
  it("never IP-blocks signed-in staff who share one shop or carrier IP", () => {
    const ip = "198.51.100.200";
    // Eight staff members behind one public IP, 40 API calls each within 10s:
    // 320 requests from one IP, but at most 40 per signed-in user.
    for (let round = 0; round < 40; round += 1) {
      for (let staff = 0; staff < 8; staff += 1) {
        const { nextCalled } = send("/api/trpc/sales.list", ip, `staff-${staff}`);
        expect(nextCalled).toBe(true);
      }
    }
    expect(mocks.blockIP).not.toHaveBeenCalled();
    // Anonymous traffic from that IP is still counted on its own.
    expect(send("/api/trpc/auth.me", ip).nextCalled).toBe(true);
  });

  it("does not IP-block a single signed-in user either; the per-user API budget caps them", () => {
    const ip = "198.51.100.201";
    for (let index = 0; index < 150; index += 1) {
      expect(send("/api/trpc/sales.list", ip, "busy-owner").nextCalled).toBe(true);
    }
    expect(mocks.blockIP).not.toHaveBeenCalled();
  });

  it("blocks a flooding anonymous IP but still lets a staff member on it reach sign-in", () => {
    const ip = "198.51.100.202";
    let blockedAt = -1;
    for (let index = 0; index < 120; index += 1) {
      const { nextCalled } = send("/api/trpc/public.search", ip);
      if (!nextCalled) {
        blockedAt = index;
        break;
      }
    }
    expect(blockedAt).toBeGreaterThan(0);
    expect(mocks.blockIP).toHaveBeenCalled();
    expect(send("/api/trpc/users.login", ip).nextCalled).toBe(true);
  });
});
