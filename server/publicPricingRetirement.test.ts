import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import express from "express";
import type { Server } from "node:http";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";
import { createSystemMonitoringHandler } from "./systemMonitoring";
import { initialHtml } from "./initialHtml";
import {
  isRetiredPublicPricingPath,
  RETIRED_PUBLIC_PAGE_HTML,
  retirePublicPricingPage,
} from "./publicPricingRetirement";
import { PUBLIC_HTML_CACHE_CONTROL } from "./publicHtmlCache";

const originalCommit = "2dd47b5b43944d021f1d02789f69da726e98ffc8";

const SEC01_AUTH_LIMITER_CURRENT = `  // SEC-01: the verified client address (CF-Connecting-IP only from a trusted proxy peer, otherwise
  // the socket address). A request without the header is no longer skipped; an address that is only
  // a shared proxy gets its own wider bucket so unrelated users are not blocked together.
  max: (req) => (resolveClientAddress(req).attributed ? 10 : 200),
  keyGenerator: (req) => {
    const address = resolveClientAddress(req);
    return \`\${address.attributed ? "client" : "shared-proxy"}:\${address.ip}\`;
  },
  validate: { keyGeneratorIpFallback: false },
});`;
const SEC01_AUTH_LIMITER_ORIGINAL = `  keyGenerator: (req) => {
    // SECURITY: Only trust CF-Connecting-IP (set by Cloudflare, cannot be spoofed)
    // NEVER trust X-Forwarded-For as it can be forged by attackers
    // In production: CF-Connecting-IP is always present (Cloudflare sets it)
    // In dev: fall back to socket.remoteAddress (direct connection)
    const cfIp = req.headers['cf-connecting-ip'] as string;
    if (cfIp) return cfIp;
    // Dev fallback - socket.remoteAddress is the actual client in dev
    return req.socket.remoteAddress || 'unknown';
  },
  skip: (req) => {
    // In production (behind Cloudflare), skip rate limiting if CF-Connecting-IP is missing
    // This prevents all users behind the proxy from sharing one bucket
    if (process.env.NODE_ENV === 'production' && !req.headers['cf-connecting-ip']) {
      return true;
    }
    return false;
  },
});`;
const SEC01_WARRANTY_LIMITER_CURRENT = `  max: (req) => (resolveClientAddress(req).attributed ? 20 : 400),
  standardHeaders: false,
  legacyHeaders: false,
  message: { success: false, verified: false, error: "تعذر التحقق من رقم الضمان" },
  keyGenerator: req => {
    const address = resolveClientAddress(req);
    return \`\${address.attributed ? "client" : "shared-proxy"}:\${address.ip}\`;
  },
  validate: { keyGeneratorIpFallback: false },
});`;
const SEC01_WARRANTY_LIMITER_ORIGINAL = `  max: 20,
  standardHeaders: false,
  legacyHeaders: false,
  message: { success: false, verified: false, error: "تعذر التحقق من رقم الضمان" },
  keyGenerator: req => {
    const cfIp = req.headers["cf-connecting-ip"] as string;
    return cfIp || req.socket.remoteAddress || "unknown";
  },
});`;
const retiredUrls = [
  "/pricing",
  "/pricing/",
  "/pricing?utm_source=test",
  "/pricing/?x=1&y=2",
];

// Only these reviewed later changes may differ from the original pinned server.
// Match each complete replacement once; never strip arbitrary source regions.
function restoreReviewedServerChanges(source: string, original: string) {
  const replace = (current: string, baseline: string) => {
    expect(source.split(current)).toHaveLength(2);
    source = source.replace(current, baseline);
  };
  replace('import { loadInitialHtml } from "./initialHtml";\n', "");
  replace('import { createSystemMonitoringHandler } from "./systemMonitoring";\n', "");
  replace(`      if (req.path.slice(1).split(",").some(part => part.startsWith("customerDirectory."))) {
        res.setHeader("Cache-Control", "private, no-store");
        res.vary("Cookie");
        res.vary("Authorization");
      }
`, "");
  replace('path?.startsWith("customerDirectory.") ? "Customer directory operation failed" : error.message', "error.message");
  const originalMonitoring = original.match(/app\.get\("\/api\/system\/metrics", async \(req, res\) => \{[\s\S]*?\n\}\);/);
  expect(originalMonitoring).not.toBeNull();
  replace(`app.get("/api/system/metrics", createSystemMonitoringHandler({
  authorize: req => requireLiveHttpAdmin(req),
  sources: {
    cache: () => queryCache.getStats(),
    system: () => metricsCollector.getStats(),
    endpoints: getMetrics,
    memory: () => process.memoryUsage(),
    uptime: () => process.uptime(),
  },
}));`, originalMonitoring![0]);
  replace('    app.use(express.static(distPath, {\n      index: false,', '    app.use(express.static(distPath, {');
  replace(`    const renderShell = loadInitialHtml(fs.readFileSync(indexHtmlPath, "utf-8"), distPath);
    const indexHtmlTemplate = renderShell("/blog");`, '    const indexHtmlTemplate = fs.readFileSync(indexHtmlPath, "utf-8");');
  replace(`      // Default: serve index.html as-is for other routes (no SEO rewriting).
      // Only resource hints vary; the HTML shell is always revalidated.
      res.type("html").send(renderShell(req.path));`, `      // Default: serve index.html as-is for other routes
      res.sendFile(indexHtmlPath);`);
  for (const description of [
    "تعرّف على فريق Milon ورؤيتنا في تطوير أفضل نظام إدارة لشركات الموبايل",
    "مقالات ونصائح عملية لإدارة محلات الموبايل",
  ]) {
    // Two exact description-tag values each; article content is never normalized.
    expect(source.split(`${description}.`)).toHaveLength(3);
    source = source.replaceAll(`${description}.`, `${description} في العراق.`);
  }
  return source;
}

