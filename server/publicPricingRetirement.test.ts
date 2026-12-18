import { afterAll, beforeAll, describe, expect, it } from "vitest";
import express from "express";
import type { Server } from "node:http";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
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
    const original = execFileSync("git", ["show", `${originalCommit}:server/index.ts`], {
      cwd: resolve(import.meta.dirname, ".."),
      encoding: "utf8",
      env: { ...process.env, GIT_NO_LAZY_FETCH: "1" },
    });
    const branch = /      \/\/ Server-side meta injection for \/pricing page\n[\s\S]*?(?=      \/\/ Server-side meta injection for \/blog listing page)/;
    expect(original.match(branch)).not.toBeNull();
    const restored = current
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
