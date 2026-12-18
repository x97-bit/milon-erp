import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  BRAND_SITE_URL, PREVIOUS_BRAND_ASSET_URLS,
  isSystemLogoUrl, resolveStoreLogoUrl,
} from "../shared/brand";

const root = resolve(import.meta.dirname, "..");
const source = (path: string) => readFileSync(resolve(root, path), "utf8");

describe("Milon v3 integration boundaries", () => {
  it("omits exact previous platform defaults without writing settings", () => {
    for (const old of PREVIOUS_BRAND_ASSET_URLS) {
      expect(resolveStoreLogoUrl(old)).toBe("");
      expect(resolveStoreLogoUrl(`${BRAND_SITE_URL}${old}?v=old`)).toBe("");
      const ownerUrl = `https://owner.example.test${old}`;
      expect(isSystemLogoUrl(ownerUrl)).toBe(false);
      expect(resolveStoreLogoUrl(ownerUrl)).toBe(ownerUrl);
    }
  });

  it("does not mistake a custom CDN path or a lookalike filename for platform branding", () => {
    for (const custom of [
      "https://owner.example.test/milon-brand/v3/milon-logo-light.png",
      "/uploads/shops/42/milon-logo-light.png",
      "/manus-storage/shop-42-milon-store-logo-light_cc6c32cb.png",
    ]) {
      expect(isSystemLogoUrl(custom)).toBe(false);
      expect(resolveStoreLogoUrl(custom)).toBe(custom);
    }
  });

  it("loads the new CSS once and keeps it screen-only without overriding existing tokens", () => {
    const main = source("client/src/main.tsx");
    expect(main.match(/import "\.\/styles\/milon-v3\.css";/g)).toHaveLength(1);
    expect(main.indexOf('import "./styles/milon-v3.css";')).toBeGreaterThan(main.indexOf('import "./index.css";'));
    const css = source("client/src/styles/milon-v3.css");
    expect(css).toContain("@media screen");
    expect(css).toContain("--milon-v3-brand-accent: #c72534;");
    expect(css).not.toMatch(/--milon-(?!v3-)[\w-]+\s*:/);
    expect(css).not.toMatch(/@import|url\(|!important|@media print/);
  });

  it("keeps custom-image conversion in all sales export paths and never prepares platform defaults", () => {
    const invoice = source("client/src/components/InvoiceModal.tsx");
    expect(invoice.match(/logoUrl: resolveStoreLogoUrl\(businessSettings\.logoUrl\)/g)).toHaveLength(3);
    expect(invoice.match(/if \(pdfSettings\.logoUrl &&/g)).toHaveLength(3);
    expect(invoice.match(/await imageToDataUrl\(logoSrc\)/g)).toHaveLength(2);
    expect(invoice).toContain("const response = await fetch(logoSrc);");
    expect(invoice).not.toContain("BRAND_MARK_URL");
    expect(invoice).not.toContain("prepareOriginCleanRasterLogo");
  });
});
