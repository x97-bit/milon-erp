import type { NextFunction, Request, Response } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ logAuditEvent: vi.fn(async (_event: Record<string, unknown>) => undefined) }));
vi.mock("../auth", () => ({ logAuditEvent: mocks.logAuditEvent }));
vi.mock("./auth", () => ({ logAuditEvent: mocks.logAuditEvent }));
import { getBlockedIPs, securityMiddleware, unblockIP } from "./middleware/security";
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

let ipCounter = 0;
function send(query: Record<string, unknown>, options: { user?: string; store?: string; path?: string } = {}) {
  ipCounter += 1;
  const ip = `198.51.100.${(ipCounter % 250) + 1}`;
  const path = options.path ?? "/api/trpc/existingStock.manualFlags";
  const req = {
    path,
    originalUrl: path,
    url: path,
    method: "GET",
    query,
    body: undefined,
    headers: { "cf-connecting-ip": ip, "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Edg/158.0.0.0" },
    socket: { remoteAddress: ip },
  } as unknown as Request;
  if (options.user) setRequestPrincipal(req, { userId: options.user, storeId: options.store ?? "store-1" });
  const res = fakeResponse();
  const next = vi.fn() as unknown as NextFunction;
  securityMiddleware(req, res as unknown as Response, next);
  return { res, passed: (next as unknown as ReturnType<typeof vi.fn>).mock.calls.length === 1 };
}

// The exact production false positive (2026-11-26/27): a normal inventory page
// asked for the manual flags of 28 nanoid inventory ids; one id contained "--".
const PRODUCTION_IDS = [
  "dS-NUG1MDM4izckGDb8ng", "XF8a6rjdHU6rmSSjmkaB2", "R0zeVwrw7SHsKGGQbcvqE", "IljxqvPqgQYVHyjdnVeH4",
  "Zg2JimAfChRfFzAiFna7c", "i3FuYdGBXDAAFsBdGRi81", "42iHun5e5O9xrE3z5KWhV", "LdVQtJApftFbCbGtkNxG3",
  "bNcMSBtL6Q3GJ4XEewdio", "CVWgoSgpyfb4Yr5Gk3vvq", "GSsSuHIoRY5T40bXXaEo4", "ur79bAqg1TeQKa8oJE9F1",
  "X9iKBF6YihgfWE0MF0oUt", "WWune21ZoyX-DTrIVJMlo", "MvisafZA6sHhiXA8LIKKu", "iyCXdkbztvRch1twjW8uW",
  "OAh1fH400pnXYs9SZpt-O", "MwBiA0RVRWfM_F6BET9DT", "zYIjVe__q31XZjUnH4CZT", "36WNy3NuC0AjabTVVcHwE",
  "MVpRm0r4mCAtvwdb5VLRc", "A74kp7AgoamzxA5MltN3E", "k5HNhyb2--TMD6AJsljYk", "fstyhOT3QZEOEF2im3WE4",
  "CIIGK1ObfSD7nTgoguUoY", "8vTYuJfZ0Vns9HKRxxASG", "IRLLjiXgbQ4397FHeube2", "rXGfsBjg6L2eer5YqmikY",
];
const trpcInput = (json: unknown) => ({ input: JSON.stringify({ json }) });

describe("security filter accuracy (no false positives on ids, no stateful misses)", () => {
  beforeEach(() => {
    mocks.logAuditEvent.mockClear();
    for (const entry of getBlockedIPs()) unblockIP(entry.ip);
  });

  it("lets the exact production inventory page request through (nanoid containing --)", () => {
    // Express parses ?input= into a string; the scanner sees the raw JSON text.
    const result = send(trpcInput({ inventoryIds: PRODUCTION_IDS }), { user: "store-admin", store: "store-lamsa" });
    expect(result.res.statusCode).toBe(200);
    expect(result.passed).toBe(true);
    expect(mocks.logAuditEvent).not.toHaveBeenCalled();
  });

  it("does not flag ids, notes or labels that merely contain --, # or */", () => {
    const harmless = [
      "k5HNhyb2--TMD6AJsljYk",
      "a--b--c",
      "فاتورة #125",
      "Order #12 -- paid",
      "IMEI 3567--8901",
      "ملاحظة: الشاشة مكسورة -- تبديل",
      "C# course",
      'شاشة 6.7" #2',
      'iPhone 15 Pro Max 6.7"',
    ];
    for (const value of harmless) {
      const result = send(trpcInput({ search: value }), { path: "/api/trpc/inventory.search" });
      expect(result.passed, value).toBe(true);
    }
  });

  it("still blocks real SQL injection payloads, including quote-based comment terminators", () => {
    const attacks = [
      "1' OR '1'='1' --",
      "admin'--",
      "admin' #",
      "x' OR 1=1 #",
      "1 OR 1=1",
      "' UNION SELECT password FROM users --",
      "1; DROP TABLE users",
      "1 AND SLEEP(5)",
      "1/**/UNION/**/SELECT/**/1",
      "') OR ('a'='a",
      "\" OR \"\"=\"",
      "1' AND BENCHMARK(1000000,MD5(1))",
    ];
    for (const value of attacks) {
      const result = send(trpcInput({ search: value }), { path: "/api/trpc/inventory.search" });
      expect(result.passed, value).toBe(false);
      expect(result.res.statusCode, value).toBe(400);
    }
  });

  it("gives the same verdict every time for the same payload (no global-regex lastIndex state)", () => {
    // /pattern/g with .test() keeps lastIndex between calls, so every second
    // identical attack slipped through. Each attempt must be blocked.
    const payloads = ["<iframe src=x>", "javascript:alert(1)", "../../etc/passwd", "<script>alert(1)</script>"];
    for (const payload of payloads) {
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const result = send(trpcInput({ search: payload }), { path: "/api/trpc/inventory.search" });
        expect(result.passed, `${payload} attempt ${attempt + 1}`).toBe(false);
      }
    }
  });

  it("records the signed-in user and store on security_blocked events instead of a visitor", () => {
    const result = send(trpcInput({ search: "' UNION SELECT 1 --" }), {
      user: "user-ali",
      store: "store-lamsa",
      path: "/api/trpc/inventory.search",
    });
    expect(result.passed).toBe(false);
    expect(mocks.logAuditEvent).toHaveBeenCalledTimes(1);
    const event = mocks.logAuditEvent.mock.calls[0][0] as Record<string, any>;
    expect(event.action).toBe("security_blocked");
    expect(event.userId).toBe("user-ali");
    expect(event.storeId).toBe("store-lamsa");
    expect(event.details).toMatchObject({ threat: "sql_injection", signedIn: true });
  });

  it("keeps anonymous security_blocked events anonymous", () => {
    const result = send(trpcInput({ search: "' UNION SELECT 1 --" }), { path: "/api/trpc/public.search" });
    expect(result.passed).toBe(false);
    const event = mocks.logAuditEvent.mock.calls[0][0] as Record<string, any>;
    expect(event.userId).toBeUndefined();
    expect(event.storeId).toBeUndefined();
    expect(event.details).toMatchObject({ signedIn: false });
  });
});
