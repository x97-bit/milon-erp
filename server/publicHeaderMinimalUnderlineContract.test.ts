/* @vitest-environment jsdom */
import { originalUi, releaseUi } from "./fixtures/rc2/releaseProof";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { act, createElement } from "react";
import { parse, type Rule } from "postcss";
import { describe, expect, it } from "vitest";
import { PublicHeader } from "@/components/public/PublicShell";
import { PublicLocaleProvider } from "@/components/public/PublicLocale";
import { loadSorani } from "@/lib/sorani";
import { publicHarness } from "./fixtures/brand/publicHarness";

const css = readFileSync("client/src/styles/milon-identity.css", "utf8");
const marker = "/* BEGIN PUBLIC HEADER MINIMAL UNDERLINE";
const at = css.indexOf(marker);
const block = css.slice(at);
const root = parse(block);
const rules: Rule[] = [];
root.walkRules(rule => { rules.push(rule); });
const scope = "html body.milon-unified-screen.milon-counter-active .counter-page.milon-public:is(.milon-landing,.milon-login) .public-header.public-header.public-header.public-header ";
const primary = "html body.milon-unified-screen.milon-counter-active .counter-page.milon-public.milon-landing .public-header.public-header.public-header.public-header .public-header-login";
const value = (rule: Rule, prop: string) => rule.nodes.find(n => n.type === "decl" && n.prop === prop);
const decl = (rule: Rule, prop: string) => { const n = value(rule, prop); return n?.type === "decl" ? n.value : undefined; };
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

