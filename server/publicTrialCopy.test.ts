import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";
import { createHash } from "node:crypto";
import { JSDOM } from "jsdom";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { findArticleBySlug, generateArticleHead, generateArticleJsonLd } from "./blogSeoData";

const read = (file: string) => readFileSync(resolve(process.cwd(), file), "utf8");
const html = read("client/index.html");
const productionCommit = "7ae19a8dc3ae4a28170dbfa165d4823dc815f8bd";
const baseUrl = "https://x-milon.com";
const trialQuestion = "هل يمكنني تجربة Milon مجاناً؟";
const trialAnswer = "نعم، يمكنك تجربة Milon مجاناً بالكامل لمدة 3 أيام (72 ساعة). سجّل الآن واستمتع بجميع المميزات بدون أي التزام.";
const staleTrial = /7[- ]days?|seven[- ]day|free week|7 أيام|٧ أيام|أسبوع مجاني|unlimited trial|تجربة (?:مفتوحة|بلا حدود)/i;
const parse = (source: string) => new JSDOM(source).window.document;
const schemas = (source: string): any[] => Array.from(parse(source).querySelectorAll('script[type="application/ld+json"]'), script => JSON.parse(script.textContent!));
const faq = (source: string) => schemas(source).find(item => item["@type"] === "FAQPage");

function stringLiterals(file: string) {
  const source = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true, file.endsWith("tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const literals: string[] = [];
  function visit(node: ts.Node) {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) literals.push(node.text);
    ts.forEachChild(node, visit);
  }
  visit(source);
  return literals;
}

// Execute only the existing pure public HTML transformations in a fresh VM.
// No server import, app bootstrap, sockets, environment, credentials or DB.
function publicSsr(path: string) {
  const source = read("server/index.ts");
  const start = source.indexOf("      // Check if this is a blog article route");
  const end = source.indexOf("      // Default: serve index.html as-is for other routes", start);
  expect(start).toBeGreaterThan(0);
  expect(end).toBeGreaterThan(start);
  let result: string | undefined;
  runInNewContext(`(function () { ${source.slice(start, end)} })()`, {
    req: { path },
    res: { setHeader: () => undefined, send: (value: string) => { result = value; } },
    indexHtmlTemplate: html,
    baseUrl,
    findArticleBySlug,
    generateArticleHead,
    generateArticleJsonLd,
  }, { timeout: 1000 });
  expect(result).toBeDefined();
  return result!;
}

