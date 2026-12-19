// UIX-01 (Batch 8): the invoice export document must not execute store or customer text.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { generatePDFHTML } from "@/components/InvoiceModal";
import { escapeHtml, safeBase64, safeImageSrc, EXPORT_DOCUMENT_CSP } from "@/utils/htmlSafety";

const SCRIPT = '<script>parent.document.documentElement.dataset.auditInjection="confirmed"</script>';
const IMG = '"><img src=x onerror=alert(1)>';
const base: any = {
  id: "synthetic-sale", invoiceNumber: "11", sellerName: "Synthetic seller", customerName: "Synthetic buyer",
  saleDate: "2026-11-25", priceDinar: 100000, priceUSD: 0,
  items: [{ name: "Synthetic item", priceDinar: 100000, priceUSD: 0, quantity: 1 }],
};
const build = (entry: any = {}, settings: any = {}, qr?: string, font = "") =>
  generatePDFHTML({ ...base, ...entry }, settings, font, qr, false);

describe("UIX-01 escaping", () => {
  it("every free-text field is escaped, so a script payload never appears as markup", () => {
    const html = build(
      { customerName: SCRIPT, sellerName: SCRIPT, customerPhone: SCRIPT, warrantyNotes: SCRIPT, warrantyDays: 30, warrantyPeriod: "1_month",
        items: [{ name: SCRIPT, model: SCRIPT, color: SCRIPT, imei: SCRIPT, priceDinar: 1, priceUSD: 0, quantity: 1 }] },
      { storeNameArabic: SCRIPT, storeNameEnglish: SCRIPT, phone: SCRIPT, address: SCRIPT, storeNumber: SCRIPT, logoUrl: "" },
    );
    expect(html).not.toContain("<script");
    expect(html).not.toContain(SCRIPT);
    expect(html).toContain("&lt;script&gt;");
  });

  it("an attribute-breaking payload in text cannot create an element", () => {
    const html = build({ customerName: IMG, items: [{ name: IMG, priceDinar: 1, priceUSD: 0, quantity: 1 }] }, { storeNameArabic: IMG });
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&quot;&gt;&lt;img src=x onerror=alert(1)&gt;");
    expect(html).not.toMatch(/<[a-z][^>]*\sonerror=/i);
  });

  it("the logo and QR sources are validated; javascript: and html data URLs are dropped", () => {
    for (const bad of ["javascript:alert(1)", "data:text/html;base64,PHNjcmlwdD4=", '" onerror="alert(1)', "//evil.example/x.png", "https://user:pw@evil.example/x.png"]) {
      const html = build({}, { logoUrl: bad }, bad);
      expect(html, bad).not.toContain("javascript:");
      expect(html, bad).not.toContain("text/html");
      expect(html, bad).not.toContain("onerror");
      expect(html, bad).not.toContain("evil.example");
      expect(html, bad).not.toContain('<img src="" ');
    }
  });

  it("valid logo and QR sources still render", () => {
    const html = build({}, { logoUrl: "https://cdn.example.test/logo.png" }, "data:image/png;base64,iVBORw0KGgo=");
    expect(html).toContain('src="https://cdn.example.test/logo.png"');
    expect(html).toContain('src="data:image/png;base64,iVBORw0KGgo="');
    const local = build({}, { logoUrl: "/uploads/shops/42/logo.png" });
    expect(local).toContain('src="/uploads/shops/42/logo.png"');
  });

  it("the embedded font payload cannot break out of the CSS url()", () => {
    const html = build({}, {}, undefined, 'AAAA);}</style><script>alert(1)</script>');
    expect(html).not.toContain("<script");
    expect(html).not.toContain("alert(1)");
  });

  it("the document carries a script-free CSP and no inline event handlers", () => {
    const html = build();
    expect(html).toContain('http-equiv="Content-Security-Policy"');
    expect(html).toContain(EXPORT_DOCUMENT_CSP);
    expect(EXPORT_DOCUMENT_CSP).toContain("default-src 'none'");
    expect(EXPORT_DOCUMENT_CSP).not.toMatch(/script-src/);
    expect(html).not.toMatch(/\son[a-z]+\s*=/i);
  });

  it("normal Arabic, numbers and the money figures are unchanged by escaping", () => {
    const html = build({ customerName: "أحمد & علي", priceDinar: 1250000, items: [{ name: "iPhone 15", priceDinar: 1250000, priceUSD: 0, quantity: 1 }] });
    expect(html).toContain("أحمد &amp; علي");
    expect(html).toContain("1,250,000 IQD");
  });
});

describe("UIX-01 helpers", () => {
  it("escapeHtml covers the five characters and backticks", () => {
    expect(escapeHtml(`<a href="x" t='y'>&\``)).toBe("&lt;a href=&quot;x&quot; t=&#039;y&#039;&gt;&amp;&#096;");
    expect(escapeHtml(undefined)).toBe("");
    expect(escapeHtml(12)).toBe("12");
  });
  it("safeImageSrc accepts https, http, same-origin paths and raster data URLs only", () => {
    expect(safeImageSrc("https://a.example/x.png")).toBe("https://a.example/x.png");
    expect(safeImageSrc("/images/x.png")).toBe("/images/x.png");
    expect(safeImageSrc("data:image/png;base64,AAAA")).toBe("data:image/png;base64,AAAA");
    for (const bad of ["", null, undefined, "javascript:1", "vbscript:1", "data:text/html,<b>", "file:///etc/passwd", "//x.example/a.png", "/a b.png", "https://a.example/x.png\" onerror=\"1"]) {
      expect(safeImageSrc(bad as any), String(bad)).toBe("");
    }
  });
  it("safeBase64 passes only base64 characters", () => {
    expect(safeBase64("AAAA+/==")).toBe("AAAA+/==");
    expect(safeBase64("AAAA);")).toBe("");
  });
});

describe("UIX-01 export frames", () => {
  const src = readFileSync("client/src/components/InvoiceModal.tsx", "utf8");
  it("all three export frames are created through hardenExportFrame", () => {
    expect(src.match(/document\.createElement\('iframe'\)/g)?.length).toBe(3);
    expect(src.match(/hardenExportFrame\(document\.createElement\('iframe'\)\)/g)?.length).toBe(3);
  });
  it("the sandbox has no script permission", () => {
    const helper = readFileSync("client/src/utils/htmlSafety.ts", "utf8");
    const m = helper.match(/setAttribute\("sandbox", "([^"]+)"\)/);
    expect(m).toBeTruthy();
    expect(m![1]).not.toMatch(/allow-scripts/);
    expect(m![1]).toContain("allow-same-origin");
    expect(m![1]).toContain("allow-modals");
  });
});