describe("public pricing page retirement", () => {
  it.each(retiredUrls)("recognizes the retired pathname %s", (url) => {
    expect(isRetiredPublicPricingPath(url)).toBe(true);
  });

  it.each(["/", "/about", "/register", "/login", "/terms", "/pricing-extra", "/api/trpc/subscription.list", "/super-admin/subscription-plans"])(
    "does not retire unrelated route %s",
    (url) => expect(isRetiredPublicPricingPath(url)).toBe(false),
  );

  it("renders a neutral RTL page without an advertised amount, offer or price link", () => {
    expect(RETIRED_PUBLIC_PAGE_HTML).toContain('<html lang="ar" dir="rtl">');
    expect(RETIRED_PUBLIC_PAGE_HTML).toContain('<meta name="robots" content="noindex, nofollow"');
    expect(RETIRED_PUBLIC_PAGE_HTML).toContain('<meta name="googlebot" content="noindex, nofollow"');
    expect(RETIRED_PUBLIC_PAGE_HTML).not.toMatch(/75,?000|300,?000|offers|priceCurrency|application\/ld\+json|\/pricing|canonical|الأسعار/);
    expect(RETIRED_PUBLIC_PAGE_HTML).toContain('<a href="/">');
  });

  it("changes only the retired public SEO branch and middleware registration in the original server", () => {
    const filename = resolve(import.meta.dirname, "index.ts");
    const current = readFileSync(filename, "utf8");
    // Exact `git show 2dd47b5b43944d021f1d02789f69da726e98ffc8:server/index.ts`;
    // bundled for ZIP deliveries without .git, never regenerated from current source.
    const original = readFileSync(resolve(import.meta.dirname,
      `fixtures/history/public-retirement-${originalCommit}/server-index.ts.txt`), "utf8");
    expect(createHash("sha256").update(original).digest("hex"))
      .toBe("00077e2caeb7adc20478204562f1ed13c7c6568a71431b15f13658d7feb0b75b");
    const branch = /      \/\/ Server-side meta injection for \/pricing page\n[\s\S]*?(?=      \/\/ Server-side meta injection for \/blog listing page)/;
    expect(original.match(branch)).not.toBeNull();
    const restored = restoreReviewedServerChanges(current, original)
      // Removed store account page: reverse only the exact 404 tombstone, never its children.
      .replace("import { retireStoreAdminPage } from \"./staffAdminUrlRetirement\";\n", "")
      .replace("retireStoreAdminPage(app);\n", "")
      .replace('import { retirePublicPricingPage } from "./publicPricingRetirement";\n', "")
      .replace('    // Retired public URLs must return a real non-indexable response, not SPA 200.\n    app.use(retirePublicPricingPage);\n', "")
      // Later authorized change: the private seller-ID prefix is blocked like the other private prefixes.
      .replace('"attendance-private/", "customer-purchase-private/"]', '"attendance-private/"]')
      // Batch 8 SEC-01 (reviewed): limiters key on the trusted-proxy client address helper. Each hunk is
      // reversed byte for byte, so every other difference from the original still fails this guard.
      .replace('import { resolveClientAddress } from "./clientAddress";\n', "")
      .replace(SEC01_AUTH_LIMITER_CURRENT, SEC01_AUTH_LIMITER_ORIGINAL)
      .replace("  windowMs: 15 * 60 * 1000, // 15 minutes\n  standardHeaders", "  windowMs: 15 * 60 * 1000, // 15 minutes\n  max: 10,\n  standardHeaders")
      .replace(SEC01_WARRANTY_LIMITER_CURRENT, SEC01_WARRANTY_LIMITER_ORIGINAL);
    expect(restored).toBe(original.replace(branch, ""));
    expect(current.indexOf("app.use(retirePublicPricingPage)")).toBeLessThan(current.indexOf('app.use("/assets"'));
    expect(current).not.toContain("الأسعار - Milon");
    // Approved privacy/security blocks cannot be removed or broadened silently.
    expect(() => restoreReviewedServerChanges(current.replace('res.vary("Authorization");', ""), original)).toThrow();
    expect(() => restoreReviewedServerChanges(current.replace('authorize: req => requireLiveHttpAdmin(req)', 'authorize: req => true'), original)).toThrow();
    expect(() => restoreReviewedServerChanges(current.replace('      index: false,', '      index: true,'), original)).toThrow();
  });
});

