/* @vitest-environment jsdom */
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { BRAND_ASSET_URLS, BRAND_SITE_URL, LEGACY_LOGO_KEYS, PREVIOUS_BRAND_ASSET_URLS, PLATFORM_LOGO_ALIAS_URLS, isLegacyLogoUrl, isSystemLogoUrl, resolveStoreLogoUrl } from "../shared/brand";
import { generatePDFHTML } from "../client/src/components/InvoiceModal";
import { Invoice } from "../client/src/components/Invoice";
import { generateCustomerPurchaseReceipt } from "../client/src/utils/customerPurchaseReceipt";
import { generateSimpleMaintenanceReceipt } from "../client/src/utils/maintenanceInvoiceTemplates";
import { buildFinancialStatementHtml, prepareFinancialStatementLogo } from "../client/src/utils/financialStatementExports";

const source = (file: string) => readFileSync(resolve(import.meta.dirname, "..", file), "utf8");
const legacyPaths = LEGACY_LOGO_KEYS.map(key => key.startsWith("/") ? key : `/manus-storage/${key}${key.endsWith("_") ? "abcdef12" : ""}.png`);
const known = [...BRAND_ASSET_URLS, ...PREVIOUS_BRAND_ASSET_URLS, ...PLATFORM_LOGO_ALIAS_URLS, ...legacyPaths];
const settings = { storeNameArabic: "متجر المالك", storeNameEnglish: "Owner Shop", businessName: "Owner Shop", logoUrl: "", tagline: "", phone: "", address: "", email: "", website: "", storeNumber: "" };
const entry: any = { id: "synthetic", invoiceNumber: 42, customerName: "Synthetic buyer", sellerName: "Synthetic seller", saleDate: "2026-11-25", priceDinar: 1000, items: [{ name: "Synthetic item", priceDinar: 1000, quantity: 1 }] };
const purchase: any = { receiptNumber: "SYNTHETIC-1", purchaseDate: "2026-11-25", sellerName: "Synthetic seller", sellerPhone: "000", deviceName: "Synthetic phone", condition: "good", currency: "IQD", amount: 1000, settlement: "cash" };
const statement: any = { kind: "debt", id: "synthetic", storeName: "Owner <shop>", partyName: "Buyer", issuedAt: "2026-11-25", period: {}, direction: "receivable", currency: "IQD", status: "active", warnings: [], rows: [], openingBalance: 0, periodIncreases: 0, periodDecreases: 0, closingBalance: 0, currentBalance: 0, registeredTotal: 0, registeredPaid: 0 };

afterEach(() => vi.unstubAllGlobals());

