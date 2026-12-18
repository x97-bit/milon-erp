import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { BRAND_ICONS, LEGACY_LOGO_KEYS } from "../shared/brand";

/** SHA-256 of the retired green fingerprint PNGs that used to be served from client/public. */
const RETIRED_PUBLIC_ICON_SHA256 = new Set([
  "7f8533623a7358948cde928beb94bc3f4a07de00884aa6d4b051d457d5079d5a",
  "9fc4d807a08a153301bb253fc3b13be2587195de99bc2fd625ccf262063db8a4",
  "433daef453787b457b9b297e98096e9caa54bed5eafc643fc0a0b097d08a9bc5",
  "028aa65e931c452eb54467bd009a7b4667b9c366a2cb0960cee3a70a9bd962ab",
  "b0e2493036a28dd780a476d2bcc06697839e5e3ef22d19d177c7726cce3b5960",
  "3fd9456173d5e69083ce2486514d5dea7b280c4f716f52852795a08c5bf97a53",
  "43bbbe00218f93e22ef3dd9fdf99aa61af374a5df648f4422f52b14fb7365968",
]);

describe("Milon favicon configuration", () => {
  const root = resolve(import.meta.dirname, "..");
  const html = readFileSync(resolve(root, "client/index.html"), "utf8");
  const manifestSource = readFileSync(resolve(root, "client/public/manifest.json"), "utf8");
  const manifest = JSON.parse(manifestSource);

  it("links the official octopus favicon formats in the HTML head", () => {
    expect(html).toContain(`<link rel="icon" type="image/x-icon" href="${BRAND_ICONS.ico}" />`);
    expect(html).toContain(`sizes="16x16" href="${BRAND_ICONS.png16}"`);
    expect(html).toContain(`sizes="32x32" href="${BRAND_ICONS.png32}"`);
    expect(html).toContain(`sizes="48x48" href="${BRAND_ICONS.png48}"`);
    expect(html).toContain(`<link rel="apple-touch-icon" sizes="180x180" href="${BRAND_ICONS.appleTouch}" />`);
  });

  it("uses the v3 app icons and a matching page/manifest brand theme", () => {
    expect(manifest.theme_color).toBe("#c72534");
    expect(html).toContain(`<meta name="theme-color" content="${manifest.theme_color}" />`);
    expect(manifest.background_color).toBe("#ffffff");
    expect(manifest.start_url).toBe("/");
    // No explicit id existed: preserve the installed app's start_url-based identity.
    expect(manifest).not.toHaveProperty("id");
    expect(manifest.icons).toEqual([
      { sizes: "192x192", src: BRAND_ICONS.app192, type: "image/png", purpose: "any" },
      { sizes: "512x512", src: BRAND_ICONS.app512, type: "image/png", purpose: "any" },
      { sizes: "192x192", src: "/milon-brand/v3/icon-maskable-192.png", type: "image/png", purpose: "maskable" },
      { sizes: "512x512", src: "/milon-brand/v3/icon-maskable-512.png", type: "image/png", purpose: "maskable" },
    ]);
    for (const icon of manifest.icons) {
      const png = readFileSync(resolve(root, "client/public", icon.src.slice(1)));
      const size = Number(icon.sizes.split("x")[0]);
      expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
      expect(png.readUInt32BE(16)).toBe(size);
      expect(png.readUInt32BE(20)).toBe(size);
    }
  });

  it("no longer references any retired fingerprint icon or logo", () => {
    for (const legacyKey of LEGACY_LOGO_KEYS) {
      expect(html).not.toContain(legacyKey);
      expect(manifestSource).not.toContain(legacyKey);
    }
  });

  it("serves the octopus, not the retired fingerprint, from directly requested public icons", () => {
    const names = ["favicon.png", "favicon-16.png", "favicon-32.png", "favicon-48.png", "favicon-64.png", "favicon-128.png", "favicon-256.png", "apple-touch-icon.png"];
    const stillRetired = names.filter(name => {
      const bytes = readFileSync(resolve(root, "client/public", name));
      return RETIRED_PUBLIC_ICON_SHA256.has(createHash("sha256").update(bytes).digest("hex"));
    });
    expect(stillRetired).toEqual([]);
  });
});
