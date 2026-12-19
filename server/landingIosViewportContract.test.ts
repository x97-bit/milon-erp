import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync("client/src/styles/public-unified.css", "utf8");
const shell = readFileSync("client/src/components/public/PublicShell.tsx", "utf8");
const landing = readFileSync("client/src/pages/Landing.tsx", "utf8");
const html = readFileSync("client/index.html", "utf8");

describe("unified public Safari viewport fit", () => {
  it("uses the iOS status-bar policy that reserves native space without UA or guessed-height hacks", () => {
    expect(html).toContain('name="apple-mobile-web-app-capable" content="yes"');
    expect(html).toContain('name="apple-mobile-web-app-status-bar-style" content="default"');
    expect(html).not.toContain('content="black-translucent"');
    expect(css).toContain("padding-top: env(safe-area-inset-top, 0px)");
    expect(css).toContain("padding-top: calc(env(safe-area-inset-top, 0px) + 8px)");
    expect(css).not.toContain("59px");
    expect(css).not.toMatch(/safe-area-inset-(?:top|bottom|left|right)[^;)]{0,80}\b20px/);
    expect(landing).not.toContain("navigator.userAgent");
  });

  it("keeps zoom available and confines all safe-area insets to the public scope", () => {
    expect(html).toContain("maximum-scale=5, viewport-fit=cover");
    for (const side of ["top", "left", "right", "bottom"]) {
      expect(css).toContain(`env(safe-area-inset-${side}, 0px)`);
    }
    expect(css).toContain(".counter-page.milon-public");
    expect(css).not.toMatch(/(?:^|\n)\s*(?:html|body|:root)\s*[{,]/);
    expect(css).toContain("min-height: 100dvh;");
  });

  it("bounds the scrolling menu below the measured header and above the home indicator", () => {
    expect(css).toContain("top: 100%;");
    expect(css).toContain("max-height: calc(100dvh - 100px - env(safe-area-inset-bottom, 0px))");
    expect(css).toContain("overflow-y: auto;");
    expect(css).toContain(".milon-public .public-mobile-menu > :is(button,a)");
    expect(css).toContain("min-height: 44px;");
    expect(shell).toContain("getBoundingClientRect().height ?? 64");
    expect(shell).not.toContain("scrollIntoView");
  });

  it("shares a 64px header geometry with the responsive hero without forcing a fixed page height", () => {
    expect(css).toContain(".milon-public .public-header-row { min-height: 64px;");
    expect(css).toContain(".milon-public .public-hero { display: grid;");
    expect(css).toContain("padding-block: clamp(64px, 8vw, 104px);");
    expect(css).toContain("@media (max-width: 767px)");
    expect(css).toContain("padding-block: 40px 48px;");
    const shellRule = css.match(/\.milon-public \.public-shell \{([^}]+)\}/)?.[1] ?? "";
    const loginMainRule = css.match(/\.milon-public \.login-main \{([^}]+)\}/)?.[1] ?? "";
    expect(shellRule).not.toMatch(/overflow\s*:\s*(?:hidden|clip)/);
    expect(loginMainRule).not.toMatch(/overflow\s*:\s*(?:hidden|clip)/);
    expect(css).not.toContain("height: 100vh;");
  });
});