describe("merchant-only identity rendering", () => {
  it("omits all current, previous, and known legacy platform URLs, including origin/query variants", () => {
    for (const path of known) {
      for (const value of [path, `${path}?v=old#logo`, `${BRAND_SITE_URL}${path}?v=old`, `//x-milon.com${path}`]) {
        expect(isSystemLogoUrl(value), value).toBe(true);
        expect(resolveStoreLogoUrl(value), value).toBe("");
      }
      expect(isLegacyLogoUrl(`https://owner.example.test${path}`)).toBe(false);
      expect(resolveStoreLogoUrl(`https://owner.example.test${path}`)).toBe(`https://owner.example.test${path}`);
    }
    for (const empty of [null, undefined, "", "  "]) expect(resolveStoreLogoUrl(empty)).toBe("");
  });

  it("does not classify arbitrary same-basename, nested, credentialed or lookalike owner URLs", () => {
    const custom = [
      "https://owner.example.test/manus-storage/milon-logo-nobg_82146518.png",
      "https://owner.example.test/images/logo.png",
      "https://x-milon.com.owner.example.test/milon-brand/v3/milon-logo-light.png",
      "https://owner.example.test/uploads/milon-favicon.png",
      "/uploads/42/milon-logo-nobg_82146518.png",
      "/manus-storage/owner-milon-logo-nobg_82146518.png",
      "/manus-storage/milon-logo-nobg_82146518.png.owner.png",
      "/uploads/logo.png?previous=/images/logo.png",
      "/manus-storage/milon-apple-touch-icon_custom-shop.png",
      "https://owner:secret@x-milon.com/images/logo.png",
    ];
    for (const url of custom) {
      expect(isSystemLogoUrl(url), url).toBe(false);
      expect(resolveStoreLogoUrl(` ${url} `)).toBe(url);
    }
  });

  it("omits merchant images in sales HTML, sales preview, purchase and maintenance receipts for absent/official identity", () => {
    vi.stubGlobal("React", React);
    for (const logoUrl of ["", BRAND_ASSET_URLS[0], PREVIOUS_BRAND_ASSET_URLS[0], legacyPaths[0]]) {
      const identity = { ...settings, logoUrl, storeNameArabic: "", storeNameEnglish: "", businessName: "" };
      const sales = generatePDFHTML(entry, identity, "", undefined, true);
      const preview = renderToStaticMarkup(React.createElement(Invoice, { entry, businessSettings: identity }));
      const receipt = generateCustomerPurchaseReceipt(purchase, identity);
      const maintenance = generateSimpleMaintenanceReceipt({ id: "synthetic-repair", chargeAmount: 1000 }, identity);
      for (const html of [sales, preview, receipt, maintenance]) {
        expect(html).not.toMatch(/<img\b/);
        expect(html).not.toMatch(/متجر ميلون|Milon Store|MILON STORE|X-Milon/);
      }
    }
  });

  it("preserves external same-basename owner images and owner text, while sales HTML remains escaped", () => {
    const owner = "https://owner.example.test/manus-storage/milon-logo-nobg_82146518.png?tenant=42&v=2";
    const identity = { ...settings, logoUrl: owner, storeNameArabic: "<script>owner</script>" };
    const sales = generatePDFHTML(entry, identity, "");
    expect(sales).toContain('src="https://owner.example.test/manus-storage/milon-logo-nobg_82146518.png?tenant=42&amp;v=2"');
    expect(sales).toContain("&lt;script&gt;owner&lt;/script&gt;");
    expect(sales).not.toContain("<script>");
    expect(sales).toContain("OWNER SHOP");
    expect(generateCustomerPurchaseReceipt(purchase, identity)).toContain("tenant=42&amp;v=2");
    expect(generateSimpleMaintenanceReceipt({ id: "synthetic-repair" }, identity)).toContain("tenant=42&amp;v=2");
  });

  it("does not fetch missing or known platform logo values, and does not invent a financial-statement merchant image", async () => {
    const fetchMock = vi.fn(() => { throw new Error("No network allowed in fixture"); });
    vi.stubGlobal("fetch", fetchMock);
    for (const value of [undefined, null, "", ...known]) await expect(prepareFinancialStatementLogo(value)).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    for (const logo of [null, ...known]) {
      const html = buildFinancialStatementHtml(statement, "", logo);
      expect(html).not.toMatch(/<img\b|<b>MILON<\/b>/);
      expect(html).toContain("Owner &lt;shop&gt;");
      expect(html).toContain("Powered by X-Milon");
    }
  });

  it("keeps sales custom conversion in all three paths; hook saves raw stored identity rather than render-time normalization", () => {
    const modal = source("client/src/components/InvoiceModal.tsx");
    expect(modal.match(/logoUrl: resolveStoreLogoUrl\(businessSettings\.logoUrl\)/g)).toHaveLength(3);
    expect(modal.match(/if \(pdfSettings\.logoUrl &&/g)).toHaveLength(3);
    expect(modal).toContain("const response = await fetch(logoSrc);");
    expect(modal.match(/await imageToDataUrl\(logoSrc\)/g)).toHaveLength(2);
    const hook = source("client/src/hooks/useBusinessSettings.ts");
    expect(hook).toContain('logoUrl: dbSettings.storeLogoUrl || ""');
    expect(hook).toContain("storeLogoUrl: newSettings.logoUrl");
    expect(hook).not.toContain("resolveStoreLogoUrl");
    for (const path of ["client/src/utils/dailyMoneyExports.ts", "client/src/utils/reportsHubExports.ts", "client/src/utils/accountingReportExports.ts", "client/src/utils/reportExports.ts"]) {
      const file = source(path);
      expect(file).toContain("Powered by X-Milon");
      expect(file).not.toContain('<div class="brand-name">Milon</div>');
    }
    const hr = source("client/src/utils/hrPayrollAttendanceReportExports.ts");
    expect(hr).not.toContain("BRAND_LOGO_URL");
    expect(hr).toContain("buildHRPayrollAttendancePdfDocument(scopedReport)");
  });
});
