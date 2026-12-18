import { readFileSync } from "node:fs";
import { parse, type Rule } from "postcss";
import { describe, expect, it } from "vitest";

// jsdom does not lay out boxes. Guard the CSS sources of the old jump here;
// coordinate equality itself is measured separately on the compiled application.
const css = (name: string) => parse(readFileSync(`client/src/styles/${name}.css`, "utf8"));
const identity = css("milon-identity");
const shared = ".counter-page.milon-public:is(.milon-landing, .milon-login)";
const values = (rule: Rule, prop: string) => rule.nodes.flatMap(n => n.type === "decl" && n.prop === prop ? [n.value] : []);

describe("public route-to-route brand anchor", () => {
  it("shares the landing content rail and native reading order on the two headers", () => {
    const rails: string[] = [], layout: string[] = [], direction: string[] = [];
    identity.walkRules(rule => {
      if (rule.selector.endsWith(".counter-page.milon-public.milon-landing .public-container")) rails.push(...values(rule, "max-inline-size"));
      if (!rule.selector.endsWith(`${shared} .public-header-row`)) return;
      layout.push(...values(rule, "max-inline-size"));
      direction.push(...values(rule, "flex-direction"));
    });
    expect(rails).toHaveLength(1);
    expect(layout).toEqual(rails);
    expect(direction).toEqual(["row"]);
  });

  it("disallows login-only reversal, margins, offsets or alignment on the shared row and brand link", () => {
    const conflicts: string[] = [];
    for (const sheet of [identity, css("public-unified")]) sheet.walkRules(rule => {
      if (!rule.selector.includes(".milon-login") || rule.selector.includes(".milon-landing")) return;
      if (!/\.public-header-row\b|\.public-brand(?![\w-])/.test(rule.selector)) return;
      rule.walkDecls(/^(?:flex-direction|align-self|order|(?:min-|max-)?(?:width|height|inline-size|block-size)|margin.*|padding.*|inset.*|left|right|top|bottom|transform|translate)$/, decl => { conflicts.push(`${rule.selector}: ${decl.prop}`); });
    });
    expect(conflicts).toEqual([]);
  });

  it("reserves the root scrollbar gutter on both public routes without setting a global workspace gutter", () => {
    const owners: string[] = [];
    identity.walkRules(rule => {
      if (values(rule, "scrollbar-gutter").includes("stable")) owners.push(rule.selector);
    });
    expect(owners).toContain(`html:has(${shared})`);
    expect(owners).not.toContain("html");
  });
});

const shell = readFileSync("client/src/components/public/PublicShell.tsx", "utf8");
const labelScope = ".counter-page.milon-public.milon-landing .public-header-login ";
const labelsAt = (width: number) => {
  const display: Record<string, string> = { full: "inline", short: "inline" };
  identity.walkRules(rule => {
    let active = true;
    for (let parent = rule.parent; parent; parent = parent.parent) {
      if (parent.type !== "atrule" || parent.name !== "media") continue;
      const max = parent.params.match(/max-width:\s*(\d+)px/);
      if (max && width > Number(max[1])) active = false;
    }
    if (!active) return;
    for (const name of ["full", "short"]) {
      if (rule.selector === `${labelScope}.public-signin-${name}`) {
        for (const value of values(rule, "display")) display[name] = value;
      }
    }
  });
  return display;
};

describe("Arabic compact sign-in label paint contract", () => {
  it("keeps complete Arabic words in exclusive spans without HTML hidden or inline paint overrides", () => {
    const spans = [...shell.matchAll(/<span\b([^>]*className="public-signin-(full|short)"[^>]*)>([^<]*)<\/span>/g)];
    expect(spans.map(s => [s[2], s[3]])).toEqual([
      ["full", '{text("تسجيل الدخول", "Sign in")}'],
      ["short", '{text("دخول", "Sign in")}'],
    ]);
    for (const span of spans) expect(span[1]).not.toMatch(/\b(?:hidden|style|aria-hidden)\b/);
    expect(shell).toContain('mode === "marketing" && language === "ar"');
    expect(shell).toContain('className="public-button public-button-small public-header-login" aria-label={text("تسجيل الدخول", "Sign in")}');
    expect(shell).toContain('<Link href="/login" className="public-button');
  });

  it("shows exactly the compact label through 359px and exactly the full label from 360px", () => {
    for (const width of [280, 320, 359]) expect(labelsAt(width)).toEqual({ full: "none", short: "inline" });
    for (const width of [360, 375, 390, 768, 1440]) expect(labelsAt(width)).toEqual({ full: "inline", short: "none" });
  });

  it("limits the label fix to scoped display rules with no hidden selector or paint/position hacks", () => {
    const rules: Rule[] = [];
    identity.walkRules(rule => { if (/\.public-signin-(?:full|short)/.test(rule.selector)) rules.push(rule); });
    expect(rules).toHaveLength(3);
    for (const rule of rules) {
      expect(rule.selector).toMatch(/^\.counter-page\.milon-public\.milon-landing \.public-header-login \.public-signin-(?:full|short)$/);
      expect(rule.nodes.filter(n => n.type === "decl").map(n => n.type === "decl" ? n.prop : "")).toEqual(["display"]);
      rule.walkDecls(decl => { expect(decl.important).toBe(true); });
    }
    expect(rules.filter(rule => values(rule, "display").includes("inline"))).toHaveLength(1);
  });
});
