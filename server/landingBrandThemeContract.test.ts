import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

describe("Milon unified public landing contract", () => {
  const landing = source("client/src/pages/Landing.tsx");
  const shell = source("client/src/components/public/PublicShell.tsx");
  const locale = source("client/src/components/public/PublicLocale.tsx");
  const styles = source("client/src/styles/public-unified.css");
  const brand = source("client/src/components/branding/MilonBrand.tsx");
  const register = source("client/src/pages/Register.tsx");
  const indexCss = source("client/src/index.css");

  it("uses the approved X-Milon signature once in the accessible header and retains the textual identity without the image", () => {
    expect(landing).toContain('<PublicHeader mode="marketing" />');
    expect(landing).toContain("<PublicFooter />");
    expect(shell).toContain('aria-label={text("X-Milon — العودة إلى الصفحة الرئيسية", "X-Milon — home")}');
    const header = shell.match(/export function PublicHeader[\s\S]*?\n}\n\nexport function PublicFooter/)?.[0] ?? "";
    expect(header.match(/<MilonBrand compact\s*\/>/g)).toHaveLength(1);
    expect(brand).toContain('variant="full"');
    expect(brand).toContain('data-xm-brand="platform"');
    expect(brand).toContain('aria-label="X-Milon"');
    expect(brand).toMatch(/<span[^>]*dir="rtl"[^>]*>\s*ميلون\s*<\/span>/);
    expect(brand).not.toMatch(/bg-white|rounded-full/);
  });

  it("keeps navigation responsive, keyboard-visible, and restores focus after Escape", () => {
    expect(shell).toContain("aria-expanded={open}");
    expect(shell).toContain('aria-controls="landing-mobile-menu"');
    expect(shell).toContain('if (event.key === "Escape") { setOpen(false); menuRef.current?.focus(); }');
    expect(shell).toContain("getBoundingClientRect().height ?? 64");
    expect(shell).not.toContain("scrollIntoView");
    expect(styles).toContain(".milon-public .public-menu-toggle");
    expect(styles).toContain("width: 44px;");
    expect(styles).toContain("height: 44px;");
  });

  it("applies the warm public palette only below the public scope and keeps public AR/EN state independent", () => {
    for (const token of ["--public-canvas: #fbfaf7", "--public-ink: #17283b", "--public-action: #112b4f", "--public-accent: #b65422"]) {
      expect(styles).toContain(token);
    }
    const publicBoundary = styles.match(/\.counter-page\.milon-public,\n\.dark \.counter-page\.milon-public \{([\s\S]*?)\n\}/)?.[1] ?? "";
    expect(publicBoundary).toContain("--counter-text: var(--public-ink)");
    expect(publicBoundary).toContain("--counter-muted: var(--public-muted)");
    expect(publicBoundary).toContain("--counter-panel: var(--public-surface)");
    expect(styles).not.toMatch(/\.dark\s+(?:html|body|:root)\b/);
    expect(styles).not.toMatch(/(?:^|\n)\s*(?:body|html|:root)\s*[{,]/);
    expect(landing).toContain('id="features"');
    expect(landing).toContain('id="highlights"');
    expect(landing).toContain('id="trial"');
    expect(locale).toContain('PUBLIC_LANGUAGE_KEY = "milon-public-language"');
    expect(locale).not.toContain("milon-permission-language");
    expect(locale).toContain('root.dir = language === "ar" ? "rtl" : "ltr"');
  });

  it("preserves the registration and sign-in routes, touch targets, image priority, and reduced-motion treatment", () => {
    expect(landing.match(/href="\/register"/g)).toHaveLength(2);
    expect(landing).toContain('href="/login"');
    expect(landing).toContain("3 أيام مجاناً (72 ساعة)");
    expect(landing).toContain('<div className="xm-bloom" dir="ltr">');
    const heroImages = (landing.match(/<img\b[\s\S]*?\/>/g) ?? []).filter(image => image.includes('/milon-brand/media/'));
    expect(heroImages).toHaveLength(2);
    const lineup = heroImages.find(image => image.includes('src="/milon-brand/media/1cabb242643af4f1d7238b2d.webp"')) ?? "";
    const fold = heroImages.find(image => image.includes('src="/milon-brand/media/0eb970a16d6054da71008079.webp"')) ?? "";
    expect(lineup).toContain('width={533}');
    expect(lineup).toContain('height={313}');
    expect(fold).toContain('width={711}');
    expect(fold).toContain('height={615}');
    for (const image of [lineup, fold]) {
      expect(image).toContain('loading="eager"');
      expect(image).toContain('decoding="async"');
      expect(image).not.toMatch(/\b(?:sizes|srcSet|srcset)\s*=/);
    }
    expect(fold).toContain('fetchPriority="high"');
    expect(lineup).not.toMatch(/\bfetchPriority\s*=\s*"high"/);
    expect(landing.match(/\bloading\s*=\s*"eager"/g)).toHaveLength(2);
    expect(landing.match(/\bfetchPriority\s*=\s*"high"/g)).toHaveLength(1);
    expect(landing).not.toContain('milon-hero-phone-colors_5ddcbe6e.webp');
    expect(styles).toContain("min-height: 48px;");
    expect(styles).toContain("@media (prefers-reduced-motion: reduce)");
    expect(styles).toContain(".milon-public :is(a,button) { transition: none; }");
    expect(register).toContain("trpc.trial.register.useMutation");
  });

  it("keeps guided registration inside the shared public auth shell without changing its route-level utility source", () => {
    expect(indexCss).toContain('@source "./pages/Register.tsx";');
    expect(register).toContain('<PublicShell page="register" className="register-public">');
    expect(register).toContain('<PublicHeader mode="auth" />');
    expect(register).toContain('<PublicFooter compact />');
    expect(register).toContain('id="registration-fullName"');
    expect(register).toContain('id="registration-email"');
    expect(register).toContain('name="password"');
  });
});
