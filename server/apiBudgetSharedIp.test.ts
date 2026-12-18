/**
 * Regression test for "Unable to transform response from server" on every page.
 *
 * Production returned a plain `{ error }` 429 from the API-wide per-IP limiter
 * once 100 requests/minute came from one IP — easily reached by a few staff
 * sharing a shop connection, or customers sharing a mobile-carrier NAT
 * address. The tRPC client cannot read that body and threw the English
 * transform error on every query. This suite runs the real middleware chain
 * over HTTP and decodes responses with the real tRPC client.
 */
import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import cookieParser from "cookie-parser";
import jwt from "jsonwebtoken";
import superjson from "superjson";
import { initTRPC } from "@trpc/server";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { createTRPCClient, httpLink, TRPCClientError } from "@trpc/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createRequestPrincipalMiddleware } from "./middleware/requestPrincipal";
import { API_BUDGET_MESSAGE, createApiBudgetLimiter, createSignedInIpCeiling } from "./middleware/apiBudget";

const SECRET = "test-only-signing-secret";
const SIGNED_IN = 12;
const ANONYMOUS = 5;
const IP_CEILING = 30;

function verify(req: express.Request) {
  const token = req.cookies?.milon_session;
  if (!token) return null;
  try {
    return jwt.verify(token, SECRET) as { userId: string; storeId: string };
  } catch {
    return null;
  }
}

function sessionCookie(userId: string, secret = SECRET) {
  return `milon_session=${jwt.sign({ userId, storeId: "store-1" }, secret)}`;
}

const t = initTRPC.create({ transformer: superjson });
const router = t.router({ ping: t.procedure.query(() => ({ ok: true })) });
type TestRouter = typeof router;

let server: http.Server;
let base = "";

beforeAll(async () => {
  const app = express();
  app.use(cookieParser());
  app.use("/api", createRequestPrincipalMiddleware(verify));
  app.use("/api", createApiBudgetLimiter({ windowMs: 60_000, signedIn: SIGNED_IN, anonymous: ANONYMOUS }));
  app.use("/api", createSignedInIpCeiling({ windowMs: 60_000, limit: IP_CEILING }));
  app.use("/api/trpc", createExpressMiddleware({ router }));
  app.get("/api/health", (_req, res) => res.json({ status: "ok" }));
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

function get(path: string, ip: string, cookie?: string) {
  return fetch(base + path, { headers: { "cf-connecting-ip": ip, ...(cookie ? { cookie } : {}) } });
}

function client(ip: string, cookie?: string) {
  return createTRPCClient<TestRouter>({
    links: [
      httpLink({
        url: `${base}/api/trpc`,
        transformer: superjson,
        fetch: (url, options) =>
          fetch(url, { ...options, headers: { ...(options?.headers as Record<string, string>), "cf-connecting-ip": ip, ...(cookie ? { cookie } : {}) } }),
      }),
    ],
  });
}

describe("API budget behind a shared IP", () => {
  it("counts each signed-in user separately, so shop staff on one IP do not exhaust each other", async () => {
    const ip = "198.51.100.10";
    // Three staff members, each using most of their own budget: 27 requests from one IP,
    // far more than any one budget, still under the whole-IP ceiling.
    for (const user of ["owner", "cashier", "storekeeper"]) {
      for (let index = 0; index < SIGNED_IN - 3; index += 1) {
        const response = await get("/api/trpc/ping", ip, sessionCookie(user));
        expect(response.status).toBe(200);
      }
    }
    // Anonymous visitors on that IP still have their whole own budget.
    expect((await get("/api/health", ip)).status).toBe(200);
  });

  it("is not fooled by a forged session token", async () => {
    const ip = "198.51.100.11";
    for (let index = 0; index < ANONYMOUS; index += 1) {
      expect((await get("/api/health", ip, sessionCookie(`forged-${index}`, "wrong-secret"))).status).toBe(200);
    }
    // Forged tokens count as anonymous traffic for this IP.
    expect((await get("/api/health", ip, sessionCookie("forged-x", "wrong-secret"))).status).toBe(429);
  });

  it("still limits one signed-in user and one anonymous IP", async () => {
    const ip = "198.51.100.12";
    for (let index = 0; index < SIGNED_IN; index += 1) {
      expect((await get("/api/trpc/ping", ip, sessionCookie("busy"))).status).toBe(200);
    }
    expect((await get("/api/trpc/ping", ip, sessionCookie("busy"))).status).toBe(429);

    const anonIp = "198.51.100.13";
    for (let index = 0; index < ANONYMOUS; index += 1) {
      expect((await get("/api/health", anonIp)).status).toBe(200);
    }
    const limited = await get("/api/health", anonIp);
    expect(limited.status).toBe(429);
    // Non-tRPC callers keep the previous plain JSON body.
    expect(await limited.json()).toEqual({ error: "تم تجاوز الحد المسموح من الطلبات. حاول لاحقاً" });
  });

  it("answers a limited tRPC call with an envelope the real tRPC client can read", async () => {
    const ip = "198.51.100.14";
    const cookie = sessionCookie("reader");
    const api = client(ip, cookie);
    for (let index = 0; index < SIGNED_IN; index += 1) {
      await expect(api.ping.query()).resolves.toEqual({ ok: true });
    }
    const error = await api.ping.query().then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(TRPCClientError);
    const trpcError = error as TRPCClientError<TestRouter>;
    expect(trpcError.message).toBe(API_BUDGET_MESSAGE);
    expect(trpcError.message).not.toContain("Unable to transform response from server");
    expect(trpcError.data?.code).toBe("TOO_MANY_REQUESTS");
    expect(trpcError.data?.httpStatus).toBe(429);

    const raw = await get("/api/trpc/ping", ip, cookie);
    expect(raw.status).toBe(429);
    expect(Number(raw.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  it("caps one IP that rotates many accounts with a generous whole-IP ceiling", async () => {
    const ip = "198.51.100.15";
    for (let index = 0; index < IP_CEILING; index += 1) {
      expect((await get("/api/trpc/ping", ip, sessionCookie(`account-${index}`))).status).toBe(200);
    }
    expect((await get("/api/trpc/ping", ip, sessionCookie("account-next"))).status).toBe(429);
    // Anonymous visitors on that IP are on their own budget.
    expect((await get("/api/health", ip)).status).toBe(200);
  });

  it("keeps sign-in reachable after a neighbour exhausted the shared IP's anonymous budget", async () => {
    const ip = "198.51.100.16";
    for (let index = 0; index < ANONYMOUS; index += 1) {
      expect((await get("/api/health", ip)).status).toBe(200);
    }
    expect((await get("/api/health", ip)).status).toBe(429);
    // Sign-in is not counted here (it has its own brute-force limiter)...
    const signIn = await fetch(`${base}/api/trpc/users.login`, { method: "POST", headers: { "cf-connecting-ip": ip, "content-type": "application/json" }, body: "{}" });
    expect(signIn.status).not.toBe(429);
    // ...but a batched path cannot ride on that exemption.
    expect((await get("/api/trpc/users.login,ping?batch=1", ip)).status).toBe(429);
  });
});
