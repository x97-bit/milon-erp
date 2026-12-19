import express from "express";
import http from "node:http";
import path from "node:path";
import os from "node:os";
import fs from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  PUBLIC_HTML_CACHE_CONTROL,
  setPublicStaticHeaders,
} from "./publicHtmlCache";

let server: http.Server, dir: string, base: string;
beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "milon-public-cache-"));
  await fs.mkdir(path.join(dir, "assets"));
  await fs.writeFile(
    path.join(dir, "index.html"),
    '<meta name="apple-mobile-web-app-status-bar-style" content="default">'
  );
  await fs.writeFile(
    path.join(dir, "assets", "app.hash.js"),
    "console.log('fixture')"
  );
  await fs.writeFile(path.join(dir, "robots.txt"), "User-agent: *");
  const app = express();
  app.use(
    "/assets",
    express.static(path.join(dir, "assets"), {
      maxAge: "365d",
      immutable: true,
      etag: true,
      fallthrough: false,
    })
  );
  app.use(
    express.static(dir, {
      maxAge: "1d",
      etag: true,
      setHeaders: setPublicStaticHeaders,
    })
  );
  app.get("*", (_req, res) => {
    res.setHeader("Cache-Control", PUBLIC_HTML_CACHE_CONTROL);
    res.send(
      '<html><meta name="apple-mobile-web-app-status-bar-style" content="default"></html>'
    );
  });
  server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as import("node:net").AddressInfo).port}`;
});
afterAll(async () => {
  if (server) {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
  if (dir) await fs.rm(dir, { recursive: true, force: true });
});
function request(route: string, headers: Record<string, string> = {}) {
  return new Promise<{
    status: number;
    headers: http.IncomingHttpHeaders;
    body: string;
  }>((resolve, reject) => {
    http
      .get(base + route, { headers }, res => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", chunk => (body += chunk));
        res.on("end", () =>
          resolve({ status: res.statusCode!, headers: res.headers, body })
        );
      })
      .on("error", reject);
  });
}
describe("public HTML refresh boundary", () => {
  it("revalidates root, cache-busting query, and direct index document instead of freezing iOS launch policy for a day", async () => {
    for (const route of ["/", "/?release=new", "/index.html"]) {
      const res = await request(route);
      expect(res.status).toBe(200);
      expect(res.headers["cache-control"]).toBe(PUBLIC_HTML_CACHE_CONTROL);
      expect(res.body).toContain('content="default"');
    }
  });
  it("keeps cheap ETag304 validation instead of disabling all caches", async () => {
    const first = await request("/");
    expect(first.headers.etag).toBeTruthy();
    const second = await request("/", { "If-None-Match": first.headers.etag! });
    expect(second.status).toBe(304);
    expect(second.body).toBe("");
    expect(second.headers["cache-control"]).toBe(PUBLIC_HTML_CACHE_CONTROL);
  });
  it("keeps SPA HTML launches revalidated", async () => {
    const res = await request("/login");
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe(PUBLIC_HTML_CACHE_CONTROL);
  });
  it("preserves one-year immutable chunks and one-day ordinary public files", async () => {
    expect(
      (await request("/assets/app.hash.js")).headers["cache-control"]
    ).toBe("public, max-age=31536000, immutable");
    expect((await request("/robots.txt")).headers["cache-control"]).toBe(
      "public, max-age=86400"
    );
  });
});
