import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { runInNewContext } from "node:vm";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { BRAND_ICONS, BRAND_LOGO_ABSOLUTE_URL } from "@shared/brand";
import { loadSorani, sorani } from "../client/src/lib/sorani";

// Exact blobs verified/extracted with `git show` at this original commit, never HEAD.
// ZIP deliveries need no .git; fixture digests prohibit silent baseline replacement.
const baselineCommit = "2dd47b5b43944d021f1d02789f69da726e98ffc8";
const root = path.resolve(import.meta.dirname, "..");
const readSource = (file: string) => readFileSync(path.join(root, file), "utf8");
const baselineFiles: Record<string, [string, string]> = {
  "client/index.html": ["client-index.html.txt", "cafefc0e9dafca1297a5cac8679deadd71f88b8949b5e737f561a5d35ae6a2b3"],
  "client/public/sitemap.xml": ["sitemap.xml.txt", "4381c1645ef74b70eb1422bdc76d2c9357526ba3874b9c9001ff81e6ccd818ab"],
  "client/src/pages/Terms.tsx": ["Terms.tsx.txt", "e7bc8e9644ba28fc088650c7be681b4f8e86a288e9fe9da36804d9eb4bcbdbb6"],
};
const readBaseline = (file: string) => {
  const [fixture, digest] = baselineFiles[file];
  const source = readFileSync(path.join(import.meta.dirname,
    `fixtures/history/public-retirement-${baselineCommit}`, fixture), "utf8");
  expect(createHash("sha256").update(source).digest("hex")).toBe(digest);
  return source;
};

const html = readSource("client/index.html");
// Only the product tagline changed. The historical article links and country metadata stay pinned.
const baselineHtml = readBaseline("client/index.html").replaceAll("الموبايل في العراق", "الموبايل");
const sitemap = readSource("client/public/sitemap.xml");
const baselineSitemap = readBaseline("client/public/sitemap.xml");
const terms = readSource("client/src/pages/Terms.tsx");
const baselineTerms = readBaseline("client/src/pages/Terms.tsx").replace(
  "الموبايل في العراق. يشمل النظام", "الموبايل. يشمل النظام"
);
const pricingQuestion = "كم سعر الاشتراك في Milon؟";
const trialQuestion = "هل يمكنني تجربة Milon مجاناً؟";
const boundedTrialAnswer = "نعم، يمكنك تجربة Milon مجاناً بالكامل لمدة 3 أيام (72 ساعة). سجّل الآن واستمتع بجميع المميزات بدون أي التزام.";
const sitemapNamespace = "http://www.sitemaps.org/schemas/sitemap/0.9";

interface FaqQuestion {
  "@type": string;
  name: string;
  acceptedAnswer: { "@type": string; text: string };
}

interface StructuredData {
  "@context": string;
  "@type": string;
  mainEntity?: FaqQuestion[];
  offers?: unknown;
  [key: string]: unknown;
}

const jsonLdPattern = () =>
  /<script\b[^>]*\btype=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/g;
const parseJsonLd = (source: string): StructuredData[] =>
  Array.from(source.matchAll(jsonLdPattern()), match => JSON.parse(match[1]));
const currentData = parseJsonLd(html);
const baselineData = parseJsonLd(baselineHtml);
const findType = (data: StructuredData[], type: string) => {
  const matches = data.filter(item => item["@type"] === type);
  expect(matches).toHaveLength(1);
  return matches[0];
};

const noscriptPricingLine =
  '            <li><a href="/pricing">الأسعار - اشتراك سنوي 75,000 دينار</a></li>\n';
const annualPriceLi = [
  "        <li>",
  "          بعد انتهاء الفترة التجريبية، يتطلب الاستمرار اشتراكاً سنوياً بقيمة",
  "          300,000 دينار عراقي.",
  "        </li>",
  "",
].join("\n");
const priceChangeLi =
  "        <li>يحق لنا تعديل أسعار الاشتراك مع إشعار مسبق قبل 30 يوماً.</li>\n";
