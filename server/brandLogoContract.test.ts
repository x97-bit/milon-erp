/* @vitest-environment jsdom */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { createElement } from "react";
import postcss from "postcss";
import { describe, expect, it } from "vitest";
import { BrandLogo } from "@/components/branding/BrandLogo";
import { MilonBrand } from "@/components/branding/MilonBrand";
import { publicHarness } from "./fixtures/brand/publicHarness";
import {
  BRAND_ASSET_URLS,
  BRAND_ICONS,
  BRAND_LOGO_ABSOLUTE_URL,
  BRAND_LOGO_DARK_URL,
  BRAND_LOGO_MASTER_URL,
  BRAND_LOGO_URL,
  BRAND_MARK_DARK_URL,
  BRAND_MARK_URL,
  LEGACY_LOGO_KEYS,
  isLegacyLogoUrl,
  isSystemLogoUrl,
  resolveStoreLogoUrl,
} from "../shared/brand";

const root = resolve(import.meta.dirname, "..");
const source = (path: string) => readFileSync(resolve(root, path), "utf8");

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full));
    else if (/\.(tsx?|css|html|json)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(full);
  }
  return out;
}

describe("platform assets and merchant identity boundary", () => {
  const ui = publicHarness();

  it("serves every official variant from the versioned same-origin public directory", () => {
    for (const url of BRAND_ASSET_URLS) expect(url).toMatch(/^\/milon-brand\/v3\/[\w-]+\.(png|ico)$/);
    expect(new Set(BRAND_ASSET_URLS).size).toBe(BRAND_ASSET_URLS.length);
    expect(BRAND_LOGO_ABSOLUTE_URL).toBe(`https://x-milon.com${BRAND_LOGO_MASTER_URL}`);
    for (const url of BRAND_ASSET_URLS) expect(isLegacyLogoUrl(url)).toBe(false);
  });

  it("keeps a logo uploaded by the store owner exactly as uploaded", () => {
    const ownerLogo = "https://cdn.example.com/stores/42/logo-owner.png";
    expect(isSystemLogoUrl(ownerLogo)).toBe(false);
    expect(resolveStoreLogoUrl(ownerLogo)).toBe(ownerLogo);
    expect(resolveStoreLogoUrl(` ${ownerLogo} `)).toBe(ownerLogo);
    expect(resolveStoreLogoUrl("/manus-storage/store-7-logo_1a2b3c4d.png")).toBe("/manus-storage/store-7-logo_1a2b3c4d.png");
  });

  it("preserves external-owner legacy same-basename images instead of classifying by filename", () => {
    for (const url of [
      "https://owner.example.test/manus-storage/milon-logo-nobg_82146518.png",
      "https://owner.example.test/images/logo.png",
      "https://owner.example.test/manus-storage/milon-favicon.png",
    ]) {
      expect(isLegacyLogoUrl(url)).toBe(false);
      expect(isSystemLogoUrl(url)).toBe(false);
      expect(resolveStoreLogoUrl(url)).toBe(url);
    }
  });

  it("omits empty or retired platform logos in merchant slots", () => {
    for (const blank of [null, undefined, "", "   "]) {
      expect(isSystemLogoUrl(blank)).toBe(true);
      expect(resolveStoreLogoUrl(blank)).toBe("");
    }
    for (const key of LEGACY_LOGO_KEYS) {
      const stored = key.startsWith("/") ? key : `/manus-storage/${key}${key.endsWith("_") ? "abcdef12" : ""}.png`;
      expect(isLegacyLogoUrl(stored)).toBe(true);
      expect(resolveStoreLogoUrl(stored)).toBe("");
      expect(resolveStoreLogoUrl(`https://x-milon.com${stored}`)).toBe("");
    }
    expect(resolveStoreLogoUrl(`https://x-milon.com${BRAND_LOGO_DARK_URL}`)).toBe("");
  });

  it("keeps the official file paths inside the single brand source", () => {
    const official = [...BRAND_ASSET_URLS];
    const allowed = new Set(["shared/brand.ts", "client/index.html", "client/public/manifest.json"]);
    const offenders: string[] = [];
    for (const file of [...sourceFiles(resolve(root, "client")), ...sourceFiles(resolve(root, "server")), ...sourceFiles(resolve(root, "shared"))]) {
      const rel = relative(root, file);
      if (allowed.has(rel)) continue;
      const text = readFileSync(file, "utf8");
      if (official.some(name => text.includes(name))) offenders.push(rel);
    }
    expect(offenders).toEqual([]);
  });

  it("removes every retired fingerprint asset from runtime code", () => {
    const offenders: string[] = [];
    for (const file of [...sourceFiles(resolve(root, "client")), ...sourceFiles(resolve(root, "server")), ...sourceFiles(resolve(root, "shared"))]) {
      const rel = relative(root, file);
      if (rel === "shared/brand.ts") continue;
      const text = readFileSync(file, "utf8");
      const hit = LEGACY_LOGO_KEYS.find(key => text.includes(key));
      if (hit) offenders.push(`${rel}: ${hit}`);
    }
    expect(offenders).toEqual([]);
  });

  it("renders the transparent artwork without any white box or circle", () => {
    const logo = source("client/src/components/branding/BrandLogo.tsx");
    expect(logo).toContain('if (variant === "mark") return tone === "dark" ? BRAND_MARK_DARK_URL : BRAND_MARK_URL;');
    expect(logo).toContain('return tone === "dark" ? BRAND_LOGO_DARK_URL : BRAND_LOGO_URL;');
    expect(logo).toContain("width: 777, height: 161");
    expect(logo).toContain("width: 320, height: 320");
    expect(logo).not.toMatch(/bg-white|rounded-full|rounded-\[|ring-/);
    const launcher = source("client/src/styles/launcher.css");
    const launcherDiscovery = source("client/src/styles/launcher-discovery.css");
    const brandRules = [...launcher.matchAll(/\.launcher-brand\s*\{[^}]*\}/g), ...launcherDiscovery.matchAll(/\.launcher-brand\s*\{[^}]*\}/g)].map(m => m[0]);
    expect(brandRules.length).toBeGreaterThan(0);
    for (const rule of brandRules) expect(rule).not.toMatch(/background|border-radius|border:/);
  });

  it("uses the approved signature in brand lockups and the X mark in small slots", () => {
    const login = source("client/src/pages/Login.tsx");
    const publicShell = source("client/src/components/public/PublicShell.tsx");
    expect(login).toContain('<PublicHeader mode="auth" />');
    expect(publicShell.match(/<MilonBrand compact\s*\/>/g)).toHaveLength(2);
    expect(login).not.toContain("<BrandLogo");
    const register = source("client/src/pages/Register.tsx");
    expect(register).toMatch(/<BrandLogo\s+variant="full"\s+tone="light"/);
    const agentLogin = source("client/src/pages/AgentLogin.tsx");
    expect(agentLogin).toContain('tone={isDark ? "dark" : "light"}');
    expect(agentLogin).not.toMatch(/<BrandLogo[^>]*variant="mark"/);
    const publicBrand = source("client/src/components/branding/MilonBrand.tsx");
    expect(publicBrand).toContain('variant="full"');
    expect(publicBrand).not.toContain('variant="mark"');
    expect(publicBrand).toContain('data-xm-brand="platform"');
    expect(publicBrand).toContain('aria-label="X-Milon"');
    // The header and footer must keep the logo's nonempty alternative text.
    expect(publicBrand).not.toMatch(/<BrandLogo\b[^>]*\balt\s*=\s*["']\s*["']/);
    expect(source("client/src/components/branding/BrandLogo.tsx")).toContain('alt = "X-Milon"');
    expect(source("client/src/components/branding/BrandLogo.tsx")).toContain('data-xm-brand="platform"');
    // The new administration shell uses a native full signature, not BrandLogo.
    const admin = source("client/src/components/SuperAdminLayout.tsx");
    const adminLogo = admin.match(/<img\b[^>]*className="xm-admin-logo"[^>]*\/>/g) ?? [];
    expect(adminLogo).toHaveLength(1);
    expect(adminLogo[0]).toContain('src={BRAND_LOGO_DARK_URL}');
    const agent = source("client/src/pages/AgentDashboard.tsx");
    for (const shell of [admin, agent]) expect(shell).toContain('import { BRAND_LOGO_DARK_URL } from "@shared/brand";');
    expect(agent).toContain('"--xm-agent-signature": `url("${BRAND_LOGO_DARK_URL}")`');
    const css = source("client/src/styles/pure-admin.css");
    expect(css).toContain('content: var(--xm-agent-signature) !important;');
    expect(css).toContain('background: var(--xm-agent-signature) center / contain no-repeat !important;');
    expect(BRAND_LOGO_DARK_URL).toBe("/milon-brand/v3/milon-logo-dark.png");
    expect(adminLogo[0]).toContain('alt="X-Milon"');
    expect(adminLogo[0]).toContain('width={144}');
    expect(adminLogo[0]).toContain('height={42}');
    expect(admin).toMatch(/<Link\s+href=\{HOME\}[\s\S]*?className="xm-admin-brand"[\s\S]*?aria-label=\{text\([\s\S]*?X-Milon · Admin home[\s\S]*?<img/);
    // The quiet launcher intentionally removed its redundant header mark; the
    // shared brand slots above retain the official small-mark coverage.
    expect(source("client/src/pages/StoreAppLauncher.tsx")).not.toContain("BrandLogo");
  });
  it("switches to the light-lifted artwork on dark surfaces only", () => {
    expect(BRAND_MARK_DARK_URL).not.toBe(BRAND_MARK_URL);
    expect(BRAND_ASSET_URLS).toContain(BRAND_MARK_DARK_URL);
    expect(source("client/src/components/branding/MilonBrand.tsx")).toContain('tone={inverted ? "dark" : "light"}');
    // Its logo has a fixed dark backing in BOTH themes; global theme is no
    // longer the surface-tone authority for this administration slot.
    const adminCss = postcss.parse(source("client/src/styles/pure-admin.css"));
    const backings: string[] = [];
    adminCss.walkRules(rule => {
      if (rule.selectors.includes(".tp-admin-shell .xm-admin-brand .xm-admin-logo")) {
        rule.walkDecls("background", declaration => {
          expect(declaration.important).toBe(true);
          backings.push(declaration.value);
        });
      }
    });
    expect(backings).toEqual(["#111113"]);
    expect(source("client/src/components/SuperAdminLayout.tsx")).toContain('className="milon-admin-shell counter-system xm-admin-brand-shell tp-admin-shell"');
    expect(source("client/src/pages/StoreAppLauncher.tsx")).not.toContain("BrandLogo");
    // Printed documents always use the original artwork, never the dark variant.
    for (const path of ["client/src/components/Invoice.tsx", "client/src/components/InvoiceModal.tsx", "client/src/pages/AccountStatements.tsx", "client/src/utils/maintenanceInvoiceTemplates.ts"]) {
      expect(source(path)).not.toContain("BRAND_MARK_DARK_URL");
      expect(source(path)).not.toContain("BRAND_LOGO_DARK_URL");
    }
  });

  it.each([false, true])("renders one full accessible signature with inverted=%s and no duplicate X mark", async inverted => {
    await ui.render(createElement(MilonBrand, { compact: true, inverted }));
    const lockup = ui.container.querySelector('[role="img"]')!;
    expect(lockup.getAttribute("aria-label")).toBe("X-Milon");
    expect(lockup.getAttribute("dir")).toBe("ltr");
    expect(lockup.getAttribute("data-xm-brand")).toBe("platform");
    expect(lockup.getAttribute("data-xm-brand-compact")).toBe("true");
    const images = lockup.querySelectorAll("img");
    expect(images).toHaveLength(1);
    expect(images[0].getAttribute("src")).toBe(inverted ? BRAND_LOGO_DARK_URL : BRAND_LOGO_URL);
    expect(images[0].alt).toBe("X-Milon");
    expect(images[0].width).toBe(138);
    expect(images[0].height).toBe(34);
    expect(lockup.querySelector(".milon-brand-mark")).toBeNull();
  });

  it.each(["light", "dark"] as const)("renders the official small mark and intrinsic dimensions on %s surfaces", async tone => {
    await ui.render(createElement(BrandLogo, { variant: "mark", tone }));
    const image = ui.container.querySelector("img")!;
    expect(image.getAttribute("src")).toBe(tone === "dark" ? BRAND_MARK_DARK_URL : BRAND_MARK_URL);
    expect(image.getAttribute("data-xm-brand-variant")).toBe("mark");
    expect(image.getAttribute("data-xm-brand-tone")).toBe(tone);
    expect(image.alt).toBe("X-Milon");
    expect(image.width).toBe(320);
    expect(image.height).toBe(320);
    expect(image.className).not.toMatch(/bg-white|rounded|ring-/);
  });

  it("shares one accurate official X-Milon card per social metadata key", () => {
    const html = source("client/index.html");
    const head = html.split("</head>")[0];
    const tags = [...head.matchAll(/<meta\s+[^>]*>/g)].map(match => match[0]);
    const values = (key: string) => tags
      .filter(tag => tag.includes(`property="${key}"`) || tag.includes(`name="${key}"`))
      .map(tag => tag.match(/content="([^"]*)"/)?.[1]);
    const image = "https://x-milon.com/milon-brand/v3/x-milon-share-1200x630.png";
    const alt = "X-Milon — official platform logo";
    const title = "X-Milon - المنصة المتكاملة لإدارة شركات الموبايل";
    for (const key of ["og:image", "twitter:image"]) expect(values(key)).toEqual([image]);
    for (const key of ["og:image:alt", "twitter:image:alt"]) expect(values(key)).toEqual([alt]);
    for (const key of ["og:title", "twitter:title"]) expect(values(key)).toEqual([title]);
    for (const key of ["og:url", "twitter:url"]) expect(values(key)).toEqual(["https://x-milon.com/"]);
    expect(values("og:site_name")).toEqual(["X-Milon"]);
    expect(values("og:image:type")).toEqual(["image/png"]);
    expect(values("og:image:width")).toEqual(["1200"]);
    expect(values("og:image:height")).toEqual(["630"]);
    expect(values("twitter:card")).toEqual(["summary_large_image"]);
    expect(head.match(/<link\s+rel="canonical"\s+href="https:\/\/x-milon\.com\/"\s*\/>/g)).toHaveLength(1);
    expect(head).not.toMatch(/octopus|milon-og-image|X-X-Milon/i);

    const png = readFileSync(resolve(root, "client/public/milon-brand/v3/x-milon-share-1200x630.png"));
    expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    expect(png.subarray(12, 16).toString("ascii")).toBe("IHDR");
    expect(png.readUInt32BE(16)).toBe(1200);
    expect(png.readUInt32BE(20)).toBe(630);
  });

  it("omits platform identity from merchant documents and keeps raw editable identity", () => {
    for (const path of ["client/src/components/Invoice.tsx", "client/src/utils/maintenanceInvoiceTemplates.ts", "client/src/components/InvoiceModal.tsx"]) {
      const file = source(path);
      expect(file).toContain("resolveStoreLogoUrl(");
      expect(file).not.toContain("BRAND_MARK_URL");
      expect(file).not.toContain("BRAND_LOGO_URL");
    }
    const modal = source("client/src/components/InvoiceModal.tsx");
    expect(modal.match(/logoUrl: resolveStoreLogoUrl\(businessSettings\.logoUrl\)/g)).toHaveLength(3);
    expect(source("client/src/hooks/useBusinessSettings.ts")).toContain('logoUrl: dbSettings.storeLogoUrl || ""');
    expect(source("server/settingsRouter.ts")).toContain("storeLogoUrl: ''");
  });

  it("publishes the official icons and logo in the page head and manifest", () => {
    const html = source("client/index.html");
    const manifest = source("client/public/manifest.json");
    for (const url of Object.values(BRAND_ICONS)) expect(html).toContain(url);
    expect(manifest).toContain(BRAND_ICONS.app192);
    expect(manifest).toContain(BRAND_ICONS.app512);
    expect(html).toContain(`"logo": "${BRAND_LOGO_ABSOLUTE_URL}"`);
  });
});
