import { containsCode } from "./fixtures/sourceSyntaxContains";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");
const landing = read("client/src/pages/Landing.tsx");
const register = read("client/src/pages/Register.tsx");
const server = read("server/index.ts");
const trialRouter = read("server/trialRouter.ts");

describe("landing registration actions and hero loading", () => {
  it("retains trial badges with three-day (72-hour) copy in both public locales", () => {
    expect(containsCode(landing, "3 أيام مجاناً (72 ساعة) · بدون بطاقة دفع")).toBe(true);
    expect(containsCode(landing, "3 days free (72 hours) · No payment card required")).toBe(true);
    expect(containsCode(landing, "جرّب Milon لمدة 3 أيام (72 ساعة)")).toBe(true);
    expect(containsCode(landing, "Try Milon for 3 days (72 hours)")).toBe(true);
    expect(landing).toContain('className="public-trial-note"><Check');
    const trialComponent = read("client/src/components/landing/LandingTrial.tsx");
    expect(trialComponent).toContain("3 أيام مجاناً (72 ساعة)");
    for (const copy of [landing, trialComponent]) {
      expect(copy).not.toMatch(/7[- ]days?|seven[- ]day|free week|أسبوع|7 أيام/);
    }
  });

  it("routes every prominent free-trial action to the dedicated guided registration page", () => {
    expect(landing.match(/href="\/register"/g)).toHaveLength(2);
    expect(landing).toMatch(/<section\s+id="trial"[^>]*>/);
    expect(containsCode(landing, "3 خطوات قصيرة"), "3 خطوات قصيرة").toBe(true);
    expect(containsCode(landing, 'href="/login"'), 'href="/login"').toBe(true);
    // Arabic interpolation now passes through the display-copy tag for Sorani.
    // nav20261210-public mounts all three steps in ar/en and verifies the exact
    // live announcement, validation gates and draft preservation behavior.
    expect(containsCode(register, "const uiCopy = useDisplayCopy()"), "real display-copy hook").toBe(true);
    expect(containsCode(register, "text(uiCopy`الخطوة ${step} من 3`, `Step ${step} of 3`)"), "localized three-step announcement").toBe(true);
  });

  it("keeps registration on tRPC and moves rate limiting behind CSRF parsing", () => {
    expect(containsCode(register, "trpc.trial.register.useMutation"), "trpc.trial.register.useMutation").toBe(true);
    expect(register).not.toContain('fetch("/api/trpc/trial.register"');
    expect(containsCode(trialRouter, ".use(registrationRateLimit)"), ".use(registrationRateLimit)").toBe(true);
    expect(trialRouter.indexOf(".input(trialRegistrationInput)")).toBeLessThan(trialRouter.indexOf(".use(registrationRateLimit)"));
    expect(server).not.toContain('app.use("/api/trpc/trial.register", registrationLimiter)');
  });

  it("preserves referral codes without leaving a redirect loop in browser history", () => {
    const referral = read("client/src/pages/Referral.tsx");
    expect(containsCode(referral, "encodeURIComponent(params.code)"), "encodeURIComponent(params.code)").toBe(true);
    expect(containsCode(referral, "{ replace: true }"), "{ replace: true }").toBe(true);
  });

  it("reserves dimensions for two eager bloom images, prioritizes only the fold, and defers the supporting workspace image", () => {
    expect(containsCode(landing, '<div className="xm-bloom" dir="ltr">')).toBe(true);
    const heroImages = (landing.match(/<img\b[\s\S]*?\/>/g) ?? []).filter(image => image.includes('/milon-brand/media/'));
    expect(heroImages).toHaveLength(2);
    const lineup = heroImages.find(image => image.includes('src="/milon-brand/media/1cabb242643af4f1d7238b2d.webp"')) ?? "";
    const fold = heroImages.find(image => image.includes('src="/milon-brand/media/0eb970a16d6054da71008079.webp"')) ?? "";
    expect(containsCode(lineup, 'width={533}')).toBe(true);
    expect(containsCode(lineup, 'height={313}')).toBe(true);
    expect(containsCode(fold, 'width={711}')).toBe(true);
    expect(containsCode(fold, 'height={615}')).toBe(true);
    for (const image of [lineup, fold]) {
      expect(containsCode(image, 'loading="eager"')).toBe(true);
      expect(containsCode(image, 'decoding="async"')).toBe(true);
      expect(image).not.toMatch(/\b(?:sizes|srcSet|srcset)\s*=/);
    }
    expect(containsCode(fold, 'fetchPriority="high"')).toBe(true);
    expect(lineup).not.toMatch(/\bfetchPriority\s*=\s*"high"/);
    expect(landing.match(/\bloading\s*=\s*"eager"/g)).toHaveLength(2);
    expect(landing.match(/\bfetchPriority\s*=\s*"high"/g)).toHaveLength(1);
    expect(landing).not.toContain('milon-hero-phone-colors_5ddcbe6e.webp');
    expect(containsCode(landing, 'src="/manus-storage/milon-erp-hero_58fce3cd.webp"'), 'src="/manus-storage/milon-erp-hero_58fce3cd.webp"').toBe(true);
    expect(containsCode(landing, "width={1600}"), "width={1600}").toBe(true);
    expect(containsCode(landing, "height={914}"), "height={914}").toBe(true);
    expect(containsCode(landing, 'loading="lazy"'), 'loading="lazy"').toBe(true);
    expect(landing).not.toContain('milon-hero-phones-duo_74f949a1.webp');
  });
});