describe("approved public header minimal underline", () => {
  const ui = publicHarness();

  it("appends one isolated block without changing any inherited identity CSS", () => {
    expect(at).toBeGreaterThan(0);
    expect(css.split(marker)).toHaveLength(2);
    const file = "client/src/styles/milon-identity.css";
    const inherited = originalUi(file);
    expect(releaseUi(file)).toBe(css);
    expect(inherited.split(marker)).toHaveLength(2);
    expect(inherited.slice(inherited.indexOf(marker))).toBe(block);
    expect(sha(inherited.slice(0, inherited.indexOf(marker) - 1))).toBe("d5013552dc9a7cf5f52d6b0f2d4bb420e307c7a9c936f00e0d5a3613a74a7c8d");
    expect(block.trimEnd().endsWith("/* END PUBLIC HEADER MINIMAL UNDERLINE */")).toBe(true);
  });

  it("scopes every selector, including preference/media branches, to landing/login header controls", () => {
    expect(rules).toHaveLength(10);
    for (const rule of rules) {
      for (const selector of rule.selectors) {
        expect(selector.startsWith(scope) || selector.startsWith(primary)).toBe(true);
        expect(selector).not.toMatch(/milon-register|secondary|public-brand|login-main|login-submit|input|counter-transaction|pearl-/);
      }
      let screen = false;
      for (let p = rule.parent; p; p = p.parent) if (p.type === "atrule" && p.name === "media" && p.params === "screen") screen = true;
      expect(screen).toBe(true);
    }
  });

  it("retains transparent border footprint, original metrics and 44px native hit targets", () => {
    const first = rules[0];
    expect(decl(first, "min-inline-size")).toBe("44px");
    expect(decl(first, "min-block-size")).toBe("44px");
    expect(decl(first, "background")).toBe("transparent");
    expect(decl(first, "border-color")).toBe("transparent");
    expect(decl(first, "border-radius")).toBe("3px");
    expect(decl(first, "color")).toBe("#c9c5c3");
    expect(decl(first, "transform")).toBe("none");
    root.walkDecls(d => {
      expect(d.important).toBe(true);
      expect(d.prop).not.toMatch(/^(?:width|height|inline-size|padding.*|margin.*|gap|font.*|line-height|display|direction|order|flex.*|border-width|border-style)$/);
    });
  });

  it("gives only the existing landing sign-in a persistent 2px satin-red underline", () => {
    const paint = rules.find(r => r.selector === primary + "::after")!;
    expect(decl(paint, "block-size")).toBe("2px");
    expect(decl(paint, "inset-inline")).toBe("10px");
    expect(decl(paint, "background")).toBe("#d64d5c");
    expect(decl(paint, "opacity")).toBe("1");
    expect(decl(rules.find(r => r.selector === primary)!, "color")).toBe("#f6f1ee");
    expect(rules.filter(r => decl(r, "background") === "#d64d5c")).toHaveLength(1);
    expect(decl(rules[1], "pointer-events")).toBe("none");
    expect(decl(rules[1], "inset-inline")).toBe("8px");
    expect(decl(rules[1], "inset-block-end")).toBe("5px");
  });

  it("preserves text-first hover, real keyboard focus and expanded/current state feedback", () => {
    const hover = rules.find(r => r.selector.endsWith('):is(:hover,:focus-visible,[aria-current="page"],[aria-expanded="true"])'))!;
    expect(decl(hover, "background")).toBe("transparent");
    expect(decl(hover, "transform")).toBe("none");
    const focus = rules.find(r => r.selector === scope + rules[0].selector.slice(scope.length) + ":focus-visible")!;
    expect(decl(focus, "outline")).toBe("2px solid #f18c95");
    expect(decl(focus, "outline-offset")).toBe("2px");
    expect(rules.some(r => decl(r, "background") === "#e36b77" && decl(r, "opacity") === "1")).toBe(true);
  });

  it("removes both control and underline transitions for reduced motion with scoped forced-color focus", () => {
    const reduce = rules.find(r => r.parent?.type === "atrule" && r.parent.params === "(prefers-reduced-motion: reduce)")!;
    expect(reduce.selectors).toHaveLength(2);
    expect(decl(reduce, "transition")).toBe("none");
    expect(decl(reduce, "animation")).toBe("none");
    const forced = rules.find(r => r.parent?.type === "atrule" && r.parent.params === "(forced-colors: active)")!;
    expect(forced.selector.startsWith(scope)).toBe(true);
    expect(decl(forced, "outline-color")).toBe("Highlight");
  });

  it("does not revive obsolete hidden-label hacks, change resources, or replace native navigation", () => {
    expect(block).not.toMatch(/\[hidden\]|public-signin-(?:short|full)|@layer|@import|url\(|@keyframes|content:\s*["'][^"']/);
    const shell = readFileSync("client/src/components/public/PublicShell.tsx", "utf8");
    expect(releaseUi("client/src/components/public/PublicShell.tsx")).toBe(shell);
    const historicShell = originalUi("client/src/components/public/PublicShell.tsx");
    expect(sha(historicShell)).toBe("58e43ff8c91e75284ad8aca38b9d2552d9e1dd74282b7f4fb694a6834923d1ab");
    expect(shell).toContain('<Link href="/login" className="public-button');
    expect(shell).toContain('<Link href="/" className="public-back"');
  });

  // Both original pins are evaluated on the exact recovered 6e6ae31 bytes.
  // The live files must independently match 7f15435 before any inverse delta.
  it.each(["ar", "en", "ckb"] as const)("retains native sign-in, language choice and Escape focus in %s", async locale => {
    await loadSorani();
    localStorage.setItem("milon-public-language", locale);
    await ui.render(createElement(PublicLocaleProvider, null, createElement(PublicHeader, { mode: "marketing" })));
    const header = ui.container.querySelector("header")!;
    const signIn = header.querySelector<HTMLAnchorElement>("a.public-header-login")!;
    expect(signIn.tagName).toBe("A");
    expect(signIn.getAttribute("href")).toBe("/login");
    expect(signIn.getAttribute("aria-label")).toBe(locale === "en" ? "Sign in" : locale === "ckb" ? "چوونەژوورەوە" : "تسجيل الدخول");
    signIn.focus();
    expect(document.activeElement).toBe(signIn);
    const select = header.querySelector<HTMLSelectElement>("select")!;
    expect(select.value).toBe(locale);
    expect(select.getAttribute("aria-label")).toBeTruthy();
    expect([...select.options].map(option => option.value)).toEqual(["ar", "en", "ckb"]);
    const toggle = header.querySelector<HTMLButtonElement>(".public-menu-toggle")!;
    expect(toggle.type).toBe("button");
    expect(toggle.getAttribute("aria-controls")).toBe("landing-mobile-menu");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    await act(async () => toggle.click());
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(header.querySelector('#landing-mobile-menu a[href="/login"]')).not.toBeNull();
    expect(header.querySelector('#landing-mobile-menu a[href="/register"]')).not.toBeNull();
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(header.querySelector("#landing-mobile-menu")).toBeNull();
    expect(document.activeElement).toBe(toggle);
    // A real native link still reaches the original route; no substitute div.
    await act(async () => signIn.click());
    expect(ui.route.history?.at(-1)).toBe("/login");
  });

  it("keeps authentication mode's native back link and excludes marketing actions", async () => {
    await ui.render(createElement(PublicLocaleProvider, null, createElement(PublicHeader, { mode: "auth" })));
    expect(ui.container.querySelectorAll(".public-back")).toHaveLength(1);
    const back = ui.container.querySelector<HTMLAnchorElement>("a.public-back")!;
    expect(back.getAttribute("href")).toBe("/");
    back.focus();
    expect(document.activeElement).toBe(back);
    expect(ui.container.querySelector(".public-menu-toggle")).toBeNull();
    expect(ui.container.querySelector(".public-header-login")).toBeNull();
  });
});