const baselineTrialLi = "<li>تبدأ الخدمة بفترة تجريبية مجانية مدتها 7 أيام.</li>";
const trialClauseComponent = [
  "function TrialClause() {",
  "  const { language, locale, text } = usePublicLocale();",
  "  return (",
  '    <li lang={locale} dir={language === "ar" ? "rtl" : "ltr"}>',
  "      {text(",
  '        "تبدأ الخدمة بفترة تجريبية مجانية مدتها 3 أيام (72 ساعة).",',
  '        "The service starts with a free trial lasting 3 days (72 hours)."',
  "      )}",
  "    </li>",
  "  );",
  "}",
  "",
  "",
].join("\n");
const englishTrialAvailability = "The trial clause is available in English. The rest of this document is available in Arabic only.";
// Normalize only the explicitly allowed new-trial copy delta, not the pinned baseline.
const termsWithBaselineTrial = () => terms
  .replace(trialClauseComponent, "")
  .replace("<TrialClause />", baselineTrialLi)
  .replace(englishTrialAvailability, "This document is available in Arabic only.");
const refundLi = "<li>الاشتراك غير قابل للاسترداد بعد 14 يوماً من تاريخ الدفع.</li>";
const urlBlocks = (xml: string) =>
  Array.from(xml.matchAll(/^[\t ]*<url>[\s\S]*?^[\t ]*<\/url>\r?\n/gm), match => match[0]);

// Later reviewed v3/platform identity is a separate contract from retired prices.
// Apply only these explicit replacements to the pinned original; never accept an
// arbitrary logo, metadata change, or source blob copied from the candidate.
function withApprovedHtmlIdentity(source: string) {
  const replacements: [string, string][] = [
    ["<title>Milon - نظام إدارة شركات الموبايل</title>", "<title>X-Milon - نظام إدارة شركات الموبايل</title>"],
    ['<meta name="title" content="Milon - نظام إدارة شركات الموبايل" />', '<meta name="title" content="X-Milon - نظام إدارة شركات الموبايل" />'],
    ["Milon - المنصة المتكاملة لإدارة شركات الموبايل", "X-Milon - المنصة المتكاملة لإدارة شركات الموبايل"],
    ["https://x-milon.com/manus-storage/milon-og-image_bb01722c.png", "https://x-milon.com/milon-brand/v3/x-milon-share-1200x630.png"],
    ['<meta property="og:image:width" content="2400" />', '<meta property="og:image:type" content="image/png" />\n    <meta property="og:image:width" content="1200" />'],
    ['<meta property="og:image:height" content="1260" />', '<meta property="og:image:height" content="630" />'],
    ['<meta property="og:image:alt" content="MILON STORE – Octopus Edition" />', '<meta property="og:image:alt" content="X-Milon — official platform logo" />'],
    ['<meta property="og:site_name" content="Milon ERP" />', '<meta property="og:site_name" content="X-Milon" />'],
    ['<meta name="theme-color" content="#ffffff" />', '<meta name="theme-color" content="#c72534" />'],
    ['<meta name="apple-mobile-web-app-title" content="Milon" />', '<meta name="apple-mobile-web-app-title" content="X-Milon" />'],
    ['<meta name="application-name" content="Milon ERP" />', '<meta name="application-name" content="X-Milon" />'],
    ["/manus-storage/favicon_db7ba253.ico", BRAND_ICONS.ico],
    ["/manus-storage/favicon-16_fd563b4a.png", BRAND_ICONS.png16],
    ["/manus-storage/favicon-32_cda4c274.png", BRAND_ICONS.png32],
    ["/manus-storage/favicon-48_270d8d86.png", BRAND_ICONS.png48],
    ["/manus-storage/icon-192_0a659ac2.png", BRAND_ICONS.app192],
    ["/manus-storage/icon-512_3778154b.png", BRAND_ICONS.app512],
    ["/manus-storage/apple-touch-icon_989af671.png", BRAND_ICONS.appleTouch],
  ];
  let expected = source;
  for (const [original, approved] of replacements) {
    expect(expected).toContain(original);
    expected = expected.replaceAll(original, approved);
  }
  return expected.replace(
    '<meta name="twitter:image" content="https://x-milon.com/milon-brand/v3/x-milon-share-1200x630.png" />',
    '<meta name="twitter:image" content="https://x-milon.com/milon-brand/v3/x-milon-share-1200x630.png" />\n    <meta name="twitter:image:alt" content="X-Milon — official platform logo" />'
  );
}
const legalSections = (source: string) => {
  const match = source.match(/const sections: LegalSection\[\] = \[[\s\S]*?\n\];/);
  expect(match).not.toBeNull();
  return match![0];
};
const expectedTerms = baselineTerms.replace(annualPriceLi, "").replace(priceChangeLi, "");
function verifyPreservedLegalSections(source: string) {
  const normalized = source.replace("<TrialClause />", baselineTrialLi);
  expect(legalSections(normalized)).toBe(legalSections(expectedTerms));
}
function verifyPreservedHtml(source: string) {
  const outsideJsonLd = (value: string) => value.replace(jsonLdPattern(), "");
  const normalized = outsideJsonLd(source).replaceAll("جرّب مجاناً لمدة 3 أيام (72 ساعة).", "جرّب مجاناً.");
  expect(normalized).toBe(withApprovedHtmlIdentity(outsideJsonLd(baselineHtml)).replace(noscriptPricingLine, ""));
}