describe("reviewed server deltas retain isolation and fail-closed behavior", () => {
  const source = readFileSync(resolve(import.meta.dirname, "index.ts"), "utf8");

  it.each([
    ["/customerDirectory.list", true],
    ["/sales.list,customerDirectory.search", true],
    ["/sales.list", false],
    ["/customerDirectoryExtra.list", false],
  ] as const)("preserves the request principal and applies private cache headers only to %s", (path, privateResponse) => {
    const context = source.match(/createContext: \(\{ req, res \}\) => \{([\s\S]*?)\n    \},\n    onError/);
    expect(context).not.toBeNull();
    const principal = { userId: 13, storeId: 7 };
    const req = { path };
    const res = { setHeader: vi.fn(), vary: vi.fn() };
    const extractAuthFromRequest = vi.fn(() => principal);
    const result = runInNewContext(`(function () { ${context![1]} })()`, {
      req, res, extractAuthFromRequest, AUTH_STATE_HEADER: "auth-state", AUTH_STATE_ANONYMOUS: "anonymous",
    }, { timeout: 1000 });
    expect(result).toEqual({ req, res, user: principal });
    expect(extractAuthFromRequest.mock.calls).toEqual([[req]]);
    expect(res.setHeader.mock.calls).toEqual(privateResponse ? [["Cache-Control", "private, no-store"]] : []);
    expect(res.vary.mock.calls).toEqual(privateResponse ? [["Cookie"], ["Authorization"]] : []);
  });

  it("redacts directory internal errors in both server logs and client errors without changing other server logs", () => {
    const onError = source.match(/onError\(\{ error, path \}\) \{([\s\S]*?)\n    \},\n    responseMeta/);
    expect(onError).not.toBeNull();
    for (const path of ["customerDirectory.search", "sales.list"]) {
      const error = { code: "INTERNAL_SERVER_ERROR", message: "synthetic sensitive query", stack: "synthetic stack" };
      const log = vi.fn();
      runInNewContext(`(function () { ${onError![1]} })()`, { error, path, console: { error: log } }, { timeout: 1000 });
      expect(error.stack).toBe("");
      expect(error.message).toBe("حدث خطأ داخلي في الخادم");
      expect(log.mock.calls).toEqual([[`[tRPC Internal Error] path=${path}`,
        path.startsWith("customerDirectory.") ? "Customer directory operation failed" : "synthetic sensitive query"]]);
    }
  });

  it.each(["denied", "allowed", "auth-error", "source-error"])("keeps monitoring admin-gated, uncached and redacted for %s", async mode => {
    const data = { cache: vi.fn(() => ({ hits: 9 })), system: vi.fn(() => ({ totalRequests: 21 })),
      endpoints: vi.fn(() => ({})), memory: vi.fn(() => ({ rss: 33 })), uptime: vi.fn(() => 17), now: () => 1234 };
    const authorize = vi.fn(async () => {
      if (mode === "auth-error") throw new Error("synthetic private authorization failure");
      return mode === "denied" ? null : { role: "admin" };
    });
    if (mode === "source-error") data.cache.mockImplementation(() => { throw new Error("synthetic private source failure"); });
    const res = { statusCode: 200, headers: {} as Record<string, string>, body: undefined as unknown,
      setHeader(key: string, value: string) { this.headers[key] = value; },
      status(code: number) { this.statusCode = code; return this; },
      json(body: unknown) { this.body = body; return this; } };
    const req = {} as express.Request;
    await createSystemMonitoringHandler({ authorize, sources: data })(req, res as unknown as express.Response, () => {});
    expect(authorize.mock.calls).toEqual([[req]]);
    expect(res.headers).toEqual({ "Cache-Control": "no-store" });
    expect(res.statusCode).toBe(mode === "denied" ? 404 : mode === "allowed" ? 200 : 503);
    if (mode === "allowed") {
      expect(res.body).toEqual({ cache: { hits: 9 }, system: { totalRequests: 21 }, endpoints: {}, memory: { rss: 33 }, uptime: 17,
        reading: { collectedAt: 1234, endpointSample: { kind: "last-completed-requests", maxPerEndpoint: 100,
          maxEndpointSeries: 250, inactiveSeriesTtlMs: 3600000, periodCountsAvailable: false } } });
      for (const read of [data.cache, data.system, data.endpoints, data.memory, data.uptime]) expect(read).toHaveBeenCalledTimes(1);
    } else {
      expect(res.body).toEqual({ error: mode === "denied" ? "Not found" : "Monitoring reading unavailable" });
      if (mode !== "source-error") for (const read of [data.cache, data.system, data.endpoints, data.memory, data.uptime]) expect(read).not.toHaveBeenCalled();
    }
    expect(res.body).not.toHaveProperty("sessions");
    expect(res.body).not.toHaveProperty("blockedIPs");
    expect(JSON.stringify(res.body)).not.toContain("synthetic private");
  });

  it.each(["/", "/login", "/dashboard", "/pricing-extra"])("renders the actual SPA fallback with unchanged SEO and route-specific resource hints for %s", path => {
    const html = readFileSync(resolve(import.meta.dirname, "../client/index.html"), "utf8");
    const renderShell = initialHtml(html, '"assets/Login-current.js","assets/Landing-current.js","assets/Inventory-old.js"');
    const start = source.indexOf('      res.setHeader("Cache-Control", PUBLIC_HTML_CACHE_CONTROL);');
    const end = source.indexOf("\n    });", start);
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    const res = { setHeader: vi.fn(), type: vi.fn().mockReturnThis(), send: vi.fn() };
    runInNewContext(`(function () { ${source.slice(start, end)} })()`, {
      req: { path }, res, renderShell, indexHtmlTemplate: renderShell("/blog"), PUBLIC_HTML_CACHE_CONTROL,
    }, { timeout: 1000 });
    expect(res.setHeader.mock.calls).toEqual([["Cache-Control", PUBLIC_HTML_CACHE_CONTROL]]);
    expect(res.type.mock.calls).toEqual([["html"]]);
    expect(res.send.mock.calls).toEqual([[renderShell(path)]]);
    const rendered = res.send.mock.calls[0][0] as string;
    const seo = (value: string) => value.match(/<title>[\s\S]*?<\/title>|<link rel="canonical"[^>]*>|<script type="application\/ld\+json">[\s\S]*?<\/script>/g);
    expect(seo(rendered)).toEqual(seo(html));
    expect(rendered.includes('/assets/Login-current.js')).toBe(path === "/login");
    expect(rendered.includes('/assets/Landing-current.js')).toBe(path === "/");
    expect(rendered).not.toContain("Inventory-old");
    expect(rendered).not.toMatch(/fonts\.(googleapis|gstatic)\.com/);
  });
});

