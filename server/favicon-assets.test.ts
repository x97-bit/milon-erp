import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  BRAND_ASSET_URLS,
  BRAND_ICONS,
  BRAND_LOGO_ABSOLUTE_URL,
  BRAND_LOGO_MASTER_URL,
  BRAND_LOGO_URL,
  LEGACY_LOGO_KEYS,
  resolveStoreLogoUrl,
} from "../shared/brand";

/** SHA-256 of the official artwork as supplied; the master file must never be edited. */
const MASTER_LOGO_SHA256 = "7d0a2ef86c64a78ca1bd090ac13dcb1ac25e6733018de26cb0f1c037a5958109";

const root = resolve(import.meta.dirname, "..");
const publicDir = resolve(root, "client/public");

function listSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "dist") continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...listSourceFiles(full));
    else if (/\.(tsx?|mjs|cjs|html|json)$/.test(name)) out.push(full);
  }
  return out;
}

describe("Milon unified brand logo", () => {
  const html = readFileSync(resolve(root, "client/index.html"), "utf8");
  const manifest = JSON.parse(readFileSync(resolve(publicDir, "manifest.json"), "utf8"));

  it("ships the official logo, its variants and every derived icon in client/public/brand", () => {
    for (const assetPath of BRAND_ASSET_URLS) {
      expect(existsSync(resolve(publicDir, `.${assetPath}`)), assetPath).toBe(true);
    }
  });

  it("keeps the master artwork byte-identical to the supplied logo", () => {
    const master = readFileSync(resolve(publicDir, `.${BRAND_LOGO_MASTER_URL}`));
    expect(createHash("sha256").update(master).digest("hex")).toBe(MASTER_LOGO_SHA256);
  });

  it("links the unified favicons and logo in the HTML head", () => {
    expect(html).toContain(`href="${BRAND_ICONS.ico}"`);
    expect(html).toContain(`href="${BRAND_ICONS.png16}"`);
    expect(html).toContain(`href="${BRAND_ICONS.png32}"`);
    expect(html).toContain(`href="${BRAND_ICONS.app192}"`);
    expect(html).toContain(`href="${BRAND_ICONS.app512}"`);
    expect(html).toContain(`href="${BRAND_ICONS.appleTouch}"`);
    expect(html).toContain(BRAND_LOGO_ABSOLUTE_URL);
  });

  it("uses the unified app icons and orange brand theme in the manifest", () => {
    expect(manifest.theme_color).toBe("#e67e22");
    expect(manifest.background_color).toBe("#ffffff");
    expect(manifest.icons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ sizes: "192x192", src: BRAND_ICONS.app192 }),
        expect.objectContaining({ sizes: "512x512", src: BRAND_ICONS.app512 }),
      ]),
    );
  });

  it("has no references to retired logos outside the brand module", () => {
    const files = [
      ...listSourceFiles(resolve(root, "client")),
      ...listSourceFiles(resolve(root, "server")),
      ...listSourceFiles(resolve(root, "electron")),
      resolve(root, "package.json"),
    ].filter((file) => !file.endsWith("favicon-assets.test.ts"));
    const retired = [...LEGACY_LOGO_KEYS, "milon-favicon", "milon-apple-touch-icon", "build/icon.ico"];
    const offenders = files.flatMap((file) => {
      const text = readFileSync(file, "utf8");
      return retired.filter((key) => text.includes(key)).map((key) => `${file}: ${key}`);
    });
    expect(offenders).toEqual([]);
  });
});

describe("resolveStoreLogoUrl", () => {
  it("falls back to the official logo when no store logo is set", () => {
    expect(resolveStoreLogoUrl(undefined)).toBe(BRAND_LOGO_URL);
    expect(resolveStoreLogoUrl(null)).toBe(BRAND_LOGO_URL);
    expect(resolveStoreLogoUrl("   ")).toBe(BRAND_LOGO_URL);
  });

  it("replaces retired system logos saved in store settings", () => {
    expect(resolveStoreLogoUrl("/manus-storage/logo_option_2_7b12dd74.png")).toBe(BRAND_LOGO_URL);
    expect(resolveStoreLogoUrl("/manus-storage/logo_bcd85d2c.png")).toBe(BRAND_LOGO_URL);
    expect(resolveStoreLogoUrl("https://x-milon.com/manus-storage/milon-logo-nobg_82146518.png")).toBe(BRAND_LOGO_URL);
  });

  it("keeps a logo uploaded by the store owner from Settings", () => {
    const uploaded = "/manus-storage/store-abc/store-logo-1730000000000.png";
    expect(resolveStoreLogoUrl(uploaded)).toBe(uploaded);
  });
});