// XML-only parsing: no scripts, browser automation, resources, or network access.
const parseSitemap = (xml: string) =>
  new JSDOM(xml, { contentType: "application/xml" }).window.document;

describe("public subscription content removal", () => {
  it("keeps all five JSON-LD blocks valid and preserves their types and contexts", () => {
    expect(currentData).toHaveLength(5);
    expect(currentData.map(item => item["@type"])).toEqual([
      "SoftwareApplication",
      "Organization",
      "WebSite",
      "BreadcrumbList",
      "FAQPage",
    ]);
    expect(currentData.map(item => item["@type"])).toEqual(
      baselineData.map(item => item["@type"])
    );
    expect(currentData.map(item => item["@context"])).toEqual(
      baselineData.map(item => item["@context"])
    );
  });

  it("removes the complete offers property without replacing it or other application fields", () => {
    const original = findType(baselineData, "SoftwareApplication");
    expect(original.offers).toEqual([
      expect.objectContaining({ "@type": "Offer", price: "75000" }),
      expect.objectContaining({ "@type": "Offer", price: "0" }),
    ]);
    const { offers: _removedOffers, ...expected } = original;
    const current = findType(currentData, "SoftwareApplication");
    expect(current).not.toHaveProperty("offers");
    expect(current).toEqual(expected);
    const serialized = JSON.stringify(currentData);
    expect(serialized).not.toMatch(/"(?:offers|price|priceCurrency|priceValidUntil)"\s*:/);
    expect(serialized).not.toMatch(/"@type"\s*:\s*"Offer"/);
    expect(html).not.toMatch(/\/pricing|75,?000/);
  });

  it("preserves Organization, WebSite, and BreadcrumbList data with only the approved v3 organization logo", () => {
    for (const type of ["Organization", "WebSite", "BreadcrumbList"]) {
      const original = findType(baselineData, type);
      expect(findType(currentData, type)).toEqual(type === "Organization" ? { ...original, logo: BRAND_LOGO_ABSOLUTE_URL } : original);
    }
  });

  it("removes only the price FAQ and bounds the trial while preserving every other question", () => {
    const original = findType(baselineData, "FAQPage");
    const current = findType(currentData, "FAQPage");
    expect(original.mainEntity).toHaveLength(7);
    expect(original.mainEntity!.filter(question => question.name === pricingQuestion)).toHaveLength(1);
    const remaining = original.mainEntity!
      .filter(question => question.name !== pricingQuestion)
      .map(question => question.name === trialQuestion
        ? { ...question, acceptedAnswer: { ...question.acceptedAnswer, text: boundedTrialAnswer } }
        : question);
    expect(current).toEqual({ ...original, mainEntity: remaining });
    expect(current.mainEntity).toHaveLength(6);
    const originalTrial = original.mainEntity!.find(question => question.name === trialQuestion);
    expect(originalTrial).toBeDefined();
    expect(current.mainEntity!.find(question => question.name === trialQuestion)).toEqual({
      ...originalTrial,
      acceptedAnswer: { ...originalTrial!.acceptedAnswer, text: boundedTrialAnswer },
    });
    expect(boundedTrialAnswer.replace(" لمدة 3 أيام (72 ساعة)", "")).toBe(originalTrial!.acceptedAnswer.text);
    expect(JSON.stringify(current)).not.toMatch(/كم سعر الاشتراك|75,?000|300,?000/);
  });

  it("removes only the pricing noscript item and preserves other HTML and SEO outside the exact approved identity and trial delta", () => {
    expect(baselineHtml.split(noscriptPricingLine)).toHaveLength(2);
    const noscript = (source: string) => source.match(/<noscript>([\s\S]*?)<\/noscript>/)![1];
    expect(noscript(html)).toBe(noscript(baselineHtml).replace(noscriptPricingLine, ""));
    const outsideJsonLd = (source: string) => source.replace(jsonLdPattern(), "");
    const boundedMeta = "جرّب مجاناً لمدة 3 أيام (72 ساعة).";
    expect(outsideJsonLd(html).split(boundedMeta)).toHaveLength(3);
    verifyPreservedHtml(html);
    expect(html).not.toContain('href="/pricing"');
  });

  it("keeps sitemap XML well formed and removes only the pricing URL block", () => {
    const originalBlocks = urlBlocks(baselineSitemap);
    const removed = originalBlocks.filter(block => block.includes("<loc>https://x-milon.com/pricing</loc>"));
    expect(removed).toHaveLength(1);
    const remaining = originalBlocks.filter(block => block !== removed[0]);
    expect(urlBlocks(sitemap)).toEqual(remaining);
    expect(sitemap).toBe(baselineSitemap.replace(removed[0], ""));
    expect(sitemap).not.toContain("/pricing");

    const document = parseSitemap(sitemap);
    const originalDocument = parseSitemap(baselineSitemap);
    expect(document.querySelector("parsererror")).toBeNull();
    expect(document.documentElement.localName).toBe("urlset");
    expect(document.documentElement.namespaceURI).toBe(sitemapNamespace);
    const urls = Array.from(document.documentElement.children);
    expect(urls).toHaveLength(remaining.length);
    for (const url of urls) {
      expect(url.localName).toBe("url");
      expect(url.namespaceURI).toBe(sitemapNamespace);
      const locations = Array.from(url.children).filter(child => child.localName === "loc");
      expect(locations).toHaveLength(1);
      expect(locations[0].namespaceURI).toBe(sitemapNamespace);
      expect(locations[0].textContent).toMatch(/^https:\/\/x-milon\.com\//);
    }
    const locations = (doc: Document) =>
      Array.from(doc.getElementsByTagNameNS(sitemapNamespace, "loc"), node => node.textContent);
    expect(locations(document)).toEqual(
      locations(originalDocument).filter(location => location !== "https://x-milon.com/pricing")
    );
  });

  it("preserves every Terms section byte-for-byte apart from the approved service description, retired prices and localized trial clause", () => {
    expect(baselineTerms.split(annualPriceLi)).toHaveLength(2);
    expect(baselineTerms.split(priceChangeLi)).toHaveLength(2);
    const expected = baselineTerms.replace(annualPriceLi, "").replace(priceChangeLi, "");
    const normalized = termsWithBaselineTrial();
    verifyPreservedLegalSections(terms);
    expect(terms).toContain("export function TermsDocument()");
    const layout = (source: string) => source.match(/<LegalPageLayout[\s\S]*?\/>/)![0].replace(/\s+/g, " ");
    expect(layout(terms)).toBe(layout(baselineTerms));
    expect(terms).not.toMatch(/300,?000|يحق لنا تعديل أسعار الاشتراك/);
    const listItems = (source: string) => Array.from(source.matchAll(/<li>[\s\S]*?<\/li>/g), match => match[0]);
    expect(listItems(normalized)).toEqual(listItems(expected));
    expect(listItems(baselineTerms).length - listItems(normalized).length).toBe(2);
  });

  it("rejects refund drift and retired-price reintroduction rather than accepting arbitrary extracted legal content", () => {
    expect(() => verifyPreservedLegalSections(terms.replace(refundLi, "<li>Changed refund policy.</li>"))).toThrow();
    expect(() => verifyPreservedLegalSections(terms.replace("<TrialClause />", `<TrialClause />\n${annualPriceLi}`))).toThrow();
    expect(() => verifyPreservedHtml(html.replace('content="IQ"', 'content="US"'))).toThrow();
    expect(() => verifyPreservedHtml(html.replace('href="/about"', 'href="/pricing"'))).toThrow();
    expect(() => verifyPreservedHtml(html.replace("/milon-brand/v3/x-milon-share-1200x630.png", "/unapproved-logo.png"))).toThrow();
  });

  it.each(["ar", "en", "ckb"])("renders the actual trial clause with bounded copy, full lang and correct direction for %s", async locale => {
    await loadSorani();
    const arabic = "تبدأ الخدمة بفترة تجريبية مجانية مدتها 3 أيام (72 ساعة).";
    const english = "The service starts with a free trial lasting 3 days (72 hours).";
    const translated = sorani(arabic);
    expect(translated).not.toBe(arabic);
    const component = terms.match(/function TrialClause\(\) \{[\s\S]*?\n\}/)?.[0];
    expect(component).toBeDefined();
    const javascript = ts.transpileModule(`${component}\nTrialClause;`, {
      compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const Clause = runInNewContext(javascript, {
      React,
      usePublicLocale: () => ({ locale, language: locale === "en" ? "en" : "ar",
        text: (ar: string, en: string) => locale === "ckb" ? sorani(ar) : locale === "ar" ? ar : en }),
    }, { timeout: 1000 });
    const document = new JSDOM(renderToStaticMarkup(React.createElement(Clause))).window.document;
    const items = document.querySelectorAll("li");
    expect(items).toHaveLength(1);
    expect(items[0].getAttribute("lang")).toBe(locale);
    expect(items[0].getAttribute("dir")).toBe(locale === "en" ? "ltr" : "rtl");
    expect(items[0].textContent).toBe(locale === "ckb" ? translated : locale === "ar" ? arabic : english);
    expect(items[0].textContent).not.toMatch(/7 أيام|7 days|٧ أيام/);
  });

  it("updates the new trial to three days (72 hours) and retains the refund rule, legal headings, and anchors", () => {
    expect(baselineTerms).toContain(baselineTrialLi);
    expect(terms).not.toContain(baselineTrialLi);
    expect(terms.split(trialClauseComponent)).toHaveLength(2);
    expect(terms.split("<TrialClause />")).toHaveLength(2);
    expect(terms.split(englishTrialAvailability)).toHaveLength(2);
    expect(baselineTerms).toContain(refundLi);
    expect(terms.split(refundLi)).toHaveLength(2);
    const headingsAndIds = (source: string) =>
      Array.from(source.matchAll(/^\s*(?:id|title): "[^"]*",$/gm), match => match[0].trim());
    expect(headingsAndIds(terms)).toEqual(headingsAndIds(baselineTerms));
    expect(terms).toContain('id: "subscription"');
    expect(terms).toContain('title: "الاشتراك والدفع"');
    expect(terms).toContain('if (!window.location.hash) window.scrollTo(0, 0);');
    expect(terms).toContain('sections={sections}');
  });
});