describe("isolated HTTP public retirement middleware (no business server or DB)", () => {
  let server: Server;
  let base: string;

  beforeAll(async () => {
    const app = express();
    app.use(retirePublicPricingPage);
    app.all("*", (_req, res) => res.status(200).send("untouched-fallback"));
    server = await new Promise<Server>((done) => {
      const instance = app.listen(0, "127.0.0.1", () => done(instance));
    });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing isolated listener address");
    base = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((done, reject) => server.close((error) => error ? reject(error) : done()));
  });

  it.each(retiredUrls)("GET %s returns an actual 410 and never the SPA fallback", async (url) => {
    const response = await fetch(base + url, { signal: AbortSignal.timeout(5000) });
    expect(response.status).toBe(410);
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(response.headers.get("cache-control")).toBe(PUBLIC_HTML_CACHE_CONTROL);
    expect(response.headers.get("content-type")).toMatch(/^text\/html; charset=utf-8$/);
    const html = await response.text();
    expect(html).toBe(RETIRED_PUBLIC_PAGE_HTML);
    expect(html).not.toContain("untouched-fallback");
  });

  it.each(retiredUrls)("HEAD %s returns 410 with no body", async (url) => {
    const response = await fetch(base + url, { method: "HEAD", signal: AbortSignal.timeout(5000) });
    expect(response.status).toBe(410);
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(response.headers.get("cache-control")).toBe(PUBLIC_HTML_CACHE_CONTROL);
    expect(await response.text()).toBe("");
  });

  it.each(["/", "/about", "/login", "/register", "/terms", "/pricing-extra"])(
    "GET %s preserves other routes",
    async (url) => {
      const response = await fetch(base + url, { signal: AbortSignal.timeout(5000) });
      expect(response.status).toBe(200);
      expect(response.headers.get("x-robots-tag")).toBeNull();
      expect(await response.text()).toBe("untouched-fallback");
    },
  );

  it("does not intercept unrelated methods or alter subscription operations", async () => {
    const response = await fetch(base + "/pricing", { method: "POST", signal: AbortSignal.timeout(5000) });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("untouched-fallback");
  });
});
