import fs from "node:fs";
import http from "node:http";
import { retireStoreAdminPage } from "./staffAdminUrlRetirement";
import express from "express";
import { afterAll, beforeAll, expect, it } from "vitest";

// Exercise the actual registration in index.ts, without importing the business server or any DB.
const source = fs.readFileSync(new URL("./index.ts", import.meta.url), "utf8");
let server: http.Server;
let base: string;
beforeAll(async () => {
  const registration = "retireStoreAdminPage(app);";
  expect(source.split(registration)).toHaveLength(2);
  expect(source.indexOf(registration)).toBeLessThan(source.indexOf("if (isDev) {"));
  expect(source.indexOf(registration)).toBeLessThan(source.indexOf("app.use(csrfProtection)"));
  const app = express();
  retireStoreAdminPage(app);
  app.all("*", (_req, res) => res.status(200).send("separate destination"));
  server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("No isolated listener");
  base = `http://127.0.0.1:${addr.port}`;
});
afterAll(async () => { if (server) { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); } });
it.each(["/admin", "/admin/", "/admin?old=1", "/ADMIN", "/admin///"])('removes %s without a Location, meta refresh or SPA fallback', async path => {
  for (const method of ["GET", "HEAD", "POST"]) {
    const response = await fetch(base + path, { method, redirect: "manual", signal: AbortSignal.timeout(4000) });
    expect(response.status).toBe(404);
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("x-robots-tag")).toBe("noindex");
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await response.text();
    if (method === "HEAD") expect(body).toBe("");
    else expect(body).toBe("الصفحة غير موجودة | Page not found");
  }
});
it.each(["/hr", "/admin/audit-log", "/super-admin", "/super-admin/management", "/api/health", "/admin-example"])('does not intercept separate destination %s', async path => {
  const response = await fetch(base + path, { redirect: "manual", signal: AbortSignal.timeout(4000) });
  expect(response.status).toBe(200);
  expect(await response.text()).toBe("separate destination");
});
