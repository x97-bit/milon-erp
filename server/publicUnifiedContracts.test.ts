import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import postcss from "postcss";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

const locale = read("client/src/components/public/PublicLocale.tsx");
const presentationLocale = read("client/src/contexts/WorkspaceLocale.tsx");
const shell = read("client/src/components/public/PublicShell.tsx");
const landing = read("client/src/pages/Landing.tsx");
const login = read("client/src/pages/Login.tsx");
const css = read("client/src/styles/public-unified.css");

function publicHeaderSource() {
  const match = shell.match(/export function PublicHeader[\s\S]*?\n}\n\nexport function PublicFooter/);
  if (!match) throw new Error("تعذر العثور على مكوّن PublicHeader");
  return match[0];
}

function splitTopLevelSelectors(selectorList: string) {
  const selectors: string[] = [];
  let current = "";
  let parentheses = 0;
  let brackets = 0;
  let quote: '"' | "'" | null = null;

  for (const character of selectorList) {
    if (quote) {
      current += character;
      if (character === quote) quote = null;
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
      current += character;
    } else if (character === "(") {
      parentheses += 1;
      current += character;
    } else if (character === ")") {
      parentheses -= 1;
      current += character;
    } else if (character === "[") {
      brackets += 1;
      current += character;
    } else if (character === "]") {
      brackets -= 1;
      current += character;
    } else if (character === "," && parentheses === 0 && brackets === 0) {
      selectors.push(current.trim());
      current = "";
    } else {
      current += character;
    }
  }
  selectors.push(current.trim());
  return selectors;
}

describe("public unified shell contracts", () => {
  it("makes Landing and Login consumers of the same localized shell and the one official header", () => {
    for (const page of [landing, login]) {
      expect(page).toContain('from "@/components/public/PublicLocale"');
      expect(page).toContain('from "@/components/public/PublicShell"');
      expect(page).toContain("<PublicLocaleProvider>");
      expect(page).toContain("<PublicShell");
      expect(page).not.toContain('from "@/components/branding/MilonBrand"');
      expect(page).not.toMatch(/<header\b/);
    }

    expect(landing.match(/<PublicHeader mode="marketing"\s*\/>/g)).toHaveLength(1);
    expect(login.match(/<PublicHeader mode="auth"\s*\/>/g)).toHaveLength(1);
    expect(shell).toContain('import { MilonBrand } from "@/components/branding/MilonBrand"');
    expect(publicHeaderSource().match(/<MilonBrand compact\s*\/>/g)).toHaveLength(1);
    expect(publicHeaderSource()).toContain('className="public-brand"');
    expect(shell).toContain('<CounterPage page={page} className={`milon-public ${className}`}>');
    expect(shell).toContain('const { locale, isRtl } = usePublicLocale()');
    expect(shell).toContain('className="public-shell" dir={isRtl ? "rtl" : "ltr"} lang={locale}');
  });

  it("keeps public ar/en persistence on its own key, permits the shared Sorani override and restores document language attributes", () => {
    expect(locale).toContain('export const PUBLIC_LANGUAGE_KEY = "milon-public-language"');
    expect(locale).not.toContain("milon-permission-language");
    expect(locale).toContain('const value = usePresentationLocale(PUBLIC_LANGUAGE_KEY, PUBLIC_LANGUAGE_EVENT)');
    expect(locale).toContain('export const PUBLIC_LANGUAGE_EVENT = "milon:public-language"');
    // Persistence now lives in the shared presentation hook; its area key must
    // still drive ar/en reads and writes rather than a workspace/permission key.
    expect(presentationLocale).toContain('const saved = readPresentationLocale(key, htmlFallback)');
    expect(presentationLocale).toContain('const stored = window.localStorage.getItem(key)');
    expect(presentationLocale).toContain('if (isLocale(stored)) return stored');
    expect(presentationLocale).toContain('return value === "ckb" || value === "ar" || value === "en"');
    expect(presentationLocale).toContain('window.localStorage.setItem(key, next)');
    expect(presentationLocale).toContain('if (window.localStorage.getItem(areaKey) === "ckb") window.localStorage.setItem(areaKey, "ar")');
    expect(presentationLocale).toContain('const language: WorkspaceLanguage = locale === "en" ? "en" : "ar"');
    expect(presentationLocale).toContain('isRtl: locale !== "en"');
    expect(locale).toContain('const { locale, isRtl } = value');
    expect(locale).toContain('root.lang = locale');
    expect(locale).toContain('root.dir = locale === "en" ? "ltr" : "rtl"');
    expect(locale).toContain('const previousLang = root.getAttribute("lang")');
    expect(locale).toContain('const previousDir = root.getAttribute("dir")');
    expect(locale).toContain('if (previousLang === null) root.removeAttribute("lang"); else root.setAttribute("lang", previousLang)');
    expect(locale).toContain('if (previousDir === null) root.removeAttribute("dir"); else root.setAttribute("dir", previousDir)');
    expect(locale).toContain('<DirectionProvider dir={isRtl ? "rtl" : "ltr"}><DisplayLocaleContext.Provider value={locale}>');
  });

  it("keeps every public CSS rule within the public shell, with no global selectors or Counter tokens outside its light boundary", () => {
    const selectors: string[] = [];
    postcss.parse(css).walkRules(rule => {
      if (rule.parent?.type === "atrule" && rule.parent.name.endsWith("keyframes")) return;
      selectors.push(rule.selector);
      for (const selector of splitTopLevelSelectors(rule.selector)) {
        const normalized = selector.trim();
        expect(normalized).toContain(".milon-public");
        expect(normalized).not.toMatch(/(^|[\s>+~])(?:html|body|:root)(?=$|[\s>+~:.#[])/);
      }
    });

    expect(selectors.length).toBeGreaterThan(60);
    expect(css).not.toMatch(/(?:^|\n)\s*(?:html|body|:root)\s*[{,]/);
  });

  it("pins public pages to the approved light palette even when the persisted workspace root is dark", () => {
    const parsed = postcss.parse(css);
    const lightBoundary = parsed.nodes?.find(node => node.type === "rule" && node.selector === ".counter-page.milon-public,\n.dark .counter-page.milon-public");
    if (!lightBoundary || lightBoundary.type !== "rule") throw new Error("تعذر العثور على حد لوحة الصفحات العامة");

    const declarations = new Map(lightBoundary.nodes?.filter(node => node.type === "decl").map(node => [node.prop, node.value]));
    expect(declarations.get("--public-canvas")).toBe("#fbfaf7");
    expect(declarations.get("--public-surface")).toBe("#fff");
    expect(declarations.get("--public-ink")).toBe("#17283b");
    expect(declarations.get("--counter-window")).toBe("var(--public-canvas)");
    expect(declarations.get("--counter-panel")).toBe("var(--public-surface)");
    expect(declarations.get("--counter-text")).toBe("var(--public-ink)");
    expect(declarations.get("--foreground")).toBe("var(--public-ink)");
    expect(declarations.get("color-scheme")).toBe("light");

    // `.dark .counter-page.milon-public` (three classes) outranks Counter's
    // `.dark :is(.counter-page, .counter-system)` dark token rule (two classes).
    expect(css).toContain(".dark .counter-page.milon-public");
    expect(css).not.toMatch(/\.dark\s+(?:html|body|:root)\b/);
  });
});
