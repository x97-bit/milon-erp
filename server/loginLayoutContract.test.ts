import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import postcss from "postcss";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");
const page = read("client/src/pages/Login.tsx");
const shell = read("client/src/components/public/PublicShell.tsx");
const css = read("client/src/styles/public-unified.css");

function publicHeaderSource() {
  const match = shell.match(/export function PublicHeader[\s\S]*?\n}\n\nexport function PublicFooter/);
  if (!match) throw new Error("تعذر العثور على مكوّن PublicHeader");
  return match[0];
}

describe("unified public login layout", () => {
  it("uses the shared public shell and scopes every non-keyframe selector to public pages only", () => {
    const selectors: string[] = [];
    postcss.parse(css).walkRules(rule => {
      if (rule.parent?.type === "atrule" && rule.parent.name.endsWith("keyframes")) return;
      selectors.push(rule.selector);
      expect(rule.selector).toContain(".milon-public");
    });

    expect(selectors.length).toBeGreaterThan(60);
    expect(css).not.toMatch(/(?:^|\n)\s*(?:body|html|:root)\s*[{,]/);
    postcss.parse(css).walkDecls(decl => {
      if (!decl.prop.startsWith("--counter-")) return;
      expect(decl.parent?.type).toBe("rule");
      expect((decl.parent as postcss.Rule).selector).toContain(".milon-public");
    });
    expect(page).toContain('from "@/components/public/PublicShell"');
    expect(page).toContain('<PublicShell page="login" className="milon-login">');
    expect(page).toContain('<PublicHeader mode="auth" />');
  });

  it("keeps one official compact header mark without repeated branding or fabricated success UI, with secondary public sign-in choices", () => {
    const header = publicHeaderSource();
    expect(header.match(/<MilonBrand compact\s*\/>/g)).toHaveLength(1);
    expect(header).toContain('className="public-brand"');
    expect(page).not.toMatch(/<MilonBrand|<BrandLogo|<CounterPanel|<CounterToolbar|WELCOME_QUOTES|loggedInName|animate-progress-bar|fixed inset-0/);
    expect(page).toContain('<LoginRosette />');
    expect(page).toContain('className="xm-bloom xm-login-rose"');
    expect(page).toContain('if (failed)');
    expect(page).toContain('const showFallback = () => setFailed(true)');
    const art = page.match(/<img\b[\s\S]*?\/>/g) ?? [];
    expect(art).toHaveLength(3);
    expect(art[0]).toContain('37b4f45ee3458c9632093cda.webp');
    expect(art[0]).not.toContain('onError');
    for (const image of art.slice(1)) {
      expect(image).toContain('loading="lazy"');
      expect(image).toContain('fetchPriority="low"');
      expect(image).toContain('onError={showFallback}');
    }
    const form = page.match(/<form\b[\s\S]*?<\/form>/)?.[0];
    expect(form).toBeDefined();
    expect(form).not.toContain('<Link');
    expect(page).toContain('href="/register"');
    expect(page).toContain('href="/agent/login"');
    expect(page).not.toMatch(/href="\/(?:super-admin|agent\/dashboard|platform-access)/);
  });

  it("fits through fluid height and compact spacing, never by hiding the page or shrinking touch inputs", () => {
    expect(css).toContain("min-height: 100dvh;");
    expect(css).toContain("env(safe-area-inset-top, 0px)");
    expect(css).toContain("env(safe-area-inset-bottom, 0px)");
    expect(css).toContain("env(safe-area-inset-left, 0px)");
    expect(css).toContain("env(safe-area-inset-right, 0px)");
    expect(css).toContain("@media (max-height: 700px)");
    expect(css).toContain("@media (max-width: 1023px)");

    const input = css.match(/\.milon-public \.login-input \{([^}]+)\}/)?.[1] ?? "";
    expect(input).toContain("height: 48px;");
    expect(input).toContain("min-height: 48px;");
    expect(css).toContain(".milon-public .login-password-toggle");
    expect(css).toContain("width: 44px;");
    expect(css).toContain("height: 44px;");

    const allRules = postcss.parse(css);
    allRules.walkRules(rule => {
      if (rule.selector.includes(".public-product-image") || rule.selector.includes(".public-explainer-image") || rule.selector.includes(".login-product-image")) return;
      rule.walkDecls(decl => {
        if (decl.prop === "overflow" || decl.prop === "overflow-y") expect(decl.value).not.toMatch(/hidden|clip/);
        if (decl.prop === "transform" && decl.value.includes("scale(")) expect(rule.selector).toBe(".milon-public .public-button:active:not(:disabled)");
      });
    });
    expect(css).toContain("transform: scale(.985);");
  });

  it("keeps visible focus and reduced motion while disabling one real loading state until role navigation", () => {
    expect(css).toContain(":focus-visible");
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css).toContain(".milon-public .login-form-section { animation: none; }");
    expect(page).toContain("const isBusy = isLoading || loginSuccess;");
    expect(page).toContain("if (isLoading || loginSuccess) return;");
    expect(page).toContain("disabled={isBusy}");
    expect(page).toContain("aria-busy={isBusy}");
    expect(page).toContain("destinationReady.finally(() => navigateAfterLogin(data))");
    expect(page).not.toMatch(/setTimeout\(\(\) => navigateAfterLogin/);
  });
});