describe("public new-registration trial copy", () => {
  it("keeps all existing HTML schemas and non-trial FAQ fields unchanged against the production snapshot", () => {
    // Exact `git show 7ae19a8dc3ae4a28170dbfa165d4823dc815f8bd:client/index.html`.
    // Preserve the original snapshot in ZIP deliveries; do not baseline candidate HTML.
    const historicalHtml = readFileSync(resolve(import.meta.dirname,
      `fixtures/history/public-trial-${productionCommit}/client-index.html.txt`), "utf8");
    expect(createHash("sha256").update(historicalHtml).digest("hex"))
      .toBe("3d80e85ee29be4e8227ca9b35b14217dfee915ec80051430785ee04fecdc206c");
    const originalHtml = historicalHtml.replaceAll("الموبايل في العراق", "الموبايل"); // Approved product copy only, not local article titles.
    const originalSchemas = schemas(originalHtml);
    const currentSchemas = schemas(html);
    expect(currentSchemas).toHaveLength(5);
    const expected = originalSchemas.map(schema => schema["@type"] === "FAQPage" ? {
      ...schema,
      mainEntity: schema.mainEntity.map((question: any) => question.name === trialQuestion ? {
        ...question, acceptedAnswer: { ...question.acceptedAnswer, text: trialAnswer },
      } : question),
    } : schema);
    expect(currentSchemas).toEqual(expected);
    expect(faq(html).mainEntity).toHaveLength(6);
    expect(faq(html).mainEntity.find((question: any) => question.name === trialQuestion).acceptedAnswer.text).toBe(trialAnswer);
    expect(trialAnswer.replace(" لمدة 3 أيام (72 ساعة)", "")).toBe(faq(originalHtml).mainEntity.find((question: any) => question.name === trialQuestion).acceptedAnswer.text);
    expect(html).toBe(originalHtml
      .replaceAll("جرّب مجاناً.", "جرّب مجاناً لمدة 3 أيام (72 ساعة).")
      .replace("يمكنك تجربة Milon مجاناً بالكامل.", "يمكنك تجربة Milon مجاناً بالكامل لمدة 3 أيام (72 ساعة)."));
  });

  it("bounds the actual decoded public description metadata", () => {
    const document = parse(html);
    for (const selector of ['meta[name="description"]', 'meta[property="og:description"]']) {
      const content = document.querySelector(selector)?.getAttribute("content");
      expect(content).toContain("جرّب مجاناً لمدة 3 أيام (72 ساعة).");
      expect(content).not.toMatch(staleTrial);
    }
    expect(faq(html).mainEntity.find((question: any) => question.name === trialQuestion).acceptedAnswer.text).not.toMatch(staleTrial);
  });

  it.each(["/blog", "/about", "/blog/best-mobile-shop-management-software-iraq"])("preserves bounded FAQ in the real current SSR transform for %s", path => {
    const generated = publicSsr(path);
    expect(faq(generated)).toEqual(faq(html));
    expect(faq(generated).mainEntity.find((question: any) => question.name === trialQuestion).acceptedAnswer.text).toBe(trialAnswer);
    expect(parse(generated).querySelector('link[rel="canonical"]')?.getAttribute("href")).toBe(`${baseUrl}${path}`);
    if (path.startsWith("/blog/")) {
      const article = schemas(generated).find(item => item["@type"] === "Article");
      expect(article.inLanguage).toBe("ar");
      expect(article.mainEntityOfPage["@id"]).toBe(`${baseUrl}${path}`);
    }
  });

  it("requires bounded blog/public-menu promises and preserves both current public trial locales", () => {
    const blog = stringLiterals("client/src/pages/Blog.tsx");
    const promises = blog.filter(copy => /مجاناً|free for/i.test(copy));
    expect(promises).toHaveLength(5);
    for (const promise of promises) {
      expect(promise).toMatch(/3 أيام \(72 ساعة\)|3 days \(72 hours\)/);
      expect(promise).not.toMatch(staleTrial);
    }
    const menu = stringLiterals("client/src/components/public/PublicShell.tsx").filter(copy => /مجاناً|free for/i.test(copy));
    expect(menu).toEqual(["جرّب مجاناً لمدة 3 أيام (72 ساعة)", "Try free for 3 days (72 hours)"]);
    for (const file of ["client/src/pages/About.tsx", "client/src/pages/Landing.tsx", "client/src/pages/Register.tsx", "client/src/pages/Terms.tsx"]) {
      const literals = stringLiterals(file);
      expect(literals.some(copy => /3 أيام.*72 ساعة/.test(copy))).toBe(true);
      expect(literals.some(copy => /3(?:-| )day(?:s)?.*72 hours/.test(copy))).toBe(true);
      for (const copy of literals.filter(copy => /تجرب|trial|مجان|free/i.test(copy))) expect(copy).not.toMatch(staleTrial);
    }
  });
});


describe("public product wording", () => {
  it("uses the same unqualified name in the tab, metadata and installed app", () => {
    const title = "X-Milon - نظام إدارة شركات الموبايل";
    const doc = parse(html);
    const manifest = JSON.parse(read("client/public/manifest.json"));
    expect(doc.title).toBe(title);
    expect(doc.querySelector('meta[name="title"]')?.getAttribute("content")).toBe(title);
    expect(manifest.name).toBe(title);
    expect(manifest.description).toContain("لمتاجر الموبايل");
    expect(manifest.description).not.toContain("في العراق");
    expect(JSON.stringify(schemas(html))).not.toContain("الموبايل في العراق");
  });
  it.each(["/", "/about", "/blog"])("keeps titles and social descriptions region-neutral: %s", path => {
    const doc = parse(path === "/" ? html : publicSsr(path));
    expect(doc.title).not.toContain("في العراق");
    for (const selector of ['meta[name="description"]', 'meta[property="og:description"]', 'meta[name="twitter:description"]']) {
      const description = doc.querySelector(selector)?.getAttribute("content");
      expect(description).toBeTruthy();
      expect(description).not.toContain("في العراق");
    }
  });
});
