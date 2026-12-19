import { afterAll, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { writeFileSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import express from "express";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { createServer } from "vite";
import * as schema from "../drizzle/schema";
import { eq } from "drizzle-orm";

const holder = vi.hoisted(() => ({ database: null as any, pool: null as any, values: new Map<string, any>() }));
vi.mock("./db", async () => ({
  db: new Proxy({}, { get(_target, key) { const value = holder.database?.[key]; return typeof value === "function" ? value.bind(holder.database) : value; } }),
  schema: await import("../drizzle/schema"),
  queryCache: { get: async (k: string) => holder.values.get(k) ?? null, getDurable: async (k: string) => holder.values.get(k) ?? null,
    set: async (k: string, v: any) => holder.values.set(k, v), setDurable: async (k: string, v: any) => holder.values.set(k, v), invalidate: async () => {} },
  CACHE_TTL: { SUBSCRIPTION: 1000 }, metricsCollector: {},
}));
import { generateToken, verifyToken, credentialVersion } from "./auth";
import { router } from "./trpc";
import { platformDelegationRouter } from "./platformDelegationRouter";
const run = process.env.RUN_B5_PREVIEW === "1" ? describe : describe.skip;
const R = resolve("..");
const root = resolve(R, "preview/b5");
let server: any, vite: any;
run("B5 synthetic actual-portal headless acceptance", () => {
  afterAll(async () => { await vite?.close(); await new Promise<void>(r => server ? server.close(() => r()) : r()); await holder.pool?.end(); });
  it("renders desktop/phone confirmation and uses actual HTTP scoped mutations and next-read revocation", async () => {
    if (process.env.DATABASE_URL || process.env.REDIS_URL) throw Error("External environment forbidden");
    const socketPath = resolve(R, "mysql/m.sock");
    holder.pool = mysql.createPool({ socketPath, user: "root", database: "xm_b5_lab", connectionLimit: 4, timezone: "Z" });
    const [[guard]]: any = await holder.pool.query("SELECT @@skip_networking isolated, DATABASE() name, @@socket socket");
    expect(guard).toMatchObject({ isolated: 1, name: "xm_b5_lab", socket: socketPath });
    holder.database = drizzle(holder.pool, { schema, mode: "default" });
    process.env.JWT_SECRET = "b5-synthetic-only-no-production-secret-2026";
    process.env.PLATFORM_OWNER_ACCESS_ENABLED = "1"; process.env.PLATFORM_DELEGATION_ENABLED = "1";
    process.env.PLATFORM_ACCOUNT_GUARDS_ENABLED = "1"; process.env.PLATFORM_OWNER_OPEN_ID = "b5-synthetic-pinned-owner";
    process.env.PLATFORM_OWNER_OPEN_ID_SHA256 = createHash("sha256").update(process.env.PLATFORM_OWNER_OPEN_ID).digest("hex");
    delete process.env.MILON_RENEWAL_REQUESTS;
    await holder.database.update(schema.users).set({ isActive: true }).where(eq(schema.users.openId, "delegate"));
    // Reusable synthetic preview fixtures ONLY inside explicitly verified xm_b5_lab.
    for (const table of [schema.platformSubscriptionProposals, schema.platformDelegationAudit, schema.platformDelegationGrants, schema.supportReplies]) await holder.database.delete(table);
    const app = express();
    const api = router({ platformDelegation: platformDelegationRouter });
    app.use("/api/trpc", createExpressMiddleware({ router: api, createContext: ({ req, res }) => {
      const m = /(?:^|;\s*)milon_session=([^;]+)/.exec(req.headers.cookie || "");
      return { req, res, user: m ? verifyToken(decodeURIComponent(m[1])) : null };
    } }));
    mkdirSync(root, { recursive: true });
    writeFileSync(resolve(root, "index.html"), '<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>B5 Synthetic acceptance</title><body><div id="root"></div><script type="module" src="/entry.tsx"></script></body></html>\n');
    writeFileSync(resolve(root, "entry.tsx"), `import React from 'react';
import {createRoot} from 'react-dom/client';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {httpBatchLink} from '@trpc/client'; import superjson from 'superjson';
import {trpc} from ${JSON.stringify(resolve("client/src/lib/trpc.ts"))};
import PlatformAccess from ${JSON.stringify(resolve("client/src/pages/PlatformAccess.tsx"))};
import ${JSON.stringify(resolve("client/src/index.css"))};
const q=new QueryClient({defaultOptions:{queries:{retry:false,staleTime:0,gcTime:0}}});
const c=trpc.createClient({links:[httpBatchLink({url:'/api/trpc',transformer:superjson})]});
createRoot(document.getElementById('root')!).render(<trpc.Provider client={c} queryClient={q}><QueryClientProvider client={q}><div style={{background:'#fff3cd',padding:12,textAlign:'center'}}>مختبر اصطناعي فقط · لا حسابات حقيقية · خدمات tRPC وقاعدة MySQL معزولة</div><PlatformAccess/></QueryClientProvider></trpc.Provider>);\n`);
    const tailwind = (await import("@tailwindcss/vite")).default;
    vite = await createServer({ configFile: false, root, plugins: [tailwind()], server: { middlewareMode: true, fs: { allow: [R, resolve("node_modules"), "/home/ubuntu/x-milon-release-32-20261202/frozen-deps"] } },
      resolve: { alias: { "@": resolve("client/src"), "@shared": resolve("shared") }, dedupe: ["react", "react-dom"], }, optimizeDeps: { include: ["react", "react-dom/client", "@tanstack/react-query", "@trpc/client", "superjson"] }, esbuild: { jsx: "automatic" } });
    app.use(vite.middlewares);
    server = await new Promise<any>(r => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
    const port = server.address().port;
    const token = (id: string) => generateToken({ userId: id, storeId: id === "b5-synthetic-pinned-owner" ? "store-disabled" : id === "different-account" ? "store-b" : "store-a", role: "user", name: id, credentialVersion: credentialVersion("b5-synthetic-credential"), sessionIssuedAt: Date.now() + 10 });
    const input = resolve(root, "browser-input.json");
    writeFileSync(input, JSON.stringify({ port, root, tokens: { owner: token("b5-synthetic-pinned-owner"), delegate: token("delegate"), employee: token("different-account") } }));
    // Python owns its headless browser; no shared browser session. Every route except loopback is aborted.
    const child = await new Promise<string>((r, reject) => {
      import("node:child_process").then(({ execFile }) => execFile("python3", [resolve(R, "evidence/b5-browser.py"), input], { timeout: 120000 }, (error, stdout, stderr) => error ? reject(new Error(`${error}\n${stdout}\n${stderr}`)) : r(stdout)));
    });
    console.log(child);
    const result = JSON.parse(child.trim()); expect(result.failures).toEqual([]); expect(result.httpMutation).toBe(true);
    writeFileSync(resolve(R, "evidence/b5-browser.json"), JSON.stringify(result, null, 2) + "\n");
    // Tokens are synthetic but not part of the deliverable.
    execFileSync("rm", [input]);
  }, 180000);
});
